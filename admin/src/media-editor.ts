import type { EditorView } from '@codemirror/view';
import { accept, maxFiles, maxImageBytes } from './image-options.mjs';
import { formatCitation, formatImages, formatVideo, mediaAt, uploadsIn, videoInput } from './media.mjs';

import { imagePosition } from './live-images.mjs';
import { previewUrl } from './post-thumbnail';
import { uploadImage as upload } from './upload-image';

function insertBlock(editor: EditorView, pos: number, block: string) {
  const doc = editor.state.doc;
  const before = doc.sliceString(Math.max(0, pos - 2), pos);
  const after = doc.sliceString(pos, pos + 2);
  const prefix = !before || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  const suffix = after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  editor.dispatch({
    changes: { from: pos, insert: prefix + block + suffix },
    selection: { anchor: pos + prefix.length + block.length + 2 },
    scrollIntoView: true,
  });
  editor.focus();
}

type Props = Record<string, string | number | boolean>;
type Block = { kind: string; props: Props; images?: Props[]; indent: string; from: number; to: number };
type Mode = 'image' | 'video' | 'citation';

export function setupMedia(editor: EditorView) {
  const dialog = document.querySelector<HTMLDialogElement>('#media-dialog')!;
  const form = dialog.querySelector('form')!;
  const list = form.querySelector('#image-list')!;
  const layout = form.querySelector<HTMLSelectElement>('#image-layout')!;
  const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
  const panel = (id: string) => document.getElementById(id)!;
  const cancel = form.querySelector<HTMLButtonElement>('[type=button]')!;
  const submit = form.querySelector<HTMLButtonElement>('[type=submit]')!;
  const error = form.querySelector<HTMLElement>('[role=alert]')!;
  const picker = document.querySelector<HTMLInputElement>('#image-files')!;
  const appearance = form.querySelector<HTMLDetailsElement>('#appearance')!;
  const citation = form.querySelector('#citation-panel')!;
  const cite = () => formatCitation(Array.from(citation.querySelectorAll('input'), el => el.value));
  let files: File[] = [];
  let pos = 0;
  let editing: Block | undefined;
  let mode: Mode;

  function updateLayout() {
    const group = mode === 'image' && layout.value !== 'single';
    panel('dimensions').hidden = group || mode === 'citation';
    panel('single-options').hidden = group;
    panel('group-label').hidden = !group;
    for (const el of form.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')) {
      el.disabled = !!el.closest('[hidden]');
    }
  }
  layout.onchange = updateLayout;

  function show(kind: Mode, block?: Block, problem = '') {
    panel('media-tip').hidden = true;
    if (block || kind !== 'image') clearImages();
    mode = kind;
    editing = block;
    form.reset();
    appearance.open = false;
    const props = block?.props ?? {};
    const group = block?.images;
    const video = mode === 'video';
    const image = mode === 'image';
    const title = video ? 'YouTube' : image ? '이미지' : '인용';
    panel('media-heading').textContent = title + (editing ? ' 수정' : ' 삽입');
    panel('image-panel').hidden = !image;
    panel('video-panel').hidden = !video;
    panel('citation-panel').hidden = mode !== 'citation';
    field('caption').parentElement!.hidden = mode === 'citation';
    field('source').parentElement!.hidden = appearance.hidden = !image;
    field('width').min = video ? '200' : '1';
    field('caption').placeholder = files.length > 1 ? '선택한 이미지에 공통으로 적용됩니다' : '아래에 표시할 설명';
    layout.parentElement!.hidden = !group && files.length < 2;
    layout.options[0].disabled = !!group;
    layout.value = group ? (props.mode === 'carousel' ? 'carousel' : String(props.columns ?? 2)) : 'single';
    for (const [key, value] of Object.entries(props)) {
      if (!form.elements.namedItem(key)) continue;
      const input = field(key);
      if (key === 'border') input.value = value === true ? 'thin' : value === false ? 'none' : String(value);
      else if (input.type === 'checkbox') input.checked = value === true;
      else input.value = String(value);
    }
    if (image) {
      const items: Props[] = group ?? (block ? [props] : files.map(() => ({})));
      for (const [i, item] of items.entries()) {
        const file = files[i];
        const src = String(item.src ?? '');
        const preview = new Image();
        preview.alt = '';
        if (file) preview.src = URL.createObjectURL(file);
        else {
          const url = previewUrl(src);
          if (url) preview.src = url;
          else preview.hidden = true;
        }
        const label = document.createElement('label');
        const alt = document.createElement('input');
        alt.value = String(item.alt ?? '');
        alt.placeholder = '대체 텍스트';
        alt.setAttribute('aria-label', (file?.name ?? src) + ' 대체 텍스트');
        label.append(file?.name ?? src, alt);
        const row = document.createElement('div');
        row.append(preview, label);
        list.append(row);
      }
    }
    updateLayout();
    submit.textContent = editing ? '수정 적용' : '본문에 삽입';
    submit.disabled = !!problem || mode === 'citation';
    error.hidden = !problem;
    error.textContent = problem;
    if (mode === 'citation') citation.querySelector('output')!.textContent = '빈 항목은 생략됩니다.';
    dialog.showModal();
  }

  function open(selection: FileList, at = editor.state.selection.main.to) {
    if (!selection.length || dialog.open) return;
    clearImages();
    const items = Array.from(selection);
    const problem = items.length > maxFiles ? '한 번에 최대 ' + maxFiles + '장까지 선택하세요.'
      : items.some(f => !f.size || f.size > maxImageBytes) ? '빈 파일이거나 10MB를 넘는 파일이 있습니다.'
      : items.some(f => !accept.split(',').includes(f.type) && !(!f.type && /\.(jpe?g|png|webp|gif|avif)$/i.test(f.name)))
        ? '지원하지 않는 파일 형식입니다.' : '';
    pos = at;
    files = problem ? [] : items;
    show('image', undefined, problem);
  }

  panel('insert-video').onclick = () => {
    pos = editor.state.selection.main.to;
    show('video');
  };
  panel('insert-citation').onclick = () => {
    pos = editor.state.selection.main.to;
    show('citation');
  };
  citation.addEventListener('input', () => {
    const text = cite();
    citation.querySelector('output')!.textContent = text || '빈 항목은 생략됩니다.';
    submit.disabled = !text;
  });
  field('id').oninput = () => {
    const video = videoInput(field('id').value);
    if (!video || video.id === field('id').value.trim()) return;
    field('start').value = String(video.start ?? '');
    field('end').value = String(video.end ?? '');
  };

  function editAt(offset: number) {
    const block = mediaAt(editor.state.doc.toString(), offset) as Block | undefined;
    if (!block) return false;
    show(block.kind === 'YouTube' ? 'video' : 'image', block);
    return true;
  }
  editor.dom.addEventListener('pointerdown', () => { panel('media-tip').hidden = true; });
  panel('edit-media').onclick = () => {
    if (!editAt(editor.state.selection.main.head)) {
      const message = panel('media-tip');
      message.hidden = false;
      editor.focus();
    }
  };
  editor.dom.addEventListener('contextmenu', event => {
    const widget = (event.target as Element).closest('.live-images');
    const offset = widget ? imagePosition(editor, widget) : editor.posAtCoords({ x: event.clientX, y: event.clientY });
    if (offset !== null && editAt(offset)) event.preventDefault();
  });

  document.getElementById('insert-images')!.onclick = () => picker.click();
  picker.onchange = () => {
    if (picker.files) open(picker.files);
    picker.value = '';
  };
  // Intercept files before CodeMirror treats them as text. Leave normal pastes alone.
  editor.dom.addEventListener('paste', event => {
    const files = event.clipboardData?.files;
    if (!files?.length) return;
    event.preventDefault();
    event.stopPropagation();
    open(files);
  }, true);
  editor.dom.addEventListener('dragover', event => {
    if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
  }, true);
  editor.dom.addEventListener('drop', event => {
    const files = event.dataTransfer?.files;
    if (!files?.length) return;
    event.preventDefault();
    event.stopPropagation();
    open(files, editor.posAtCoords({ x: event.clientX, y: event.clientY }) ?? undefined);
  }, true);

  cancel.onclick = () => dialog.close();
  dialog.oncancel = event => { if (cancel.disabled) event.preventDefault(); };
  function clearImages() {
    for (const image of list.querySelectorAll('img')) if (image.src.startsWith('blob:')) URL.revokeObjectURL(image.src);
    list.replaceChildren();
    files = [];
  }
  dialog.onclose = () => {
    if (dialog.open) return;
    clearImages();
    editor.focus();
  };
  async function imageBlock() {
    const options: Props = {};
    if (field('border').value !== 'none') options.border = field('border').value;
    if (field('download').value === 'false') options.download = false;
    if (layout.value === 'single') {
      for (const key of ['width', 'height', 'quality']) {
        if (field(key).value) options[key] = field(key).valueAsNumber;
      }
      for (const key of ['align', 'float', 'loading', 'sizes']) {
        if (field(key).value.trim()) options[key] = field(key).value.trim();
      }
      if (field('spoiler').checked) options.spoiler = true;
    } else if (field('label').value.trim()) options.label = field('label').value.trim();

    const images = [];
    const alts = list.querySelectorAll('input');
    for (const [i, input] of alts.entries()) {
      const item = { ...editing?.images?.[i] };
      if (files[i]) {
        submit.textContent = '저장 중 ' + (i + 1) + '/' + files.length;
        item.src = await upload(files[i]);
      } else item.src = item.src ?? editing!.props.src;
      if (input.value.trim()) item.alt = input.value.trim();
      else delete item.alt;
      images.push(item);
    }
    return formatImages(images, layout.value, field('caption').value.trim(), field('source').value.trim(), options);
  }

  function videoBlock() {
    const video = videoInput(field('id').value);
    const props: Props = { id: video?.id ?? '' };
    for (const key of ['width', 'start', 'end']) {
      if (field(key).value) props[key] = field(key).valueAsNumber;
    }
    for (const key of ['align', 'caption']) {
      if (field(key).value.trim()) props[key] = field(key).value.trim();
    }
    return formatVideo(props);
  }

  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    error.hidden = true;
    submit.disabled = cancel.disabled = true;
    try {
      const block = mode === 'image' ? await imageBlock() : mode === 'video' ? videoBlock() : cite();
      if (editing || mode === 'citation') {
        const { from, to, indent } = editing ?? { from: pos, to: pos, indent: '' };
        const insert = block.replaceAll('\n', '\n' + indent);
        const nextLine = mode === 'image' && editor.state.doc.sliceString(to, to + 1) === '\n';
        editor.dispatch({
          changes: { from, to, insert },
          selection: { anchor: from + insert.length + (nextLine ? 1 : 0) },
          scrollIntoView: true,
        });
      } else insertBlock(editor, pos, block);
      dialog.close();
    } catch (reason) {
      error.textContent = reason instanceof Error ? reason.message : '본문에 삽입하지 못했습니다.';
      error.hidden = false;
    } finally {
      submit.textContent = editing ? '수정 적용' : '본문에 삽입';
      submit.disabled = cancel.disabled = false;
    }
  };

  const attachments = document.querySelector<HTMLDetailsElement>('#attachments')!;
  const tiles = attachments.querySelector('div')!;
  let names: string[] = [];
  function render() {
    if (!attachments.open || tiles.childElementCount) return;
    for (const name of names) {
      const button = document.createElement('button');
      button.type = 'button';
      button.title = name + ' · 본문에서 이미지 위치 보기';
      const preview = new Image();
      preview.alt = name;
      preview.loading = 'lazy';
      preview.src = '/api/images/?name=' + encodeURIComponent(name);
      button.append(preview);
      button.onclick = () => {
        for (const ref of uploadsIn(editor.state.doc.toString())) {
          if (ref.name !== name) continue;
          editor.dispatch({ selection: { anchor: ref.from }, scrollIntoView: true });
          editor.focus();
          break;
        }
      };
      tiles.append(button);
    }
  }
  attachments.ontoggle = render;
  function refresh(body = editor.state.doc.toString()) {
    const next = body.includes('uploads/') ? [...new Set(Array.from(uploadsIn(body), ref => ref.name))] : [];
    if (next.length === names.length && next.every((name, i) => name === names[i])) return;
    names = next;
    attachments.hidden = !names.length;
    attachments.querySelector('summary')!.textContent = '첨부 이미지 ' + names.length;
    tiles.replaceChildren();
    render();
  }
  refresh();
  return refresh;
}
