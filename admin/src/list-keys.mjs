import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { isolateHistory } from '@codemirror/commands';

// Use the same list boundaries as CodeMirror. A continuation belongs to its
// nearest item, and marker-like text in a code block is never a list command.
function context(view, structural) {
  const { state } = view;
  const { doc, selection } = state;
  if (view.composing || state.readOnly || selection.ranges.length !== 1 || !selection.main.empty) return;
  const pos = selection.main.head;
  const line = doc.lineAt(pos);
  const probe = line.from + line.text.search(/\S|$/);
  let tree = syntaxTree(state);
  if (tree.length < line.to) tree = ensureSyntaxTree(state, line.to, 30);
  if (!tree) return;
  function find(tree) {
    let node = tree.resolveInner(Math.max(pos, probe), pos > probe ? -1 : 1);
    while (node && node.name !== 'ListItem') {
      if (['FencedCode', 'CodeBlock', 'HTMLBlock', 'Table', 'Blockquote'].includes(node.name)) return;
      node = node.parent;
    }
    return node;
  }
  let node = find(tree);
  if (!node) return;
  // Never move just the parsed prefix of a long item.
  if (structural && tree.length < doc.length && node.parent.to >= tree.length - 1) {
    tree = ensureSyntaxTree(state, doc.length, 40);
    if (!tree || !(node = find(tree))) return;
  }
  const item = details(doc, node);
  if (item) return { doc, line, pos, item };
}

function details(doc, node) {
  if (node?.name !== 'ListItem') return;
  const line = doc.lineAt(node.from);
  const prefix = doc.sliceString(line.from, node.firstChild.from);
  if (!/^(?: *> ?)* *$/.test(prefix)) return;
  const match = /^([-+*]|\d+[.)])( +|$)/.exec(line.text.slice(prefix.length));
  if (!match) return;
  const marker = match[1];
  const spaces = match[2].length;
  const padding = ' '.repeat(spaces > 0 && spaces <= 4 ? spaces : 1);
  const number = marker.length > 1 ? Number(marker.slice(0, -1)) : null;
  const indent = prefix + ' '.repeat(marker.length + padding.length);
  return { node, prefix, marker, number, indent, from: line.from, to: node.to, line };
}

function sibling(doc, item, down) {
  let node = down ? item.node.nextSibling : item.node.prevSibling;
  while (node?.name === 'QuoteMark') node = down ? node.nextSibling : node.prevSibling;
  return details(doc, node);
}

function apply(view, changes, anchor) {
  view.dispatch({
    changes, selection: { anchor }, scrollIntoView: true,
    annotations: isolateHistory.of('full'), userEvent: 'input.list',
  });
  return true;
}

function continueItem(view) {
  const ctx = context(view, false);
  if (!ctx) return false;
  const { doc, pos, item, line } = ctx;
  if (line.from === item.from && pos < item.from + item.prefix.length + item.marker.length) return false;
  // remark-breaks renders the newline. Indent to the content column, not
  // the task checkbox or a hard-coded two spaces.
  const right = doc.sliceString(pos, line.to).match(/^[ \t]*/)[0].length;
  const insert = '\n' + item.indent;
  return apply(view, { from: pos, to: pos + right, insert }, pos + insert.length);
}

function numbered(item, number) {
  return item.number === null ? item.marker : number + item.marker.slice(-1);
}

// Shift the whole subtree by the change in the marker's content column.
// Keep blank separators and the relative indentation of children intact.
function rewrite(doc, item, prefix, marker, pos) {
  const lines = doc.sliceString(item.from, item.to).split('\n');
  const oldStart = item.prefix.length + item.marker.length;
  const head = prefix + marker;
  const delta = head.length - oldStart;
  const quote = item.prefix.lastIndexOf('>') + 1;
  let caret = 0;
  let offset = item.from;
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i];
    let next = text;
    if (i === 0) next = head + text.slice(oldStart);
    else if (text.trim() && text.startsWith(item.prefix.slice(0, quote))) {
      const cut = delta < 0 ? Math.min(-delta, text.slice(quote).match(/^ */)[0].length) : 0;
      next = text.slice(0, quote) + ' '.repeat(Math.max(0, delta)) + text.slice(quote + cut);
    }
    if (pos >= offset && pos <= offset + text.length) {
      caret += Math.max(0, pos - offset + next.length - text.length);
    } else if (offset < pos) caret += next.length + 1;
    offset += text.length + 1;
    lines[i] = next;
  }
  return { from: item.from, to: item.to, insert: lines.join('\n'), caret };
}

