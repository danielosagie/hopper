import { textOf } from '../src/observe.mjs';

const readableAttribute = /^(?:id|class|name|href|role|type|required|title|alt|placeholder|for|data-testid|aria-[\w-]+)$/;

export function inspectElements(nodes) {
  if (nodes.length > 80) throw Error('Narrow evaluateAll to 80 visible elements or fewer.');
  let budget = 600;
  function inspect(node, depth) {
    if (!node.visible || node.type !== 1 || node.tag.startsWith('::') ||
        ['script', 'style', 'template', 'iframe'].includes(node.tag) ||
        node.tag === 'input' && ['password', 'file', 'hidden'].includes(node.attrs.type)) return;
    if (budget <= 0 || depth > 12) throw Error('Narrow the locator before evaluating a large subtree.');
    budget--;
    const attrs = Object.fromEntries(Object.entries(node.attrs).filter(([name]) => readableAttribute.test(name))
      .map(([name, value]) => [name, value.slice(0, 500)]));
    return { tag: node.tag, attrs, text: textOf(node, 8).slice(0, 1000), value: node.nativeValue?.slice(0, 1000),
      checked: node.checked, children: node.children.map(child => inspect(child, depth + 1)).filter(Boolean) };
  }
  return nodes.map(node => inspect(node, 0)).filter(Boolean);
}

// This function runs inside QuickJS over copied values. It has no browser handles.
export function readOnlyElement({ tag, attrs, text, value, checked, children }) {
  const nested = Object.freeze(children.map(readOnlyElement));
  const descendants = elements => elements.flatMap(element => [element, ...descendants(element.children)]);
  const simpleMatcher = selector => {
    const parts = selector.match(/\[[^\]]+\]|[.#]?[\w-]+|\*/g) ?? [];
    if (!parts.length || parts.join('') !== selector) throw Error('Use a tag, id, class or attribute selector in an evaluate callback.');
    return element => parts.every(part => {
      if (part.startsWith('#')) return element.id === part.slice(1);
      if (part.startsWith('.')) return element.className.split(/\s+/).includes(part.slice(1));
      if (part.startsWith('[')) {
        const match = /^\[([\w-]+)(?:=(?:"([^"]*)"|'([^']*)'|([\w-]+)))?\]$/.exec(part);
        if (!match) throw Error('Use attribute presence or exact equality in an evaluate callback.');
        const actual = element.getAttribute(match[1]);
        const expected = match[2] ?? match[3] ?? match[4];
        return expected === undefined ? actual !== null : actual === expected;
      }
      return part === '*' || part.toLowerCase() === element.localName;
    });
  };
  const querySelectorAll = selector => {
    if (typeof selector !== 'string' || selector.length > 350) throw Error('Supply a bounded selector in the evaluate callback.');
    const all = descendants(nested);
    const matched = new Set();
    for (const group of selector.split(',')) {
      const terms = [...group.matchAll(/(?:\[[^\]]+\]|[^>\s])+/g)];
      if (!terms.length || group.slice(0, terms[0].index).trim() || group.slice(terms.at(-1).index + terms.at(-1)[0].length).trim()) {
        throw Error('Use simple descendant or child selectors in the evaluate callback.');
      }
      let matches = all.filter(simpleMatcher(terms[0][0]));
      for (let i = 1; i < terms.length; i++) {
        const combinator = group.slice(terms[i - 1].index + terms[i - 1][0].length, terms[i].index).trim();
        if (combinator && combinator !== '>') throw Error('Use simple descendant or child selectors in the evaluate callback.');
        const scope = matches.flatMap(element => combinator === '>' ? element.children : descendants(element.children));
        matches = scope.filter(simpleMatcher(terms[i][0]));
      }
      for (const match of matches) matched.add(match);
    }
    return all.filter(element => matched.has(element));
  };
  return Object.freeze({
    tagName: tag.toUpperCase(), localName: tag, id: attrs.id ?? '', className: attrs.class ?? '',
    innerText: text, textContent: text, value, checked, children: nested, firstElementChild: nested[0] ?? null,
    href: attrs.href ?? '', dataset: Object.freeze({ testid: attrs['data-testid'] }),
    getAttribute: name => Object.hasOwn(attrs, name) ? attrs[name] : null,
    hasAttribute: name => Object.hasOwn(attrs, name), querySelectorAll,
    querySelector: selector => querySelectorAll(selector)[0] ?? null,
  });
}
