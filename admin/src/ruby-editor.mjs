import { isolateHistory } from '@codemirror/commands';
import { ensureSyntaxTree } from '@codemirror/language';
import { rubyParts, rubySource } from './ruby.mjs';

export function rubyTarget(state, { from, to } = state.selection.main) {
  const { doc } = state;
  if (state.readOnly || state.selection.ranges.length !== 1 || doc.lineAt(from).to < to) return;
  const tree = ensureSyntaxTree(state, to, 40);
  if (!tree) return;
  // The caret between two annotations is an insertion point. Only edit an
  // existing ruby from inside it or when its text is explicitly selected.
  const ruby = tree.resolveInner(from, 1);
  if (ruby.name === 'Ruby' && ruby.to >= to && (from !== to || ruby.from < from)) {
    return { from: ruby.from, to: ruby.to, ...rubyParts(state.sliceDoc(ruby.from, ruby.to)) };
  }
  let blocked = false;
  tree.iterate({ from, to, enter(node) {
    if (node.to <= from || node.from >= to) return false;
    if (/^(FencedCode|CodeBlock|InlineCode|HTMLTag|HTMLBlock|URL|LinkTitle|LinkMark|EmphasisMark|StrikethroughMark|HeaderMark|Ruby|TableDelimiter|FootnoteRef)$/.test(node.name)) {
      blocked = true;
      return false;
    }
  } });
  if (blocked) return;
  const text = state.sliceDoc(from, to);
  const base = text.trim();
  if (base) {
    from += text.length - text.trimStart().length;
    to = from + base.length;
  } else to = from;
  return { from, to, base, reading: '' };
}

export function applyRuby(view, target, base, reading, cell = false) {
  const { from, to } = target;
  const insert = rubySource(base, reading);
  view.dispatch({
    changes: { from, to, insert },
    selection: cell ? undefined : { anchor: from + insert.length },
    annotations: isolateHistory.of('full'), scrollIntoView: !cell,
  });
}

export function setupRuby(view) {
  const button = document.getElementById('insert-ruby');
  const dialog = document.getElementById('ruby-dialog');
  const form = dialog.querySelector('form');
  const base = form.elements.namedItem('base');
  const reading = form.elements.namedItem('reading');
  const remove = form.querySelector('[data-remove]');
  const submit = form.querySelector('[type=submit]');
  let target, doc, cell;
  function preview() {
    form.querySelector('[data-base]').textContent = base.value.trim() || '漢字';
    form.querySelector('rt').textContent = reading.value.trim() || 'かんじ';
    submit.disabled = !base.value.trim() || !reading.value.trim();
    remove.disabled = !base.value.trim();
  }
  button.onmousedown = event => event.preventDefault();
  button.onclick = () => {
    const input = view.dom.ownerDocument.activeElement;
    cell = !!input?.sourcePosition && view.dom.contains(input);
    const range = cell ? { from: input.sourcePosition(), to: input.sourcePosition(input.selectionEnd) } : undefined;
    target = rubyTarget(view.state, range);
    if (!target) {
      document.getElementById('status').textContent = '본문에서 루비를 달 글자를 한 줄 안에서 선택하세요.';
      return;
    }
    doc = view.state.doc;
    base.value = target.base;
    reading.value = target.reading;
    remove.hidden = !target.reading;
    form.querySelector('h2').textContent = target.reading ? '루비 수정' : '루비 삽입';
    submit.textContent = target.reading ? '수정' : '삽입';
    preview();
    dialog.showModal();
    const field = target.base ? reading : base;
    field.focus();
    field.select();
  };
  form.oninput = preview;
  form.querySelector('[data-cancel]').onclick = () => dialog.close();
  dialog.onclose = () => {
    doc = target = null;
    if (!cell) view.focus();
  };
  function commit(value) {
    if (view.state.doc !== doc) {
      dialog.close();
      document.getElementById('status').textContent = '본문이 변경됐습니다. 루비를 다시 열어 주세요.';
      return;
    }
    applyRuby(view, target, base.value, value, cell);
    dialog.close();
  }
  remove.onclick = () => commit('');
  form.onsubmit = event => {
    event.preventDefault();
    if (base.value.trim() && reading.value.trim()) commit(reading.value);
  };
}
