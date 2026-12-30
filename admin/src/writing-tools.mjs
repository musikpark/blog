import { closeBrackets, closeBracketsKeymap, insertBracket } from '@codemirror/autocomplete';
import { EditorView, hoverTooltip, keymap } from '@codemirror/view';
import { EditorState, Prec } from '@codemirror/state';
import { foldAll, unfoldAll, foldedRanges, unfoldEffect, foldService, foldGutter, foldKeymap, syntaxTree, ensureSyntaxTree } from '@codemirror/language';
import { isolateHistory } from '@codemirror/commands';
import { search, searchKeymap, openSearchPanel, closeSearchPanel, searchPanelOpen } from '@codemirror/search';
import { jump } from './outline.mjs';

export const japanesePairs = {
  '「': '」', '『': '』', '【': '】', '（': '）', '［': '］', '｛': '｝',
  '〈': '〉', '《': '》', '〔': '〕', '〖': '〗',
};
export const japaneseClosers = Object.values(japanesePairs).join('');
export const pairBefore = ')]}:;>' + japaneseClosers + '、。！？：；，．';
const bracketConfig = { brackets: ['(', '[', '{', ...Object.keys(japanesePairs)], before: pairBefore };
const pairs = { '(': ')', '[': ']', '{': '}', ...japanesePairs, '“': '”', '‘': '’',
  '"': '"', "'": "'", '*': '*', '_': '_', '`': '`', '~': '~' };

export function wrap(text, key, smart) {
  if (!text || !Object.hasOwn(pairs, key)) return;
  if (smart && key === '"') key = '“';
  if (smart && key === "'") key = '‘';
  return key + text + pairs[key];
}

export function codeAt(tree, pos) {
  for (let n = tree.resolveInner(pos, 1); n; n = n.parent) {
    if (['FencedCode', 'InlineCode', 'CodeBlock', 'HTMLTag'].includes(n.name)) return true;
  }
  return false;
}

const wrapSelection = enabled => EditorView.inputHandler.of((view, from, to, key) => {
  const { state } = view;
  if (key.length !== 1 || from === to || state.readOnly || view.compositionStarted ||
      state.selection.ranges.length !== 1 || state.selection.main.from !== from ||
      state.selection.main.to !== to || codeAt(syntaxTree(state), from)) return false;
  const insert = wrap(state.sliceDoc(from, to), key, enabled());
  if (!insert) return false;
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + 1, head: to + 1 },
    annotations: isolateHistory.of('full'), userEvent: 'input.wrap', scrollIntoView: true });
  return true;
});

// Use the pre-composition selection: the IME has already replaced it by
// the time it commits. Reuse CodeMirror's pairing decision and closer tracking.
export function completeJapanesePair(before, state, key) {
  if (key?.length !== 1 || !(japanesePairs[key] || japaneseClosers.includes(key)) ||
      !before || before.readOnly || state.readOnly || before.selection.ranges.length !== 1 ||
      state.selection.ranges.length !== 1 || !state.selection.main.empty) return;
  const { from, to } = before.selection.main;
  if (state.doc.length !== before.doc.length - (to - from) + 1 ||
      state.selection.main.head !== from + 1 || state.sliceDoc(from, from + 1) !== key) return;
  const pair = insertBracket(before, key);
  if (!pair) return;
  const open = Object.hasOwn(japanesePairs, key);
  // The opening character is already in the document. For an explicitly
  // typed closer, consume the tracked one directly after the caret.
  const pos = from + 1;
  if (!open && state.sliceDoc(pos, pos + 1) !== key) return;
  return {
    changes: open ? { from: pos, insert: before.sliceDoc(from, to) + japanesePairs[key] }
      : { from: pos, to: pos + 1 },
    selection: pair.newSelection, effects: pair.effects,
    userEvent: 'input.type.compose',
  };
}

function japaneseComposition() {
  let start;
  return EditorView.domEventObservers({
    compositionstart(_, view) {
      start = view.state;
    },
    compositionend({ data }, view) {
      const before = start;
      start = null;
      if (!before || data?.length !== 1 || !(japanesePairs[data] || japaneseClosers.includes(data))) return;
      // Wait for CodeMirror to flush the final DOM mutation (browser-dependent).
      setTimeout(() => {
        if (start || view.destroyed || view.compositionStarted || !view.hasFocus) return;
        const spec = completeJapanesePair(before, view.state, data);
        if (spec) view.dispatch(spec);
      }, 0);
    },
  });
}

