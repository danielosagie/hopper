const styles = ['cursor', 'display', 'visibility', 'pointer-events'];
const eventTypes = /^(click|pointerdown|mousedown|touchstart|input|change|keydown|keyup)$/;
const genericTags = new Set(['div', 'span', 'li', 'label', 'a', 'td', 'summary', 'svg']);
export const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();

function column(data, index, fallback) {
  if (!data) return fallback;
  if (Array.isArray(data)) return data[index] ?? fallback;
  const entry = data.index.indexOf(index);
  if (entry < 0) return fallback;
  return data.value ? data.value[entry] : true;
}

function decode(snapshot, session, seenFrames, sessionIndex) {
  const { strings } = snapshot;
  const str = index => strings[index] ?? '';
  return snapshot.documents.flatMap((doc, docIndex) => {
    const frame = str(doc.frameId);
    if (seenFrames.has(frame)) return [];
    seenFrames.add(frame);
    const { nodes, layout } = doc;
    const list = nodes.nodeName.map((tag, index) => {
      const pairs = nodes.attributes[index] ?? [];
      const attrs = Object.fromEntries(Array.from({ length: pairs.length / 2 },
        (_, i) => [str(pairs[i * 2]), str(pairs[i * 2 + 1])]));
      return {
        index, frame, documentURL: str(doc.documentURL), docIndex, frameSlot: sessionIndex + ':' + docIndex, session, attrs, tag: str(tag).toLowerCase(), type: nodes.nodeType[index],
        text: str(nodes.nodeValue[index]), backend: nodes.backendNodeId[index], parentIndex: nodes.parentIndex[index],
        contentFrame: str(snapshot.documents[column(nodes.contentDocumentIndex, index, -1)]?.frameId),
        shadow: str(column(nodes.shadowRootType, index, -1)), children: [],
        checked: column(nodes.inputChecked, index, false), selected: column(nodes.optionSelected, index, false),
        nativeValue: str(column(nodes.inputValue, index, -1) ?? -1) || str(column(nodes.textValue, index, -1)),
        events: [],
      };
    });
    for (const node of list) {
      node.parent = list[node.parentIndex];
      node.parent?.children.push(node);
    }
    for (let i = 0; i < layout.nodeIndex.length; i++) {
      const node = list[layout.nodeIndex[i]];
      node.box = layout.bounds[i];
      node.paint = layout.paintOrders?.[i];
      node.style = Object.fromEntries(styles.map((key, j) => [key, str(layout.styles[i]?.[j])]));
      node.renderedText = str(layout.text[i]);
      node.visible = node.box[2] > 0 && node.box[3] > 0 &&
        node.style.visibility !== 'hidden' && node.style.visibility !== 'collapse' && node.style.display !== 'none';
    }
    return list;
  });
}

export function textOf(node, maxDepth = 5) {
  if (!node || maxDepth < 0 || /^(script|style|select|option)$/.test(node.tag)) return '';
  if (node.type === 3) return node.visible ? clean(node.renderedText || node.text) : '';
  return clean(node.children.map(child => textOf(child, maxDepth - 1)).join(' '));
}

export function* parents(node) {
  while (node) { yield node; node = node.parent; }
}

function listenerCandidate(node) {
  if (!node.visible || node.style['pointer-events'] === 'none' || node.type !== 1) return false;
  // Native controls and their forms are classified from their tags and attributes.
  if (!genericTags.has(node.tag) || node.tag === 'a' && 'href' in node.attrs) return false;
  return node.style.cursor === 'pointer' && node.parent?.style?.cursor !== 'pointer' ||
    node.tag === 'label' || ['onclick', 'onkeydown', 'tabindex', 'role', 'contenteditable'].some(key => key in node.attrs) ||
    node.children.length <= 5 && textOf(node, 2).length <= 140;
}

async function listeners(node) {
  if (node.session.nodeListeners) {
    const types = await node.session.nodeListeners(node.backend);
    node.events = [...new Set(types.filter(type => eventTypes.test(type)))];
    return;
  }
  const obj = await node.session.send('DOM.resolveNode', {
    backendNodeId: node.backend, objectGroup: 'fc-observe',
  });
  const result = await node.session.send('DOMDebugger.getEventListeners', { objectId: obj.object.objectId });
  const relevant = result.listeners.filter(item => eventTypes.test(item.type));
  node.events = [...new Set(relevant.map(item => item.type))];
  node.handlerSources = relevant.slice(0, 6)
    .map(item => (item.originalHandler?.description ?? item.handler?.description ?? '').slice(0, 1800)).filter(Boolean);
}

export async function observeSessions(active, withListeners = true, frameCount) {
  const frameSet = new Set();
  const captured = await Promise.allSettled(active.map(session => session.send('DOMSnapshot.captureSnapshot', {
    computedStyles: styles, includePaintOrder: true, includeDOMRects: true,
  })));
  if (captured[0]?.status !== 'fulfilled') throw captured[0]?.reason ?? Error('No CDP session');
  const nodes = captured.flatMap((result, i) => result.status === 'fulfilled' ? decode(result.value, active[i], frameSet, i) : []);
  const candidates = withListeners ? nodes.filter(listenerCandidate) : [];
  const priority = node => /^(body|form|button|input|textarea|select|label)$/.test(node.tag) ||
    node.style.cursor === 'pointer' || 'role' in node.attrs || 'tabindex' in node.attrs;
  const order = candidates.filter(priority).concat(candidates.filter(node => !priority(node)));
  let listenerMisses = 0;
  for (let i = 0; i < order.length; i += 96) {
    const calls = await Promise.allSettled(order.slice(i, i + 96).map(listeners));
    listenerMisses += calls.filter(call => call.status === 'rejected').length;
  }
  if (candidates.length) await Promise.allSettled(active.map(session =>
    session.nodeListeners ? undefined : session.send('Runtime.releaseObjectGroup', { objectGroup: 'fc-observe' })));
  return { nodes, capture: {
    frames: frameSet.size, playwrightFrames: frameCount ?? frameSet.size, shadowRoots: nodes.filter(node => node.shadow && !node.parent?.shadow).length,
    nodes: nodes.length, listenerQueries: candidates.length, listenerMisses,
    failedSessions: captured.filter(result => result.status === 'rejected').length,
  } };
}

export async function accessibility(observed) {
  const frames = new Map(observed.nodes.map(node => [node.frame, node.session]));
  const result = new Map();
  await Promise.all([...frames].map(async ([frameId, session]) => {
    const { nodes } = await session.send('Accessibility.getFullAXTree', { frameId }).catch(() => ({ nodes: [] }));
    if (!result.has(session)) result.set(session, new Map());
    const entries = result.get(session);
    for (const node of nodes) if (!node.ignored) {
      entries.set(node.backendDOMNodeId, { role: node.role?.value ?? '', name: node.name?.value ?? '' });
    }
  }));
  return result;
}
