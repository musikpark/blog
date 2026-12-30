import { rubyElement } from './ruby.mjs';
import { syntaxTree } from '@codemirror/language';
import { Decoration, ViewPlugin, WidgetType, keymap } from '@codemirror/view';
import { callouts, calloutColor } from './callouts.mjs';
import { parseInfo } from './code-blocks.mjs';

// Never render arbitrary HTML or evaluate MDX. Only complete, known pairs
// can hide syntax. Keep all text and all selection offsets in the source.
const inline = new Map([
  ['StrongEmphasis', 'bold'], ['Emphasis', 'italic'], ['Strikethrough', 'strike'], ['InlineCode', 'code-inline'],
]);
const html = new Map(Object.entries({
  private: 'private', mark: 'highlight', kbd: 'key', strong: 'bold', b: 'bold', em: 'italic', i: 'italic',
  del: 'strike', s: 'strike', u: 'underline', sup: 'sup', sub: 'sub', code: 'code-inline',
}));
const labels = new Map();
for (const [name, label, , ...aliases] of callouts) {
  for (const key of [name, ...aliases]) labels.set(key, label);
}

class Label extends WidgetType {
  constructor(text, kind) { super(); this.text = text; this.kind = kind; }
  eq(other) { return this.text === other.text && this.kind === other.kind; }
  toDOM() {
    const el = document.createElement('span');
    el.className = 'md-' + this.kind;
    el.textContent = this.text;
    return el;
  }
  ignoreEvent() { return false; }
}

class Ruby extends WidgetType {
  constructor(raw) { super(); this.raw = raw; }
  eq(other) { return this.raw === other.raw; }
  toDOM(view) {
    const node = rubyElement(this.raw);
    node.onmousedown = event => {
      if (event.button !== 0 || event.shiftKey) return;
      event.preventDefault();
      const anchor = view.posAtDOM(node) + '<ruby>'.length;
      view.dispatch({ selection: { anchor } });
      view.focus();
    };
    return node;
  }
}

const hidden = Decoration.replace({});
const marks = new Map();
function mark(name) {
  if (!marks.has(name)) marks.set(name, Decoration.mark({ class: 'md-' + name }));
  return marks.get(name);
}

