import { cleanPastedUrl } from './editor-inserts.mjs';
import { isolateHistory } from '@codemirror/commands';
import { markdownLanguage } from '@codemirror/lang-markdown';
import { syntaxTree } from '@codemirror/language';

const formats = {
  bold:   ['**', '**'],
  italic: ['*', '*'],
  private: ['<private>', '</private>'],
  mark:   ['<mark>', '</mark>'],
  kbd:    ['<kbd>', '</kbd>'],
  strike: ['~~', '~~'],
};

const plain = { KeyB: 'bold', KeyI: 'italic', KeyK: 'link', KeyM: 'mark' };
const alt = { KeyB: 'kbd', KeyK: 'wiki', KeyF: 'footnote' };

export function formatShortcut(event) {
  if (event.isComposing || event.keyCode === 229 || !(event.ctrlKey || event.metaKey) ||
      event.getModifierState('AltGraph')) return;
  // Use physical keys so the same combinations work in Korean input mode.
  if (event.shiftKey) return !event.altKey && event.code === 'KeyX' ? 'strike' : undefined;
  return (event.altKey ? alt : plain)[event.code];
}

// The visual table widget already escapes pipes on serialization. Raw
// Markdown tables need the same protection for both shortcuts and completion.
export function inMarkdownTable(state, from) {
  for (let node = syntaxTree(state).resolveInner(from, 1); node; node = node.parent) {
    if (node.name === 'Table') return true;
  }
  return false;
}

export function wikiInBody(state, from, insert) {
  return insert.includes('|') && inMarkdownTable(state, from) ? insert.replace('|', '\\|') : insert;
}

function linkEdit(name, from, to, content, url) {
  if (name === 'wiki') {
    const insert = content ? '[[slug|' + content + ']]' : '[[slug]]';
    return { from, to, insert, anchor: from + 2, head: from + 6 };
  }
  const label = content || '링크 이름';
  const insert = '[' + label + '](' + (url || 'https://') + ')';
  if (url) {
    const end = from + insert.length;
    return { from, to, insert, anchor: end, head: end };
  }
  const anchor = from + (content ? label.length + 3 : 1);
  return { from, to, insert, anchor, head: anchor + (content ? 8 : label.length) };
}

// Match CodeMirror's fallback for browsers that provide only a link target.
function clipboardText(clipboard) {
  return clipboard.getData('text/plain') || clipboard.getData('text/uri-list') || '';
}

