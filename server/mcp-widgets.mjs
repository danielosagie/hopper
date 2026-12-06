import { clean, parents, textOf } from '../src/observe.mjs';
import { refOf } from '../src/mcp-targets.mjs';

const namedRow = node => node.tag === 'li' || node.attrs.role === 'listitem';

function rowsTogether(source, destination) {
  const chain = [...parents(destination)];
  const ancestor = [...parents(source)].find(node => chain.includes(node));
  const nearest = node => {
    const path = [...parents(node)].slice(0, [...parents(node)].indexOf(ancestor));
    return path.find(namedRow) ?? path.at(-1);
  };
  return ancestor && [nearest(source), nearest(destination)];
}

function relative(rows, placement) {
  return placement === 'before' ? rows[0].index < rows[1].index : rows[0].index > rows[1].index;
}

function sortableHandle(root, source) {
  const selectable = node => node.visible && node.attrs['aria-roledescription'] === 'sortable';
  if (selectable(source)) return source;
  const handles = root.children.flatMap(child => [child, ...child.children]).filter(selectable);
  return handles.length === 1 ? handles[0] : source;
}

export async function reorder({ action, node, browser, refresh, current, explainCover }) {
  const { toRef, value = 'before' } = action;
  if (typeof toRef !== 'string' || !/^n\d+$/.test(toRef) || !['before', 'after', 'at'].includes(value)) {
    throw Error('Use reorder with a drag-handle ref, toRef and value before or after.');
  }
  const destination = current().nodes.get(toRef);
  if (!destination || !node || node.frame !== destination.frame) throw Error('Use two visible refs in the same sortable list.');
  const rows = rowsTogether(node, destination);
  if (!rows?.[0] || !rows[1] || rows[0].parent !== rows[1].parent || rows[0] === rows[1] ||
      !rows[0].parent || ['html', 'body'].includes(rows[0].parent.tag)) {
    throw Error('Use a drag handle and another item in the same sortable list.');
  }
  const srcRef = refOf(node);
  const placement = value === 'at' ? rows[0].index < rows[1].index ? 'after' : 'before' : value;
  const names = rows.map(row => clean(textOf(row)));
  const order = (a, b) => ({ order: a.parent.children.filter(row => row.visible && row.type === 1 && row.tag === a.tag)
    .map(row => clean(textOf(row))).filter(Boolean), placed: [textOf(a), textOf(b)] });
  if (relative(rows, placement)) return { verified: true, alreadyPresent: true, onPage: order(...rows) };
  const proof = await browser.sortableMove(sortableHandle(rows[0], node), rows[1], explainCover);
  if (proof.verified === false) return proof;
  await refresh();
  const live = current().nodes;
  const left = live.get(srcRef);
  const right = live.get(toRef);
  let actual = left && right && rowsTogether(left, right);
  if (!actual?.[0] || !actual[1]) {
    const siblingLists = [...live.values()].filter(candidate => candidate.tag === rows[0].parent.tag &&
      candidate.frame === node.frame);
    const lists = siblingLists.map(list => names.map(name => list.children.filter(row => row.visible &&
      row.tag === rows[0].tag && clean(textOf(row)) === name))).filter(items => items.every(found => found.length === 1));
    if (names.every(Boolean) && names[0] !== names[1] && lists.length === 1) actual = lists[0].map(([row]) => row);
  }
  const oldIndex = rows[0].parent.children.filter(row => row.visible && row.tag === rows[0].tag).indexOf(rows[1]);
  const actualIndex = actual?.[0]?.parent.children.filter(row => row.visible && row.tag === rows[0].tag).indexOf(actual[0]);
  if (!actual?.[0] || !actual[1] || actual[0].parent !== actual[1].parent ||
      !relative(actual, placement) || value === 'at' && actualIndex !== oldIndex) {
    return { verified: false, error: 'The item order did not change as requested. Inspect the list and use its drag handle.' };
  }
  return { verified: true, onPage: order(...actual) };
}
