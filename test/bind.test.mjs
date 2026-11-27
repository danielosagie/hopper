import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { bindingFields } from '../src/bind.mjs';

test('screening rules agree with the frozen labels for contact synonyms and distinct questions', async () => {
  const rows = JSON.parse(await readFile('evidence/f4/binding-labels.json'));
  const profile = JSON.parse(await readFile('fixtures/profile.json'));
  const samples = [
    'Preferred Name *',
    'Link to your Github profile',
    'Link to your LinkedIn profile',
    'Please provide the name of your current (or most recent) company *',
    'How did you learn about this job?',
    'How many years of industry experience do you have?',
    'In what cities are you available to work? *',
    'How many years of relevant, post college work experience do you have?',
    'What is your expected compensation range?',
    'Are you authorized to work in the location(s) you selected in your previous response? *',
    'I acknowledge',
    'Acknowledge/Confirm',
  ];
  for (const question of samples) {
    const row = rows.find(row => row.question === question);
    assert.ok(row, question);
    const node = { type: 1, tag: 'input', visible: true, attrs: {}, children: [], frame: 1 };
    const control = { node, id: 1, label: question, group: 'Application', kind: row.kind };
    const [{ rule }] = bindingFields({ family: 'ashby' }, [control], [node], profile).fields;
    assert.equal(rule === 'skip' || rule?.['needs-answer'] ? 'needs-answer' : rule, row.label, question);
  }
});
