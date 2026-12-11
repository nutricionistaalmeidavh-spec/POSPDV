// DOM helpers for generated, trusted application markup (escape user content before calling).
const markup = new WeakMap();
const rows = new WeakMap();
export function setText(node, value) {
  const next = String(value);
  if (node.textContent !== next) node.textContent = next;
}
export function setFlag(node, key, value) {
  if (node[key] !== value) node[key] = value;
}
function keyOf(node) {
  if (node.nodeType !== 1) return null;
  for (const attr of ['data-ticket', 'data-order', 'data-table', 'data-product', 'data-id', 'data-remove']) {
    if (node.hasAttribute(attr))
      return (
        node.tagName +
        ':' +
        attr +
        ':' +
        node.getAttribute(attr) +
        ':' +
        (node.getAttribute('data-action') || '')
      );
  }
  return null;
}
function compatible(a, b) {
  return a && a.nodeType === b.nodeType && a.nodeName === b.nodeName && keyOf(a) === keyOf(b);
}
function patchNode(a, b) {
  if (a.nodeType !== 1) {
    if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue;
    return;
  }
  for (const attr of [...a.attributes]) if (!b.hasAttribute(attr.name)) a.removeAttribute(attr.name);
  for (const attr of b.attributes)
    if (a.getAttribute(attr.name) !== attr.value) a.setAttribute(attr.name, attr.value);
  patchChildren(a, b);
}
function patchChildren(root, source) {
  const existing = [...root.childNodes];
  const keyed = new Map(existing.map((n) => [keyOf(n), n]).filter(([key]) => key !== null));
  let cursor = root.firstChild;
  for (const next of source.childNodes) {
    const key = keyOf(next);
    let current = key !== null ? keyed.get(key) : cursor;
    if (!compatible(current, next)) current = next.cloneNode(true);
    else patchNode(current, next);
    if (current !== cursor) root.insertBefore(current, cursor);
    cursor = current.nextSibling;
  }
  while (cursor) {
    const next = cursor.nextSibling;
    cursor.remove();
    cursor = next;
  }
}
export function patchHTML(root, html) {
  if (markup.get(root) === html) return false;
  const template = document.createElement('template');
  template.innerHTML = html;
  patchChildren(root, template.content);
  markup.set(root, html);
  return true;
}
// For rows with imperative handlers, retain the entire node when its projection is unchanged.
export function reconcileRows(root, items, key, signature, create) {
  const previous = rows.get(root) || new Map();
  const current = new Map();
  let cursor = root.firstChild;
  for (const item of items) {
    const id = key(item),
      sig = signature(item),
      old = previous.get(id);
    const node = old?.sig === sig ? old.node : create(item);
    if (node !== cursor) root.insertBefore(node, cursor);
    cursor = node.nextSibling;
    current.set(id, { node, sig });
  }
  while (cursor) {
    const next = cursor.nextSibling;
    cursor.remove();
    cursor = next;
  }
  rows.set(root, current);
}
export function syncOptions(select, options, selected) {
  const existing = [...select.options];
  if (
    existing.length !== options.length ||
    existing.some((o, i) => o.value !== options[i][0] || o.text !== options[i][1])
  ) {
    const fragment = document.createDocumentFragment();
    for (const [value, text] of options) fragment.append(new Option(text, value));
    select.replaceChildren(fragment);
  }
  if (select.value !== selected) select.value = selected;
}

const projections = new WeakMap();
export function renderIfChanged(root, projection, render) {
  const signature = JSON.stringify(projection);
  if (projections.has(root) && projections.get(root) === signature) return false;
  render();
  projections.set(root, signature);
  return true;
}
