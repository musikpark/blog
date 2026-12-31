import type { EditorView } from '@codemirror/view';
import { accept, imageAlt, maxFiles, maxImageBytes, maxImageMB, selectedName, validBase } from './image-options.mjs';
import { citationLink, formatCitation, formatImages, formatVideo, mediaAt, uploadsIn, videoInput } from './media.mjs';

import { imagePosition } from './live-images.mjs';
import { previewUrl } from './post-thumbnail';
import { setupUpload } from './upload-image';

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

function openCitation(insert: (text: string) => void, link?: { title: string; url: string }, label = '본문에 삽입') {
  const dialog = document.querySelector<HTMLDialogElement>('#citation-dialog')!;
  const form = dialog.querySelector('form')!;
  const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
  const title = field('title');
  const url = field('url');
  const preview = form.querySelector('output')!;
  const submit = form.querySelector<HTMLButtonElement>('[type=submit]')!;
  form.reset();
  submit.textContent = label;
  function fillLink(value: { title: string; url: string }) {
    if (value.title) title.value = value.title;
    url.value = value.url;
  }
  function update() {
    const values = ['author', 'title', 'journal', 'info', 'pages', 'date', 'note'].map(name => field(name).value);
    try {
      const text = formatCitation(values, url.value);
      preview.textContent = text || '빈 항목은 생략됩니다.';
      submit.disabled = !text;
      return text;
    } catch (error) {
      preview.textContent = (error as Error).message;
      submit.disabled = true;
    }
  }
  if (link) fillLink(link);
  title.onpaste = event => {
    const pasted = citationLink(event.clipboardData?.getData('text/plain') ?? '');
    if (!pasted || (pasted.title && title.selectionEnd! - title.selectionStart! !== title.value.length)) return;
    event.preventDefault();
    fillLink(pasted);
    update();
  };
  form.oninput = update;
  form.querySelector<HTMLButtonElement>('[type=button]')!.onclick = () => dialog.close();
  form.onsubmit = event => {
    event.preventDefault();
    const text = update();
    if (!text) return;
    dialog.close();
    insert(text);
  };
  update();
  dialog.showModal();
  if (link && !link.title) title.focus();
}

type Props = Record<string, string | number | boolean>;
type Block = { kind: string; props: Props; images?: Props[]; indent: string; from: number; to: number };
type Mode = 'image' | 'cover' | 'video';

