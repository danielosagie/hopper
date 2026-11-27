import { verifiedSections } from '../src/plan-state.mjs';

export function planStore(db, { get, all, run, atomic }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS plan_versions (
      scope TEXT NOT NULL, revision INTEGER NOT NULL, host TEXT NOT NULL, fingerprint TEXT NOT NULL,
      payload TEXT NOT NULL, PRIMARY KEY (scope, revision)
    );
    CREATE INDEX IF NOT EXISTS plan_versions_by_site ON plan_versions (host, fingerprint, scope);
    CREATE TABLE IF NOT EXISTS binding_checks (
      id TEXT PRIMARY KEY, scope TEXT NOT NULL, payload TEXT NOT NULL
    );
  `);
  // Older queued prompts included applicant values. Drop them before any queue can replay them.
  if (get("SELECT 1 FROM binding_checks WHERE json_extract(payload, '$.promptVersion') IS NOT 2 LIMIT 1")) {
    db.exec(`PRAGMA secure_delete = ON;
      DELETE FROM binding_checks WHERE json_extract(payload, '$.promptVersion') IS NOT 2;
      PRAGMA wal_checkpoint(TRUNCATE);`);
  }
  const unpack = row => row && JSON.parse(row.payload);
  const latest = scope => unpack(get('SELECT payload FROM plan_versions WHERE scope = ? ORDER BY revision DESC LIMIT 1', scope));

  function write(plan) {
    run('INSERT INTO plan_versions VALUES (?, ?, ?, ?, ?)', plan.scope, plan.revision, plan.host, plan.fingerprint, JSON.stringify(plan));
  }

  function commitPlan({ scope, host, fingerprint, previous, sections, repairs = [], job, runId, at }) {
    atomic(() => {
      const current = latest(scope);
      let editedCount = 0;
      if (current && (previous?.fingerprint === current.fingerprint || previous?.revision === current.revision)) {
        const edited = sections.filter(section => {
          const old = previous?.sections.find(part => part.name === section.name);
          return old?.id !== section.id && current.sections.find(part => part.name === section.name)?.id === old?.id;
        });
        editedCount = edited.length;
        const replaced = new Map(edited.map(part => [part.name, part]));
        sections = current.sections.map(part => replaced.get(part.name) ?? part)
          .concat(edited.filter(part => !current.sections.some(old => old.name === part.name)));
        repairs = repairs.filter(repair => replaced.has(repair.section));
      } else if (current) {
        return;
      }
      if (!current || repairs.length || editedCount || fingerprint !== current.fingerprint) {
        const changed = repairs.some(repair => repair.status === 'repaired');
        const kind = !current ? 'compiled' : changed ? 'repaired' : repairs.length ? 'broken' : 'observed';
        write({ scope, host, fingerprint, revision: (current?.revision ?? 0) + 1,
          version: (current?.version ?? 0) + Number(!current || changed || kind === 'observed'),
          sections, kind, repairs, runId, at });
      }
      if (job?.promptVersion !== 2) return;
      const active = latest(scope);
      const pending = new Set(all('SELECT payload FROM binding_checks WHERE scope = ?', scope).flatMap(row =>
        unpack(row).targets.map(target => target.section + ':' + target.index)));
      const targets = job.targets.filter(target => !pending.has(target.section + ':' + target.index) &&
        active.sections.some(part => part.id === target.section && part.status === 'ready' && part.fields[target.index]?.state === 'fast'));
      if (targets.length) run('INSERT INTO binding_checks VALUES (?, ?, ?)', runId, scope, JSON.stringify({ ...job, targets }));
    });
  }

  function verificationJob(id) {
    const row = get('SELECT scope, payload FROM binding_checks WHERE id = ?', id);
    if (!row) return;
    const job = unpack(row);
    const plan = latest(row.scope);
    if (job.targets.some(target => plan?.sections.some(part =>
      part.id === target.section && part.status === 'ready' && part.fields[target.index]?.state === 'fast'))) return job;
    run('DELETE FROM binding_checks WHERE id = ?', id);
  }

  function finishVerification(id, result) {
    atomic(() => {
      const row = get('SELECT scope, payload FROM binding_checks WHERE id = ?', id);
      if (!row) return;
      const plan = latest(row.scope);
      const at = new Date().toISOString();
      const checked = result.value?.bindings && plan ? verifiedSections(plan.sections, unpack(row), result.value, at) : null;
      if (checked?.changes.length || result.error && plan) {
        const changes = checked?.changes ?? [];
        const correction = changes.some(change => change.state === 'corrected');
        write({ ...plan, revision: plan.revision + 1, version: plan.version + Number(correction), kind: 'verification',
          repairs: [], runId: id, at, sections: checked?.sections ?? plan.sections, changes,
          check: { model: result.value?.model, retried: result.value?.retried, timing: result.timing, error: result.error, corrected: correction } });
      }
      run('DELETE FROM binding_checks WHERE id = ?', id);
    });
  }

  function health(host, fingerprint) {
    const rows = all(`SELECT payload FROM plan_versions WHERE host = ? AND scope IN
      (SELECT DISTINCT scope FROM plan_versions WHERE host = ? AND (? IS NULL OR fingerprint = ?))
      ORDER BY scope, revision DESC`, host, host, fingerprint ?? null, fingerprint ?? null).map(unpack);
    const groups = [...Map.groupBy(rows, row => row.scope).values()];
    const activePlans = groups.map(versions => versions.find(row => !fingerprint || row.fingerprint === fingerprint));
    const bindings = activePlans.flatMap(active =>
      active.sections.flatMap(section =>
        section.status === 'broken' ? [] : section.fields.filter(field => field.state).map(field => ({
          section: section.name, question: field.question, state: field.state, answer: field.answer, since: field.since,
          source: field.source, verification: field.verification, fingerprint: active.fingerprint,
        }))));
    const states = { fast: 0, verified: 0, corrected: 0 };
    for (const field of bindings) states[field.state]++;
    const oldestUnverified = bindings.filter(field => field.state === 'fast')
      .sort((a, b) => a.since.localeCompare(b.since))[0] ?? null;
    return { states, oldestUnverified, bindings,
      sectionHealth: activePlans.flatMap(plan => plan.sections.map(section => ({ fingerprint: plan.fingerprint, section: section.name,
        status: section.status, failure: section.failure?.failed }))),
      planVersions: rows.filter(row => ['compiled', 'repaired', 'observed'].includes(row.kind) || row.check?.corrected)
        .map(({ scope, revision, sections, ...row }) => ({ ...row, sections: sections.map(({ name, hash }) => ({ name, hash })) }))
        .sort((a, b) => b.at.localeCompare(a.at)),
      repairs: rows.flatMap(row => row.repairs.map(repair => ({ ...repair, fingerprint: row.fingerprint, runId: row.runId, at: row.at })))
        .sort((a, b) => b.at.localeCompare(a.at)),
    };
  }

  return { latestPlan: latest, commitPlan, verificationJob, finishVerification, planHealth: health,
    pendingVerification: () => all('SELECT id FROM binding_checks ORDER BY rowid').map(row => row.id) };
}
