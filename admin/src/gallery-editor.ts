import { openSlugDialog } from './slug-dialog';
import { setupUpload } from './upload-image';

type Site = { title: string; url: string; description?: string };
type Entry = { kind: string; id?: string; title?: string; order?: number; description?: string;
  group?: string; private?: boolean; image?: string; yomi?: string; revision?: string; relatedSites?: Site[] };

const dialog = document.querySelector<HTMLDialogElement>('#gallery-dialog');
if (dialog) setup(dialog);

function setup(dialog: HTMLDialogElement) {
  const form = dialog.querySelector('form')!;
  const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
  const kind = field('kind'), id = field('id'), file = field('file'), thumb = field('thumbnail');
  const sites = document.getElementById('sites')!;
  const remove = document.getElementById('remove')!;
  const status = form.querySelector('p')!;
  const preview = form.querySelector('img')!;
  let current: Entry;
  let blob = '';
  const compression = document.getElementById('gallery-compression')!;
  let upload: ReturnType<typeof setupUpload> | undefined;
  let busy = false;
  const rename = document.querySelector<HTMLButtonElement>('#rename-slug');
  const snapshot = () => JSON.stringify([...form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input, textarea, select')].map(el => el.value));
  let saved = '';
  if (rename) rename.onclick = () => {
    if (busy || !current.id || !current.revision || current.kind === 'group') return;
    if (snapshot() !== saved) {
      status.textContent = '편집 중인 내용을 먼저 저장한 뒤 슬러그를 변경하세요.';
      status.hidden = false;
      status.scrollIntoView({ block: 'nearest' });
      return;
    }
    status.hidden = true;
    openSlugDialog({ kind: current.kind, from: current.id, revision: current.revision },
      () => location.replace('/galleries/?renamed=' + current.kind));
  };
  const params = new URLSearchParams(location.search);
  if ((params.get('renamed') ?? params.get('saved')) === 'minor-gallery') {
    window.addEventListener('load', () => document.querySelector<HTMLButtonElement>('[data-filter="minor-gallery"]')?.click());
  }
  function addSite(data?: Site) {
    const row = (document.querySelector<HTMLTemplateElement>('#site-row')!.content.firstElementChild!).cloneNode(true) as HTMLElement;
    const [title, url, description] = row.querySelectorAll('input');
    title.value = data?.title ?? '';
    url.value = data?.url ?? '';
    description.value = data?.description ?? '';
    row.querySelector('button')!.onclick = () => row.remove();
    sites.append(row);
    if (!data) title.focus();
  }
  function refreshPreview() {
    if (blob) URL.revokeObjectURL(blob);
    const selected = file.files?.[0];
    compression.replaceChildren();
    compression.hidden = !selected;
    upload = selected ? setupUpload(compression, selected) : undefined;
    blob = selected ? URL.createObjectURL(selected) : '';
    const [scope, name] = thumb.value.split('/');
    preview.hidden = !blob && !name;
    if (!preview.hidden) preview.src = blob || '/api/images/?scope=' + scope + '&name=' + encodeURIComponent(name);
  }
  const visibility = field('visibility');
  function showVisibility() {
    const note = document.getElementById('gallery-visibility-note')!;
    const hidden = visibility.value === 'private';
    note.classList.toggle('privacy-notice', hidden || !!current.private);
    note.textContent = hidden
      ? '이 갤러리와 소속 글은 개인용에만 표시됩니다. 다른 공개 갤러리에 함께 속한 글도 포함됩니다.'
      : current.private
        ? '재빌드하면 이 갤러리와 다른 비공개 설정이 없는 소속 글이 공개용에 포함됩니다.'
        : '글 자체나 다른 소속 갤러리가 비공개이면 해당 글은 공개되지 않습니다.';
  }
  visibility.onchange = showVisibility;
  function refresh() {
    const group = kind.value === 'group', minor = kind.value === 'minor-gallery';
    form.querySelector('h2')!.textContent = (group ? '마이너 그룹' : minor ? '마이너 갤러리' : '일반 갤러리') + (current.id ? ' 편집' : ' 추가');
    id.pattern = minor ? '[a-z]+(-[a-z]+)*' : '[a-z0-9]+(-[a-z0-9]+)*';
    id.title = minor ? '영문 소문자와 단어 사이의 하이픈' : '영문 소문자, 숫자와 단어 사이의 하이픈';
    field('order').parentElement!.hidden = field('order').disabled = !group;
    field('group').parentElement!.hidden = field('group').disabled = !minor;
    form.querySelectorAll<HTMLElement>('.gallery-only').forEach(el => el.hidden = group);
    form.querySelector('fieldset')!.disabled = group;
  }
  function open(entry: Entry) {
    current = entry;
    form.reset();
    status.hidden = true;
    sites.replaceChildren();
    kind.value = entry.kind;
    kind.disabled = id.readOnly = !!entry.id;
    remove.hidden = !entry.id;
    for (const key of ['id','title','description','yomi','group'] as const) field(key).value = entry[key] ?? '';
    field('order').value = String(entry.order ?? 0);
    visibility.value = entry.private ? 'private' : 'public';
    showVisibility();
    thumb.value = entry.image ?? '';
    entry.relatedSites?.forEach(addSite);
    refreshPreview();
    refresh();
    saved = snapshot();
    if (rename) rename.hidden = !entry.id || entry.kind === 'group';
    dialog.showModal();
    (entry.id ? field('title') : id).focus();
  }
  async function save(action: 'delete' | 'save') {
    if (busy) return;
    if (action === 'delete' && !confirm('「' + current.title + '」을 삭제할까요? 휴지통으로 이동하지 않습니다. 썸네일 파일은 유지합니다.')) return;
    const group = kind.value === 'group';
    const payload: Record<string, unknown> = { action, kind: kind.value, id: id.value,
      revision: current.revision ?? (group ? dialog.dataset.revision : ''), create: !current.id, title: field('title').value };
    if (group) payload.order = field('order').valueAsNumber;
    else {
      if (kind.value === 'minor-gallery') payload.group = field('group').value;
      payload.private = visibility.value === 'private';
      if (action === 'save' && current.private && !payload.private &&
          !confirm('이 갤러리를 공개할까요? 재빌드하면 별도 비공개 설정이 없는 소속 글도 공개됩니다.')) return;
      payload.description = field('description').value;
      payload.yomi = field('yomi').value;
      payload.thumbnail = thumb.value;
      payload.relatedSites = [...sites.children].map(row => {
        const [title, url, description] = row.querySelectorAll('input');
        return { title: title.value, url: url.value, description: description.value.trim() || undefined };
      });
    }
    busy = true;
    status.hidden = true;
    form.inert = true;
    try {
      if (action === 'save' && !group && upload) payload.upload = (await upload(kind.value)).slice('uploads/'.length);
      const result = await fetch('/api/galleries/', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      if (result.status !== 204) throw new Error((await result.json()).error || '저장 결과를 확인하지 못했습니다.');
      location.replace('/galleries/?saved=' + kind.value);
    } catch (e) {
      status.textContent = e instanceof Error ? e.message : '저장 결과를 확인하지 못했습니다.';
      status.hidden = false;
      form.inert = busy = false;
      status.scrollIntoView({block:'nearest'});
    }
  }
  document.querySelectorAll<HTMLButtonElement>('[data-entry], [data-new]').forEach(button => {
    button.onclick = () => open(button.dataset.entry ? JSON.parse(button.dataset.entry) : { kind: button.dataset.new! });
  });
  document.getElementById('add-site')!.onclick = () => addSite();
  document.getElementById('cancel')!.onclick = () => dialog.close();
  dialog.oncancel = e => { if (busy) e.preventDefault(); };
  dialog.onclose = () => {
    if (blob) URL.revokeObjectURL(blob);
    upload = undefined;
    compression.replaceChildren();
    file.value = '';
  };
  kind.onchange = refresh;
  thumb.onchange = () => { file.value = ''; refreshPreview(); };
  file.onchange = refreshPreview;
  form.onsubmit = event => { event.preventDefault(); void save('save'); };
  remove.onclick = () => void save('delete');
}