// Allow ordinary pastes, copied cell ranges, files and code examples to pass through.
export function pastedLink(clipboard, text) {
  if (!clipboard || clipboard.files?.length || clipboard.types?.includes('application/x-musik-table') ||
      !text.trim() || /[\r\n\[\]]|^https?:\/\//i.test(text.trim())) return;
  const url = clipboardText(clipboard).trim();
  if (!/^https?:\/\/[^\s<>\\]+$/i.test(url) || !URL.canParse(url)) return;
  return cleanPastedUrl(url).replace(/[()|]/g, ch => '%' + ch.charCodeAt(0).toString(16).toUpperCase());
}

// Only parse a cell after confirming a single URL was pasted over text.
// For body edits CodeMirror already maintains the Markdown syntax tree.
function insideMarkup(tree, from, to, allowWhole = false) {
  for (const [pos, side] of [[from, 1], [to, -1]]) {
    for (let node = tree.resolveInner(pos, side); node; node = node.parent) {
      if (allowWhole && from <= node.from && to >= node.to) continue;
      if (['Link', 'Image', 'InlineCode', 'FencedCode', 'CodeBlock', 'HTMLTag', 'Autolink'].includes(node.name)) return true;
    }
  }
  return false;
}

export function pastedCellLink(clipboard, input) {
  const { selectionStart: from, selectionEnd: to, value } = input;
  if (from === to) return;
  const url = pastedLink(clipboard, value.slice(from, to));
  if (!url || insideMarkup(markdownLanguage.parser.parse(value), from, to)) return;
  return url;
}

export function pasteBodyLink(view, clipboard) {
  const { state } = view;
  const { from, to } = state.selection.main;
  if (view.composing || state.readOnly || state.selection.ranges.length !== 1) return false;
  if (from === to) {
    if (!clipboard || clipboard.files?.length) return false;
    const raw = clipboardText(clipboard);
    const insert = cleanPastedUrl(raw);
    if (insert === raw || insideMarkup(syntaxTree(state), from, to)) return false;
    view.dispatch({ changes: { from, insert }, selection: { anchor: from + insert.length },
      annotations: isolateHistory.of('full'), scrollIntoView: true });
    return true;
  }
  const url = pastedLink(clipboard, state.sliceDoc(from, to));
  if (!url || insideMarkup(syntaxTree(state), from, to)) return false;
  formatBody(view, 'link', url);
  return true;
}

// A table supplies its own changed range. Both the reference and definition
// belong to the same transaction so a single undo removes both.
export function insertFootnote(view, change) {
  const { doc, selection } = view.state;
  const used = new Set(Array.from(doc.toString().matchAll(/\[\^(\d+)\]/g), m => m[1]));
  let number = 1;
  while (used.has(String(number))) number++;
  const ref = '[^' + number + ']';
  const pos = selection.main.to;
  const edit = change ? change(ref) : { from: pos, to: pos, insert: ref };
  const suffix = '\n\n' + ref + ': ';
  const sample = '각주 내용';
  const anchor = doc.length + edit.insert.length - (edit.to - edit.from) + suffix.length;
  view.dispatch({
    changes: [edit, { from: doc.length, insert: suffix + sample }],
    selection: { anchor, head: anchor + sample.length }, scrollIntoView: true,
    annotations: isolateHistory.of('full'),
  });
  // Record the destination for redo. Otherwise CodeMirror maps the old
  // selection through the changes, which may select unrelated text after a table.
  view.dispatch({ selection: view.state.selection });
  view.focus();
}

// Use the same offsets for a CodeMirror document and a table textarea.
export function inlineEdit(name, from, to, slice, url) {
  const text = slice(from, to);
  if (text.trim()) {
    from += text.length - text.trimStart().length;
    to -= text.length - text.trimEnd().length;
  }
  const content = slice(from, to);
  if (name === 'link' || name === 'wiki') return linkEdit(name, from, to, content, url);
  let [open, close] = formats[name];
  if (name === 'private' && (content.includes('\n') ||
      (/^(?:#{1,6} |<[A-Z]|[-+*] |> |\d+[.)] )/.test(content) &&
       (!from || slice(from - 1, from) === '\n') && !slice(to, to + 1).trim()))) {
    open += '\n';
    close = '\n' + close;
  }
  const before = slice(Math.max(0, from - Math.max(3, open.length)), from);
  const after = slice(to, to + Math.max(3, close.length));
  const wrapped = (a, b) => {
    if (!a.endsWith(open) || !b.startsWith(close)) return false;
    // A pair of stars is bold. A triple includes italic too.
    return name !== 'italic' || !(a.endsWith('**') && b.startsWith('**')) ||
      (a.endsWith('***') && b.startsWith('***'));
  };
  if (wrapped(before, after)) {
    from -= open.length;
    to += close.length;
    return { from, to, insert: content, anchor: from, head: from + content.length };
  }
  const inner = content.slice(open.length, -close.length);
  if (content.startsWith(open) && content.endsWith(close) &&
      content.length >= open.length + close.length && !inner.includes(close) &&
      !(name === 'italic' && content.startsWith('**') && content.endsWith('**'))) {
    const insert = inner;
    return { from, to, insert, anchor: from, head: from + insert.length };
  }
  if (from === to && after.startsWith(close) &&
      (open !== close || slice(0, from).split('\n').pop().includes(open)) &&
      !(name === 'italic' && after.startsWith('**') && !after.startsWith('***'))) {
    // The shortcut also lets the writer leave a just-typed span.
    const anchor = to + close.length;
    return { anchor, head: anchor };
  }
  const anchor = from + open.length;
  return { from, to, insert: open + content + close, anchor, head: anchor + content.length };
}

export function formatBody(view, name, url = '') {
  const { state } = view;
  if (state.readOnly || view.composing || state.selection.ranges.length !== 1) return;
  if (name === 'footnote') return insertFootnote(view);
  const { from, to } = state.selection.main;
  if (name === 'private') {
    // A marker inside code would be a visible example. Allow wrapping
    // the entire code block or link, never just its contents.
    if (insideMarkup(syntaxTree(state), from, to, true)) return false;
    const first = state.doc.lineAt(from), last = state.doc.lineAt(to);
    if (first.number !== last.number && (state.doc.sliceString(first.from, from).trim() ||
        (to !== last.from && state.doc.sliceString(to, last.to).trim()))) return false;
  }
  const edit = inlineEdit(name, from, to, (a, b) =>
    state.doc.sliceString(a, Math.min(b, state.doc.length)), url);
  if (name === 'wiki') edit.insert = wikiInBody(state, edit.from, edit.insert);
  const { anchor, head, insert, ...change } = edit;
  view.dispatch({
    changes: insert === undefined ? undefined : { ...change, insert },
    selection: { anchor, head }, scrollIntoView: true,
    annotations: isolateHistory.of('full'),
  });
}

export function formatCell(input, name, url = '') {
  if (name === 'private' && insideMarkup(markdownLanguage.parser.parse(input.value),
      input.selectionStart, input.selectionEnd, true)) return false;
  const edit = inlineEdit(name, input.selectionStart, input.selectionEnd, (a, b) => input.value.slice(a, b), url);
  if (edit.insert !== undefined) {
    input.setRangeText(edit.insert, edit.from, edit.to, 'end');
  }
  input.setSelectionRange(edit.anchor, edit.head);
  return edit.insert !== undefined;
}