export function insertFold(view, command) {
  const { state } = view;
  const { from, to } = command ?? state.selection.main;
  const prefix = (state.doc.lineAt(from).from === from ? '' : '\n\n') + '<Fold title="';
  const title = '자세히 보기';
  const insert = prefix + title + '">\n\n' + (command ? '내용' : state.sliceDoc(from, to) || '내용') +
    '\n\n</Fold>' + (state.doc.lineAt(to).to === to ? '\n' : '\n\n');
  const anchor = from + prefix.length;
  view.dispatch({ changes: { from, to, insert }, selection: { anchor, head: anchor + title.length },
    annotations: isolateHistory.of('full'), scrollIntoView: true });
  view.focus();
}

// CodeMirror supplies list-item folding. A heading spans its lower-level siblings.
export function sectionFold(state, start, end) {
  const first = syntaxTree(state).resolve(start, 1);
  let heading = first;
  while (heading && !/^(ATX|Setext)Heading/.test(heading.name)) heading = heading.parent;
  if (!heading || heading.from !== start) return null;
  const tree = syntaxTree(state);
  let last = heading;
  const depth = +heading.name.slice(-1);
  while (last.nextSibling) {
    const next = last.nextSibling;
    if (/^(ATX|Setext)Heading/.test(next.name) && +next.name.slice(-1) <= depth) break;
    last = next;
  }
  if (!last.nextSibling && tree.length < state.doc.length) return null;
  return last.to > end ? { from: end, to: last.to } : null;
}

const noteCache = new WeakMap();
export function noteIndex(state) {
  let notes = noteCache.get(state.doc);
  if (!notes) {
    notes = new Map();
    const tree = ensureSyntaxTree(state, state.doc.length, 50) ?? syntaxTree(state);
    for (const token of state.doc.toString().matchAll(/(?<!\\)\[\^([^\]\n]+)\]/g)) {
      if (codeAt(tree, token.index)) continue;
      const id = token[1].trim().toLowerCase();
      const record = notes.get(id) ?? { refs: [] };
      const row = state.doc.lineAt(token.index);
      const tail = row.text.slice(token.index - row.from + token[0].length);
      if (/^ {0,3}$/.test(row.text.slice(0, token.index - row.from)) && tail.startsWith(':')) {
        record.name = token[1];
        record.definition = token.index;
        record.preview = tail.slice(1).trim();
        for (let i = row.number + 1; i <= state.doc.lines; i++) {
          const next = state.doc.line(i).text;
          if (!/^(?: {4}|\t)/.test(next)) break;
          record.preview += '\n' + next.trim();
        }
      } else record.refs.push(token.index);
      notes.set(id, record);
    }
    noteCache.set(state.doc, notes);
  }
  return notes;
}

export function noteAt(state, pos) {
  const line = state.doc.lineAt(pos);
  for (const m of line.text.matchAll(/(?<!\\)\[\^([^\]\n]+)\]/g)) {
    const from = line.from + m.index;
    if (pos < from || pos >= from + m[0].length) continue;
    const notes = noteIndex(state);
    const note = notes.get(m[1].trim().toLowerCase());
    if (!note || (note.definition !== from && !note.refs.includes(from))) return;
    return { ...note, from, to: from + m[0].length, isDefinition: note.definition === from };
  }
}

const noteTips = hoverTooltip((view, pos) => {
  const note = noteAt(view.state, pos);
  if (!note) return null;
  const hint = note.isDefinition ? (note.refs.length ? 'Ctrl+클릭 · 본문으로 돌아가기' : '본문에서 인용하지 않은 비고')
    : note.definition == null ? '각주 정의가 없습니다' : (note.preview || '각주') + '\nCtrl+클릭 · 각주로 이동';
  return { pos: note.from, end: note.to, above: true, create() {
    const dom = document.createElement('div');
    dom.className = 'note-tip';
    dom.textContent = hint;
    return { dom };
  } };
}, { hoverTime: 350 });

