import { documentHeadings } from './outline.mjs';
import { inMarkdownTable, wikiInBody } from './inline-format.mjs';
import { isolateHistory } from '@codemirror/commands';
import { markdownLanguage } from '@codemirror/lang-markdown';
import { syntaxTree } from '@codemirror/language';

const normalize = text => text.normalize('NFC').toLowerCase().replace(/[\s_-]+/g, '');

export function indexLinks(posts, current) {
  return posts.filter(post => post.slug !== current).map(post => ({
    ...post, keys: [normalize(post.title), normalize(post.slug)],
  }));
}

export function searchLinks(posts, query) {
  const key = normalize(query);
  if (!key) return posts.slice(0, 8);
  const hits = [[], [], []];
  for (const post of posts) {
    const score = post.keys.includes(key) ? 0 : post.keys.some(s => s.startsWith(key)) ? 1
      : post.keys.some(s => s.includes(key)) ? 2 : -1;
    if (score >= 0 && hits[score].length < 8) hits[score].push(post);
  }
  return hits.flat().slice(0, 8);
}

// Only inspect a short window around the caret. Leave text after an
// unfinished target alone, including punctuation and the following sentence.
export function wikiTarget(text, from, to, inTable = false) {
  const open = text.lastIndexOf('[[', from - 2);
  if (open < 0 || open + 2 > from || text[open - 1] === '\\') return;
  const start = open + 2;
  const before = text.slice(start, from);
  if (/[\[\]|\n\r]/.test(before) || (from !== to && (from !== start || text.slice(from, to) !== 'slug'))) return;
  // An unescaped pipe at the caret ends the cell, even without padding.
  const rest = inTable && text[to] === '|' ? '' : text.slice(to);
  const suffix = /^[^\[\]|\r\n]*?(?:\\?\|([^\[\]\r\n]*?))?\]\]/.exec(rest);
  // Do not overwrite a partial alias or guess where an unusually long link ends.
  if (!suffix && /^\\?\|/.test(rest)) return;
  const alias = suffix?.[1];
  return { from: open, to: to + (suffix?.[0].length ?? (rest.startsWith(']') ? 1 : 0)), query: before, alias };
}

export function wikiLink(post, alias) {
  const title = post.title.trim();
  // Avoid inserting MDX or link delimiters from a title into the document.
  const label = alias ?? (title !== post.slug && !/[\[\]|<>{}\\\r\n]/.test(title) ? title : '');
  return '[[' + post.slug + (label ? '|' + label : '') + ']]';
}

let index;
function loadIndex() {
  if (!index) {
    index = fetch('/api/link-posts/').then(res => {
      if (!res.ok) throw new Error('link posts');
      return res.json();
    }).then(posts => indexLinks(posts, document.getElementById('writer').dataset.original))
      .catch(() => { index = undefined; return null; });
  }
  return index;
}

function targetAt(view, input) {
  const { state } = view;
  const { from, to } = state.selection.main;
  if (!input && (state.readOnly || state.selection.ranges.length !== 1)) return;
  const a = input ? input.selectionStart : from;
  const b = input ? input.selectionEnd : to;
  if (a < 2 || b - a > 4) return;
  const start = Math.max(0, a - 260);
  const text = input ? input.value.slice(start, b + 600)
    : state.sliceDoc(start, Math.min(state.doc.length, b + 600));
  const table = !input && text[b - start] === '|' && inMarkdownTable(state, a - 2);
  const match = wikiTarget(text, a - start, b - start, table);
  if (!match) return;
  const offset = start + match.from;
  const tree = input ? markdownLanguage.parser.parse(input.value) : syntaxTree(state);
  for (let n = tree.resolveInner(offset, 1); n; n = n.parent) {
    if (['InlineCode', 'FencedCode', 'CodeBlock', 'HTMLTag'].includes(n.name)) return;
  }
  return { ...match, from: offset, to: start + match.to };
}

const remote = new Map();
async function suggestions(session) {
  const { query } = session.target;
  const separator = query.indexOf('#');
  if (separator < 0) return loadIndex();
  let post = query.slice(0, separator).trim();
  session.filter = query.slice(separator + 1);
  let headings;
  if (!post || post === document.getElementById('writer').dataset.original) {
    headings = documentHeadings(session.view.state);
  } else {
    const posts = await loadIndex();
    if (!posts) return null;
    const found = posts.find(p => p.slug === post) ?? searchLinks(posts, post)[0];
    if (!found) return [];
    post = found.slug;
    if (!remote.has(post)) {
      remote.set(post, fetch('/api/link-posts/?headings=' + encodeURIComponent(post))
        .then(r => r.ok ? r.json() : Promise.reject())
        .catch(() => { remote.delete(post); return null; }));
    }
    headings = await remote.get(post);
  }
  return headings && headings.filter(h => h.slug).map(h => ({
    title: h.title, slug: post + '#' + h.slug, keys: [normalize(h.title), normalize(h.slug)],
  }));
}

