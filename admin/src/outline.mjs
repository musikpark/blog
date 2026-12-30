import { rubyParts } from './ruby.mjs';
import { decodeNamedCharacterReference } from 'decode-named-character-reference';
import Slugger from 'github-slugger';
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { EditorView } from '@codemirror/view';
import { isolateHistory } from '@codemirror/commands';

// Strip only tokens recognized as markup. Underscores inside words and code are literal.
function headingText(doc, heading) {
  let pos = heading.from, text = '';
  function replace(node, value = '') {
    text += doc.sliceString(pos, node.from) + value;
    pos = node.to;
  }
  heading.cursor().iterate(node => {
    if (/^(HeaderMark|EmphasisMark|StrikethroughMark|CodeMark|HTMLTag|LinkMark|URL|LinkTitle|LinkLabel|Image)$/.test(node.name)) {
      replace(node);
      return false;
    }
    if (node.name === 'Ruby') {
      const { base, reading } = rubyParts(doc.sliceString(node.from, node.to));
      replace(node, base + reading);
    }
    if (node.name === 'Escape') replace(node, doc.sliceString(node.from + 1, node.to));
    if (node.name === 'Entity') {
      const raw = doc.sliceString(node.from, node.to);
      const ref = raw.slice(1, -1);
      const n = /^#x/i.test(ref) ? parseInt(ref.slice(2), 16) : Number(ref.slice(1));
      const value = ref[0] !== '#' ? decodeNamedCharacterReference(ref)
        : n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '\uFFFD';
      replace(node, value || raw);
    }
    if (node.name === 'Link' && doc.sliceString(Math.max(0, node.from - 1), node.from) === '[' &&
        doc.sliceString(node.to, node.to + 1) === ']') {
      replace({ from: node.from - 1, to: node.to + 1 }, doc.sliceString(node.from + 1, node.to - 1).split('|').at(-1));
      return false;
    }
  });
  return (text + doc.sliceString(pos, heading.to)).trim();
}

const cache = new WeakMap();
export function documentHeadings(state) {
  const tree = ensureSyntaxTree(state, state.doc.length, 35) ?? syntaxTree(state);
  if (cache.has(tree)) return cache.get(tree);
  const slugger = new Slugger();
  const result = [];
  tree.iterate({ enter(node) {
    if (node.name === 'Document') return;
    const match = /^(ATX|Setext)Heading(\d)$/.exec(node.name);
    if (!match) return false;
    const title = headingText(state.doc, node.node);
    const depth = Number(match[2]);
    const skipped = depth > (result.at(-1)?.depth ?? 1) + 1;
    result.push({ from: node.from, depth, skipped, title, slug: slugger.slug(title) });
    return false;
  } });
  cache.set(tree, result);
  return result;
}

export function jump(view, anchor) {
  view.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: 'center' }) });
  view.focus();
  view.dom.scrollIntoView({ block: 'center' });
}

// Move whole sibling sections, including their child sections, without reserializing MDX.
export function moveSection(view, items, start, target, after) {
  const { state } = view;
  const a = items[start], b = items[target];
  if (!a || !b || a.depth !== b.depth || a === b || state.readOnly) return;
  if (items.slice(Math.min(start, target), Math.max(start, target)).some(h => h.depth < a.depth)) return;
  const end = item => items.find(h => h.from > item.from && h.depth <= item.depth)?.from ?? state.doc.length;
  if (!ensureSyntaxTree(state, state.doc.length, 50) || documentHeadings(state).length !== items.length) return;
  const to = end(a);
  const dest = after ? end(b) : b.from;
  if (dest >= a.from && dest <= to) return;
  const from = Math.min(a.from, dest);
  const first = state.sliceDoc(from, dest < a.from ? a.from : to);
  const last = state.sliceDoc(dest < a.from ? a.from : to, Math.max(dest, to));
  // Never detach a closing tag from the opening tag in another section.
  const tags = /<\/?(?:Fold|details|div|section|aside|blockquote)\b[^>]*>/gi;
  function balanced(text) {
    let depth = 0;
    for (const [tag] of text.matchAll(tags)) {
      if (tag.endsWith('/>')) continue;
      depth += tag.startsWith('</') ? -1 : 1;
      if (depth < 0) return false;
    }
    return depth === 0;
  }
  if (!balanced(first) || !balanced(last)) return;
  // Keep the separator between sections, including when the final section lacks a newline.
  const left = first.replace(/\n+$/, '');
  const right = last.replace(/\n+$/, '');
  const gap = first.slice(left.length);
  const anchor = dest < a.from ? from : from + right.length + gap.length;
  const insert = right + gap + left + last.slice(right.length);
  view.dispatch({ changes: { from, to: Math.max(dest, to), insert },
    selection: { anchor }, scrollIntoView: true, annotations: isolateHistory.of('full') });
  view.focus();
}

