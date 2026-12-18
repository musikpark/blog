import { EditorState } from '@codemirror/state';
import { EditorView, keymap, placeholder } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { markdownLanguage, markdownKeymap } from '@codemirror/lang-markdown';
import { setupMedia } from './media-editor';

const form = document.querySelector<HTMLFormElement>('#writer')!;
const saveButton = form.querySelector<HTMLButtonElement>('[type=submit]')!;
const status = document.getElementById('status')!;
const error = document.getElementById('error')!;
const count = document.getElementById('count')!;
const container = document.getElementById('editor')!;
const value = (id: string) => (document.getElementById(id) as HTMLInputElement).value;
const selected = new Map<string, string[]>();
let timer: number;
let generation = 0;
let clean = 0;
let saving = false;

function changed() {
  generation++;
  status.textContent = '저장 대기 중';
  saveButton.disabled = saving;
  clearTimeout(timer);
  timer = window.setTimeout(save, 1500);
}

const editor = new EditorView({
  parent: container,
  state: EditorState.create({
    doc: container.dataset.body,
    extensions: [
      markdownLanguage, history(), syntaxHighlighting(defaultHighlightStyle),
      keymap.of([...markdownKeymap, ...defaultKeymap, ...historyKeymap]),
      EditorView.lineWrapping, placeholder('본문을 작성하세요.'),
      EditorView.contentAttributes.of({ 'aria-label': '본문' }),
      EditorView.updateListener.of(update => {
        if (update.docChanged) {
          count.textContent = update.state.doc.length.toLocaleString('ko-KR') + '자';
          changed();
        }
      }),
    ],
  }),
});
delete container.dataset.body;
const refreshAttachments = setupMedia(editor);
count.textContent = editor.state.doc.length.toLocaleString('ko-KR') + '자';
for (const id of ['title', 'description', 'slug']) document.getElementById(id)!.oninput = changed;

for (const select of form.querySelectorAll<HTMLSelectElement>('select[data-group]')) {
  const key = select.dataset.group!;
  const tags = document.getElementById(key)!;
  // Preserve the primary gallery and the order of all other selections.
  const ids: string[] = JSON.parse(tags.dataset.selected!);
  selected.set(key, ids);
  function render() {
    tags.replaceChildren();
    for (const option of select.options) option.disabled = ids.includes(option.value);
    for (const id of ids) {
      const button = document.createElement('button');
      const name = [...select.options].find(o => o.value === id)?.text ?? id;
      button.type = 'button';
      button.textContent = name + ' ×';
      button.setAttribute('aria-label', name + ' 제거');
      button.onclick = () => {
        ids.splice(ids.indexOf(id), 1);
        render();
        select.focus();
        changed();
      };
      tags.append(button);
    }
    select.value = '';
  }
  render();
  select.onchange = () => {
    if (!select.value || ids.includes(select.value)) return;
    ids.push(select.value);
    render();
    changed();
  };
}

const formats: Record<string, [string, string, string]> = {
  heading: ['## ', '', '소제목'], bold: ['**', '**', '굵은 글씨'], italic: ['*', '*', '기울임'],
  strike: ['~~', '~~', '취소선'], quote: ['> ', '', '인용문'], list: ['- ', '', '항목'],
  code: ['`', '`', '코드'], link: ['[', '](https://)', '링크 이름'],
};
for (const button of form.querySelectorAll<HTMLButtonElement>('[data-format]')) {
  button.onclick = () => {
    const key = button.dataset.format!;
    const { from, to } = editor.state.selection.main;
    const doc = editor.state.doc;
    if (key === 'footnote') {
      const raw = doc.toString();
      let n = 1;
      while (raw.includes('[^' + n + ']')) n++;
      const ref = '[^' + n + ']';
      const suffix = '\n\n' + ref + ': ';
      const sample = '각주 내용';
      const anchor = doc.length + ref.length + suffix.length;
      editor.dispatch({
        changes: [{ from: to, insert: ref }, { from: doc.length, insert: suffix + sample }],
        selection: { anchor, head: anchor + sample.length }, scrollIntoView: true,
      });
    } else {
      const [prefix, suffix, sample] = formats[key];
      const block = ['heading', 'quote', 'list'].includes(key);
      const start = block ? doc.lineAt(from).from : from;
      const end = block ? doc.lineAt(to).to : to;
      const content = (block ? doc.sliceString(start, end).replaceAll('\n', '\n' + prefix) : doc.sliceString(from, to)) || sample;
      const anchor = start + prefix.length;
      editor.dispatch({
        changes: { from: start, to: end, insert: prefix + content + suffix },
        selection: { anchor, head: anchor + content.length }, scrollIntoView: true,
      });
    }
    editor.focus();
  };
}

