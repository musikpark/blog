import { isolateHistory } from '@codemirror/commands';
import { syntaxTree } from '@codemirror/language';
import { EditorView } from '@codemirror/view';

const pairs = new Map([
  ['--', '—'], ['...', '…'], ['<-', '←'], ['->', '→'],
  ['<=', '≤'], ['>=', '≥'], ['/=', '≠'], ['+-', '±'], ['~=', '≈'],
]);
const fractions = new Map([
  ['1/2', '½'], ['1/3', '⅓'], ['2/3', '⅔'], ['1/4', '¼'], ['3/4', '¾'],
  ['1/5', '⅕'], ['2/5', '⅖'], ['3/5', '⅗'], ['4/5', '⅘'],
  ['1/6', '⅙'], ['5/6', '⅚'], ['1/7', '⅐'], ['1/8', '⅛'], ['3/8', '⅜'],
  ['5/8', '⅝'], ['7/8', '⅞'], ['1/9', '⅑'], ['1/10', '⅒'],
]);
const protectedNodes = new Set([
  'FencedCode', 'CodeBlock', 'InlineCode', 'HTMLBlock', 'HTMLTag', 'Comment',
  'Autolink', 'URL', 'LinkTitle', 'LinkReference', 'HorizontalRule', 'HeaderMark',
]);

function inMarkup(state, pos, line) {
  const tree = syntaxTree(state);
  if (tree.length < pos) return true;
  for (let node = tree.resolveInner(pos, -1); node; node = node.parent) {
    if (protectedNodes.has(node.name)) {
      if (node.to === pos && /^(InlineCode|HTMLTag|Autolink)$/.test(node.name)) continue;
      return true;
    }
  }
  // Incomplete inline code, links and MDX props aren't always in the Markdown tree.
  if (/(?:https?:\/\/|www\.|\]\()[^\s)]*$/i.test(line) ||
      /\]\([^)]*$/.test(line) ||
      /^\s*\[[^\]]+\]:\s*\S*$/.test(line) ||
      /^\s*\|?[ :|-]*\|[ :|-]*$/.test(line)) return true;
  const context = state.sliceDoc(Math.max(0, pos - 2048), pos);
  if (/<!--(?:(?!-->)[\s\S])*$/.test(context) ||
      /<\/?[a-z][\w.:-]*\s[^<>]*$/i.test(context) ||
      /<(?:kbd|code|pre|script|style)\b[^>]*>[^<]*$/i.test(context) ||
      /\{[^{}]*$/.test(context)) return true;
  let ticks = 0;
  for (const m of line.matchAll(/\\.|`+/g)) {
    if (m[0][0] === '`') ticks = ticks === m[0].length ? 0 : ticks || m[0].length;
  }
  return ticks !== 0;
}

function replacement(left, key, right) {
  const text = left + key;
  if (key === '"' || key === "'") {
    const [open, close] = key === '"' ? '“”' : '‘’';
    if (left.endsWith(open)) return [key, close];
    const opening = !left || /[\s([{<“‘「『【—]$/.test(left);
    const inside = left.lastIndexOf(open) > left.lastIndexOf(close);
    return [key, opening || (!inside && /[가-힣]$/.test(left)) ? open : close];
  }
  if (/\d/.test(key)) {
    if (left.at(-1) !== '/' && !left.endsWith('1/1')) return;
    const raw = text.endsWith('1/10') ? '1/10' : text.slice(-3);
    if (fractions.has(raw) && !/[./\w]$/.test(text.slice(0, -raw.length)) && !/^[\d/]/.test(right)) {
      return [raw, fractions.get(raw)];
    }
    return;
  }
  const raw = text.slice(key === '.' ? -3 : -2);
  if (raw === '--' && (left.endsWith('<!-') || right.startsWith('-'))) return;
  if (pairs.has(raw)) return [raw, pairs.get(raw)];
}

// One input handler per editor. Keep the typed spelling as a separate undo step.
export function smartTypography(enabled) {
  let last;
  return EditorView.inputHandler.of((view, from, to, key, insert) => {
    const { state } = view;
    if (key.length !== 1 || !/["'.=<>/\d-]/.test(key) || view.compositionStarted ||
        from !== to || !state.selection.main.empty || state.selection.main.head !== from ||
        state.selection.ranges.length !== 1 || !enabled()) return false;

    const line = state.doc.lineAt(from);
    const left = state.sliceDoc(Math.max(line.from, from - 512), from);
    const right = state.sliceDoc(from, Math.min(line.to, from + 2));
    let result;
    // Reinterpret only a shortcut just typed here, never a pre-existing glyph.
    if (last?.doc === state.doc && last.pos === from) {
      if (fractions.has(last.raw) && /[0-9/]/.test(key)) result = [left.slice(-1) + key, last.raw + key];
      if (last.raw === '--' && key === '-') result = ['—-', '---'];
      if (last.raw === '<-' && key === '>') result = ['←>', '↔'];
    }
    if (!result) {
      result = replacement(left, key, right);
      if (!result) return false;
      const prefix = left.slice(0, left.length + 1 - result[0].length);
      if (/\\$/.test(prefix) || inMarkup(state, from, left)) return false;
    }
    const typed = insert();
    if (!typed.isUserEvent('input.type') || typed.isUserEvent('input.type.compose') ||
        typed.newSelection.main.head !== from + 1) return false;
    const [raw, glyph] = result;
    const start = from + 1 - raw.length;
    const converted = typed.state.update({
      changes: { from: start, to: from + 1, insert: glyph },
      selection: { anchor: start + glyph.length },
      annotations: isolateHistory.of('full'),
      userEvent: 'input.typography',
    });
    last = fractions.has(raw) || raw === '--' || raw === '<-'
      ? { doc: converted.newDoc, pos: start + glyph.length, raw } : undefined;
    view.dispatch([typed, converted]);
    return true;
  });
}