// Reorder adjacent siblings without moving the blank lines between them.
// Ordered lists keep the numbers of the destination slots.
function move(view, down) {
  const ctx = context(view, true);
  if (!ctx) return false;
  const { doc, item, pos } = ctx;
  const other = sibling(doc, item, down);
  if (!other) return true;
  const [a, b] = down ? [item, other] : [other, item];
  const first = rewrite(doc, b, a.prefix, numbered(b, a.number), pos);
  const last = rewrite(doc, a, b.prefix, numbered(a, b.number), pos);
  const gap = doc.sliceString(a.to, b.from);
  const insert = first.insert + gap + last.insert;
  const anchor = a.from + (down ? first.insert.length + gap.length + last.caret : first.caret);
  return apply(view, { from: a.from, to: b.to, insert }, anchor);
}

function renumber(doc, after, delta, changes) {
  if (after.number === null) return;
  for (let prev = after; ; ) {
    const next = sibling(doc, prev, true);
    if (!next || next.number !== prev.number + 1) break;
    changes.push(rewrite(doc, next, next.prefix, numbered(next, next.number + delta)));
    prev = next;
  }
}

function changeLevel(view, out) {
  const ctx = context(view, true);
  if (!ctx) return false;
  const { doc, item, pos } = ctx;
  const parent = out ? details(doc, item.node.parent.parent) : sibling(doc, item, false);
  if (!parent) return false;
  let prefix, marker;
  if (out) {
    prefix = parent.prefix;
    marker = numbered(parent, parent.number + 1);
  } else {
    const last = parent.node.lastChild;
    const child = last?.name === item.node.parent.name ? details(doc, last.lastChild) : null;
    prefix = child?.prefix ?? parent.indent;
    marker = child ? numbered(child, child.number + 1) : numbered(item, 1);
  }
  const edit = rewrite(doc, item, prefix, marker, pos);
  const changes = [];
  // Lift just this subtree. Later children stay with their original parent.
  if (out && item.to < parent.to) {
    const next = sibling(doc, item, true);
    changes.push({ from: item.from, to: next?.from ?? item.to + 1 });
    renumber(doc, item, -1, changes);
    const end = view.state.changes(changes).mapPos(parent.to);
    changes.push({ from: parent.to, insert: '\n' + edit.insert });
    renumber(doc, parent, 1, changes);
    return apply(view, changes, end + 1 + edit.caret);
  }
  changes.push(edit);
  renumber(doc, out ? parent : item, out ? 1 : -1, changes);
  return apply(view, changes, edit.from + edit.caret);
}

// After Shift+Enter CodeMirror normally keeps indenting continuation lines.
// Plain Enter should start the next sibling again.
function nextItem(view) {
  const ctx = context(view, true);
  if (!ctx || ctx.line.from === ctx.item.from || !ctx.line.text.trim()) return false;
  const { doc, item, pos } = ctx;
  const task = item.node.getChild('Task') ? '[ ] ' : '';
  const insert = '\n' + item.prefix + numbered(item, item.number + 1) + ' ' + task;
  const changes = [{ from: pos, insert }];
  renumber(doc, item, 1, changes);
  return apply(view, changes, pos + insert.length);
}

export const listKeymap = [
  { key: 'Shift-Enter', run: continueItem },
  { key: 'Enter', run: nextItem },
  { key: 'Tab', run: view => changeLevel(view, false), shift: view => changeLevel(view, true) },
  { key: 'Ctrl-ArrowUp', run: view => move(view, false) },
  { key: 'Ctrl-ArrowDown', run: view => move(view, true) },
];
