import { DatabaseSync } from 'node:sqlite';
import { chmodSync, closeSync, mkdirSync, openSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { planStore } from './plan-store.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const parse = value => JSON.parse(value);
const pack = value => JSON.stringify(value);
const read = path => parse(readFileSync(join(root, path), 'utf8'));

function optional(operation) {
  try { return operation(); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

function percentile(values, p) {
  const index = (values.length - 1) * p;
  const fraction = index - Math.floor(index);
  return values.length ? +(values[Math.floor(index)] * (1 - fraction) + values[Math.ceil(index)] * fraction).toFixed(2) : null;
}

function health(runs) {
  const fills = runs.filter(run => run.kind === 'fill' && run.status !== 'running').slice(0, 50);
  const timed = fills.map(run => run.totalMs).filter(Number.isFinite).sort((a, b) => a - b);
  return {
    runCount: fills.length,
    passRate: fills.length ? fills.filter(run => run.status === 'passed').length / fills.length : null,
    medianMs: percentile(timed, 0.5),
    p90Ms: percentile(timed, 0.9),
    lastFailure: fills.find(run => run.failure)?.failure ?? null,
  };
}

export function openStore(directory, { migrate = true, recover = true } = {}) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const filename = join(directory, 'runs.sqlite');
  closeSync(openSync(filename, 'a', 0o600));
  chmodSync(filename, 0o600);
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS trace_queue (sequence INTEGER PRIMARY KEY, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY, createdAt INTEGER NOT NULL, payload TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS profile_answers (
      profile TEXT NOT NULL, question TEXT NOT NULL, payload TEXT NOT NULL,
      PRIMARY KEY (profile, question)
    );
    CREATE TABLE IF NOT EXISTS task_documents (
      task_id TEXT NOT NULL REFERENCES tasks(id), document TEXT NOT NULL, url TEXT NOT NULL,
      PRIMARY KEY (task_id, document)
    );
    CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY, host TEXT NOT NULL, fingerprint TEXT, kind TEXT NOT NULL, status TEXT NOT NULL,
      startedAt TEXT NOT NULL, totalMs REAL, metadata TEXT NOT NULL, trace TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS runs_by_site ON runs (host, fingerprint, startedAt DESC);
    CREATE INDEX IF NOT EXISTS runs_by_date ON runs (startedAt DESC);
    CREATE TABLE IF NOT EXISTS commit_approvals (
      proposal_id TEXT PRIMARY KEY REFERENCES runs(id), token_hash TEXT UNIQUE NOT NULL,
      issued_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS steps (
      run_id TEXT NOT NULL REFERENCES runs(id), sequence INTEGER NOT NULL, phase TEXT NOT NULL,
      screenshot TEXT, payload TEXT NOT NULL, PRIMARY KEY (run_id, sequence)
    );
    CREATE TABLE IF NOT EXISTS plans (hash TEXT PRIMARY KEY, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS section_bindings (hash TEXT PRIMARY KEY, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS recipes (family TEXT PRIMARY KEY, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS plan_sites (host TEXT, hash TEXT REFERENCES plans(hash), PRIMARY KEY (host, hash));
    CREATE TABLE IF NOT EXISTS recipe_sites (host TEXT, family TEXT REFERENCES recipes(family), PRIMARY KEY (host, family));
    CREATE TABLE IF NOT EXISTS navigation_edges (
      family TEXT NOT NULL, goal TEXT NOT NULL, origin TEXT NOT NULL, locator TEXT NOT NULL,
      destination TEXT NOT NULL, payload TEXT NOT NULL, observations INTEGER NOT NULL,
      PRIMARY KEY (family, goal, origin, locator, destination)
    );
    CREATE TABLE IF NOT EXISTS navigation_goals (
      goal TEXT NOT NULL, destination TEXT NOT NULL, PRIMARY KEY (goal, destination)
    );
    CREATE TABLE IF NOT EXISTS extraction_mappings (key TEXT PRIMARY KEY, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS forms (
      host TEXT, fingerprint TEXT, sections TEXT NOT NULL, PRIMARY KEY (host, fingerprint)
    );
    CREATE TABLE IF NOT EXISTS form_plans (
      host TEXT, fingerprint TEXT, hash TEXT REFERENCES plans(hash), PRIMARY KEY (host, fingerprint, hash)
    );
    CREATE TABLE IF NOT EXISTS form_recipes (
      host TEXT, fingerprint TEXT, family TEXT REFERENCES recipes(family), PRIMARY KEY (host, fingerprint, family)
    );
  `);
  const statements = new Map();
  const statement = sql => {
    if (!statements.has(sql)) statements.set(sql, db.prepare(sql));
    return statements.get(sql);
  };
  const run = (sql, ...args) => statement(sql).run(...args);
  const all = (sql, ...args) => statement(sql).all(...args);
  const get = (sql, ...args) => statement(sql).get(...args);
  const atomic = operation => {
    db.exec('BEGIN IMMEDIATE');
    try {
      operation();
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };
  function insertStep(id, sequence, { screenshot, ...step }) {
    run('INSERT OR REPLACE INTO steps VALUES (?, ?, ?, ?, ?)', id, sequence, step.phase, screenshot?.path ?? null, pack({ ...step, screenshot }));
  }
  function appendStep(id, { screenshot, ...step }) {
    const { sequence } = get(`INSERT INTO steps
      SELECT ?, COALESCE(MAX(sequence), 0) + 1, ?, ?, ? FROM steps WHERE run_id = ?
      RETURNING sequence`, id, step.phase, screenshot?.path ?? null, pack({ ...step, screenshot }), id);
    return sequence;
  }
  const insertSection = section => run('INSERT OR IGNORE INTO section_bindings VALUES (?, ?)', section.hash, pack(section));
  const insertPlan = (plan, hosts) => {
    for (const section of plan.sections) if (section.bindings?.every(Boolean)) insertSection(section);
    if (!plan.sections.every(section => section.bindings?.every(Boolean))) return;
    run('INSERT OR IGNORE INTO plans VALUES (?, ?)', plan.hash, pack(plan));
    for (const host of hosts) run('INSERT OR IGNORE INTO plan_sites VALUES (?, ?)', host, plan.hash);
  };
  const insertRecipe = (family, recipe) => run('INSERT OR IGNORE INTO recipes VALUES (?, ?)', family, pack(recipe));

  const f2 = 'research/evidence/f2';
  const cacheFiles = folder => optional(() => readdirSync(join(root, folder)));
  if (migrate && !get('SELECT name FROM migrations WHERE name = ?', 'f2-caches') && cacheFiles(f2)) {
    atomic(() => {
      const manifests = ['fixtures/corpus-f2.json', 'research/evidence/f2/pilot/corpus.json',
        'research/evidence/f2/verification/waymo.json'].flatMap(path => {
        const entries = optional(() => read(path));
        return Array.isArray(entries) ? entries : [];
      });
      const hosts = new Map(manifests.map(entry => [entry.id, new URL(entry.url).hostname]));
      for (const directory of [f2, f2 + '/verification', f2 + '/verification/waymo', f2 + '/verification/waymo-keyboard']) {
        for (const name of cacheFiles(directory) ?? []) {
          if (name === 'plans.json') {
            for (const batch of Object.values(read(join(directory, name)))) {
              for (const section of Object.values(batch.sections)) insertSection(section);
              for (const plan of Object.values(batch.forms)) {
                const owners = new Set(plan.sections.map(section => hosts.get(section.source)).filter(Boolean));
                insertPlan(plan, owners);
              }
            }
          }
          if (/^recipes-.*\.json$/.test(name)) {
            for (const [family, recipe] of Object.entries(read(join(directory, name)))) insertRecipe(family, recipe);
          }
        }
        const runs = join(root, directory, 'runs');
        for (const entry of optional(() => readdirSync(runs)) ?? []) {
          for (const name of readdirSync(join(runs, entry))) {
            if (!name.endsWith('.json')) continue;
            const receipt = parse(readFileSync(join(runs, entry, name), 'utf8'));
            if (!receipt.url) continue;
            const host = new URL(receipt.url).hostname;
            for (const family of new Set(receipt.steps?.map(step => step.recipe?.family).filter(Boolean))) {
              if (get('SELECT family FROM recipes WHERE family = ?', family)) {
                run('INSERT OR IGNORE INTO recipe_sites VALUES (?, ?)', host, family);
              }
            }
          }
        }
      }
      run('INSERT OR IGNORE INTO migrations VALUES (?)', 'f2-caches');
    });
  }

  const summary = ({ metadata, ...row }) => {
    const { ownerPid, ...visible } = parse(metadata);
    return { ...row, ...visible };
  };
  const plansFor = (table, where, ...params) => all(
    `SELECT plans.payload FROM plans JOIN ${table} USING (hash) WHERE ${where} ORDER BY plans.hash`, ...params).map(row => parse(row.payload));
  const recipesFor = (table, where, ...params) => all(
    `SELECT recipes.payload FROM recipes JOIN ${table} USING (family) WHERE ${where} ORDER BY recipes.family`, ...params).map(row => parse(row.payload));
  const summaries = (query = '', ...params) => all(
    'SELECT id, host, fingerprint, kind, status, startedAt, totalMs, metadata FROM runs ' + query, ...params).map(summary);

  const plans = planStore(db, { get, all, run, atomic });

  function site(host, detail = false) {
    const runs = summaries('WHERE host = ? ORDER BY startedAt DESC, rowid DESC', host);
    const forms = all('SELECT fingerprint, sections FROM forms WHERE host = ? ORDER BY fingerprint', host).map(row => {
      const recent = runs.filter(run => run.fingerprint === row.fingerprint);
      const stats = { fingerprint: row.fingerprint, ...health(recent) };
      if (!detail) return stats;
      return { ...stats, ...plans.planHealth(host, row.fingerprint), sections: parse(row.sections),
        plans: plansFor('form_plans', 'host = ? AND fingerprint = ?', host, row.fingerprint),
        recipes: recipesFor('form_recipes', 'host = ? AND fingerprint = ?', host, row.fingerprint),
        runs: recent.slice(0, 20) };
    });
    const stats = { host, ...health(runs), forms };
    if (!detail) return stats;
    return { ...stats, ...plans.planHealth(host), plans: plansFor('plan_sites', 'host = ?', host),
      recipes: recipesFor('recipe_sites', 'host = ?', host), runs: runs.slice(0, 20) };
  }

  const store = {
    ...plans,
    tasks: () => all('SELECT payload FROM tasks ORDER BY createdAt DESC').map(row => parse(row.payload)),
    profileAnswers: profile => profile ? all('SELECT question, payload FROM profile_answers WHERE profile = ?', profile)
      .map(row => [row.question, parse(row.payload)]) : [],
    saveTask(task, entries = []) {
      const save = () => run('INSERT INTO tasks VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload',
        task.id, task.createdAt, pack(task));
      if (!entries.length || !task.profileKey) return save();
      atomic(() => {
        for (const [question, payload] of entries) {
          run('INSERT INTO profile_answers VALUES (?, ?, ?) ON CONFLICT(profile, question) DO UPDATE SET payload = excluded.payload',
            task.profileKey, question, pack(payload));
        }
        save();
      });
    },
    reserveTaskDocument: (id, key, url) => Boolean(run(
      'INSERT OR IGNORE INTO task_documents VALUES (?, ?, ?)', id, key, url).changes),
    taskDocumentReserved: (id, key) => Boolean(get('SELECT 1 FROM task_documents WHERE task_id = ? AND document = ?', id, key)),
    extractionMapping(key) {
      const row = get('SELECT payload FROM extraction_mappings WHERE key = ?', key);
      if (row) return parse(row.payload);
    },
    saveExtractionMapping: (key, mapping) => run('INSERT OR IGNORE INTO extraction_mappings VALUES (?, ?)', key, pack(mapping)),
    cache: {
      forms: new Map(all('SELECT hash, payload FROM plans').map(row => [row.hash, parse(row.payload)])),
      sections: new Map(all('SELECT hash, payload FROM section_bindings').map(row => [row.hash, parse(row.payload)])),
    },
    recipes: new Map(all('SELECT family, payload FROM recipes').map(row => [row.family, parse(row.payload)])),
    create({ id, host, kind, startedAt, url, ownerPid = process.pid }) {
      run('INSERT OR IGNORE INTO runs VALUES (?, ?, NULL, ?, ?, ?, NULL, ?, ?)', id, host, kind, 'running', startedAt, pack({ ownerPid, url }), pack({ url }));
    },
    step: insertStep,
    approval(hash) {
      return get('SELECT * FROM commit_approvals WHERE token_hash = ?', hash);
    },
    issueApproval(id, hash, issued, expires, step) {
      let created;
      atomic(() => {
        created = run('INSERT OR IGNORE INTO commit_approvals VALUES (?, ?, ?, ?, NULL)', id, hash, issued, expires).changes;
        if (created) appendStep(id, step);
      });
      return Boolean(created);
    },
    useApproval(hash) {
      return Boolean(run('UPDATE commit_approvals SET used_at = ? WHERE token_hash = ? AND used_at IS NULL',
        Date.now(), hash).changes);
    },
    appendStep,
    postingCommit(id, sequence, step) {
      atomic(() => {
        insertStep(id, sequence, step);
        const { commit } = step;
        if (commit.status !== 'submitted' && commit.status !== 'finish_manually' &&
            !commit.requests.some(request => request.kind === 'application')) return;
        const status = commit.status === 'submitted' ? 'submitted' : 'finish_manually';
        const trace = parse(get('SELECT trace FROM runs WHERE id = ?', id).trace);
        run('UPDATE runs SET status = ?, trace = ? WHERE id = ?', status, pack({ ...trace, status }), id);
      });
    },
    save(id, { host, fingerprint = null, status, totalMs, metadata, trace, plan, plans = [], cacheHash,
      recipeFamilies = [], recipes, edges = [], navigationGoal, terminal, steps = [], ownerPid = process.pid }) {
      const save = () => {
        run('UPDATE runs SET fingerprint = ?, status = ?, totalMs = ?, metadata = ?, trace = ? WHERE id = ?',
          fingerprint, status, totalMs, pack({ ...metadata, ownerPid }), pack(trace), id);
        for (const [index, step] of steps.entries()) insertStep(id, index + 1, step);
        for (const edge of edges) {
          run(`INSERT INTO navigation_edges VALUES (?, ?, ?, ?, ?, ?, 1)
            ON CONFLICT (family, goal, origin, locator, destination) DO UPDATE SET observations = observations + 1`,
          edge.family, edge.goal, edge.from.id, pack(edge.locator), edge.to.id, pack(edge));
        }
        if (terminal) run('INSERT OR IGNORE INTO navigation_goals VALUES (?, ?)', navigationGoal, terminal.id);
        if (fingerprint) {
          run('INSERT INTO forms VALUES (?, ?, ?) ON CONFLICT (host, fingerprint) DO UPDATE SET sections = excluded.sections WHERE excluded.sections <> ?',
            host, fingerprint, pack(trace.sections ?? []), '[]');
        }
        if (plan) insertPlan(plan, [host]);
        for (const part of plans) insertPlan(part, [host]);
        if (cacheHash && get('SELECT hash FROM plans WHERE hash = ?', cacheHash)) {
          run('INSERT OR IGNORE INTO plan_sites VALUES (?, ?)', host, cacheHash);
          if (fingerprint) run('INSERT OR IGNORE INTO form_plans VALUES (?, ?, ?)', host, fingerprint, cacheHash);
        }
        for (const family of recipeFamilies) {
          if (!recipes.has(family)) continue;
          insertRecipe(family, recipes.get(family));
          run('INSERT OR IGNORE INTO recipe_sites VALUES (?, ?)', host, family);
          if (fingerprint) run('INSERT OR IGNORE INTO form_recipes VALUES (?, ?, ?)', host, fingerprint, family);
        }
      };
      if (db.isTransaction) save();
      else atomic(save);
    },
    navigationEdges(goal) {
      const rows = goal === undefined ?
        all('SELECT payload, observations FROM navigation_edges ORDER BY family, goal, origin, locator') :
        all('SELECT payload, observations FROM navigation_edges WHERE goal = ? ORDER BY observations DESC, rowid', goal);
      return rows.map(row => ({ ...parse(row.payload), observations: row.observations }));
    },
    navigationTerminals: goal => all('SELECT destination FROM navigation_goals WHERE goal = ?', goal).map(row => row.destination),
    navigationRuns: () => summaries("WHERE kind = 'navigate' ORDER BY startedAt DESC, rowid DESC LIMIT 50"),
    get(id) {
      const row = get('SELECT * FROM runs WHERE id = ?', id);
      if (!row) return;
      const { trace, ...rest } = row;
      const steps = all('SELECT sequence, payload FROM steps WHERE run_id = ? ORDER BY sequence', id)
        .map(step => ({ sequence: step.sequence, ...parse(step.payload) }));
      return { ...summary(rest), ...parse(trace), steps };
    },
    screenshot(id, sequence) {
      return get('SELECT screenshot FROM steps WHERE run_id = ? AND sequence = ?', id, sequence)?.screenshot;
    },
    list: (limit = 50, kind) => kind ?
      summaries('WHERE kind = ? ORDER BY startedAt DESC, rowid DESC LIMIT ?', kind, limit) :
      summaries('ORDER BY startedAt DESC, rowid DESC LIMIT ?', limit),
    sites() {
      return all('SELECT DISTINCT host FROM runs ORDER BY host').map(({ host }) => site(host));
    },
    site(host) {
      if (get('SELECT 1 FROM runs WHERE host = ? UNION SELECT 1 FROM plan_sites WHERE host = ?', host, host)) return site(host, true);
    },
    enqueue(records) {
      atomic(() => {
        for (const record of records) run('INSERT INTO trace_queue (payload) VALUES (?)', pack(record));
      });
    },
    drain() {
      if (!get('SELECT 1 FROM trace_queue LIMIT 1')) return;
      atomic(() => {
        const rows = all('SELECT sequence, payload FROM trace_queue ORDER BY sequence');
        for (const { payload } of rows) {
          const { create, steps, save, image, ownerPid } = parse(payload);
          if (create) store.create({ ...create, ownerPid });
          for (const [id, number, step] of steps ?? []) store.step(id, number, step);
          if (save) {
            const { id, recipes, ...trace } = save;
            store.save(id, { ...trace, ownerPid, recipes: new Map(recipes) });
          }
          if (image) {
            const { id, sequence, screenshot, screenshotError } = image;
            const step = get('SELECT payload FROM steps WHERE run_id = ? AND sequence = ?', id, sequence);
            if (step) store.step(id, sequence, { ...parse(step.payload), screenshot, screenshotError });
          }
        }
        if (rows.length) run('DELETE FROM trace_queue WHERE sequence <= ?', rows.at(-1).sequence);
      });
    },
    close: () => db.close(),
  };
  if (recover) {
    store.drain();
    // Browser targets disappear with the process that opened them.
    for (const row of all("SELECT id, metadata, trace FROM runs WHERE status IN ('running', 'open')")) {
      const metadata = parse(row.metadata);
      if (metadata.ownerPid) {
        try { process.kill(metadata.ownerPid, 0); continue; }
        catch (error) { if (error.code !== 'ESRCH') continue; }
      }
      const failure = { reason: 'Service stopped before closing the run.', kind: null, runId: row.id };
      run('UPDATE runs SET status = ?, metadata = ?, trace = ? WHERE id = ?',
        'interrupted', pack({ ...metadata, failure }),
        pack({ ...parse(row.trace), error: failure.reason }), row.id);
    }
  }
  return store;
}
