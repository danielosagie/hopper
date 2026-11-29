// Fixed plans for the development diagnostics and recordings. This planner
// never runs an independently authored task.
const click = target => ({ action: { op: 'click', target } });
const hover = target => ({ action: { op: 'hover', target } });
const enabled = target => ({ state: 'enabled', target });
const reacting = (trigger, target, kind = 'catch-click') => ({ action: { op: 'reflex', kind, trigger, target } });
const views = (step, target) => ({ ...step, expect: enabled(target) });
const chunk = (first, then, target) => ({ steps: [first, { ...then, guard: enabled(target) }] });

export function scripted(task, mode, view, history) {
  const step = history.length;
  const expect = ['C', 'D', 'C+E+F'].includes(mode);
  const reflex = ['E', 'C+E+F'].includes(mode);
  const watch = ['F', 'C+E+F'].includes(mode);
  const has = target => view.controls.some(row => row.label === target && !row.disabled);
  function pair(trigger, target, kind = 'catch-click') {
    const initial = click(trigger);
    const next = click(target);
    if (step === 0 && reflex && kind) return reacting(trigger, target, kind);
    if (step === 0 && mode === 'D') return chunk(initial, next, target);
    if (step === 0) return expect ? views(initial, target) : initial;
    return has(target) ? next : { observe: true };
  }
  switch (task.id) {
    case 'dev-undo-toast': return pair('Archive draft', 'Undo archive');
    case 'dev-preferences': return pair('Preferences', 'Compact view');
    case 'dev-moving-badge': return pair('Start delivery', 'Claim parcel');
    case 'dev-delete-sheet': return pair('Remove sheet', 'Keep sheet');
    case 'dev-gtk-confirm': return pair('Start transfer', 'Approve transfer');
    case 'dev-gtk-loading': return pair('Load records', 'Orchid');
    case 'dev-pointer-tracking':
      if (step === 0) return reflex ? reacting('Begin exercise', 'Green target', 'track') : click('Begin exercise');
      return has('Green target') ? { action: { op: 'move', target: 'Green target' } } : { done: true };
    case 'dev-project-list':
      if (step === 0) return expect ? views(click('Load projects'), 'Projects list') : click('Load projects');
      if (has('Project 42')) return click('Project 42');
      if (!has('Projects list')) return { observe: true };
      return { action: { op: 'scroll', target: 'Projects list', dy: 1840 } };
    case 'dev-gallery':
      if (view.text.includes('Mountain') && has('Pin print')) return click('Pin print');
      return has('Next print') ? click('Next print') : { observe: true };
    case 'dev-gtk-toast': {
      if (step === 0) return { ...click('Save draft'), ...(watch && { watch: { event: 'appears', target: 'Reference' } }),
        ...(expect && { expect: { state: 'text', target: 'Reference' } }) };
      const reference = [view.text, ...(view.events ?? []).map(event => event.text),
        ...history.map(row => row.observedText)].join(' ').match(/REF-\d{4}/)?.[0];
      return reference ? { answer: reference } : { observe: true };
    }
    case 'dev-gtk-hover':
      if (step === 0 && reflex) return { action: { op: 'reflex', kind: 'hover-click', from: 'More actions', target: 'Export text' } };
      if (step === 0 && mode === 'D') return chunk(hover('More actions'), click('Export text'), 'Export text');
      if (step === 0) return expect ? views(hover('More actions'), 'Export text') : hover('More actions');
      return has('Export text') ? click('Export text') : { observe: true };
    case 'dev-gtk-drag': return { action: { op: reflex ? 'reflex' : 'drag', ...(reflex && { kind: 'drag' }), target: 'Source', to: 'Drop zone' } };
    default: throw Error('Scripted plans are limited to development fixtures.');
  }
}
