import { createHash } from 'node:crypto';
import { clean, parents } from './observe.mjs';

const literal = ['data-testid', 'data-test', 'data-automation-id', 'data-vv-name', 'data-key', 'name', 'id', 'type', 'accept', 'placeholder', 'autocomplete'];
const dynamic = /^(?::|_r_|react-|radix-|headlessui-|mui-|select2-|ember\d)|[0-9a-f]{8}-(?:[0-9a-f-]{13,})|\d{4,}|\d{2,}(?:[-_:]\d+){2,}/i;
const normalize = value => clean(value).toLowerCase().replace(/\s*[*:]+\s*$/, '');

function attrs(node) {
  return literal.flatMap(name => {
    const value = node.attrs[name];
    return value && !dynamic.test(value) ? [[name, value]] : [];
  });
}

function position(node) {
  return [...parents(node)].filter(item => item.type === 1).map(item => {
    const peers = item.parent?.children.filter(sibling => sibling.tag === item.tag) ?? [item];
    return [item.tag, peers.indexOf(item)];
  });
}

function identity(control) {
  const { node, kind } = control;
  return {
    kind, tag: node.tag, attrs: attrs(node), label: dynamic.test(control.stable) ? '' : normalize(control.stable),
    parents: [...parents(node.parent)].filter(p => p.type === 1 || p.shadow).slice(0, 4)
      .map(p => [p.shadow || p.tag, attrs(p).filter(([name]) => name.startsWith('data-'))]),
    frame: node.frameSlot,
    legacyFrame: node.docIndex,
    position: position(node),
  };
}

export function fingerprint(family, controls) {
  const parts = controls.filter(c => c.form && !c.commit && ['text', 'dropdown', 'toggle', 'choice', 'file'].includes(c.kind));
  const chosen = parts.length ? parts : controls.filter(c =>
    !c.commit && !c.popup && ['text', 'dropdown', 'toggle', 'choice', 'file'].includes(c.kind));
  const shape = chosen.map(c => {
    const { kind, tag, attrs, label, parents } = identity(c);
    const { type, accept } = Object.fromEntries(attrs);
    return [kind, tag, type, accept, label, parents.slice(0, 2).map(([tag]) => tag)];
  });
  const signature = JSON.stringify([family, shape]);
  return { hash: createHash('sha256').update(signature).digest('hex').slice(0, 24), fields: shape.length, shape };
}

const serialized = selector => JSON.stringify(selector);
export const locator = c => identity(c);

export function resolve(locator, controls) {
  const legacy = !locator.position;
  const comparable = control => {
    const candidate = identity(control);
    if (!legacy) return candidate;
    const { legacyFrame, position, ...prior } = candidate;
    return { ...prior, frame: legacyFrame };
  };
  const exact = controls.filter(c => serialized(comparable(c)) === serialized(locator));
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return;
  const matches = controls.filter(c => {
    const candidate = comparable(c);
    const attributes = new Map(candidate.attrs);
    const strong = locator.attrs.filter(([key]) => !['type', 'accept'].includes(key));
    return candidate.kind === locator.kind && candidate.tag === locator.tag && candidate.frame === locator.frame &&
      (strong.length ? strong.every(([key, value]) => attributes.get(key) === value) :
        candidate.label === locator.label && serialized(candidate.parents) === serialized(locator.parents));
  });
  return matches.length === 1 ? matches[0] : undefined;
}

const common = new Map([
  ['applicant', ['first', 'last', 'full', 'email', 'phone', 'location', 'city', 'state', 'country', 'postal', 'company']],
  ['documents', ['resume', 'cover', 'photo']],
  ['links', ['linkedin', 'website', 'github']],
]);

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24);

export function sections(family, fields, data) {
  const groups = new Map();
  for (const field of fields) {
    const bucket = [...common].find(([, keys]) => keys.includes(field.rule))?.[0] ??
      (family === 'custom' || family === 'offline' ? 'fixture' : 'screening');
    if (!groups.has(bucket)) groups.set(bucket, []);
    groups.get(bucket).push(field);
  }
  return [...groups].map(([name, members]) => {
    const shape = field => {
      const a = (field.backing ?? field.node).attrs;
      const label = name !== 'screening' && typeof field.rule === 'string' && field.rule !== 'skip'
        ? field.rule : field.question;
      return [label, field.kind, a.type ?? '', a.accept ?? '', field.required,
        field.choices.length > 1 ? field.choices.map(c => c.label) : []];
    };
    const ordered = name === 'screening' || name === 'fixture' ? members :
      [...members].sort((a, b) => JSON.stringify(shape(a)).localeCompare(JSON.stringify(shape(b))));
    return { name, fields: ordered, hash: digest([family, name, Object.keys(data).sort(), ordered.map(shape)]) };
  });
}

export function formHash(family, groups) {
  return digest([family, groups.map(group => group.hash)]);
}
