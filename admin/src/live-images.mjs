import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, keymap } from '@codemirror/view';
import { mediaStarts, readBlock } from './media.mjs';
import { renderImages } from './render-images.mjs';

export function imagePosition(view, root) {
  const line = view.state.doc.lineAt(view.posAtDOM(root));
  return line.from + line.text.search(/\S/);
}

class ImageWidget extends WidgetType {
  constructor(raw, block) {
    super();
    this.raw = raw;
    this.props = block.props;
    this.images = block.images;
    this.sourceOffset = (block.sources[0]?.from ?? block.from) - block.from;
  }

  eq(other) { return this.raw === other.raw; }
  get estimatedHeight() { return 240; }

  toDOM(view) {
    const root = renderImages(this.props, this.images, () => view.requestMeasure());
    // A pointer places the caret just like the keyboard. There is no edit mode to toggle.
    root.addEventListener('mousedown', event => {
      if (!event.target.closest('button, details')) event.preventDefault();
    });
    root.addEventListener('click', event => {
      if (event.target.closest('button, details')) return;
      const anchor = imagePosition(view, root) + this.sourceOffset;
      view.dispatch({ selection: { anchor }, scrollIntoView: true });
      view.focus();
    });
    return root;
  }
}

// Recheck fence boundaries after edits, but reuse unchanged parsed blocks and widgets.
// Positions are kept outside the widget so typing above an image never reloads it.
function indexImages(doc, previous = [], changes) {
  const text = doc.toString();
  const known = new Map(previous.map(b => [changes.mapPos(b.from, 1), b.widget]));
  const blocks = [];
  for (const from of mediaStarts(text)) {
    if (!text.startsWith('<Img', from)) continue;
    let widget = known.get(from);
    if (!widget || !text.startsWith(widget.raw, from) ||
        doc.lineAt(from + widget.raw.length).to !== from + widget.raw.length) {
      const block = readBlock(text, from);
      if (!block) continue;
      widget = new ImageWidget(text.slice(from, doc.lineAt(block.to).to), block);
    }
    blocks.push({ from, widget, start: doc.lineAt(from).from, end: from + widget.raw.length });
  }
  return blocks;
}

function display(blocks, focused, selection, previous) {
  const head = selection.main.head;
  const active = focused ? blocks.find(b => head >= b.start && head <= b.end) : undefined;
  if (previous && previous.blocks === blocks && previous.active === active && previous.focused === focused) return previous;
  const ranges = [];
  for (const b of blocks) {
    if (b !== active) ranges.push(Decoration.replace({ block: true, widget: b.widget }).range(b.start, b.end));
  }
  return { blocks, active, focused, decorations: Decoration.set(ranges) };
}

const focus = StateEffect.define();
export const imageField = StateField.define({
  create: state => display(indexImages(state.doc), false, state.selection),
  update(value, tr) {
    const focused = tr.effects.find(e => e.is(focus))?.value ?? value.focused;
    if (!tr.docChanged && !tr.selection && focused === value.focused) return value;
    const blocks = tr.docChanged ? indexImages(tr.newDoc, value.blocks, tr.changes) : value.blocks;
    return display(blocks, focused, tr.newSelection, value);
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
  const { blocks, active } = state.field(imageField);
  if (!blocks.some(b => b !== active && (down ? b.start : b.end) === pos)) return false;
  if (view.moveToLineBoundary(cursor, down).head !== (down ? end : start)) return false;
  view.dispatch({ selection: { anchor: pos }, scrollIntoView: true, userEvent: 'select' });
  return true;
}

export const liveImages = [
  imageField,
  EditorView.focusChangeEffect.of((_, focused) => focus.of(focused)),
  keymap.of([
    { key: 'ArrowDown', run: view => enterImage(view, true) },
    { key: 'ArrowUp', run: view => enterImage(view, false) },
  ]),
];
