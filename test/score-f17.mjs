import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const parse = text => text.trim().split('\n').filter(Boolean).map(JSON.parse);
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const column = ['chosen', 'edited', 'raw', 'reviewed', 'needs', 'wrong', 'unanswered', 'missingNeeds', 'unnamedNeeds', 'unlabelled'];

export function scoreForm(run, key, profile) {
  const labels = new Map(key.map(field => [field.id, field]));
  const needs = new Map(run.needDetails.map(need => [need.id, need]));
  const bindings = new Map(run.bindings.map(row => [row.id, row]));
  const actions = new Map(run.actions.map(row => [row.id, row]));
  const comparable = label => label.trim().replace(/\s+/g, ' ').toLowerCase();
  const used = new Set();
  const fields = run.proof.map(row => {
    const question = bindings.get(row.id)?.question ?? row.label;
    const same = candidate => candidate && !used.has(candidate.id) &&
      comparable(candidate.question) === comparable(question);
    let label = labels.get(row.id);
    if (!same(label)) {
      const candidates = key.filter(same);
      label = candidates.length === 1 ? candidates[0] : undefined;
    }
    if (label) used.add(label.id);
    const chosen = row.asked !== undefined;
    const action = actions.get(row.id);
    const correct = label?.answer != null && row.key === label.answer && row.asked === (label.value ?? profile[label.answer]);
    const raw = chosen && row.match === true;
    const edited = chosen && (Boolean(action?.op) || raw);
    const reviewed = raw && correct;
    const wrong = edited && !correct && (raw || action?.verified || row.level === 'held');
    const need = needs.get(row.id);
    const unnamedNeeds = Boolean(need && /^(?:select|field[ -]\d+|(?=[a-z\d_-]*\d)[a-z\d_-]{8,10})$/i.test(need.question));
    return { id: row.id, question, kind: row.kind, expected: label?.answer, selected: row.key,
      chosen, edited, raw, reviewed, wrong: Boolean(wrong), needs: Boolean(need), unnamedNeeds, unanswered: !reviewed,
      missingNeeds: !reviewed && !need, unlabelled: !label, reason: row.reason, level: row.level };
  });
  for (const label of key.filter(label => !used.has(label.id))) fields.push({
    id: label.id, question: label.question, expected: label.answer, kind: label.kind, absent: true,
    unanswered: true, missingNeeds: true,
  });
  return { id: run.id, family: run.family, boundary: run.boundary, error: run.error ?? run.gate,
    wrongFields: fields.filter(row => row.wrong), unlabelledFields: fields.filter(row => row.unlabelled),
    missingNeedFields: fields.filter(row => row.missingNeeds),
    byKind: Object.fromEntries([...Map.groupBy(fields, field => field.kind)].map(([kind, rows]) => [kind, totals(rows)])),
    score: totals(fields), fields };
}

function totals(rows) {
  return Object.fromEntries(column.map(key => [key, rows.reduce((count, row) => count + (Number(row[key]) || 0), 0)]));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const directory = 'research/evidence/f17/';
  const profile = { ...await json('fixtures/profile.json'),
    first: 'Taylor', last: 'Fixture', full: 'Taylor Fixture', email: 'form-compiler@example.com' };
  const keyFiles = (await readdir(directory)).filter(file => file.endsWith('-key.json'));
  const manifests = await Promise.all(keyFiles.map(async name => {
    const raw = await readFile(directory + name, 'utf8');
    return { labels: JSON.parse(raw), digest: createHash('sha256').update(raw).digest('hex') };
  }));
  const errata = await json(directory + 'label-errata.json');
  const f14 = await json('research/evidence/f14/summary.json');
  const f14Runs = parse(await readFile('research/evidence/f14/fc.jsonl', 'utf8'));
  const baseline = { ...f14.kinds, ...f14.total, forms: f14.pairs.filter(row => row.inSample).length,
    needs: f14Runs.filter(run => f14.pairs.some(row => row.inSample && row.url === run.url))
      .reduce((sum, row) => sum + (row.needs?.length ?? 0), 0),
    wrong: f14.pairs.filter(row => row.inSample).flatMap(row => row.fc.corrected).length };
  const comparison = { f14: baseline };
  for (const visit of ['first', 'second']) {
    const rows = parse(await readFile(directory + visit + '.jsonl', 'utf8'));
    const forms = rows.filter(row => !row.cohort).map(row => {
      const manifest = manifests.find(manifest => manifest.digest === row.keyDigest);
      assert.ok(manifest?.labels[row.id], 'The read-back must refer to a frozen answer key for ' + row.id);
      const labels = manifest.labels[row.id];
      const reviewed = labels.map(field => {
        const correction = errata.find(item => item.form === row.id && item.id === field.id);
        if (!correction) return field;
        assert.equal(field.question, correction.question);
        return { ...field, answer: correction.answer };
      });
      const score = scoreForm(row, reviewed, profile);
      if (reviewed.some((field, i) => field !== labels[i])) score.frozenScore = scoreForm(row, labels, profile).score;
      return score;
    });
    comparison[visit] = { score: totals(forms.map(row => row.score)),
      byKind: Object.fromEntries([...Map.groupBy(forms.flatMap(row => Object.entries(row.byKind)), ([kind]) => kind)]
        .map(([kind, rows]) => [kind, totals(rows.map(([, score]) => score))])),
      frozen: totals(forms.map(row => row.frozenScore ?? row.score)), forms };
  }
  await writeFile(directory + 'summary.json', JSON.stringify(comparison, null, 2) + '\n');
  console.log(comparison.f14, comparison.first.score, comparison.second.score);
}
