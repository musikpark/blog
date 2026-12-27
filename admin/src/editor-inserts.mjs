import { syntaxTree } from '@codemirror/language';
import { isolateHistory } from '@codemirror/commands';
import { codeAt, noteIndex } from './writing-tools.mjs';

export function dateText(action, now = new Date()) {
  const two = n => String(n).padStart(2, '0');
  return action === 'date' ? [now.getFullYear(), two(now.getMonth() + 1), two(now.getDate())].join('-')
    : two(now.getHours()) + ':' + two(now.getMinutes());
}

export function insertClock(view, action) {
  const { from, to } = view.state.selection.main;
  const insert = dateText(action);
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length },
    annotations: isolateHistory.of('full'), scrollIntoView: true });
}

// Preserve parameter order, percent escapes, repeated keys and fragments byte for byte.
export function cleanUrl(raw) {
  if (!/^https?:\/\/[^\s<>\\]+$/i.test(raw) || !URL.canParse(raw)) return raw;
  const hash = raw.indexOf('#'), end = hash < 0 ? raw.length : hash;
  const start = raw.indexOf('?');
  if (start < 0 || start > end) return raw;
  const parts = raw.slice(start + 1, end).split('&');
  if (parts.some(p => /^(?:x-amz-|x-goog-|sig(?:nature)?=|token=|policy=|key-pair-id=|expires=)/i.test(p))) return raw;
  const keep = parts.filter(p => !/^(?:utm_[a-z0-9_]+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid)(?:=|$)/i.test(p));
  if (keep.length === parts.length) return raw;
  return raw.slice(0, start) + (keep.length ? '?' + keep.join('&') : '') + raw.slice(end);
}

export function cleanPastedUrl(raw) {
  return typeof document !== 'undefined' && document.getElementById('clean-urls')?.checked ? cleanUrl(raw) : raw;
}

let languages;
function languageIndex() {
  return languages ??= [...document.getElementById('code-languages').options].map(option => ({
    title: option.value, hint: option.textContent.trim(), insert: option.value,
  }));
}

function rank(items, query) {
  const key = query.trim().toLowerCase();
  if (!key) return items.slice(0, 10);
  const hits = [[], [], []];
  for (const item of items) {
    const names = [item.title, ...item.hint.split(' · ')].map(s => s.toLowerCase());
    const index = names.includes(key) ? 0 : names.some(name => name.startsWith(key)) ? 1
      : names.some(name => name.includes(key)) ? 2 : -1;
    if (index >= 0) hits[index].push(item);
  }
  return hits.flat().slice(0, 10);
}

// Reuse the definitions while the user types the reference, never on normal prose edits.
let notes;
function definitions(state, from, to) {
  const { doc } = state;
  if (notes?.from === from && notes.doc.length - notes.to === doc.length - to &&
      notes.doc.slice(0, from).eq(doc.slice(0, from)) && notes.doc.slice(notes.to).eq(doc.slice(to))) {
    return notes.items;
  }
  const items = [];
  for (const { name, preview, definition } of noteIndex(state).values()) {
    if (!name || definition === from) continue;
    const title = '[^' + name + ']';
    items.push({ title, hint: name + ' · ' + preview.slice(0, 90), insert: title });
  }
  notes = { doc, from, to, items };
  return items;
}

export function extraTarget(state, getLanguages = languageIndex) {
  const { head, empty } = state.selection.main;
  if (!head || !empty || state.readOnly || state.selection.ranges.length !== 1) return;
  const line = state.doc.lineAt(head);
  const before = state.sliceDoc(Math.max(line.from, head - 128), head);
  const note = /(?<!\\)\[\^([^\[\]\r\n]*)$/.exec(before);
  if (note) {
    const from = head - note[0].length;
    const tail = state.sliceDoc(head, Math.min(line.to, head + 130));
    if (/^[^\[\]]*\]:/.test(tail) || codeAt(syntaxTree(state), from)) return;
    const to = head + (tail.startsWith(']') ? 1 : 0);
    const items = rank(definitions(state, from, to), note[1]);
    return { from, to, query: note[1], kind: 'note', items };
  }
  if (head - line.from !== before.length) return;
  const code = /^ {0,3}(?:`{3,}|~{3,})([\w+#.-]*)$/.exec(before);
  if (!code || (head < line.to && !/\s/.test(state.sliceDoc(head, head + 1)))) return;
  const marker = line.from + before.search(/[`~]/);
  const fence = syntaxTree(state).resolveInner(marker, 1);
  if (fence.name !== 'CodeMark' || fence.parent?.name !== 'FencedCode' || fence.parent.firstChild.from !== marker) return;
  const query = code[1];
  const items = rank(getLanguages(), query);
  // Enter after a complete ID, alias or bare fence should still start a code line.
  return { from: head - query.length, to: head, query, kind: 'language', items };
}
