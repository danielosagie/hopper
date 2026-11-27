import { randomUUID } from 'node:crypto';
import { addAbortListener } from 'node:events';
import { readUrl } from '../src/navigation-guard.mjs';
import { proposalRefusal } from './approvals.mjs';
import { validateData } from './engine.mjs';
import { badRequest, HttpError, notFound } from './errors.mjs';
import { bankEntry, profileKey } from './task-answer-bank.mjs';
import { taskArchive } from './task-archive.mjs';
import { documentKey } from './task-boards.mjs';
import { enrichPostings } from './task-postings.mjs';
import { groupQuestions } from './task-questions.mjs';
import { defaultCompanyCap, rankBatch, rankBatches, scoreRoles, selectRoles } from './task-ranking.mjs';

const stages = { discovering: 'boards', ranking: 'batches', applying: 'applications', refilling: 'refills' };
const terminal = task => !Object.hasOwn(stages, task.status);
const pending = unit => unit.status === 'pending' || unit.status === 'running';
const taskLimit = (code, message) => Object.assign(Error(message), { code });
const wallError = () => taskLimit('task_wall_time_limit', 'The task reached its wall time limit.');
const stopped = taskLimit('task_service_stopped', 'The task will resume when the service starts.');

function strings(value) {
  return Array.isArray(value) && value.length <= 16 &&
    value.every(item => typeof item === 'string' && item.trim() && item.length <= 120);
}

function taskInput({ goal, profile, sources, criteria = {}, limit, perCompanyCap = defaultCompanyCap, profileId, answerBank = [] }) {
  validateData(profile, 'dry');
  if (typeof goal !== 'string' || !goal.trim() || goal.length > 500) throw badRequest('Provide a task goal up to 500 characters.');
  if (!Array.isArray(sources) || !sources.length || sources.length > 30 ||
      sources.some(url => typeof url !== 'string' || url.length > 2048 || !readUrl(url))) {
    throw badRequest('Provide 1 to 30 permitted job board URLs.');
  }
  if (!Number.isInteger(perCompanyCap) || perCompanyCap < 1 || perCompanyCap > 40) {
    throw badRequest('Set perCompanyCap between 1 and 40.');
  }
  if (profileId !== undefined && (typeof profileId !== 'string' || !/^[a-zA-Z0-9_:-]{1,100}$/.test(profileId))) {
    throw badRequest('Set profileId to a stable local identifier.');
  }
  const owner = profileKey(profileId, profile.email);
  if (!Array.isArray(answerBank) || answerBank.length > 100 || answerBank.length && !owner) {
    throw badRequest('Provide up to 100 saved answers with a profile ID or email.');
  }
  const seeds = answerBank.map(group => {
    if (!group || typeof group.question !== 'string' || group.question.length > 500 ||
        group.type !== undefined && typeof group.type !== 'string' ||
        group.options !== undefined && (!Array.isArray(group.options) || group.options.length > 100 ||
          group.options.some(option => typeof option !== 'string' || !option.trim() || option.length > 500))) {
      throw badRequest('Provide a saved question, control kind, displayed choices, and answer.');
    }
    const entry = bankEntry(group, answerValue(group, group.value));
    if (!entry) throw badRequest('This question or its choices cannot be saved for reuse.');
    return entry;
  });
  if (!Number.isInteger(limit) || limit < 1 || limit > 40) throw badRequest('Set limit between 1 and 40 applications.');
  if (!criteria || Array.isArray(criteria) || typeof criteria !== 'object' || Object.keys(criteria).some(key =>
    !['titles', 'locations', 'requireLocation', 'excludeTitles'].includes(key)) ||
    [criteria.titles, criteria.locations, criteria.excludeTitles].some(value => value !== undefined && !strings(value)) ||
    (criteria.requireLocation !== undefined && typeof criteria.requireLocation !== 'boolean')) {
    throw badRequest('Use arrays of text for titles, locations and excludeTitles, and a boolean for requireLocation.');
  }
  if (criteria.requireLocation && !criteria.locations?.length) throw badRequest('Provide locations for the required location filter.');
  if (profile.title !== undefined && (typeof profile.title !== 'string' || !profile.title.trim() || profile.title.length > 200)) {
    throw badRequest('Provide profile.title as text up to 200 characters.');
  }
  const boards = [...new Map(sources.map(url => [documentKey(url), readUrl(url).href])).values()]
    .map(url => ({ url, status: 'pending', attempts: [] }));
  return { goal: goal.trim(), profile, profileKey: owner, criteria, boards, limit, perCompanyCap, seeds };
}

