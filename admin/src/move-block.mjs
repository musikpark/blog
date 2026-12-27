import { isolateHistory } from '@codemirror/commands';
import { ensureSyntaxTree } from '@codemirror/language';
import { mediaBlocks } from './media.mjs';

// Recognize only complete standalone blocks. A partial component must never be split.
function units(state, cursor) {
  const { doc } = state;
  const tree = ensureSyntaxTree(state, doc.length, 75);
  if (!tree) return;
  const spans = new Map(), blocked = new Set();
  const line = pos => doc.lineAt(pos).number;
  tree.iterate({ enter(n) {
    if (n.name === 'Table' && n.node.parent?.name === 'Document') {
      spans.set(line(n.from), line(n.to));
      return false;
    }
    if (n.name !== 'FencedCode') return;
    const a = line(n.from), b = line(n.to);
    if (n.node.parent?.name !== 'Document' || n.node.getChildren('CodeMark').length < 2) {
      for (let i = a; i <= b; i++) blocked.add(i);
    } else spans.set(a, b);
    return false;
  } });
  for (const media of mediaBlocks(state.sliceDoc())) {
    if (media.kind !== 'invalid') spans.set(line(media.from), line(media.to));
  }
  const result = [], folds = [];
  for (let i = 1; i <= doc.lines; i++) {
    const text = doc.line(i).text;
    if (blocked.has(i)) { result.push({ first: i, last: i, blocked: true }); continue; }
    if (spans.has(i)) {
      result.push({ first: i, last: spans.get(i), movable: true });
      i = spans.get(i);
    } else if (/^\s*<Fold\b[^>]*>\s*$/.test(text)) {
      folds.push(result.length);
      result.push({ first: i, last: i, blocked: true });
    } else if (/^\s*<\/Fold>\s*$/.test(text) && folds.length) {
      const at = folds.pop();
      if (cursor > result[at].first && cursor < i) {
        result.push({ first: i, last: i, blocked: true });
      } else {
        result.splice(at, result.length - at, { first: result[at].first, last: i, movable: true });
      }
    } else if (text.trim()) {
      const unsafe = /^\s*(?:<\/?(?:Fold|Img(?:Collage)?|YouTube)\b|\/>|[|]|<[\w.:-]+\b)/.test(text);
      const previous = result.at(-1);
      if (!unsafe && previous && !previous.blocked && !previous.movable && previous.last === i - 1 &&
          !/^#{1,6}\s/.test(text) && !/^#{1,6}\s/.test(doc.line(previous.first).text)) previous.last = i;
      else result.push({ first: i, last: i, blocked: unsafe });
    }
  }
  return result;
}

export function moveBlock(view, direction) {
  const { state } = view;
  const { doc, selection } = state;
  if (state.readOnly || view.composing || selection.ranges.length !== 1) return false;
  const { anchor, head, from, to } = selection.main;
  const number = doc.lineAt(from).number;
  const blocks = units(state, number);
  if (!blocks) return true;
  const index = blocks.findIndex(b => b.first <= number && number <= b.last);
  const current = blocks[index];
  if (!current) return false;
  if (current.blocked) return true;
  const other = blocks[index + direction];
  // An ordinary line moving toward a component must not enter its markup.
  if (!current.movable) {
    const edge = doc.lineAt(direction < 0 ? from : to).number;
    return !!other && !!(other.movable || other.blocked) && Math.abs((direction < 0 ? other.last : other.first) - edge) === 1;
  }
  if (!other || other.blocked || to > doc.line(current.last).to) return true;
  const [a, b] = direction < 0 ? [other, current] : [current, other];
  const start = doc.line(a.first).from, end = doc.line(b.last).to;
  const leftEnd = doc.line(a.last).to, rightStart = doc.line(b.first).from;
  const left = state.sliceDoc(start, leftEnd), right = state.sliceDoc(rightStart, end);
  const gap = state.sliceDoc(leftEnd, rightStart);
  const shift = direction < 0 ? start - rightStart : right.length + gap.length;
  view.dispatch({ changes: { from: start, to: end, insert: right + gap + left },
    selection: { anchor: anchor + shift, head: head + shift }, scrollIntoView: true,
    annotations: isolateHistory.of('full') });
  return true;
}
