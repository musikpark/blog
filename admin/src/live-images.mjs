import { RangeSet, RangeValue, StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, keymap } from '@codemirror/view';
import { mediaStarts, readBlock } from './media.mjs';
import { formatted, renderImages } from './render-images.mjs';

export function imagePosition(view, root) {
  const line = view.state.doc.lineAt(view.posAtDOM(root));
  return line.from + line.text.search(/\S/);
}

// Match the static preview without contacting YouTube during editing.
function videoPlaceholder(props) {
  const root = document.createElement('div');
  root.className = 'live-images';
  const group = document.createElement('div');
  group.className = 'live-group';
  group.style.setProperty('--item-width', (props.width ?? 640) + 'px');
  group.dataset.align = props.align ?? 'left';
  const frame = document.createElement('div');
  frame.className = 'live-video';
  frame.textContent = '▶  YouTube';
  frame.title = props.id;
  group.append(frame);
  if (props.caption) group.append(formatted(props.caption, 'live-caption'));
  root.append(group);
  return root;
}

class ImageWidget extends WidgetType {
  constructor(raw, block) {
    super();
    this.raw = raw;
    this.video = block.kind === 'YouTube';
    this.props = block.props;
    this.images = block.images;
    this.sourceOffset = (block.sources[0]?.from ?? block.from) - block.from;
  }

  eq(other) { return this.raw === other.raw; }
  get estimatedHeight() { return 240; }

  toDOM(view) {
    const root = this.video ? videoPlaceholder(this.props) : renderImages(this.props, this.images, () => view.requestMeasure());
    // A pointer places the caret just like the keyboard. There is no edit mode to toggle.
    root.addEventListener('mousedown', event => {
      if (!event.target.closest('button, details')) event.preventDefault();
    });
    root.addEventListener('click', event => {
      if (event.target.closest('button, details')) return;
      const anchor = imagePosition(view, root) + this.sourceOffset;
      view.focus();
      view.dispatch({ selection: { anchor }, effects: mediaFocus(true), scrollIntoView: true });
    });
    return root;
  }
}

// Index complete image blocks once. Keep the raw text so a structural edit
// elsewhere can reuse both the parsed props and the existing widget.
const unfinished = new RangeValue();
function indexImages(doc, previous = Decoration.none) {
  const text = doc.toString();
  const ranges = [];
  const pending = [];
  const old = previous.iter();
  for (const from of mediaStarts(text)) {
    const start = doc.lineAt(from).from;
    while (old.value && old.from < start) old.next();
    if (old.value && old.from === start && old.to === doc.lineAt(old.to).to &&
        old.to - from === old.value.widget.raw.length && text.startsWith(old.value.widget.raw, from)) {
      ranges.push(old.value.range(start, old.to));
      continue;
    }
    const progress = { to: from };
    const block = readBlock(text, from, progress);
    if (!block) {
      // Watch the parsed prefix through the first failed token. Whitespace
      // and a collage key before ':' may span lines, quoted values cannot.
      const lookahead = /\s*(?:[a-zA-Z]+\s*)?/y;
      lookahead.lastIndex = progress.to;
      lookahead.exec(text);
      pending.push(unfinished.range(start, doc.lineAt(lookahead.lastIndex).to));
      continue;
    }
    const end = doc.lineAt(block.to).to;
    const widget = new ImageWidget(text.slice(from, end), block);
    ranges.push(Decoration.replace({ block: true, widget }).range(start, end));
  }
  return { images: Decoration.set(ranges), incomplete: RangeSet.of(pending) };
}

// Only the old and new lines touched by an edit can introduce or remove a
// block start or a code fence. Include line joins, splits and multi-cursor edits.
function hasMarker(doc, from, to) {
  const start = doc.lineAt(from).from, end = doc.lineAt(to).to;
  return /^[ \t]*(?:<Img|<YouTube|`{3}|~{3})/m.test(doc.sliceString(start, end));
}

function updateIndex(value, tr) {
  let recheck = false;
  tr.changes.iterChangedRanges((from, to, newFrom, newTo) => {
    if (recheck) return;
    const touched = () => { recheck = true; return false; };
    value.images.between(from, to, touched);
    if (!recheck) value.incomplete.between(from, to, touched);
    recheck ||= hasMarker(tr.startState.doc, from, to) || hasMarker(tr.newDoc, newFrom, newTo);
  });
  const images = value.images.map(tr.changes);
  return recheck ? indexImages(tr.newDoc, images) : { images, incomplete: value.incomplete.map(tr.changes) };
}

function imageAt(images, pos) {
  const it = images.iter(pos);
  if (it.value && it.from <= pos && it.to >= pos) return it;
}

function display(index, focused, head, previous) {
  const { images, incomplete } = index;
  const active = focused ? imageAt(images, head)?.from : undefined;
  if (previous && previous.images === images && previous.incomplete === incomplete &&
      previous.active === active && previous.focused === focused) return previous;
  const decorations = active === undefined ? images : images.update({
    filterFrom: active, filterTo: active, filter: from => from !== active,
  });
  return { images, incomplete, focused, active, decorations };
}

export const focus = StateEffect.define();
// A mode change can mount this field while the editor is already focused.
export const mediaFocus = focused => focus.of(focused);
export const imageField = StateField.define({
  create: state => display(indexImages(state.doc), false, state.selection.main.head),
  update(value, tr) {
    const focused = tr.effects.find(e => e.is(focus))?.value ?? value.focused;
    if (!tr.docChanged && !tr.selection && focused === value.focused) return value;
    const index = tr.docChanged ? updateIndex(value, tr) : value;
    return display(index, focused, tr.newSelection.main.head, value);
  },
  provide: field => EditorView.decorations.from(field, value => value.decorations),
});

// CodeMirror's vertical navigation normally skips block widgets altogether.
function enterImage(view, down) {
  const { state } = view;
  const cursor = state.selection.main;
  if (!cursor.empty || view.composing) return false;
  const { from: start, to: end } = state.doc.lineAt(cursor.head);
  const pos = down ? end + 1 : start - 1;
  if (pos < 0 || pos > state.doc.length) return false;
  if (!imageAt(state.field(imageField).decorations, pos)) return false;
  if (view.moveToLineBoundary(cursor, down).head !== (down ? end : start)) return false;
  view.dispatch({ selection: { anchor: pos }, scrollIntoView: true, userEvent: 'select' });
  return true;
}

export const mediaFocusEffect = EditorView.focusChangeEffect.of((_, focused) => mediaFocus(focused));
export const liveImages = [
  imageField,
  mediaFocusEffect,
  keymap.of([
    { key: 'ArrowDown', run: view => enterImage(view, true) },
    { key: 'ArrowUp', run: view => enterImage(view, false) },
  ]),
];