let active;
function close() {
  if (!active) return;
  const { box, owner } = active;
  active = undefined;
  box.remove();
  owner.removeAttribute('aria-controls');
  owner.removeAttribute('aria-activedescendant');
  window.removeEventListener('resize', close);
  window.removeEventListener('scroll', onScroll, true);
  owner.removeEventListener('blur', close);
}

function onScroll(event) {
  if (event.target !== active?.box) close();
}

function choose(option) {
  const { view, input, sync, target, results } = active;
  const post = results[option];
  if (!post) return;
  close();
  const link = wikiLink(post, target.alias);
  const { from, to } = target;
  if (input) {
    input.setRangeText(link, from, to, 'end');
    sync('full');
  } else {
    const insert = wikiInBody(view.state, from, link);
    view.dispatch({
      changes: { from, to, insert }, selection: { anchor: from + insert.length },
      annotations: isolateHistory.of('full'), scrollIntoView: true,
    });
  }
}

function highlight(next) {
  const { box, owner, selected } = active;
  box.children[selected]?.setAttribute('aria-selected', 'false');
  const row = box.children[next];
  row.setAttribute('aria-selected', 'true');
  owner.setAttribute('aria-activedescendant', row.id);
  active.selected = next;
  if (row.offsetTop < box.scrollTop) box.scrollTop = row.offsetTop;
  else if (row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight)
    box.scrollTop = row.offsetTop + row.offsetHeight - box.clientHeight;
}

export function wikiKey(event) {
  if (!active || active.owner !== event.target || event.isComposing || event.keyCode === 229 ||
      event.altKey || event.metaKey || event.ctrlKey || (event.shiftKey && event.key !== '#')) return false;
  const { selected, results } = active;
  const count = results.length;
  if (event.key === '#' && !active.target.query.includes('#') && count && active.target.query.trim()) {
    // Use the highlighted post even when several titles match the same prefix.
    const { target, view, input, sync } = active;
    const prefix = results[selected].slug + '#';
    const from = target.from + 2;
    const to = input ? input.selectionEnd : view.state.selection.main.to;
    close();
    if (input) {
      input.setRangeText(prefix, from, to, 'end');
      sync('full');
    } else {
      view.dispatch({ changes: { from, to, insert: prefix }, selection: { anchor: from + prefix.length },
        annotations: isolateHistory.of('full'), scrollIntoView: true });
    }
    event.preventDefault();
    return true;
  }
  if (event.key === 'Escape') close();
  else if (count && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
    highlight((selected + (event.key === 'ArrowDown' ? 1 : -1) + count) % count);
  } else if (count && (event.key === 'Enter' || event.key === 'Tab')) choose(selected);
  else return false;
  event.preventDefault();
  return true;
}

function render(session, posts) {
  if (session !== active) return;
  const { box, owner, view, input, target } = session;
  if (owner !== document.activeElement) return close();
  const rect = input ? input.getBoundingClientRect() : view.coordsAtPos(view.state.selection.main.head);
  if (!rect) return close();
  box.replaceChildren();
  owner.removeAttribute('aria-activedescendant');
  session.results = posts ? searchLinks(posts, session.filter ?? target.query) : [];
  if (!session.results.length) {
    box.textContent = posts ? '일치하는 게시글이 없습니다' : '게시글을 불러오지 못했습니다';
  }
  for (const [i, post] of session.results.entries()) {
    const row = document.createElement('div');
    row.id = 'wiki-option-' + i;
    row.setAttribute('role', 'option');
    const title = document.createElement('span');
    const slug = document.createElement('small');
    title.textContent = post.title;
    slug.textContent = post.slug;
    row.append(title, slug);
    row.title = post.title + ' · ' + post.slug;
    row.onmousedown = e => e.preventDefault();
    row.onclick = () => { if (active === session) choose(i); };
    box.append(row);
  }
  if (!box.isConnected) document.body.append(box);
  const below = innerHeight - rect.bottom;
  const above = below < 220 && rect.top > below;
  box.style.maxHeight = Math.max(64, Math.min(310, (above ? rect.top : below) - 16)) + 'px';
  box.style.left = Math.max(8, Math.min(rect.left, innerWidth - box.offsetWidth - 8)) + 'px';
  box.style.top = (above ? rect.top - box.offsetHeight - 4 : rect.bottom + 4) + 'px';
  if (session.results.length) highlight(0);
}

export function updateWiki(view, input, sync) {
  const owner = input || view.contentDOM;
  if (owner !== document.activeElement) return;
  const target = targetAt(view, input);
  if (!target) return close();
  if (active?.owner === owner && active.target.from === target.from && active.target.to === target.to &&
      active.target.query === target.query && active.target.alias === target.alias) return;
  if (!active || active.owner !== owner) {
    close();
    const box = document.createElement('div');
    box.id = 'wiki-options';
    box.setAttribute('role', 'listbox');
    box.setAttribute('aria-label', '게시글 검색');
    owner.setAttribute('aria-controls', box.id);
    owner.addEventListener('blur', close);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', onScroll, true);
    active = { box, owner, view, input, sync };
  }
  const session = active = { ...active, target, filter: undefined, results: [], selected: 0 };
  suggestions(session).then(posts => render(session, posts));
}