async function save() {
  if (saving || generation === clean) return;
  clearTimeout(timer);
  saving = saveButton.disabled = true;
  const version = generation;
  status.textContent = '저장 중…';
  error.hidden = true;
  try {
    const response = await fetch('/api/drafts/', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...form.dataset, title: value('title'), description: value('description'),
        slug: value('slug').trim(), body: editor.state.doc.toString(),
        categories: selected.get('categories'), mcategories: selected.get('mcategories'),
      }),
    });
    if (response.status === 401) throw new Error('로그인이 만료됐습니다. 새 탭에서 로그인한 뒤 다시 저장하세요.');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '저장하지 못했습니다.');
    form.dataset.revision = data.revision;
    clean = version;
    if (generation === version) refreshAttachments();
    if (!location.search.startsWith('?draft=')) {
      window.history.replaceState(null, '', '/write/?draft=' + form.dataset.id);
      document.querySelector('h1')!.textContent = '초안 편집';
      document.title = '초안 편집 | 무식 갤러리 관리';
    }
    status.textContent = '저장됨';
  } catch (reason) {
    error.textContent = reason instanceof Error ? reason.message : '저장하지 못했습니다.';
    error.hidden = false;
    status.textContent = '저장 실패';
  } finally {
    saving = false;
    saveButton.disabled = generation === clean;
    if (generation !== version) void save();
  }
}

form.onsubmit = event => { event.preventDefault(); void save(); };

const preview = document.querySelector<HTMLDialogElement>('#preview')!;
const show = document.getElementById('show-preview')!;
const area = document.getElementById('preview-area')!;
const previewForm = preview.querySelector('form')!;
const notice = area.querySelector('p')!;
const sizes = preview.querySelectorAll<HTMLButtonElement>('[data-width]');
for (const button of sizes) {
  button.onclick = () => {
    for (const other of sizes) other.setAttribute('aria-pressed', String(other === button));
    area.classList.toggle('mobile', button.dataset.width === 'mobile');
  };
}
show.onclick = () => {
  const categories = [];
  for (const [group, ids] of selected) {
    const options = form.querySelector<HTMLSelectElement>('select[data-group="' + group + '"]')!.options;
    for (const id of ids) {
      categories.push({ title: [...options].find(o => o.value === id)?.text ?? id, minor: group === 'mcategories' });
    }
  }
  const snapshot = previewForm.querySelector('input')!;
  snapshot.value = JSON.stringify({
    title: value('title'), description: value('description'), categories, body: editor.state.doc.toString(),
    pubDate: show.dataset.published || new Date().toISOString(), updDate: show.dataset.updated || undefined,
    theme: document.documentElement.dataset.theme || 'light',
  });
  notice.textContent = '미리보기를 불러오는 중…';
  notice.hidden = false;
  const frame = document.createElement('iframe');
  area.querySelector('iframe')?.remove();
  frame.name = previewForm.target;
  frame.title = '게시글 미리보기';
  frame.onload = () => {
    const doc = frame.contentDocument;
    if (doc?.URL === 'about:blank') return;
    if (!doc?.querySelector('.post-header')) {
      notice.textContent = '미리보기를 열지 못했습니다. 로그인 상태와 본문을 확인하세요.';
      frame.remove();
      return;
    }
    notice.hidden = true;
    doc.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !doc.querySelector('dialog[open], .toc-panel[open]')) preview.close();
    }, true);
  };
  preview.showModal();
  area.append(frame);
  previewForm.submit();
  snapshot.value = '';
};
document.getElementById('close-preview')!.onclick = () => preview.close();
preview.onclose = () => {
  if (preview.open) return;
  area.querySelector('iframe')?.remove();
  editor.focus();
};
window.addEventListener('keydown', event => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    void save();
  }
});
window.addEventListener('beforeunload', event => {
  if (generation !== clean) {
    event.preventDefault();
    event.returnValue = true;
  }
});
