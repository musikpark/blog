import { formatQuote } from '../../src/lib/quote-display.mjs';

const dialog = document.querySelector<HTMLDialogElement>('#quote-dialog')!;
const form = dialog.querySelector('form')!;
const error = form.querySelector<HTMLElement>('[role=alert]')!;
const remove = form.querySelector<HTMLButtonElement>('#delete-quote')!;
const preview = form.querySelector<HTMLElement>('.sample')!;
const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
const value = (name: string) => field(name).value.trim();
const privacy = field('private');
let index: number | null = null;
let busy = false;
let dirty = false;

function quoteData() {
  const source = { type: value('type'), title: value('title'), location: value('location'), url: value('url') || undefined };
  return {
    original: value('original'), speaker: value('speaker'), source,
    translations: { ko: value('ko'), ja: value('ja'), en: value('en') },
    tags: value('tags').split(',').map(tag => tag.trim()).filter(Boolean),
    description: value('description'), notes: value('notes'), private: privacy.checked,
  };
}

function render() {
  const input = quoteData();
  if (!field('url').validity.valid || !URL.canParse(input.source.url ?? '')) input.source.url = undefined;
  const quote = formatQuote(input);
  preview.querySelector('blockquote')!.textContent = quote.text || '원문 또는 한국어 번역을 입력하세요.';
  preview.querySelector('[data-speaker]')!.textContent = quote.speaker ? '— ' + quote.speaker : '';
  preview.querySelector('[data-source]')!.textContent = [quote.source?.title, quote.source?.location].filter(Boolean).join(' · ');
  preview.querySelector('[data-description]')!.textContent = quote.description || '';
  preview.querySelector('p')!.hidden = !input.private;
}

function openEditor(button?: HTMLButtonElement) {
  form.reset();
  error.hidden = true;
  dirty = false;
  index = button ? Number(button.dataset.index) : null;
  remove.hidden = !button;
  form.querySelector('h2')!.textContent = button ? '명언 수정' : '명언 추가';
  if (button) {
    const entry = JSON.parse(button.closest<HTMLElement>('[data-quote]')!.dataset.quote!);
    for (const name of ['original', 'speaker', 'description', 'notes']) field(name).value = entry[name] ?? '';
    for (const name of ['ko', 'ja', 'en']) field(name).value = entry.translations?.[name] ?? '';
    for (const name of ['type', 'title', 'location', 'url']) field(name).value = entry.source?.[name] ?? '';
    field('tags').value = entry.tags?.join(', ') ?? '';
    privacy.checked = entry.private;
  }
  form.querySelector('details')!.open = !!(value('ja') || value('en'));
  render();
  dialog.showModal();
  dialog.scrollTop = 0;
}

document.getElementById('add-quote')!.onclick = () => openEditor();
for (const button of document.querySelectorAll<HTMLButtonElement>('button[data-index]')) {
  button.onclick = () => openEditor(button);
}
form.oninput = () => { dirty = true; render(); };
function closeEditor() {
  if (!busy && (!dirty || window.confirm('저장하지 않은 변경 내용을 버릴까요?'))) {
    dirty = false;
    dialog.close();
  }
}
dialog.oncancel = event => { event.preventDefault(); closeEditor(); };
document.getElementById('cancel-quote')!.onclick = closeEditor;
window.addEventListener('beforeunload', event => {
  if (busy || dirty) { event.preventDefault(); event.returnValue = true; }
});

async function submit(action: 'save' | 'delete') {
  if (busy) return;
  const quote = action === 'save' ? quoteData() : undefined;
  if (action === 'delete' && !window.confirm('이 명언을 삭제할까요? 휴지통으로 이동하지 않으며 되돌릴 수 없습니다.')) return;
  busy = true;
  error.hidden = true;
  form.inert = true;
  try {
    const res = await fetch('/api/quotes/', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, quote, index, revision: form.dataset.revision }),
    });
    if (res.redirected || [401, 403].includes(res.status)) throw new Error('새 탭에서 로그인 상태를 확인한 뒤 다시 시도하세요.');
    const data = await res.json();
    if (!res.ok || data?.saved !== true) throw new Error(data?.error || '저장 결과를 확인하지 못했습니다.');
    dirty = busy = false;
    location.replace('/quotes/?saved=1');
  } catch (reason) {
    error.textContent = reason instanceof Error && !(reason instanceof TypeError || reason instanceof SyntaxError)
      ? reason.message : '연결을 확인하고 새 탭에서 저장 결과를 확인하세요.';
    error.hidden = false;
    busy = form.inert = false;
  }
}
form.onsubmit = event => { event.preventDefault(); void submit('save'); };
remove.onclick = () => submit('delete');
