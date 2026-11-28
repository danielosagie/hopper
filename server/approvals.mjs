import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { clock, measured } from '../src/timing.mjs';
import { approvalTtlMs, proposalHoldMs } from './config.mjs';
import { badRequest, HttpError } from './errors.mjs';
import { postingEndpoint } from './posting-browser.mjs';

export const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const screenshotUrl = (id, sequence) => `/v1/runs/${id}/screenshots/${sequence}`;

export function commitProposal(runId, expected, rows, sequence) {
  const { url, markup, control, fields, endpoint, method, standard } = expected;
  const proof = { rows, values: fields, ...(expected.files?.length && { files: expected.files }) };
  return { id: runId, runId, url, fingerprint: hash(markup), control, proofHash: hash(proof), proof,
    document: { markup, endpoint, method, standard }, screenshot: screenshotUrl(runId, sequence) };
}

const messages = {
  proposal_limit: 'The browser pool has no free approval slot.',
  proposal_expired: 'The proposal expired. Start a new dry run.',
  approval_exists: 'This proposal already has an approval. Start a new dry run.',
  invalid_approval: 'The approval token is unknown.',
  approval_used: 'The approval token has already been used.',
  approval_expired: 'The approval token expired. Start a new dry run.',
  commit_loopback_only: 'Commits are limited to the 127.0.0.1 fixture server for this service.',
  field_changed: 'A field value changed after the dry run.',
  control_moved: 'The approved commit control moved or changed.',
  page_changed: 'The page changed after the dry run.',
  commit_blocked: 'The browser fence did not capture one approved submission.',
  commit_body_mismatch: 'The submit request differed from the approved form data.',
  commit_unconfirmed: 'No submission confirmation was recorded. Check the site for an existing application.',
  captcha_interactive: 'Finish the verification on the posting site.',
  commit_endpoint_not_allowlisted: 'The external submit endpoint is outside the allowlist.',
  commit_form_unsupported: 'This form cannot be submitted through Hopper.',
  commit_proof_incomplete: 'The dry run did not prove all the supplied fields.',
  commit_adapter_unsupported: 'Use the local Playwright adapter to create an approval proposal.',
  proposal_not_dry: 'The proposal did not come from a dry run.',
};
const denied = (code, status = 409) => new HttpError(status, code, messages[code]);
export const commitIssue = code => ({ code, message: messages[code] });
export const proposalRefusal = { code: 'commit_loopback_only', message: messages.commit_loopback_only };