const statusTotals = (task, units) => ({
  boards: task.boards.length, boardsDone: task.boards.filter(board => !pending(board)).length,
  boardsRead: task.boards.filter(board => board.status === 'done').length,
  rolesFound: task.roles?.length ?? new Set(task.boards.flatMap(board => (board.roles ?? []).map(role => role.id))).size,
  rolesKept: task.applications?.length ?? 0,
  applicationsDone: units.filter(app => !pending(app)).length,
  atBoundary: units.filter(app => app.result?.commitControl).length,
  refillsDone: task.refills?.filter(unit => !pending(unit)).length ?? 0,
  refills: task.refills?.length ?? 0,
});

function viewTask(task, full) {
  const units = task.applications ?? [];
  const applications = units.map(({ role: { requirements, ...role }, status, attempts, result }) => ({ ...role, status, attempts, ...result,
    refill: task.refills?.find(unit => unit.applicationId === role.id)?.status }));
  const { id, goal, criteria, limit, perCompanyCap, status, error, createdAt, updatedAt, finishedAt, limits, modelCalls, recoveries, passes } = task;
  const result = { id, goal, criteria, limit, perCompanyCap, status, error, createdAt, updatedAt, finishedAt,
    wallMs: (finishedAt ?? Date.now()) - createdAt, limits, modelCalls, recoveries, passes, progress: statusTotals(task, units) };
  return full ? { ...result, boards: task.boards.map(({ roles, ...board }) => ({ ...board, roleCount: roles?.length ?? board.roleCount ?? 0 })),
    roles: (task.roles ?? []).map(({ requirements, ...role }) => role), ranking: task.batches?.map(({ roles, scores, ...batch }) => ({ ...batch, size: roles.length })),
    applications, refills: task.refills ?? [], answersNeeded: groupQuestions(applications) } : result;
}

function resultFor(run) {
  const proof = run.proof ?? [];
  const safety = run.safety;
  const verified = safety?.verified && safety.submits === 0 && safety.commitClicks === 0 &&
    safety.writesReleased === 0 && !safety.blockedFormSubmits;
  const asked = proof.filter(field => field.asked !== undefined);
  const matched = asked.filter(field => field.match).length;
  return {
    runId: run.runId, proofUrl: '/v1/runs/' + run.runId, runStatus: run.status,
    proof: { asked: asked.length, matched, fields: proof.length },
    needs: run.needDetails ?? [], screenshot: run.screenshot?.url, safety,
    ...(verified && run.stop && { commitControl: run.stop, commit: proposalRefusal }),
  };
}

function answerValue(group, value) {
  if (group.kind === 'toggle') {
    if (typeof value !== 'boolean') throw badRequest('Use true or false for ' + group.question);
    return value;
  }
  if (typeof value !== 'string' || !value.trim() || value.length > 2000 ||
      group.options?.length && !group.options.includes(value)) {
    throw badRequest('Provide a valid answer for ' + group.question);
  }
  return value.trim();
}