export function setupOutline(view) {
  const nav = document.getElementById('editor-outline');
  const wide = matchMedia('(min-width: 1460px)');
  let items = [], doc, dragging, selected, timer;
  function mark(pos = view.state.selection.main.head) {
    const current = items.findLastIndex(h => h.from <= pos);
    const next = nav.children[current + 1];
    if (selected === next) return;
    selected?.removeAttribute('aria-current');
    selected = next;
    if (!next) return;
    next.setAttribute('aria-current', 'location');
    if (next.offsetTop < nav.scrollTop) nav.scrollTop = next.offsetTop;
    if (next.offsetTop + next.offsetHeight > nav.scrollTop + nav.clientHeight)
      nav.scrollTop = next.offsetTop + next.offsetHeight - nav.clientHeight;
  }
  function draw() {
    if (!wide.matches) return;
    doc = view.state.doc;
    const next = documentHeadings(view.state);
    const same = next.length === items.length && next.every((h, i) =>
      h.title === items[i].title && h.depth === items[i].depth);
    items = next;
    if (same) return mark();
    const entries = items.map((h, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = button.title = h.title || '제목 없음';
      button.style.paddingLeft = (8 + Math.max(0, h.depth - 2) * 13) + 'px';
      if (h.skipped) {
        button.dataset.skipped = 'true';
        button.title = '제목 단계 건너뛰기 · H' + (items[i - 1]?.depth ?? 1) + ' → H' + h.depth;
        button.setAttribute('aria-label', button.title + ' · ' + button.textContent);
      }
      button.draggable = true;
      button.onclick = () => { if (doc === view.state.doc) jump(view, items[i].from); };
      button.ondragstart = e => {
        dragging = i;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('application/x-musik-heading', String(i));
      };
      button.ondragend = () => { dragging = undefined; };
      button.ondragover = e => {
        if (dragging == null || items[dragging]?.depth !== h.depth) return;
        e.preventDefault();
        button.dataset.drop = e.clientY > button.getBoundingClientRect().top + button.offsetHeight / 2 ? 'after' : 'before';
      };
      button.ondragleave = () => { delete button.dataset.drop; };
      button.ondrop = e => {
        e.preventDefault();
        if (doc === view.state.doc && dragging != null)
          moveSection(view, items, dragging, i, button.dataset.drop === 'after');
        delete button.dataset.drop;
        dragging = undefined;
      };
      return button;
    });
    nav.replaceChildren(nav.firstElementChild, ...entries);
    nav.hidden = !items.length;
    mark();
  }
  nav.firstElementChild.onclick = () => jump(view, 0);
  let frame;
  function followScroll() {
    if (!wide.matches || frame || doc !== view.state.doc || !items.length) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const rect = view.scrollDOM.getBoundingClientRect();
      const y = Math.max(0, rect.top) + 18;
      const cursor = view.state.selection.main.head;
      const coords = view.coordsAtPos(cursor);
      if (coords && coords.bottom >= y - 18 && coords.top < Math.min(rect.bottom, innerHeight)) return mark(cursor);
      if (y < Math.min(rect.bottom, innerHeight)) {
        const line = view.lineBlockAtHeight(Math.max(0, y - view.documentTop));
        mark(line.from);
      }
    });
  }
  view.scrollDOM.addEventListener('scroll', followScroll, { passive: true });
  window.addEventListener('scroll', followScroll, { passive: true });
  wide.addEventListener('change', draw);
  draw();
  return update => {
    if (!wide.matches) return;
    if (!update) return draw();
    if (update.docChanged || syntaxTree(update.state) !== syntaxTree(update.startState)) {
      clearTimeout(timer);
      timer = setTimeout(draw, 180);
    } else if (update.selectionSet) mark();
  };
}

export function setupBacklinks() {
  const panel = document.getElementById('backlinks');
  if (!panel) return;
  const content = panel.querySelector('div');
  let edition;
  let pending;
  async function load() {
    if (!panel.open || !edition) return;
    pending?.abort();
    const { signal } = pending = new AbortController();
    const current = edition;
    content.textContent = '불러오는 중…';
    try {
      const res = await fetch('/api/link-posts/?edition=' + current +
        '&backlinks=' + encodeURIComponent(panel.dataset.slug), { signal });
      if (!res.ok) throw Error();
      const posts = await res.json();
      if (signal.aborted) return;
      content.textContent = posts.length ? '' : '이 글을 참조하는 글이 없습니다.';
      for (const post of posts) {
        const link = document.createElement('a');
        link.textContent = post.title;
        link.href = '/write/?post=' + encodeURIComponent(post.slug) +
          (current === 'private' ? '&edition=personal' : '');
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        content.append(link);
      }
    } catch {
      if (!signal.aborted) content.textContent = '목록을 불러오지 못했습니다. 다시 펼쳐 주세요.';
    }
  }
  panel.ontoggle = load;
  return next => {
    if (edition === next) return;
    edition = next;
    pending?.abort();
    content.replaceChildren();
    void load();
  };
}
