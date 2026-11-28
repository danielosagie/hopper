import { randomUUID } from 'node:crypto';
import { rename, rm, writeFile } from 'node:fs/promises';

export const leadFields = ['name', 'location', 'website', 'osm', 'email', 'phone', 'contactForm'];

export function leadCsv(rows, fields = leadFields) {
  const quote = value => {
    const text = String(value ?? '');
    // Spreadsheet imports can treat a public phone number or page text as a formula.
    const safe = /^\s*[=+\-@]|^[\t\r]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  const keys = ['value', 'url', 'proof'];
  const headers = fields.flatMap(field => [field, field + '_source', field + '_proof']).join(',');
  return [headers, ...rows.map(row => fields.flatMap(field => keys.map(key => quote(row[field]?.[key]))).join(','))].join('\r\n') + '\r\n';
}

export async function saveLeads(path, snapshot) {
  const pending = path + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(pending, JSON.stringify(snapshot, null, 2) + '\n', { mode: 0o600 });
    await rename(pending, path);
  } finally { await rm(pending, { force: true }); }
}
