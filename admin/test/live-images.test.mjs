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
  assert.equal(state.field(imageField).active, 0);
  state = state.update({ selection: {anchor: photo.length + 1} }).state;
  assert.equal(count(), 2);
  state = state.update({ selection: {anchor: doc.length} }).state;
  assert.equal(count(), 1);
  assert.equal(state.field(imageField).images.iter(doc.length).value.widget.images.length, 2);
  state = state.update({ effects: focus(state, false) }).state;
  assert.equal(count(), 2);
  state = state.update({ effects: mode.reconfigure([]) }).state;
  assert.equal(state.field(imageField, false), undefined);
  assert.equal(state.doc.toString(), doc);
});

test('reuse widgets through prose edits, reparse a changed image and respect code fences', () => {
  const doc = '문장\n' + photo + '\n\n' + group + '\n\n~~~mdx\n' + photo + '\n~~~\n<Img src={call()} />\n<Img src="incomplete';
  let state = EditorState.create({ doc, extensions: liveImages });
  const blocks = () => {
    const list = [];
    for (let i = state.field(imageField).images.iter(); i.value; i.next()) list.push(i.value);
    return list;
  };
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

test('prose edits map image positions without flattening the whole document', () => {
  const doc = '문장\n' + photo + '\n다른 문장\n' + group;
  let state = EditorState.create({ doc, extensions: liveImages });
  const first = state.field(imageField).images.iter().value;
  const changes = [{ from: 0, insert: '첫 ' }, { from: doc.indexOf('다른'), insert: '한 줄\n' }];
  const tr = state.update({ changes });
  const changed = tr.newDoc;
  const original = changed.toString;
  let scans = 0;
  changed.toString = function () { scans++; return original.call(this); };
  try { state = tr.state; } finally { delete changed.toString; }
  assert.equal(scans, 0);
  const images = state.field(imageField).images;
  assert.equal(images.size, 2);
  assert.equal(images.iter().value, first);
  assert.equal(images.iter().from, changed.toString().indexOf('<Img'));
  assert.equal(images.iter(changed.length).from, changed.toString().indexOf('<ImgCollage'));
});

test('line joins, incomplete tags and code fences update the preview immediately', () => {
  let state = EditorState.create({ doc: '도입\n' + photo + '\n' + group, extensions: liveImages });
  const edit = (changes, expected) => {
    state = state.update({ changes }).state;
    assert.equal(state.field(imageField).images.size, expected);
  };
  edit({ from: 2, to: 3 }, 1);
  edit({ from: 2, insert: '\n' }, 2);
  const end = 3 + photo.length;
  edit({ from: end - 1, to: end }, 1);
  edit({ from: end - 1, insert: '>' }, 2);
  edit({ from: 3, insert: '~~~mdx\n' }, 0);
  edit({ from: 3, to: 10 }, 2);
});

test('an unfinished component watches its continuation, not every prose edit', () => {
  const prefix = '본문\n\n<Img\n  src="imgs/x.png"\n';
  const doc = prefix + '  /\n\n무관한 문장\n\n' + photo;
  let state = EditorState.create({ doc, extensions: liveImages });
  const tr = state.update({ changes: { from: doc.indexOf('문장'), insert: '새 ' } });
  const changed = tr.newDoc;
  changed.toString = () => assert.fail('unexpected full document scan');
  try { state = tr.state; } finally { delete changed.toString; }
  assert.equal(state.field(imageField).images.size, 1);
  state = state.update({ changes: { from: prefix.length + 3, insert: '>' } }).state;
  assert.equal(state.field(imageField).images.size, 2);
});

test('restore multiline image arrays after a missing key delimiter and earlier edits', () => {
  const doc = '앞부분\n\n<ImgCollage\n  images={[\n    {src\n     "imgs/x.png"}\n  ]}\n/>';
  let state = EditorState.create({ doc, extensions: liveImages });
  assert.equal(state.field(imageField).images.size, 0);
  state = state.update({ changes: { from: 0, insert: '추가\n' } }).state;
  const from = state.sliceDoc().indexOf('"imgs');
  state = state.update({ changes: { from, insert: ':' } }).state;
  assert.equal(state.field(imageField).images.size, 1);
});
