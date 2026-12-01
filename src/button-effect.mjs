import { parents } from './observe.mjs';

// Static evidence from the offline action graph. These labels describe
// observable wiring, while the write fence still decides admission.
export function buttonEffect(node, ids) {
  const { attrs, tag } = node;
  const type = (attrs.type ?? (tag === 'button' ? 'submit' : '')).toLowerCase();
  const form = ['submit', 'image'].includes(type) &&
    (attrs.form ? ids.get(attrs.form) : [...parents(node.parent)].find(parent => parent.tag === 'form'));
  const method = form && (attrs.formmethod ?? form.attrs.method ?? 'get').toLowerCase();
  const source = [attrs.onclick, ...(node.handlerSources ?? [])].filter(Boolean).join('\n');
  if (method === 'post' ||
      /\b(?:sendBeacon\s*\(|axios\.(?:post|put|patch|delete)\s*\(|method\s*:\s*['"`](?:POST|PUT|PATCH|DELETE)['"`])/i.test(source)) {
    return 'server write';
  }
  if (method === 'dialog' || attrs['aria-haspopup'] === 'dialog' || /\.showModal\s*\(/.test(source)) return 'open dialog';
  const associated = (attrs['aria-controls'] ?? '').split(/\s+/).map(id => ids.get(id)).filter(Boolean);
  if (associated.some(node => node.tag === 'dialog' || node.attrs.role === 'dialog')) return 'open dialog';
  if (method === 'get' || attrs.href && !attrs.href.startsWith('#') || attrs.routerlink || attrs['data-router-link'] ||
      /\b(?:location\.(?:href\s*=|assign\s*\(|replace\s*\()|history\.(?:pushState|replaceState)\s*\(|router\.(?:push|replace|navigate)\s*\()/i.test(source)) {
    return 'navigate';
  }
  if (attrs['aria-expanded'] === 'true' || tag === 'summary' && 'open' in (node.parent?.attrs ?? {})) return 'hide';
  if (attrs['aria-controls'] || attrs['aria-haspopup'] && attrs['aria-haspopup'] !== 'false' ||
      attrs['aria-expanded'] === 'false' || tag === 'summary' || node.hoverOptions?.length ||
      /\.(?:hidden\s*=\s*false|showPopover\s*\()/.test(source)) return 'reveal';
  return 'unknown';
}
