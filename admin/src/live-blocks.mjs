import { editedBlock } from './live-edit.mjs';
import { StateEffect, StateField } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import { BlockWrapper, Decoration, EditorView, WidgetType, keymap } from '@codemirror/view';
import { decodeNamedCharacterReference } from 'decode-named-character-reference';
import { focus, mediaFocus, mediaFocusEffect } from './live-images.mjs';

// Keep only a small, page-local cache. Widgets are mounted by CodeMirror
// near the viewport; never send a whole draft or render during typing.
const cache = new Map();
let cachedChars = 0;
function highlight(source) {
  const hit = cache.get(source);
  if (hit) return hit;
  const entry = fetch('/api/preview-code/', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source }),
  }).then(async response => {
    if (!response.ok) throw new Error('Code preview unavailable');
    const { html } = await response.json();
    if (!html) throw new Error('Invalid code block');
    return html;
  });
  cache.set(source, entry);
  entry.then(html => {
    entry.size = source.length + html.length;
    cachedChars += entry.size;
    for (const [key, value] of cache) {
      if (cachedChars <= 1000000 && cache.size <= 24) break;
      if (value.size) { cachedChars -= value.size; cache.delete(key); }
    }
  }, () => cache.delete(source));
  return entry;
}

function edit(view, pos) {
  // Focus can change twice within one click, before the pending blur event
  // is delivered. Apply the focus and selection together to reveal the source.
  view.focus();
  view.dispatch({ selection: { anchor: pos }, effects: mediaFocus(true), scrollIntoView: true, userEvent: 'select' });
}

async function renderCode(root, view, source) {
  if (!root.isConnected) return;
  if (!document.getElementById('live-code-css')) {
    const css = document.createElement('link');
    css.id = 'live-code-css';
    css.rel = 'stylesheet';
    css.href = '/live-code.css';
    css.onload = () => view.requestMeasure();
    document.head.append(css);
  }
  try {
    const html = await highlight(source);
    if (!root.isConnected) return;
    // Only the server's isolated code renderer produces this markup.
    root.innerHTML = html;
    view.requestMeasure();
  } catch { /* Keep the literal code readable on a network or parsing error. */ }
}

let observer;
class CodePreview extends WidgetType {
  constructor(source) { super(); this.source = source; }
  eq(other) { return other.source === this.source; }
  toDOM(view) {
    const root = document.createElement('div');
    root.className = 'live-code';
    const raw = document.createElement('pre');
    raw.textContent = this.source.slice(this.source.indexOf('\n') + 1, this.source.lastIndexOf('\n'));
    root.append(raw);
    root.onmousedown = event => {
      if (!event.target.closest('summary')) event.preventDefault();
    };
    root.onclick = event => {
      if (event.target.closest('summary')) return;
      const start = view.posAtDOM(root);
      const line = event.target.closest('.ec-line');
      const offset = line ? [...root.querySelectorAll('.ec-line:not(summary .ec-line)')].indexOf(line) + 1 : 0;
      const doc = view.state.doc;
      const target = doc.line(Math.min(doc.lines, doc.lineAt(start).number + offset));
      edit(view, target.to);
    };
    root.addEventListener('toggle', () => view.requestMeasure(), true);
    if (this.source.length <= 50000) {
      root.load = () => {
        root.timer = setTimeout(() => renderCode(root, view, this.source), cache.has(this.source) ? 0 : 140);
      };
      if (typeof IntersectionObserver === 'undefined') root.load();
      else {
        observer ??= new IntersectionObserver(entries => {
          for (const { target, isIntersecting } of entries) {
            if (!isIntersecting) continue;
            observer.unobserve(target);
            target.load();
          }
        });
        observer.observe(root);
      }
    }
    return root;
  }
  destroy(root) { observer?.unobserve(root); clearTimeout(root.timer); }
}

export const toggleFold = StateEffect.define();
const wrapper = BlockWrapper.create({ tagName: 'div', attributes: { class: 'live-fold' } });
const endTag = Decoration.replace({ block: true });