function external(url) {
  if (!/^(https?:)?\/\//i.test(url)) return false;
  try { return new URL(url, 'https://musik.gallery').hostname !== 'musik.gallery'; }
  catch { return false; }
}

function touches(selection, from, to) {
  return selection?.ranges.some(r => r.empty ? r.head >= from && r.head <= to : r.from < to && r.to > from);
}

// Cache the visible syntax separately from the cursor. Moving through plain
// text doesn't reparse Markdown or rebuild the decoration set.
export function visibleMarkdown(state, visibleRanges) {
  const { doc } = state;
  const tree = syntaxTree(state);
  const styles = [], parts = [];
  const slice = (a, b) => doc.sliceString(a, b);
  const text = node => slice(node.from, node.to);
  function style(a, b, name) {
    if (a < b) styles.push(mark(name).range(a, b));
  }
  function lineStyle(pos, name, color) {
    const attributes = color ? { style: '--callout: var(--color-' + color + ')' } : undefined;
    styles.push(Decoration.line({ class: 'md-' + name, attributes }).range(pos));
  }
  // View plugins may not replace line breaks. This also keeps arrow-key
  // navigation, code folding and CodeMirror's line numbers in source space.
  function conceal(a, b, start, end, label, kind) {
    if (b <= a || doc.lineAt(a).to < b) return;
    const decoration = label ? Decoration.replace({ widget: new Label(label, kind) }) : hidden;
    parts.push({ start, end, range: decoration.range(a, b) });
  }
  function pair(a, b, left, right, name, arrow = false) {
    if (left >= right || doc.lineAt(a).to < left || doc.lineAt(right).to < b) return;
    style(left, right, name);
    conceal(a, left, a, b);
    conceal(right, b, a, b, arrow ? '↗' : '', 'external');
  }

  function link(node) {
    const { from, to } = node;
    const end = node.getChild('LinkMark', 'LinkMark');
    if (!end) return;
    const url = node.getChild('URL');
    if (node.name === 'Autolink') {
      if (url) pair(from, to, url.from, url.to, 'link', external(text(url)));
      return;
    }
    if (end.to < to) {
      if (slice(end.to, end.to + 1) === '(' || node.getChild('LinkLabel')) {
        pair(from, to, from + 1, end.from, 'link', url && external(text(url).replace(/^<|>$/g, '')));
      }
      return;
    }
    if (from > 0 && to < doc.length && slice(from - 1, from) === '[' && slice(to, to + 1) === ']') {
      const inner = slice(from + 1, end.from);
      const match = /^(?:[a-z0-9-]+|(?=#))(?:#[^|\]\n]*)?(?:\|([^\]\n]+))?$/.exec(inner);
      if (match) pair(from - 1, to + 1, match[1] ? end.from - match[1].length : from + 1, end.from, 'link');
    }
  }

  function tag(node) {
    if (node.to - node.from > 9) return;
    const name = text(node).slice(1, -1);
    if (!html.has(name)) return;
    for (let end = node.nextSibling; end; end = end.nextSibling) {
      if (end.name !== 'HTMLTag') continue;
      const closing = text(end);
      if (closing === '<' + name + '>') return;
      if (closing === '</' + name + '>') {
        pair(node.from, end.to, node.to, end.from, html.get(name));
        return;
      }
    }
  }

  function htmlBlock(node) {
    const { from, to } = node;
    const first = doc.lineAt(from);
    const open = /^<([a-z]+)>/.exec(first.text.slice(from - first.from));
    if (open && html.has(open[1])) {
      const close = '</' + open[1] + '>';
      if (slice(Math.max(from, to - close.length), to) === close) {
        pair(from, to, from + open[0].length, to - close.length, html.get(open[1]));
      }
    }
  }

  function eachLine(node, from, to, action) {
    let line = doc.lineAt(Math.max(from, node.from));
    const end = Math.min(to, node.to);
    while (line.from <= end) {
      action(line);
      if (line.to >= end) break;
      line = doc.line(line.number + 1);
    }
  }

  function code(node, from, to) {
    const open = node.firstChild, close = node.lastChild;
    const complete = node.name === 'FencedCode' && close?.from !== open?.from && close?.name === 'CodeMark';
    eachLine(node, from, to, line => {
      lineStyle(line.from, 'code-block');
      if (!complete) return;
      if (line.from === open.from) {
        const info = node.getChild('CodeInfo');
        const { title, language } = parseInfo(info ? text(info) : '').values;
        conceal(line.from, line.to, node.from, node.to, [title, language].filter(Boolean).join('  ·  ') || '코드', 'filename');
      } else if (line.from === close.from) {
        conceal(close.from, close.to, node.from, node.to);
        lineStyle(line.from, 'code-end');
      }
    });
  }

  function quote(node, from, to) {
    const first = doc.lineAt(node.from);
    const color = calloutColor(first.text);
    eachLine(node, from, to, line => {
      if (color) {
        lineStyle(line.from, line.from === first.from ? 'callout' : 'callout-body', color);
        const prefix = line.from === first.from ? /^> *\[!([a-z]+)\][+-]? */i.exec(line.text) : /^> ?/.exec(line.text);
        if (prefix) {
          const label = prefix[1] && prefix[0].length === line.length ? labels.get(prefix[1].toLowerCase()) : '';
          conceal(line.from, line.from + prefix[0].length, line.from, line.to, label, 'bold');
        }
      } else lineStyle(line.from, 'quote');
    });
  }

  // A folded gap can split one parent node across several visible ranges.
  let seenTo = -1;
  for (const { from, to } of visibleRanges) {
    tree.iterate({ from, to, enter(ref) {
      const { name, from: a, to: b } = ref;
      if (a === b) return false;
      if (name === 'Table' || name === 'Image' || name === 'LinkReference') return false;
      const node = ref.node;
      if (name === 'FencedCode' || name === 'CodeBlock') {
        code(node, from, to);
        return false;
      }
      if (name === 'Blockquote' && node.parent?.name !== 'Blockquote') quote(node, from, to);
      if (a < seenTo && name !== 'Blockquote') return;
      if (inline.has(name)) {
        const left = node.firstChild, right = node.lastChild;
        if (left && right && left.from !== right.from) pair(a, b, left.to, right.from, inline.get(name));
        if (name === 'InlineCode') return false;
      } else if (name === 'HTMLTag') tag(node);
      else if (name === 'HTMLBlock') { htmlBlock(node); return false; }
      else if (name === 'Ruby') {
        const range = Decoration.replace({ widget: new Ruby(text(node)) }).range(a, b);
        // Show the result as soon as the caret leaves the markup.
        parts.push({ start: a + 1, end: b - 1, range });
      } else if (name === 'FootnoteRef') {
        style(a, b, 'note');
        conceal(a + 1, a + 2, a, b);
      } else if (name === 'Link' || name === 'Autolink') link(node);
      else if (name === 'URL' && node.parent.name === 'Paragraph') style(a, b, 'link');
      else if (name === 'Escape') conceal(a, a + 1, a, b);
      else if (name.startsWith('ATXHeading')) {
        const line = doc.lineAt(a), level = name.at(-1);
        lineStyle(line.from, 'heading md-h' + level);
        const marker = node.firstChild;
        if (!marker || marker.to >= b) return;
        const prefix = level === '2' ? '#' : level === '3' ? '##' : '';
        conceal(a, marker.to + (slice(marker.to, marker.to + 1) === ' ' ? 1 : 0), a, b, prefix, 'heading-mark');
        if (node.lastChild.from !== marker.from && node.lastChild.name === 'HeaderMark') conceal(node.lastChild.from, b, a, b);
      } else if (name === 'HorizontalRule') {
        lineStyle(doc.lineAt(a).from, 'rule');
        conceal(a, b, a, b, ' ', 'divider');
      } else if (name === 'ListMark' && node.parent?.parent?.name === 'BulletList') {
        const line = doc.lineAt(a);
        const task = node.parent.getChild('Task')?.firstChild;
        if (task?.name === 'TaskMarker') {
          conceal(a, task.to, line.from, line.to, text(task).toLowerCase() === '[x]' ? '☑' : '☐', 'bullet');
        } else conceal(a, b, line.from, line.to, '•', 'bullet');
      }
    } });
    seenTo = to;
  }

  let previous, decorations;
  return selection => {
    const active = selection ? parts.filter(part => touches(selection, part.start, part.end)) : [];
    if (previous && previous.length === active.length && active.every((part, i) => previous[i] === part)) return decorations;
    previous = active;
    const ranges = styles.slice();
    let i = 0;
    for (const part of parts) {
      if (part === active[i]) i++;
      else ranges.push(part.range);
    }
    decorations = Decoration.set(ranges, true);
    return decorations;
  };
}

const preview = ViewPlugin.fromClass(class {
  constructor(view) { this.draw(view); }
  draw(view) {
    this.render = visibleMarkdown(view.state, view.visibleRanges);
    this.decorations = this.render(view.hasFocus ? view.state.selection : null);
  }
  update(update) {
    if (update.docChanged || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) {
      this.draw(update.view);
    } else if (update.selectionSet || update.focusChanged) {
      this.decorations = this.render(update.view.hasFocus ? update.state.selection : null);
    }
  }
}, { decorations: plugin => plugin.decorations });

// Wrapped-line navigation normally lands just inside an invisible delimiter.
// Only extend over a fully hidden edge, preserving normal movement within wraps.
function edge(view, end, extend) {
  const { selection, doc } = view.state;
  if (selection.ranges.length !== 1 || view.composing) return false;
  const range = selection.main;
  const line = doc.lineAt(range.head);
  const target = end ? line.to : line.from;
  const boundary = view.moveToLineBoundary(range, end).head;
  if (boundary === target || boundary < line.from || boundary > line.to) return false;
  const start = Math.min(boundary, target), stop = Math.max(boundary, target);
  const ranges = view.plugin(preview)?.decorations;
  if (!ranges) return false;
  let pos = start;
  for (const it = ranges.iter(start); it.value && it.from < stop; it.next()) {
    if (it.from === pos && it.value.point) pos = it.to;
  }
  if (pos !== stop) return false;
  view.dispatch({ selection: { anchor: extend ? range.anchor : target, head: target },
    scrollIntoView: true, userEvent: 'select' });
  return true;
}

// A single deletion at the edge of a hidden ruby would break its HTML.
// Select the rendered annotation first, leaving a second press to delete it.
export function selectRubyEdge(view, ranges, backward) {
  const { selection, readOnly } = view.state;
  if (!ranges || readOnly || view.compositionStarted || selection.ranges.length !== 1 || !selection.main.empty) return false;
  const { head } = selection.main;
  let edge;
  ranges.between(head, head, (from, to, value) => {
    if (value.spec.widget instanceof Ruby && head === (backward ? to : from)) edge = backward ? from : to;
  });
  if (edge === undefined) return false;
  view.dispatch({ selection: { anchor: head, head: edge }, userEvent: 'select', scrollIntoView: true });
  return true;
}

export const liveMarkdown = [preview, keymap.of([
  { key: 'Backspace', run: view => selectRubyEdge(view, view.plugin(preview)?.decorations, true) },
  { key: 'Delete', run: view => selectRubyEdge(view, view.plugin(preview)?.decorations, false) },
]), keymap.of(['Home', 'End'].map(key => ({
  key, run: view => edge(view, key === 'End', false), shift: view => edge(view, key === 'End', true),
})))];