export function approvals({ store, engine, fixtureRegistry, allowPosting, writeImage, limit = 0, ttl = approvalTtlMs, holdMs = proposalHoldMs }) {
  if (!Number.isSafeInteger(holdMs) || holdMs < 1 || holdMs > proposalHoldMs ||
      !Number.isSafeInteger(ttl) || ttl < 1 || ttl > holdMs) throw Error('Invalid approval lifetime.');
  const held = new Map();
  const releases = new Set();
  let reserved = 0;

  function take(id) {
    const live = held.get(id);
    if (live) {
      clearTimeout(live.timer);
      held.delete(id);
    }
    return live;
  }
  function close(live) {
    const release = engine.close(live.session).finally(live.releaseSlot);
    releases.add(release);
    release.finally(() => releases.delete(release)).catch(() => {});
    return release;
  }
  function expireAt(id, live, deadline) {
    clearTimeout(live.timer);
    live.timer = setTimeout(() => {
      if (performance.now() < deadline) return expireAt(id, live, deadline);
      if (take(id)) void close(live).catch(() => {});
    }, Math.ceil(deadline - performance.now())).unref();
  }
  async function checkPosting(proposal) {
    if (proposal.mode !== 'dry') throw denied('proposal_not_dry', 403);
    const posting = await allowPosting?.(proposal.url);
    if (!posting) throw denied('commit_loopback_only', 403);
    if (!postingEndpoint(posting, proposal.document?.endpoint)) throw denied('commit_endpoint_not_allowlisted', 403);
  }

  async function proposalFor(id) {
    if (typeof id !== 'string' || !id) throw badRequest('Provide a proposalId.');
    const { proposal, proposalRefusal: refusal } = store.get(id) ?? {};
    if (refusal) throw new HttpError(403, refusal.code, refusal.message);
    if (proposal && !fixtureRegistry()?.page(proposal.url)) await checkPosting(proposal);
    if (!proposal) throw new HttpError(404, 'proposal_not_found', 'The commit proposal was not found.');
    return proposal;
  }

  return {
    reserve() {
      if (reserved >= limit) throw denied('proposal_limit', 429);
      reserved++;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        reserved--;
      };
    },
    hold(proposal, session, browserClock, releaseSlot, posting = false) {
      const live = { session, browserClock, releaseSlot, posting, digest: hash(proposal), until: performance.now() + holdMs };
      held.set(proposal.id, live);
      expireAt(proposal.id, live, live.until);
      return () => {
        if (take(proposal.id)) return close(live);
      };
    },
    async approve(id) {
      const live = held.get(id);
      try {
        const proposal = await proposalFor(id);
        const now = performance.now();
        if (!live || held.get(id) !== live || live.until <= now) throw denied('proposal_expired', 410);
        if (live.approval) throw denied('approval_exists');
        if (hash(proposal) !== live.digest) throw denied('page_changed');
        const expires = Math.min(now + ttl, live.until);
        const token = randomBytes(32).toString('base64url');
        const issuedAt = new Date();
        const ttlMs = Math.floor(expires - now);
        const info = { proposalId: id, approvalId: randomUUID(), issuedAt: issuedAt.toISOString(),
          expiresAt: new Date(+issuedAt + ttlMs).toISOString(), ttlMs };
        if (!store.issueApproval(id, hash(token), +issuedAt, +issuedAt + ttlMs,
          { phase: 'approval', approval: info, actions: [] })) throw denied('approval_exists');
        live.approval = { id: info.approvalId, start: now, expires };
        expireAt(id, live, expires);
        return { ...info, token };
      } catch (error) {
        if (live && error.code !== 'approval_exists' && take(id)) await close(live).catch(() => {});
        throw error;
      }
    },
    async reject(id) {
      const live = take(id);
      try {
        await proposalFor(id);
        if (!live || performance.now() >= (live.approval?.expires ?? live.until)) throw denied('proposal_expired', 410);
        store.appendStep(id, { phase: 'approval', approval: { status: 'rejected', issuedAt: new Date().toISOString() }, actions: [] });
      } finally {
        if (live) await close(live);
      }
    },
    async commit(token) {
      if (typeof token !== 'string' || !/^[\w-]{43}$/.test(token)) throw badRequest('Provide an approval token.');
      const tokenHash = hash(token);
      const approval = store.approval(tokenHash);
      if (!approval) throw denied('invalid_approval', 404);
      const id = approval.proposal_id;
      const trace = { proposalId: id, at: new Date().toISOString() };
      const elapsed = clock();
      let image;
      let sequence;
      const record = () => {
        const entry = { phase: 'commit', commit: trace, actions: [], ...image };
        if (sequence && trace.postingUrl) store.postingCommit(id, sequence, entry);
        else if (sequence) store.step(id, sequence, entry);
        else sequence = store.appendStep(id, entry);
      };
      let live;
      try {
        if (approval.used_at !== null) throw denied('approval_used');
        live = take(id);
        const current = live?.approval;
        const now = performance.now();
        if (!current || now >= current.expires) throw denied('approval_expired', 410);
        if (!store.useApproval(tokenHash)) throw denied('approval_used');
        trace.approvalId = current.id;
        trace.approvalAgeMs = now - current.start;
        trace.status = 'checking';
        record();
        const proposal = store.get(id)?.proposal;
        const fixtures = fixtureRegistry();
        const fixture = fixtures?.page(proposal?.url);
        const { session, browserClock } = live;
        if (typeof proposal?.document?.markup !== 'string' || !proposal.proof ||
            proposal.fingerprint !== hash(proposal.document.markup) || proposal.proofHash !== hash(proposal.proof) ||
            hash(proposal) !== live.digest) throw denied('page_changed');
        trace.proofHash = proposal.proofHash;
        const expected = { ...proposal.document, url: proposal.url, control: proposal.control, fields: proposal.proof.values };
        // The local receipt is after the browser sample, so transit time shortens the in-page deadline.
        const deadline = browserClock.remote + (current.expires - browserClock.local);
        if (performance.now() >= current.expires) throw denied('approval_expired', 410);
        if (!fixture) {
          if (!live.posting) throw denied('proposal_not_dry', 403);
          await checkPosting(proposal);
          if (!session.target.commitPosting) throw denied('commit_adapter_unsupported', 403);
          trace.postingUrl = proposal.url;
          trace.requests = [];
          record();
          const submitted = await measured(() => session.target.commitPosting(expected, deadline, current.expires, row => {
            trace.requests.push(row);
            record();
          }, async () => {
            image = await writeImage(id, sequence, await measured(() => engine.capture(session, { fullPage: true })));
            return image.screenshot;
          }));
          trace.submit = submitted.timing;
          trace.receipt = submitted.value?.receipt;
          trace.clicked = submitted.value?.clicked ?? false;
          if (!trace.receipt) {
            const code = submitted.value?.error ?? (trace.requests.length ? 'commit_unconfirmed' : 'commit_blocked');
            throw denied(code, code === 'approval_expired' ? 410 : code === 'commit_unconfirmed' ? 502 : 409);
          }
          trace.status = 'submitted';
          trace.total = elapsed();
          return { runId: id, ...trace };
        }
        const click = await measured(() => session.target.fixtureAction({
          op: 'commit', url: proposal.url, endpoint: fixture.endpoint, expected, deadline,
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
        if (performance.now() >= current.expires) throw denied('approval_expired', 410);
        trace.network = { method: 'POST', url: new URL(fixture.endpoint, fixture.url).href, outcome: 'attempted', payloadHash: hash(payload) };
        record();
        const network = await measured(() => fixtures.release(fixture, payload));
        trace.network = { ...trace.network, ...network.value, timing: network.timing,
          outcome: network.value?.status === 204 ? 'confirmed' : 'unconfirmed' };
        if (trace.network.outcome !== 'confirmed') throw denied('commit_unconfirmed', 502);
        trace.status = 'committed';
        return { runId: id, ...trace };
      } catch (error) {
        trace.status = !trace.postingUrl ? 'refused' :
          trace.requests?.length || trace.clicked || error.code === 'captcha_interactive' ? 'finish_manually' : 'refused';
        trace.error = error.code ?? 'commit_blocked';
        if (error instanceof HttpError) throw error;
        throw denied(trace.error);
      } finally {
        if (live) await close(live).catch(() => {});
        if (trace.postingUrl) trace.total ??= elapsed();
        record();
      }
    },
    async close() {
      for (const id of held.keys()) close(take(id)).catch(() => {});
      await Promise.allSettled(releases);
    },
  };
}