class Summary extends WidgetType {
  constructor(title, open) { super(); this.title = title; this.open = open; }
  eq(other) { return other.title === this.title && other.open === this.open; }
  toDOM(view) {
    const root = document.createElement('div');
    root.className = 'live-summary';
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-expanded', String(this.open));
    button.textContent = this.title || '자세히 보기';
    button.onclick = () => {
      const from = view.posAtDOM(root);
      view.dispatch({ effects: toggleFold.of({ from, open: !this.open }) });
    };
    const pencil = document.createElement('button');
    pencil.type = 'button';
    pencil.textContent = '수정';
    pencil.title = '접는 글 원문 수정';
    pencil.onmousedown = event => event.preventDefault();
    pencil.onclick = () => {
      const from = view.posAtDOM(root);
      const line = view.state.doc.lineAt(from);
      const title = /\btitle\s*=\s*["']/.exec(line.text);
      edit(view, title ? from + title.index + title[0].length : line.to - 1);
    };
    root.append(button, pencil);
    return root;
  }
}

function foldProps(raw) {
  const match = /^<Fold((?:\s+(?:title\s*=\s*(?:"[^"]*"|'[^']*')|open(?:\s*=\s*\{(?:true|false)\})?))*)\s*>$/.exec(raw);
  if (!match) return;
  const title = /\btitle\s*=\s*(["'])(.*?)\1/.exec(match[1]);
  const label = (title?.[2] ?? '자세히 보기').replace(/&([a-zA-Z]+);/g,
    (entity, name) => decodeNamedCharacterReference(name) || entity);
  const attrs = title ? match[1].replace(title[0], '') : match[1];
  return { title: label, initial: /\bopen\b/.test(attrs) && !/\{false\}/.test(attrs) };
}

// Walk only top-level syntax nodes. The parser owns code fence boundaries,
// so examples of Fold markup in code never hide surrounding text.
function index(state, old = [], changes) {
  const { doc } = state;
  const prior = new Map();
  for (const block of old) {
    const from = changes ? changes.mapPos(block.from, 1) : block.from;
    prior.set(from, block);
  }
  const result = [], stack = [];
  for (let node = syntaxTree(state).topNode.firstChild; node; node = node.nextSibling) {
    if (node.name !== 'FoldTag' && node.name !== 'FencedCode') continue;
    const first = doc.lineAt(node.from), last = doc.lineAt(node.to);
    const from = first.from, to = last.to;
    const previous = prior.get(from);
    if (node.name === 'FencedCode') {
      const close = node.lastChild;
      if (close?.name !== 'CodeMark' || close.from === node.firstChild.from || last.number === first.number) continue;
      const reuse = previous?.widget && !changes.touchesRange(previous.from, previous.to) &&
        changes.mapPos(previous.to, -1) === to;
      const widget = reuse ? previous.widget : new CodePreview(doc.sliceString(from, to));
      result.push({ from, to, widget });
    } else if (first.text.trim() === '</Fold>') {
      const top = stack.pop();
      if (top?.title != null) {
        top.close = from;
        top.to = to;
      }
    } else {
      if (first.text.trimEnd().endsWith('/>')) continue;
      const props = foldProps(first.text.trim());
      const item = { from, end: to, ...props };
      if (props) {
        item.open = previous?.initial === props.initial ? previous.open : props.initial;
        result.push(item);
      }
      stack.push(item);
    }
  }
  return result.filter(item => item.to != null);
}

function updateBlocks(blocks, tr) {
  const edited = tr.docChanged && editedBlock(tr);
  if (!edited) return index(tr.state, blocks, tr.changes);
  const delta = tr.newDoc.length - tr.startState.doc.length;
  if (!blocks.length || (!delta && edited.name !== 'FencedCode')) return blocks;

  // Each preview is before, after or around the edit. Only an edited code
  // body needs a new widget. A containing Fold keeps its opening tag and state.
  return blocks.map(block => {
    if (block.to < edited.from) return block;
    const to = block.to + delta;
    if (block.from > edited.from) {
      const from = block.from + delta;
      return block.widget ? { from, to, widget: block.widget }
        : { ...block, from, to, end: block.end + delta, close: block.close + delta };
    }
    if (!block.widget) return { ...block, to, close: block.close + delta };
    return { ...block, to, widget: new CodePreview(tr.newDoc.sliceString(block.from, to)) };
  });
}

function display(blocks, focused, selection) {
  const ranges = [], wrappers = [];
  let hiddenUntil = -1;
  const active = (a, b) => focused && selection.ranges.some(r => r.from <= b && r.to >= a);
  for (const block of blocks) {
    const { from, end, close, to, widget, title } = block;
    if (from < hiddenUntil) continue;
    if (widget) {
      if (!active(from, to)) ranges.push(Decoration.replace({ block: true, widget }).range(from, to));
      continue;
    }
    if (active(from, end) || active(close, to)) continue;
    const open = block.open || active(from, to);
    const summary = new Summary(title, open);
    ranges.push(Decoration.replace({ block: true, widget: summary }).range(from, open ? end : to));
    if (open) {
      wrappers.push(wrapper.range(from, to));
      ranges.push(endTag.range(close, to));
    } else hiddenUntil = to;
  }
  return { blocks, focused, decorations: Decoration.set(ranges, true), wrappers: BlockWrapper.set(wrappers) };
}

export const blockField = StateField.define({
  create: state => display(index(state), false, state.selection),
  update(value, tr) {
    const focused = tr.effects.find(e => e.is(focus))?.value ?? value.focused;
    const action = tr.effects.find(e => e.is(toggleFold))?.value;
    let blocks = value.blocks;
    if (tr.docChanged || syntaxTree(tr.startState) !== syntaxTree(tr.state)) blocks = updateBlocks(blocks, tr);
    if (action) blocks = blocks.map(b => b.from === action.from ? { ...b, open: action.open } : b);
    if (blocks === value.blocks && focused === value.focused && (!tr.selection || !blocks.length)) return value;
    return display(blocks, focused, tr.newSelection);
  },
  provide: field => [
    EditorView.decorations.from(field, value => value.decorations),
    EditorView.blockWrappers.from(field, value => value.wrappers),
  ],
});

function enter(view, down) {
  const cursor = view.state.selection.main;
  if (!cursor.empty || view.composing) return false;
  const line = view.state.doc.lineAt(cursor.head);
  const pos = down ? line.to + 1 : line.from - 1;
  if (pos < 0 || pos > view.state.doc.length) return false;
  const it = view.state.field(blockField).decorations.iter(pos);
  if (!it.value || it.from > pos || it.to < pos) return false;
  if (view.moveToLineBoundary(cursor, down).head !== (down ? line.to : line.from)) return false;
  edit(view, pos);
  return true;
}

export const liveBlocks = [blockField, mediaFocusEffect, keymap.of([
  { key: 'ArrowUp', run: view => enter(view, false) },
  { key: 'ArrowDown', run: view => enter(view, true) },
])];