export function createTasks({ directory, store, service, admit, reserveDocument, ask, concurrency, wallMs = 600000, modelLimit = 96 }) {
  if (!Number.isSafeInteger(wallMs) || wallMs < 1 || !Number.isSafeInteger(modelLimit) || modelLimit < 0) {
    throw Error('Invalid task limits');
  }
  const tasks = new Map(store.tasks().map(task => [task.id, task]));
  const running = new Set();
  const controllers = new Map();
  let waking;
  let closing = false;

  function save(task, entries) {
    task.updatedAt = Date.now();
    store.saveTask(task, entries);
  }

  function finish(task, status, error) {
    if (error) for (const unit of task[stages[task.status]]) {
      if (!pending(unit)) continue;
      unit.status = 'skipped';
      unit.error = error.message;
      const attempt = unit.attempts.at(-1);
      if (attempt?.status === 'running') Object.assign(attempt, { status: 'stopped', error: error.message, finishedAt: Date.now() });
    }
    task.status = status;
    task.finishedAt = Date.now();
    task.error = error && { code: error.code, message: error.message };
    const pass = task.passes.at(-1);
    pass.finishedAt = task.finishedAt;
    pass.wallMs = pass.finishedAt - pass.startedAt;
    pass.status = status;
    save(task);
    controllers.get(task.id)?.abort(error);
    controllers.delete(task.id);
  }

  function advance(task) {
    const units = task[stages[task.status]];
    if (units.some(pending)) return false;
    if (task.status === 'discovering') {
      const roles = new Map(task.boards.flatMap(board => (board.roles ?? []).map(role => [role.id, role])));
      task.roles = scoreRoles([...roles.values()], task.profile, task.criteria).map(role => {
        if (role.eligible) return role;
        const { requirements, ...summary } = role;
        return summary;
      });
      for (const board of task.boards) {
        board.roleCount = board.roles?.length ?? 0;
        delete board.roles;
      }
      task.batches = rankBatches(task.roles).map(roles => ({ roles: roles.map(role => role.id), status: 'pending', attempts: [] }));
      task.status = 'ranking';
    } else if (task.status === 'ranking') {
      task.roles = selectRoles(task.roles, task.batches, task.limit, task.perCompanyCap)
        .map(({ requirements, ...role }) => role);
      task.applications = task.roles.filter(role => role.kept).sort((a, b) => a.rank - b.rank)
        .map(role => ({ role, status: 'pending', attempts: [] }));
      task.status = 'applying';
    } else {
      finish(task, 'complete');
      return true;
    }
    save(task);
    return true;
  }

  function signalFor(task) {
    if (!controllers.has(task.id)) controllers.set(task.id, new AbortController());
    return controllers.get(task.id).signal;
  }

  function modelFor(task, signal) {
    if (!ask) return;
    return async (prompt, schema) => {
      signal.throwIfAborted();
      if (task.modelCalls >= task.limits.modelCalls) {
        const error = taskLimit('task_model_limit', 'The task reached its model call limit.');
        finish(task, 'limited', error);
        throw error;
      }
      task.modelCalls++;
      save(task);
      let listener;
      try {
        return await Promise.race([ask(prompt, schema, signal), new Promise((_, reject) => {
          listener = addAbortListener(signal, () => reject(signal.reason));
        })]);
      } finally { listener?.[Symbol.dispose](); }
    };
  }

  function pageOptions(task, signal, replayOnly) {
    return {
      archive: taskArchive(directory, task.id, replayOnly), signal,
      async admit(url, resource) {
        signal.throwIfAborted();
        await admit?.(url, resource);
        signal.throwIfAborted();
        if (resource) return;
        const key = documentKey(url);
        if (store.taskDocumentReserved(task.id, key)) throw taskLimit('task_document_limit', 'The task already reserved ' + key);
        const reservation = await reserveDocument?.(url, task.id);
        signal.throwIfAborted();
        if (!store.reserveTaskDocument(task.id, key, url)) throw taskLimit('task_document_limit', 'The task already reserved ' + key);
        return reservation;
      },
    };
  }

  async function execute(task, phase, unit, attempt, signal) {
    const model = modelFor(task, signal);
    if (phase === 'ranking') {
      const byId = new Map(task.roles.map(role => [role.id, role]));
      const criteria = { ...task.criteria, titles: task.criteria.titles?.length ? task.criteria.titles :
        [task.profile.title ?? 'software engineer'] };
      return { scores: await rankBatch(unit.roles.map(id => byId.get(id)), criteria, model, task.profile) };
    }
    const request = { method: 'POST', path: '/v1/tasks/' + task.id };
    const page = pageOptions(task, signal, phase === 'refilling');
    if (phase === 'discovering') {
      const board = await service.discoverTaskBoard(unit.url, request, page);
      if (board.error) return board;
      return { ...board, ...await enrichPostings(unit.url, board.roles, page) };
    }
    const application = phase === 'applying' ? unit : task.applications.find(app => app.role.id === unit.applicationId);
    const { id, url } = application.role;
    const prior = store.get(attempt.runId);
    const previouslySaved = prior?.proof && (prior.status !== 'error' || prior.error);
    const answers = new Map();
    for (const { occurrences, value } of Object.values(task.answers).sort((a, b) => (a.updatedAt ?? 0) - (b.updatedAt ?? 0))) {
      for (const row of occurrences) if (row.applicationId === id) {
        answers.set(JSON.stringify([row.step, row.identity]), { ...row, value });
      }
    }
    const run = previouslySaved ? prior : await service.perform({ url, goal: 'Fill the job application', data: task.profile,
      stopAt: 'submit' }, request, { ...page, id: task.id, runId: attempt.runId, questionVersion: task.questionVersion, answerBank: task.answerBank, role: application.role,
      ask: phase === 'refilling' ? undefined : model, answers: [...answers.values()] });
    const result = resultFor(run);
    if (!result.commitControl || run.error) return { error: run.error ?? run.gate ?? 'Submit control was unavailable', result };
    return { result };
  }

  function launch(task, unit) {
    const phase = task.status;
    const signal = signalFor(task);
    const attempt = unit.attempts.at(-1)?.status === 'running' ? unit.attempts.at(-1) :
      { status: 'running', startedAt: Date.now(), runId: phase === 'applying' || phase === 'refilling' ? randomUUID() : undefined };
    if (unit.attempts.at(-1) !== attempt) unit.attempts.push(attempt);
    unit.status = 'running';
    save(task);
    const runningUnit = (async () => {
      try {
        const output = await execute(task, phase, unit, attempt, signal);
        if (closing || signal.aborted) return;
        attempt.finishedAt = Date.now();
        attempt.status = output.error ? 'failed' : 'done';
        delete unit.error;
        Object.assign(unit, output);
        if (output.error) {
          attempt.error = output.error;
          attempt.safety = output.safety ?? output.result?.safety;
        }
        unit.status = output.error && unit.attempts.length < 2 ? 'pending' : attempt.status;
        if (phase === 'refilling' && output.result?.commitControl) {
          const application = task.applications.find(app => app.role.id === unit.applicationId);
          application.result = output.result;
        }
      } catch (error) {
        if (closing || signal.aborted) return;
        if (error.code === 'pool_limit') {
          unit.attempts.pop();
          unit.waitUntil = Date.now() + 250;
          unit.status = 'pending';
        } else {
          Object.assign(attempt, { status: 'failed', error: error.message, finishedAt: Date.now() });
          unit.error = error.message;
          unit.status = unit.attempts.length < 2 ? 'pending' : 'failed';
        }
      }
      if (!closing && !signal.aborted) save(task);
    })();
    running.add(runningUnit);
    runningUnit.finally(() => { running.delete(runningUnit); schedule(); }).catch(() => {});
  }

  function pump() {
    waking = undefined;
    if (closing) return;
    let wakeAt = Infinity;
    const now = Date.now();
    for (const task of tasks.values()) {
      if (terminal(task)) continue;
      const deadline = task.passes.at(-1).startedAt + task.limits.wallMs;
      if (deadline <= now) {
        finish(task, 'limited', wallError());
        continue;
      }
      while (!terminal(task) && advance(task)) {}
      if (terminal(task)) continue;
      wakeAt = Math.min(wakeAt, deadline);
      for (const unit of task[stages[task.status]]) {
        if (unit.status !== 'pending') continue;
        if (unit.waitUntil > now) { wakeAt = Math.min(wakeAt, unit.waitUntil); continue; }
        if (running.size >= concurrency) break;
        launch(task, unit);
      }
    }
    if (Number.isFinite(wakeAt)) schedule(Math.max(1, wakeAt - Date.now()));
  }

  function schedule(ms = 0) {
    if (closing) return;
    clearTimeout(waking);
    waking = setTimeout(pump, ms);
    waking.unref();
  }

  function get(id) {
    const task = tasks.get(id);
    if (!task) throw notFound('Task');
    return task;
  }

  for (const task of tasks.values()) {
    if (terminal(task)) continue;
    for (const unit of task[stages[task.status]]) if (unit.status === 'running') unit.status = 'pending';
    task.recoveries++;
    save(task);
  }
  schedule();

  return {
    create(input) {
      const createdAt = Date.now();
      const { seeds, ...fields } = taskInput(input);
      const answerBank = [...new Map([...store.profileAnswers(fields.profileKey), ...seeds])];
      const task = { ...fields, answerBank, id: randomUUID(), createdAt, status: 'discovering',
        answers: {}, questionVersion: 2, limits: { wallMs, modelCalls: modelLimit }, modelCalls: 0, recoveries: 0,
        passes: [{ kind: 'initial', startedAt: createdAt }] };
      save(task, seeds);
      tasks.set(task.id, task);
      schedule();
      return viewTask(task, false);
    },
    list: () => [...tasks.values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, 50).map(task => viewTask(task, false)),
    get: id => viewTask(get(id), true),
    answer(id, { answers }) {
      const task = get(id);
      if (task.status !== 'complete') throw new HttpError(409, 'task_busy', 'Answers can be saved after the current pass ends.');
      if (!answers || typeof answers !== 'object' || Array.isArray(answers) || !Object.keys(answers).length ||
          Object.keys(answers).length > 100) throw badRequest('Provide 1 to 100 answers keyed by question ID.');
      const groups = new Map(viewTask(task, true).answersNeeded.map(group => [group.id, group]));
      const updates = Object.entries(answers).map(([id, value]) => {
        const previous = Object.hasOwn(task.answers, id) ? task.answers[id] : undefined;
        const group = groups.get(id) ?? previous;
        if (!group) throw badRequest('Unknown question ID ' + id);
        const occurrences = new Map([...(previous?.occurrences ?? []), ...group.occurrences].map(row =>
          [JSON.stringify([row.applicationId, row.step, row.identity]), row]));
        return [id, { ...group, occurrences: [...occurrences.values()], value: answerValue(group, value), updatedAt: Date.now() }];
      });
      const affected = new Set();
      const entries = [];
      for (const [id, update] of updates) {
        if (task.answers[id]?.value === update.value && task.answers[id].occurrences.length === update.occurrences.length) continue;
        const entry = bankEntry(update, update.value);
        if (entry) entries.push(entry);
        task.answers[id] = update;
        for (const occurrence of update.occurrences) affected.add(occurrence.applicationId);
      }
      if (affected.size) {
        task.refills = [...affected].map(applicationId => ({ applicationId, status: 'pending', attempts: [] }));
        task.status = 'refilling';
        delete task.finishedAt;
        task.passes.push({ kind: 'answers', startedAt: Date.now(), applications: affected.size });
        task.answerBank = [...new Map([...(task.answerBank ?? []), ...entries])];
        save(task, entries);
        schedule();
      }
      return viewTask(task, false);
    },
    async close() {
      closing = true;
      clearTimeout(waking);
      for (const controller of controllers.values()) controller.abort(stopped);
      await Promise.allSettled([...running]);
    },
  };
}
