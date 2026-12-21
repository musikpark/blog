import test from 'node:test';
import assert from 'node:assert/strict';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { imageField, liveImages } from '../src/live-images.mjs';

const photo = '<Img\n  src="uploads/사진 1.PNG"\n  caption="**설명**"\n/>';
const group = '<ImgCollage images={[{src:"imgs/a.png"},{src:"imgs/b.png"}]} />';
const focus = (state, on) => state.facet(EditorView.focusChangeEffect).map(fn => fn(state, on));

test('show only the image block under the focused caret as source, without changing MDX', () => {
  const doc = photo + '\n\n  ' + group;
  const mode = new Compartment();
  let state = EditorState.create({ doc, extensions: mode.of(liveImages) });
  const count = () => state.field(imageField).decorations.size;
  assert.equal(count(), 2);
  state = state.update({ effects: focus(state, true) }).state;
  assert.equal(count(), 1);
  assert.equal(state.field(imageField).active.start, 0);
  state = state.update({ selection: {anchor: photo.length + 1} }).state;
  assert.equal(count(), 2);
  state = state.update({ selection: {anchor: doc.length} }).state;
  assert.equal(count(), 1);
  assert.equal(state.field(imageField).active.widget.images.length, 2);
  state = state.update({ effects: focus(state, false) }).state;
  assert.equal(count(), 2);
  state = state.update({ effects: mode.reconfigure([]) }).state;
  assert.equal(state.field(imageField, false), undefined);
  assert.equal(state.doc.toString(), doc);
});

test('reuse widgets through prose edits, reparse a changed image and respect code fences', () => {
  const doc = '문장\n' + photo + '\n\n' + group + '\n\n~~~mdx\n' + photo + '\n~~~\n<Img src={call()} />\n<Img src="incomplete';
  let state = EditorState.create({ doc, extensions: liveImages });
  const blocks = () => state.field(imageField).blocks;
  assert.equal(blocks().length, 2);
  const [a, b] = blocks();
  state = state.update({changes:{from:0,insert:'앞에 '}}).state;
  assert.equal(blocks()[0].widget, a.widget);
  assert.equal(blocks()[1].widget, b.widget);
  const at = state.doc.toString().indexOf('사진');
  state = state.update({changes:{from:at,insert:'다른 '}}).state;
  assert.equal(blocks()[0].widget.props.src, 'uploads/다른 사진 1.PNG');
  assert.equal(blocks()[1].widget, b.widget);
  state = state.update({changes:{from:0,insert:'~~~~\n'}}).state;
  assert.equal(blocks().length, 0);
  state = state.update({changes:{from:0,to:5}}).state;
  assert.equal(blocks().length, 2);
});
