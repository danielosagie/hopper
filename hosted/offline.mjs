import { readFile } from 'node:fs/promises';
import { offline as shared, resolveOffline } from '../test/support/offline.mjs';

const url = 'https://fixture.invalid/jqueryui';
const calendar = { url, data: { date: '2026-12-08' }, expected: 1,
  entry: { url, id: 'custom-jqueryui', family: 'custom', company: 'jqueryui', fixture: 'jqueryui',
    html: await readFile(new URL('../fixtures/jqueryui-offline.html', import.meta.url), 'utf8') } };
export const offline = [...shared, calendar];
export const modelFixture = 'https://fixture.invalid/model-binding';
export const resolveEntry = raw => raw === url ? calendar.entry : raw === modelFixture ? {
  html: '<form><label>Employer name<input required></label><button type=submit>Submit</button></form>',
} : resolveOffline(raw);
