import { EditorState } from '@codemirror/state';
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

// Keep the quote prefix intact when a wider or narrower marker moves a child.
function shiftIndent(text, quote, delta) {
  if (!delta || !text.trim() || !text.startsWith(quote)) return;
  const cut = delta < 0 ? Math.min(-delta, text.slice(quote.length).match(/^ */)[0].length) : 0;
  return { cut, insert: ' '.repeat(Math.max(0, delta)) };
}

// Shift the whole subtree by the change in the marker's content column.
// Keep blank separators and the relative indentation of children intact.
function rewrite(doc, item, prefix, marker, pos) {
  const lines = doc.sliceString(item.from, item.to).split('\n');
  const oldStart = item.prefix.length + item.marker.length;
  const head = prefix + marker;
  const delta = head.length - oldStart;
  const quote = item.prefix.slice(0, item.prefix.lastIndexOf('>') + 1);
  let caret = 0;
  let offset = item.from;
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i];
    let next = text;
    if (i === 0) next = head + text.slice(oldStart);
    else {
      const shift = shiftIndent(text, quote, delta);
      if (shift) next = quote + shift.insert + text.slice(quote.length + shift.cut);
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

function changeNumber(doc, item, number, changes) {
  if (item.number === number) return;
  const from = item.node.firstChild.from;
  const digits = String(number);
  const width = item.marker.length - 1;
  changes.push({ from, to: from + width, insert: digits });
  // Shift only the indentation, so a caret inside a pasted subtree stays in place.
  const delta = digits.length - width;
  if (!delta || item.to <= item.line.to) return;
  const quote = item.prefix.slice(0, item.prefix.lastIndexOf('>') + 1);
  for (let i = item.line.number + 1; i <= doc.lines; i++) {
    const line = doc.line(i);
    if (line.from >= item.to) break;
    const shift = shiftIndent(line.text, quote, delta);
    const at = line.from + quote.length;
    if (shift) changes.push({ from: at, to: at + shift.cut, insert: shift.insert });
  }
}

function renumber(doc, after, delta, changes) {
  if (after.number === null) return;
  for (let prev = after; ; ) {
    const next = sibling(doc, prev, true);
    if (!next || next.number !== prev.number + 1) break;
    changeNumber(doc, next, next.number + delta, changes);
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

// CodeMirror handles Enter. For deletion and cutting, use the old syntax tree
// to find the removed markers, then fix only their consecutive siblings.
function removedMarkers(tr, tree, from, to, end) {
  const groups = new Map();
  tree.iterate({ from, to: end, enter(ref) {
    if (ref.name !== 'ListMark') return;
    const node = ref.node.parent;
    if (node?.parent?.name !== 'OrderedList') return;
    const item = details(tr.startState.doc, node);
    if (!item || from >= item.from + item.indent.length || to < ref.from) return;

    // Deleting indentation, a digit or the space after an empty marker may
    // leave the delimiter in place. A line join can instead absorb a marker.
    const point = ref.to - 1;
    if (from > point || to <= point) {
      const mapped = tr.changes.mapPos(point, 1);
      const line = tr.newDoc.lineAt(mapped);
      const mark = /^(?: *> ?)* *\d+[.)](?= |$)/.exec(line.text);
      if (mark && line.from + mark[0].length === mapped + 1) return;
    }
    const key = node.parent.from;
    const group = groups.get(key);
    const count = group && group.item.number + 1 === item.number ? group.count + 1 : 1;
    groups.set(key, { item, count });
  } });
  return groups;
}

// Use the resulting tree: the clipboard alone can't tell a nested list from
// a code example, or which side of an existing list the insertion joined.
function pastedLists(tree, doc, from, to) {
  const lists = new Map();
  tree.iterate({ from, to, enter(ref) {
    if (ref.name !== 'ListMark' || ref.from < from || ref.to > to) return;
    const node = ref.node.parent;
    const list = node?.parent;
    if (list?.name !== 'OrderedList' || lists.has(list.from)) return;
    const item = details(doc, node);
    if (item) lists.set(list.from, item);
  } });
  return lists;
}

// Mouse selections may lack the newline CodeMirror adds to whole-line copies.
function alignPaste(tr, from, text, old) {
  if (old.from !== from && old.to !== from) return tr;
  const mark = /^((?: *> ?)* *)\d{1,9}([.)])(?: +|(?=\n|$))/;
  const source = mark.exec(text), target = mark.exec(old.text);
  if (!source || !target || (source[1] && source[1] !== target[1])) return tr;
  const node = syntaxTree(tr.startState).resolveInner(old.from + target[1].length, 1);
  if (node.name !== 'ListMark' || node.parent?.parent?.name !== 'OrderedList') return tr;

  let insert;
  if (old.from === from && source[1] === target[1] && source[2] === target[2]) {
    if (text.endsWith('\n')) return tr;
    insert = text + '\n';
  } else if (old.to === from && target[0] === old.text) {
    // Enter has already inserted the correct marker for this empty row.
    insert = text.slice(source[0].length);
    if (old.to < tr.startState.doc.length && insert.endsWith('\n')) insert = insert.slice(0, -1);
  } else return tr;
  return tr.startState.update({ changes: { from, insert }, selection: { anchor: from + insert.length },
    userEvent: 'input.paste', scrollIntoView: tr.scrollIntoView, filter: false });
}

function numberPaste(tr) {
  let range;
  tr.changes.iterChanges((from, end, _a, _b, insert) => {
    range = range === undefined ? { from, end, text: insert.toString() } : null;
  });
  if (!range || !/^(?: *> ?)* *\d{1,9}[.)](?= |$)/m.test(range.text)) return tr;
  const { from, end, text } = range;
  const old = tr.startState.doc.lineAt(from);
  if (end === from) tr = alignPaste(tr, from, text, old);
  const to = tr.changes.mapPos(end, 1);
  const doc = tr.newDoc;
  const state = tr.state;
  let tree = syntaxTree(state);
  if (tree.length < to) tree = ensureSyntaxTree(state, to, 30);
  if (!tree) return tr;
  let lists = pastedLists(tree, doc, from, to);
  if (tree.length < doc.length && [...lists.values()].some(item => item.node.parent.to >= tree.length - 1)) {
    tree = ensureSyntaxTree(state, doc.length, 40);
    if (!tree) return tr;
    lists = pastedLists(tree, doc, from, to);
  }
  const changes = [];
  for (const first of lists.values()) {
    const prev = sibling(doc, first, false);
    const pasted = [];
    let next = first;
    while (next && next.node.firstChild.to <= to) {
      pasted.push(next);
      next = sibling(doc, next, true);
    }
    if (!prev && !next) continue; // A standalone pasted list keeps its own start.
    // Prepending takes the old first number, including when replacing the first row.
    const replaced = end > from && first.from === old.from && old.text.match(/^(?: *> ?)* *(\d{1,9})[.)](?= |$)/);
    let number = prev ? prev.number + 1 : replaced ? Number(replaced[1]) : next.number;
    for (const item of pasted) changeNumber(doc, item, number++, changes);
    // Stop at an existing break in numbering, even immediately after the paste.
    if (prev && next && end === from && next.number !== prev.number + 1) continue;
    if (next && next.number !== number) {
      changeNumber(doc, next, number, changes);
      renumber(doc, next, number - next.number, changes);
    }
  }
  return changes.length ? [tr, { changes, sequential: true, annotations: isolateHistory.of('full') }] : tr;
}

