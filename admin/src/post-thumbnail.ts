import type { EditorView } from '@codemirror/view';
import { coverName } from '../../src/lib/post-thumbnail.mjs';
import { maxImageBytes, uploadName } from './image-options.mjs';
import { mediaBlocks } from './media.mjs';
import { uploadImage } from './upload-image';

export function previewUrl(src: string) {
  const name = coverName(src);
  if (name) return '/api/images/?scope=assets&name=' + encodeURIComponent(name);
  if (src.startsWith('uploads/') && uploadName.test(src.slice(8))) return '/api/images/?name=' + encodeURIComponent(src.slice(8));
  return '';
}

export function setupThumbnail(editor: EditorView, changed: () => void, busy: (state: boolean) => void) {
  const root = document.getElementById('post-cover')!;
  const field = root.querySelector<HTMLInputElement>('#cover-name')!;
  const clear = root.querySelector<HTMLButtonElement>('#cover-clear')!;
  const picker = root.querySelector<HTMLInputElement>('#cover-file')!;
  const upload = root.querySelector<HTMLButtonElement>('#cover-upload')!;
  const select = root.querySelector<HTMLButtonElement>('#cover-select')!;
  const options = root.querySelector<HTMLElement>('#cover-options')!;
  const preview = root.querySelector<HTMLImageElement>('#cover-preview')!;
  const message = root.querySelector<HTMLElement>('#cover-message')!;
  let src = root.dataset.image ?? '';
  let timer: number;

  function render() {
    const url = previewUrl(src);
    preview.hidden = true;
    message.textContent = '';
    if (!url) {
      preview.removeAttribute('src');
      if (src) message.textContent = '섬네일 파일명과 확장자를 확인하세요.';
      return;
    }
    preview.onload = () => { preview.hidden = false; };
    preview.onerror = () => { message.textContent = '미리보기를 불러올 수 없습니다. 파일명을 확인하세요.'; };
    preview.src = url;
  }
  function closeOptions() {
    options.hidden = true;
    options.replaceChildren();
    select.setAttribute('aria-expanded', 'false');
  }
  function show(value: string) {
    window.clearTimeout(timer);
    closeOptions();
    src = value;
    field.value = coverName(src) || src.replace(/^uploads\//, '');
    clear.hidden = !src;
    render();
  }
  function choose(value: string) {
    const previous = src;
    show(value);
    if (src !== previous) changed();
  }
  show(src);
  field.oninput = () => {
    closeOptions();
    src = field.value.trim();
    clear.hidden = !src;
    preview.hidden = true;
    window.clearTimeout(timer);
    timer = window.setTimeout(render, 350);
    changed();
  };
  clear.onclick = () => { choose(''); field.focus(); };
  select.onclick = () => {
    if (!options.hidden) return closeOptions();
    const choices = new Set<string>();
    for (const block of mediaBlocks(editor.state.doc.toString())) {
      for (const source of block.sources ?? []) {
        const value = coverName(source.src) || source.src;
        if (previewUrl(value)) choices.add(value);
      }
    }
    options.hidden = false;
    select.setAttribute('aria-expanded', 'true');
    if (!choices.size) {
      const note = document.createElement('p');
      note.className = 'note';
      note.style.gridColumn = '1 / -1';
      note.textContent = '본문에 선택할 수 있는 이미지가 없습니다.';
      options.append(note);
    }
    for (const value of choices) {
      const button = document.createElement('button');
      button.type = 'button';
      button.title = value.replace(/^uploads\//, '');
      button.setAttribute('aria-pressed', String(value === (coverName(src) || src)));
      const img = new Image();
      img.loading = 'lazy';
      img.alt = button.title;
      img.src = previewUrl(value);
      button.append(img);
      button.onclick = () => { choose(value); select.focus(); };
      options.append(button);
    }
  };
  upload.onclick = () => picker.click();
  picker.onchange = async () => {
    const file = picker.files?.[0];
    if (!file) return;
    picker.value = '';
    closeOptions();
    if (file.size > maxImageBytes) {
      message.textContent = '10MB 이하의 이미지를 선택하세요.';
      return;
    }
    field.disabled = clear.disabled = upload.disabled = select.disabled = true;
    busy(true);
    message.textContent = '섬네일 업로드 중…';
    try {
      choose(await uploadImage(file));
    } catch (error) {
      message.textContent = error instanceof Error ? error.message : '업로드에 실패했습니다.';
    } finally {
      field.disabled = clear.disabled = upload.disabled = select.disabled = false;
      busy(false);
    }
  };
  return { read: () => src, show };
}
