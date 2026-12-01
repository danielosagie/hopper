import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Bridge, apply, docker, ms, now, options, resources, startContainer, waitForWindow } from './container.mjs';
import { learnedSkills, transferredSkills } from './skills.mjs';
import { desktopCall, desktopReply, groundTool } from './tools.mjs';
import { load } from '../../src/timing.mjs';

const execute = promisify(execFile);

async function observe(bridge) {
  const [text, ...images] = (await desktopCall(bridge, 'hopper_desktop_see', { limit: 65 })).content;
  return { view: JSON.parse(text.text), images };
}

async function ground(bridge, vision, { window, region, target, expect }, deadline) {
  const began = now();
  const crop = await bridge.call('crop', { window, region });
  if (crop.error) return desktopReply(crop);
  const { x, y } = await vision({ ...crop, image: Buffer.from(crop.image, 'base64'), target });
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= crop.width || y >= crop.height) {
    return desktopReply({ error: 'The local vision model did not return a point inside the crop.' });
  }
  if (now() >= deadline) return desktopReply({ error: 'The episode expired before the click.' });
  const groundingMs = ms(began);
  const reply = await bridge.call('act', { op: 'click', window, expect,
    at: { x: crop.x + Math.floor(x), y: crop.y + Math.floor(y) } });
  return desktopReply({ ...reply, groundingMs });
}

async function capture(container, path, output) {
  const script = 'import sys, shutil; from pathlib import Path; p=Path(sys.argv[1]).resolve(); home=Path("/home/hopper"); ' +
    'assert p.is_relative_to(home) and p.is_file() and p.stat().st_size <= 128*1024*1024; ' +
    'shutil.copyfileobj(p.open("rb"),sys.stdout.buffer)';
  const { stdout } = await execute('docker', ['exec', container, 'python3', '-c', script, path],
    { ...options, encoding: 'buffer', maxBuffer: 128 * 1024 * 1024 + 4096 }).catch(error => {
    if (/AssertionError/.test(error.stderr?.toString() ?? '')) return { stdout: null };
    throw error;
  });
  if (!stdout) return '';
  await writeFile(output, stdout, { mode: 0o600 });
  return output;
}

export function desktopWorker({ image, ports, cache, episodes, artifactDirectory, vision, guestSource, phase, containerPrefix }) {
  let active;
  async function discard() {
    if (!active) return;
    active.bridge?.close();
    await docker('rm', '-f', active.container).catch(error => {
      if (!/No such container/.test(error.stderr ?? '')) throw error;
    });
    active = undefined;
  }

  async function request(method, args = {}) {
    if (method === 'discard') return discard();
    if (method === 'next') {
      if (active) throw Error('Submit the current desktop episode first.');
      const { candidates } = episodes.get(args.task);
      const container = containerPrefix + randomUUID().slice(0, 12);
      const setup = now();
      const spec = await ports('prepare', args.task, cache);
      const trace = { assets: spec.setup.filter(row => row.type === 'download').map(({ path, sha256 }) => ({ path, sha256 })),
        steps: [], host: load(), resources: {}, skills: [], providedSkills: [] };
      active = { container, trace, spec, task: args.task };
      try {
        trace.startMs = await startContainer(image, container, guestSource);
        const bridge = active.bridge = new Bridge(container);
        for (const row of spec.setup) await apply(container, row);
        await waitForWindow(bridge, spec.setup.findLast(row => row.type === 'launch'));
        trace.resources.start = await resources(container).catch(() => null);
        trace.setupMs = ms(setup);
        const start = now();
        const { view, images } = await observe(bridge);
        if (view.error) throw Error(view.error);
        trace.initialView = view;
        trace.initialImages = images.map(image => image.mimeType);
        trace.initialObserveMs = ms(start);
        const { skills, counts } = transferredSkills(args.task, view, candidates);
        trace.skillGate = counts;
        trace.providedSkills = skills.map(({ name, fromTask, state, proof }) => ({ name, fromTask, state, proof }));
        active.lastReplyAt = now();
        return { instruction: spec.instruction, view, images,
          skills: skills.map(({ name, steps }) => ({ name, steps })) };
      } catch (error) {
        await discard();
        throw error;
      }
    }
    const { container, bridge, trace, spec, task } = active;
    if (method === 'call') {
      const { name, arguments: input } = args;
      const modelMs = Math.max(0, args.at - active.lastReplyAt);
      const began = now();
      const reply = name === groundTool.name
        ? await ground(bridge, vision, input, args.deadline).catch(error => desktopReply({ error: error.message }))
        : await desktopCall(bridge, name, input, { deadline: args.deadline });
      const result = JSON.parse(reply.content[0].text);
      const action = name === 'hopper_desktop_act' || name === 'hopper_desktop_run' ||
        name === groundTool.name || name === 'hopper_desktop_document' && input.op;
      const read = !action && name !== 'hopper_desktop_save_skill';
      const step = { name, input, modelMs, host: load(), [read ? 'observeMs' : 'actMs']: ms(began), result,
        ...(reply.content[1] && { image: reply.content[1].mimeType }) };
      if (action && !reply.isError) {
        const readBegan = now();
        const { view, images } = await observe(bridge);
        step.observeMs = ms(readBegan);
        step.view = view;
        if (images.length) step.image = images[0].mimeType;
        reply.content.push(...images);
        reply.content[0].text = JSON.stringify({ ...result, view });
      }
      trace.steps.push(step);
      active.lastReplyAt = now();
      return reply;
    }
    if (method !== 'submit') throw Error('Unknown desktop episode operation.');
    trace.submitModelMs = Math.max(0, args.cutoff - active.lastReplyAt);
    trace.resources.end = await resources(container).catch(() => null);
    const checker = now();
    try {
      for (const row of spec.post) {
        const applied = await apply(container, row);
        if (row.type === 'save-result') trace.checkerSave = applied ? 'dispatched' : 'no matching active document';
      }
      await mkdir(artifactDirectory, { recursive: true });
      trace.artifact = await capture(container, spec.result, join(artifactDirectory, task + '-' + spec.result.split('/').at(-1)));
      trace.check = await ports('evaluate', task, cache, trace.artifact);
      if (phase === 'cold' && trace.check.score === 1) trace.skills = learnedSkills(trace);
      return trace;
    } catch (error) {
      trace.error = (error.stderr?.trim() || error.message).slice(-1800);
      return trace;
    } finally {
      trace.checkerMs = ms(checker);
      const start = now();
      await discard();
      trace.resetMs = ms(start);
    }
  }
  return { request, available: () => true };
}