export const listNumbering = EditorState.transactionFilter.of(tr => {
  if (!tr.docChanged || tr.startState.selection.ranges.length !== 1) return tr;
  if (tr.isUserEvent('input.paste')) return numberPaste(tr);
  if (!tr.isUserEvent('delete')) return tr;
  const state = tr.startState;
  const { doc } = state;
  let range;
  tr.changes.iterChanges((from, to, _a, _b, insert) => {
    // Backspace on a Markdown marker may replace it with indentation.
    if (range !== undefined || from === to || (insert.length && !/^[ \t]+$/.test(insert.toString()))) {
      range = null;
    } else range = { from, to };
  });
  if (!range) return tr;
  const { from, to } = range;
  const line = doc.lineAt(from);
  if (to <= line.to) {
    const mark = /^(?: *> ?)* *\d+[.)] */.exec(line.text);
    if (!mark || from >= line.from + mark[0].length) return tr;
  }
  const end = doc.lineAt(to).to;
  let tree = syntaxTree(state);
  if (tree.length < end) tree = ensureSyntaxTree(state, end, 30);
  if (!tree) return tr;
  let groups = removedMarkers(tr, tree, from, to, end);
  if (tree.length < doc.length && [...groups.values()].some(({ item }) => item.node.parent.to >= tree.length - 1)) {
    tree = ensureSyntaxTree(state, doc.length, 40);
    if (!tree) return tr;
    groups = removedMarkers(tr, tree, from, to, end);
  }
  const changes = [];
  for (const { item, count } of groups.values()) {
    const next = sibling(doc, item, true);
    if (next && next.node.from >= to) renumber(doc, item, -count, changes);
  }
  // One transaction maps the cursor and keeps the deletion and repair together on undo.
  return changes.length ? [tr, { changes, annotations: isolateHistory.of('full') }] : tr;
});

export const listKeymap = [
  { key: 'Shift-Enter', run: continueItem },
  { key: 'Enter', run: nextItem },
  { key: 'Tab', run: view => changeLevel(view, false), shift: view => changeLevel(view, true) },
  { key: 'Ctrl-ArrowUp', run: view => move(view, false) },
  { key: 'Ctrl-ArrowDown', run: view => move(view, true) },
];
