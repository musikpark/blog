import { foldable, foldedRanges, foldEffect } from '@codemirror/language';
import { EditorView } from '@codemirror/view';
import { documentHeadings } from './outline.mjs';

const storageKey = 'musik.editor.places';
export function positions() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || '[]');
    if (Array.isArray(saved)) return saved.filter(p => p && typeof p.key === 'string').slice(0, 30);
  } catch {}
  return [];
}
export function positionKey(form) {
  const { original, revision, id } = form.dataset;
  return revision ? 'draft=' + id : original ? 'post=' + encodeURIComponent(original) : null;
}

export function rememberPosition(view, form, explicitLine, isPersonal = () => false) {
  let timer, touched = false;
  const last = positions().find(p => p.key === positionKey(form) && !!p.personal === isPersonal());
  const { doc } = view.state;
  if (!explicitLine && last && Number.isInteger(last.pos) && last.pos >= 0 && last.pos <= doc.length) {
    const effects = [];
    if (last.length === doc.length && Array.isArray(last.folds)) {
      for (const number of last.folds.slice(0, 100)) {
        if (!Number.isInteger(number) || number < 1 || number > doc.lines) continue;
        const line = doc.line(number);
        const range = foldable(view.state, line.from, line.to);
        if (range && !(last.pos > range.from && last.pos < range.to)) effects.push(foldEffect.of(range));
      }
    }
    view.dispatch({ selection: { anchor: last.pos }, effects: [...effects, EditorView.scrollIntoView(last.pos, { y: 'center' })] });
    if (last.length === doc.length && Number.isFinite(last.scroll)) {
      requestAnimationFrame(() => {
        if (touched) return;
        view.scrollDOM.scrollTop = last.scroll;
        if (Number.isFinite(last.page)) window.scrollTo(0, last.page);
      });
    }
  }
  function store() {
    clearTimeout(timer);
    const key = positionKey(form);
    if (!key) return;
    const { doc, selection } = view.state;
    const folds = [];
    for (const it = foldedRanges(view.state).iter(); it.value && folds.length < 100; it.next()) {
      folds.push(doc.lineAt(it.from).number);
    }
    const entry = { key, personal: isPersonal(), pos: selection.main.head, length: doc.length, folds,
      scroll: view.scrollDOM.scrollTop, page: window.scrollY };
    try { localStorage.setItem(storageKey, JSON.stringify([entry, ...positions().filter(p => p.key !== key)].slice(0, 30))); } catch {}
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(store, 700);
  }
  view.scrollDOM.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('pagehide', store);
  document.addEventListener('visibilitychange', () => { if (document.hidden) store(); });
  function update(update) {
    if (update.docChanged || update.selectionSet || foldedRanges(update.startState) !== foldedRanges(update.state)) {
      touched = true;
      schedule();
    }
  }
  return { store, update };
}

export function previewHeading(state) {
  return documentHeadings(state).findLast(h => h.from <= state.selection.main.head);
}

export function alignPreview(doc, heading) {
  if (!heading) return;
  const headings = [...doc.querySelectorAll('.post-content :is(h1,h2,h3,h4,h5,h6)')];
  const node = headings.find(h => h.id === heading.slug) ?? headings.find(h => h.textContent.trim() === heading.title);
  if (!node) return;
  for (let el = node.parentElement; el; el = el.parentElement) {
    if (el.tagName === 'DETAILS') el.open = true;
  }
  node.scrollIntoView({ block: 'start' });
  doc.defaultView?.scrollBy(0, -20);
}
