import { syntaxTree } from '@codemirror/language';

// Both preview fields inspect the same immutable transaction. Cache misses
// too, without keeping the transaction or its document alive.
const edits = new WeakMap();
export function editedBlock(tr) {
  if (!edits.has(tr)) edits.set(tr, inspectEdit(tr));
  return edits.get(tr);
}

// Only trust a single-line change inside one stable top-level block.
// Partial parses, line joins and structural edits need a fresh index.
function inspectEdit(tr) {
  const before = tr.startState, after = tr.state;
  const oldTree = syntaxTree(before), tree = syntaxTree(after);
  if (oldTree.length !== before.doc.length || tree.length !== after.doc.length) return;
  let change, multiple = false;
  tr.changes.iterChangedRanges((from, to, start, end) => {
    if (change) multiple = true;
    change = { from, to, start, end };
  });
  if (!change || multiple) return;
  const { from, to, start, end } = change;
  function blockAt(state, tree, a, b) {
    const line = state.doc.lineAt(a);
    if (b > line.to || !line.length) return;
    let node = tree.resolve(a, a === line.to ? -1 : 1);
    while (node.parent && !node.parent.type.isTop) node = node.parent;
    if (node.parent && node.from <= a && node.to >= b) return node;
  }
  const old = blockAt(before, oldTree, from, to);
  if (!old) return;
  if (old.name === 'FencedCode') {
    // Opening and closing lines determine whether the preview exists.
    if (from <= before.doc.lineAt(old.from).to || to >= before.doc.lineAt(old.to).from) return;
  } else if (old.name !== 'Paragraph' && old.name !== 'Table') return;
  const next = blockAt(after, tree, start, end);
  if (next?.name === old.name && next.from === old.from &&
      next.to === old.to + after.doc.length - before.doc.length) return next;
}