export function setupMedia(editor: EditorView, chooseCover: (src: string) => void, openFile: (src: string) => void, busy: (active: boolean) => void) {
  const dialog = document.querySelector<HTMLDialogElement>('#media-dialog')!;
  const form = dialog.querySelector('form')!;
  const list = form.querySelector('#image-list')!;
  const template = form.querySelector<HTMLTemplateElement>('#image-row')!;
  const rows: { filename: HTMLInputElement; extension: string; alt: HTMLInputElement; upload?: ReturnType<typeof setupUpload> }[] = [];
  const layout = form.querySelector<HTMLSelectElement>('#image-layout')!;
  const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
  const panel = (id: string) => document.getElementById(id)!;
  const cancel = form.querySelector<HTMLButtonElement>(':scope > .tools [type=button]')!;
  const submit = form.querySelector<HTMLButtonElement>('[type=submit]')!;
  const error = form.querySelector<HTMLElement>('[role=alert]')!;
  const picker = document.querySelector<HTMLInputElement>('#image-files')!;
  const appearance = form.querySelector<HTMLDetailsElement>('#appearance')!;
  let dirty = false;
  form.addEventListener('input', () => { dirty = true; });
  let files: File[] = [];
  let pos = 0;
  let editing: Block | undefined;
  let mode: Mode;

  function updateLayout() {
    const group = mode === 'image' && layout.value !== 'single';
    panel('dimensions').hidden = group || mode === 'cover';
    panel('single-options').hidden = group;
    panel('group-label').hidden = !group;
    for (const el of form.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')) {
      el.disabled = !!el.closest('[hidden]');
    }
  }
  layout.onchange = updateLayout;

  function show(kind: Mode, block?: Block, problem = '') {
    panel('media-tip').hidden = true;
    if (block || (kind !== 'image' && kind !== 'cover')) clearImages();
    mode = kind;
    editing = block;
    form.reset();
    dirty = false;
    appearance.open = false;
    const props = block?.props ?? {};
    const group = block?.images;
    const video = mode === 'video';
    const image = mode === 'image';
    const cover = mode === 'cover';
    const title = video ? 'YouTube' : '이미지';
    panel('media-heading').textContent = cover ? '섬네일 업로드' : title + (editing ? ' 수정' : ' 삽입');
    panel('image-panel').hidden = !image && !cover;
    panel('compression-tip').hidden = !files.length;
    panel('video-panel').hidden = !video;
    field('caption').parentElement!.hidden = cover;
    panel('source-panel').hidden = appearance.hidden = !image;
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
    if (image || cover) {
      const items: Props[] = group ?? (block ? [props] : files.map(() => ({})));
      for (const [i, item] of items.entries()) {
        const file = files[i];
        const src = String(item.src ?? '');
        const row = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
        const preview = row.querySelector('img')!;
        const filename = row.querySelector<HTMLInputElement>('.image-filename input')!;
        const alt = row.querySelector<HTMLInputElement>('.image-alt')!;
        alt.closest('label')!.hidden = cover;
        let extension = '';
        if (file) {
          preview.src = URL.createObjectURL(file);
          const name = selectedName(file);
          extension = name.extension;
          filename.value = alt.value = name.base;
          filename.nextElementSibling!.textContent = extension;
          alt.oninput = () => { alt.dataset.manual = 'true'; };
          filename.oninput = () => {
            const base = filename.value.trim().normalize('NFC');
            const valid = validBase(base);
            filename.setCustomValidity(valid ? '' : '파일명을 확인하세요. 경로, 특수문자 또는 너무 긴 이름은 사용할 수 없습니다.');
            if (!alt.dataset.manual) alt.value = base;
          };
        } else {
          // Manage the shared file separately from local caption and alt edits.
          filename.closest('label')!.hidden = true;
          const source = row.querySelector<HTMLElement>('.image-src')!;
          source.hidden = false;
          source.textContent = src;
          alt.value = String(item.alt ?? '');
          const url = previewUrl(src);
          if (url && document.getElementById('file-dialog')) {
            const manage = document.createElement('button');
            manage.type = 'button';
            manage.textContent = '원본 관리';
            manage.onclick = () => {
              if (dirty) {
                error.hidden = false;
                error.textContent = '수정 중인 이미지 설정을 먼저 적용하거나 취소하세요.';
                return;
              }
              openFile(src);
            };
            source.append(manage);
          }
          if (url) preview.src = url;
          else preview.hidden = true;
        }
        const upload = file ? setupUpload(row.querySelector<HTMLElement>('.image-fields')!, file) : undefined;
        rows.push({ filename, extension, alt, upload });
        list.append(row);
      }
    }
    updateLayout();
    submit.textContent = submitLabel();
    submit.disabled = !!problem;
    error.hidden = !problem;
    error.textContent = problem;
    dialog.showModal();
  }

  function submitLabel() {
    return mode === 'cover' ? '섬네일로 사용' : editing ? '수정 적용' : '본문에 삽입';
  }

  function open(selection: FileList, at = editor.state.selection.main.to, kind: 'image' | 'cover' = 'image') {
    if (!selection.length || dialog.open) return;
    clearImages();
    const items = Array.from(selection);
    const problem = items.length > maxFiles ? '한 번에 최대 ' + maxFiles + '장까지 선택하세요.'
      : items.some(f => !f.size || f.size > maxImageBytes) ? '빈 파일이거나 ' + maxImageMB + 'MB를 넘는 파일이 있습니다.'
      : items.some(f => !accept.split(',').includes(f.type) && !(!f.type && /\.(jpe?g|a?png|webp|gif|avif)$/i.test(f.name)))
        ? '지원하지 않는 파일 형식입니다.' : '';
    pos = at;
    files = problem ? [] : items;
    show(kind, undefined, problem);
  }

  panel('insert-video').onclick = () => {
    pos = editor.state.selection.main.to;
    show('video');
  };
  panel('insert-citation').onclick = () => {
    const from = editor.state.selection.main.to;
    openCitation(text => {
      editor.dispatch({ changes: { from, insert: text }, selection: { anchor: from + text.length }, scrollIntoView: true });
      editor.focus();
    });
  };
  panel('cite-source').onclick = () => {
    const source = field('source');
    const selected = source.selectionStart !== source.selectionEnd;
    const start = selected ? source.selectionStart! : 0;
    const end = selected ? source.selectionEnd! : source.value.length;
    const link = citationLink(source.value.slice(start, end));
    const append = !selected && !link && !!source.value.trim();
    openCitation(text => {
      if (append) source.value = source.value.trimEnd() + ' ' + text;
      else source.setRangeText(text, start, end, 'end');
      dirty = true;
      source.focus();
    }, link, append ? '출처에 추가' : '출처에 적용');
  };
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
  const coverPicker = document.querySelector<HTMLInputElement>('#cover-file')!;
  coverPicker.onchange = () => {
    if (coverPicker.files) open(coverPicker.files, undefined, 'cover');
    coverPicker.value = '';
  };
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
    rows.length = 0;
    files = [];
  }
  dialog.onclose = () => {
    if (dialog.open) return;
    clearImages();
    if (mode === 'cover') panel('cover-upload').focus();
    else editor.focus();
  };
  function uploadRow(i: number) {
    const { filename, extension, upload } = rows[i];
    return upload!('assets', filename.value.trim() + extension);
  }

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
    for (const [i, { alt }] of rows.entries()) {
      const item = { ...editing?.images?.[i] };
      if (files[i]) {
        submit.textContent = '저장 중 ' + (i + 1) + '/' + files.length;
        item.src = await uploadRow(i);
      } else item.src = item.src ?? editing!.props.src;
      const text = files[i] && !alt.dataset.manual ? imageAlt(item.src) : alt.value.trim();
      if (text) item.alt = text;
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
    if (files.length) {
      busy(true);
      form.inert = true;
    }
    try {
      if (mode === 'cover') {
        submit.textContent = '저장 중…';
        chooseCover(await uploadRow(0));
        dialog.close();
        return;
      }
      const block = mode === 'image' ? await imageBlock() : videoBlock();
      if (editing) {
        const { from, to, indent } = editing;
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
      form.inert = false;
      if (files.length) busy(false);
      submit.textContent = submitLabel();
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