function footnoteClicks() {
  let last;
  return EditorView.domEventHandlers({
    mousedown(event, view) {
      if (!(event.ctrlKey || event.metaKey) || event.button !== 0) return false;
      const pos = view.posAtCoords(event);
      if (pos == null) return false;
      const note = noteAt(view.state, pos);
      if (!note) return false;
      const target = note.isDefinition ? (note.refs.includes(last) ? last : note.refs[0]) : note.definition;
      if (target == null) return false;
      if (!note.isDefinition) last = note.from;
      event.preventDefault();
      jump(view, target);
      return true;
    },
  });
}

export function writingTools(enabled) {
  return [
    wrapSelection(enabled),
    japaneseComposition(),
    EditorState.languageData.of(() => [{ closeBrackets: bracketConfig }]),
    closeBrackets(), Prec.high(keymap.of(closeBracketsKeymap)),
    noteTips, Prec.high(footnoteClicks()),
    foldService.of(sectionFold), foldGutter({ openText: '▾', closedText: '▸' }),
    // A match can end exactly at the fold boundary, outside the automatic head check.
    EditorState.transactionExtender.of(tr => {
      if (!tr.selection || tr.docChanged || !searchPanelOpen(tr.startState)) return null;
      const { from, to } = tr.newSelection.main;
      const effects = [];
      foldedRanges(tr.startState).between(from, to, (a, b) => {
        if (a < to && b > from) effects.push(unfoldEffect.of({ from: a, to: b }));
      });
      return effects.length ? { effects } : null;
    }),
    search({ top: true, scrollToMatch: range => EditorView.scrollIntoView(range, { y: 'center' }) }),
    EditorState.phrases.of({
      'Fold line': '접기', 'Unfold line': '펼치기', Find: '찾기', Replace: '바꿀 내용', next: '다음', previous: '이전', all: '모두 선택',
      'match case': '대소문자 구분', regexp: '정규식', 'by word': '단어 단위',
      replace: '바꾸기', 'replace all': '모두 바꾸기', close: '닫기', fold: '접기', unfold: '펼치기',
    }),
    keymap.of([...foldKeymap, ...searchKeymap]),
  ];
}

export function setupNavigation(view, widgets) {
  const fold = document.getElementById('toggle-folds');
  const find = document.getElementById('find-text');
  const hasFolds = state => foldedRanges(state).size > 0;
  fold.onclick = () => {
    (hasFolds(view.state) ? unfoldAll : foldAll)(view);
    view.focus();
  };
  function showSearch(replace = false) {
    openSearchPanel(view);
    const field = view.dom.querySelector(replace ? 'input[name=replace]' : 'input[name=search]');
    field?.focus();
    field?.select();
    view.dom.scrollIntoView({ block: 'center' });
  }
  find.onclick = () => {
    if (searchPanelOpen(view.state)) closeSearchPanel(view);
    else showSearch();
  };

  // Browser find cannot see virtualized lines. Search the source, including replaced blocks.
  window.addEventListener('keydown', event => {
    if (event.isComposing || event.altKey || event.shiftKey || !(event.ctrlKey || event.metaKey) ||
        !['KeyF', 'KeyH'].includes(event.code) || document.querySelector('dialog[open]')) return;
    if (event.target.closest?.('input, textarea, select') && !view.dom.contains(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    showSearch(event.code === 'KeyH');
  }, true);
  return update => {
    const folded = hasFolds(update.state);
    if (folded !== hasFolds(update.startState)) {
      fold.setAttribute('aria-label', folded ? '모두 펼치기' : '모두 접기');
      fold.title = folded ? '모두 펼치기 (Ctrl+Alt+])' : '모두 접기 (Ctrl+Alt+[)';
      fold.querySelector('path').setAttribute('d', folded ? 'm5 8 5-5 5 5m-10 4 5 5 5-5' : 'm5 3 5 5 5-5m-10 14 5-5 5 5');
    }
    const open = searchPanelOpen(update.state);
    if (open === searchPanelOpen(update.startState)) return;
    find.setAttribute('aria-expanded', String(open));
    queueMicrotask(() => {
      view.dom.classList.toggle('searching', open);
      const pos = view.state.selection.main.head;
      view.dispatch({ effects: [...widgets(open), EditorView.scrollIntoView(pos, { y: 'center' })] });
      view.dom.scrollIntoView({ block: 'center' });
    });
  };
}
