import { createHash, randomBytes } from 'node:crypto';
import { clock, measured } from '../src/timing.mjs';
import { locator } from '../src/locators.mjs';
import { allowNonLoopbackCommits, approvalTtlMs, proposalHoldMs } from './config.mjs';
import { badRequest, HttpError } from './errors.mjs';

export const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const screenshotUrl = (id, sequence) => `/v1/runs/${id}/screenshots/${sequence}`;

export function describeControl(control) {
  const stable = locator(control);
  return { label: control.label, role: control.node.attrs.role || (control.kind === 'link' ? 'link' : 'button'),
    locator: stable, structuralKey: hash(stable.position) };
}

export function pageValues(controls) {
  return controls.filter(control => !control.commit && !control.popup && ['text', 'dropdown', 'toggle', 'choice', 'file'].includes(control.kind))
    .map(({ id, kind, label, value }) => ({ id, kind, label, onPage: value }));
}

export function commitProposal(runId, url, fingerprint, control, proof, sequence) {
  return { id: runId, runId, url, fingerprint, control, proofHash: hash(proof), screenshot: screenshotUrl(runId, sequence) };
}

const messages = {
  proposal_expired: 'The fixture session expired. Start a new dry run.',
  approval_exists: 'This proposal already has an approval. Start a new dry run.',
  invalid_approval: 'The approval token is unknown.',
  approval_used: 'The approval token has already been used.',
  approval_expired: 'The approval token expired. Start a new dry run.',
  commit_loopback_only: 'Commits are limited to the 127.0.0.1 fixture server for this service.',
  field_changed: 'A field value changed after the dry run.',
  control_moved: 'The approved commit control moved or changed.',
  page_changed: 'The page changed after the dry run.',
  commit_blocked: 'The browser fence did not capture one approved submission.',
  commit_unconfirmed: 'The fixture did not confirm the write. The token cannot be used again.',
};
const denied = (code, status = 409) => new HttpError(status, code, messages[code]);

export function approvals({ store, engine, fixtureRegistry, ttl = approvalTtlMs }) {
  if (!Number.isSafeInteger(ttl) || ttl < 1 || ttl > proposalHoldMs) throw Error('Invalid approval lifetime.');
  const held = new Map();
  const releases = new Set();
  function take(id) {
    const live = held.get(id);
    if (live) {
      clearTimeout(live.timer);
      held.delete(id);
    }
    return live;
  }
  function close(live) {
    const release = engine.close(live.session);
    releases.add(release);
    release.finally(() => releases.delete(release)).catch(() => {});
    return release;
  }

  const fixtureFor = proposal => fixtureRegistry()?.page(proposal?.url);
  return {
    hold(proposal, session, expected, proof) {
      const live = { session, expected, proof, until: Date.now() + proposalHoldMs };
      live.timer = setTimeout(() => { if (take(proposal.id)) void close(live).catch(() => {}); }, proposalHoldMs).unref();
      held.set(proposal.id, live);
      return () => {
        if (take(proposal.id)) return close(live);
      };
    },
    approve(id) {
      if (typeof id !== 'string' || !id) throw badRequest('Provide a proposalId.');
      const proposal = store.get(id)?.proposal;
      if (!proposal) throw new HttpError(404, 'proposal_not_found', 'The commit proposal was not found.');
      const now = Date.now();
      const live = held.get(id);
      if (fixtureFor(proposal) && (!live || live.until <= now)) throw denied('proposal_expired', 410);
      const expires = Math.min(now + ttl, live?.until ?? Infinity);
      const token = randomBytes(32).toString('base64url');
      const info = { proposalId: id, issuedAt: new Date(now).toISOString(), expiresAt: new Date(expires).toISOString(), ttlMs: expires - now };
      if (!store.issueApproval(id, hash(token), now, expires, { phase: 'approval', approval: info, actions: [] })) {
        throw denied('approval_exists');
      }
      return { ...info, token };
    },
    async commit(token) {
      if (typeof token !== 'string' || !/^[\w-]{43}$/.test(token)) throw badRequest('Provide an approval token.');
      const tokenHash = hash(token);
      const approval = store.approval(tokenHash);
      if (!approval) throw denied('invalid_approval', 404);
      const id = approval.proposal_id;
      const now = Date.now();
      const trace = { proposalId: id, at: new Date(now).toISOString(), approvalAgeMs: now - approval.issued_at };
      let sequence;
      const record = () => {
        const entry = { phase: 'commit', commit: trace, actions: [] };
        if (sequence) store.step(id, sequence, entry);
        else sequence = store.appendStep(id, entry);
      };
      let live;
      try {
        if (approval.used_at !== null) throw denied('approval_used');
        if (approval.expires_at <= now) {
          live = take(id);
          throw denied('approval_expired', 410);
        }
        if (!store.useApproval(tokenHash, now)) throw denied('approval_used');
        trace.status = 'checking';
        record();
        const proposal = store.get(id)?.proposal;
        const fixtures = fixtureRegistry();
        const fixture = fixtureFor(proposal);
        if (!fixture) {
          if (!allowNonLoopbackCommits) throw denied('commit_loopback_only', 403);
          throw denied('commit_blocked');
        }
        live = take(id);
        if (!live) throw denied('proposal_expired', 410);
        const { expected, session, proof } = live;
        if (proposal.fingerprint !== hash(expected.markup) || proposal.proofHash !== hash(proof) ||
            hash(proposal.control) !== hash(expected.control)) throw denied('page_changed');
        const click = await measured(() => session.target.fixtureAction({
          op: 'commit', url: proposal.url, endpoint: fixture.endpoint, expected, expiresAt: approval.expires_at,
        }));
        trace.reproof = click.timing;
        const audit = await measured(async () => {
          await close(live);
          return engine.audit(session);
        });
        live = undefined;
        trace.audit = audit.timing;
        trace.browser = audit.value ?? { verified: false, error: audit.error };
        const { payload, error } = click.value ?? {};
        if (error && Object.hasOwn(messages, error)) throw denied(error, error === 'approval_expired' ? 410 : 409);
        if (!payload || !trace.browser.verified || trace.browser.approvedClicks !== 1 || trace.browser.approvedSubmits !== 1 ||
            trace.browser.writesReleased || hash(payload) !== hash(expected.fields.map(([name, , , value]) => [name, value]))) {
          throw denied('commit_blocked');
        }
        if (Date.now() >= approval.expires_at) throw denied('approval_expired', 410);
        trace.network = { method: 'POST', url: new URL(fixture.endpoint, fixture.url).href, outcome: 'attempted', payloadHash: hash(payload) };
        record();
        const network = await measured(() => fixtures.release(fixture, payload));
        trace.network = { ...trace.network, ...network.value, timing: network.timing,
          outcome: network.value?.status === 204 ? 'confirmed' : 'unconfirmed' };
        if (trace.network.outcome !== 'confirmed') throw denied('commit_unconfirmed', 502);
        trace.status = 'committed';
        return { runId: id, ...trace };
      } catch (error) {
        trace.status = 'refused';
        trace.error = error.code ?? 'commit_blocked';
        if (error instanceof HttpError) throw error;
        throw denied(trace.error);
      } finally {
        if (live) await close(live).catch(() => {});
        record();
      }
    },
    async close() {
      for (const id of held.keys()) close(take(id)).catch(() => {});
      await Promise.allSettled(releases);
    },
  };
}
