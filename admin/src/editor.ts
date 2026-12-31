import { openSlugDialog } from './slug-dialog';
import { setupPreflight } from './preflight.mjs';
import { setupPalette } from './command-palette.mjs';
import { previewHeading, alignPreview, rememberPosition } from './editor-position.mjs';
import { moveBlock } from './move-block.mjs';
import { setupOutline, setupBacklinks } from './outline.mjs';
import { writingTools, setupNavigation, insertFold } from './writing-tools.mjs';
import { closeSearchPanel, searchPanelOpen } from '@codemirror/search';
import type { ViewUpdate } from '@codemirror/view';
import { updateEditorMenu, completionKey, setLinkEdition } from './wiki-completion.mjs';
import { Compartment, EditorState, Prec } from '@codemirror/state';
import { EditorView, keymap, placeholder } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, isolateHistory } from '@codemirror/commands';
import { defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { markdownKeymap } from '@codemirror/lang-markdown';
import { postMarkdownLanguage } from './post-markdown.mjs';
import { formatBody, formatShortcut, pasteBodyLink } from './inline-format.mjs';
import { listKeymap, listNumbering } from './list-keys.mjs';
import { setupRuby } from './ruby-editor.mjs';
import { setupCodeBlocks } from './code-blocks.mjs';
import { calloutEdit } from './callouts.mjs';
import { liveBlocks } from './live-blocks.mjs';
import { liveMarkdown } from './live-markdown.mjs';
import { editorHighlights } from './editor-highlights.mjs';
import { smartTypography } from './smart-typography.mjs';
import { activeCellPosition, resumeTable, formatActiveCell, insertTable, liveTables } from './live-tables.mjs';
import { liveImages, mediaFocus } from './live-images.mjs';
import { manageFile } from './image-file-dialog';
import { setupMedia } from './media-editor';
import { orderedCategories, privateMemberships } from './post-categories.mjs';
import { setupThumbnail } from './post-thumbnail';

const editionBar = document.getElementById('edition-bar')!;
const editionAction = document.querySelector<HTMLButtonElement>('#edition-action')!;
const publicTab = document.querySelector<HTMLButtonElement>('#edition-public')!;
const personalTab = document.querySelector<HTMLButtonElement>('#edition-personal')!;
const form = document.querySelector<HTMLFormElement>('#writer')!;
const saveButton = form.querySelector<HTMLButtonElement>('[type=submit]')!;
const renameButton = document.querySelector<HTMLButtonElement>('#rename-slug');
const publishButton = document.querySelector<HTMLButtonElement>('#publish');
const keepDateButton = document.querySelector<HTMLButtonElement>('#publish-keep-date');
const status = document.getElementById('status')!;
const error = document.getElementById('error')!;
const count = document.getElementById('count')!;
const container = document.getElementById('editor')!;
const value = (id: string) => (document.getElementById(id) as HTMLInputElement).value;
const selected = new Map<string, string[]>();
const galleryNames = new Map<string, Map<string, string>>();
let timer: number | undefined;
let generation = 0;
let clean = 0;
let saving: Promise<void> | undefined;
let manualQueued = false;
let needsFormat = !!(form.dataset.revision || form.dataset.original);
let publishing = false;
let uploadingImage = false;

const memo = document.querySelector<HTMLTextAreaElement>('#memo')!;
let savedMemo = memo.value;
let contentVersion = 0;
let savedContent = 0;

function updateButtons() {
  editionAction.disabled = personalTab.disabled = publicTab.disabled = uploadingImage || publishing || !!saving;
  const pendingContent = contentVersion !== savedContent;
  const memoOnly = !pendingContent && !!(form.dataset.original || form.dataset.revision);
  saveButton.textContent = memoOnly && generation !== clean ? '메모 저장' : '초안 저장';
  saveButton.disabled = !!saving || (generation === clean && !needsFormat);
  if (publishButton) {
    const busy = uploadingImage || !!saving || publishing;
    const unchanged = !form.dataset.revision && !pendingContent;
    if (renameButton) renameButton.disabled = busy;
    publishButton.disabled = busy || unchanged;
    if (keepDateButton) keepDateButton.disabled = busy || unchanged;
  }
}

function changed(event?: Event) {
  generation++;
  if (event?.target !== memo) contentVersion++;
  updateButtons();
  status.textContent = '저장 대기 중';
  clearTimeout(timer);
  timer = window.setTimeout(() => {
    timer = undefined;
    void save();
  }, 1500);
}

const typography = document.querySelector<HTMLInputElement>('#smart-typography')!;
const typographyKey = 'musik.smartTypography';
try { typography.checked = localStorage.getItem(typographyKey) !== 'off'; } catch {}
typography.onchange = () => {
  try { localStorage.setItem(typographyKey, typography.checked ? 'on' : 'off'); } catch {}
};

const liveMode = document.querySelector<HTMLInputElement>('#live-mode')!;
const searchNote = document.getElementById('live-search-note')!;
const presentation = new Compartment();
const sourceMode = [syntaxHighlighting(defaultHighlightStyle), editorHighlights];
const liveStyle = EditorView.editorAttributes.of({ class: 'is-live' });
try { liveMode.checked = localStorage.getItem('musik.editorMode') !== 'source'; } catch {}

function presentationMode(searching: boolean) {
  searchNote.hidden = !searching || !liveMode.checked;
  if (searching || !liveMode.checked) return sourceMode;
  return [liveStyle, liveBlocks, liveMarkdown, liveImages, liveTables];
}

function refreshMode() {
  const anchor = activeCellPosition(editor);
  const searching = searchPanelOpen(editor.state);
  editor.dispatch({
    selection: anchor == null ? undefined : { anchor },
    effects: [presentation.reconfigure(presentationMode(searching)), mediaFocus(editor.hasFocus),
      anchor == null ? editor.scrollSnapshot() : EditorView.scrollIntoView(anchor)],
  });
}

document.getElementById('insert-table')!.onclick = () => insertTable(editor);

// Immediate block insertions replace the command in the same undo step.
const blockCommands = { 'insert-table': insertTable, 'insert-fold': insertFold };
let position: ReturnType<typeof rememberPosition>;
let updateCodeBlock: (update: ViewUpdate) => void;
let updateOutline: (update?: ViewUpdate) => void;
let updateNavigation: (update: ViewUpdate) => void;
function createEditorState(doc = ''): EditorState {
  return EditorState.create({
    doc,
    extensions: [
      postMarkdownLanguage, history(), presentation.of(presentationMode(false)),
      Prec.high(EditorView.domEventHandlers({
        paste(event, view) {
          // Chrome can target a line or a highlighted span. CodeMirror already filters widget events.
          return pasteBodyLink(view, event.clipboardData);
        },
        keydown(event, view) {
          if (event.target !== view.contentDOM) return false;
          if (completionKey(event)) return true;
          if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.isComposing &&
              (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
            return moveBlock(view, event.key === 'ArrowUp' ? -1 : 1);
          }
          const name = formatShortcut(event);
          if (!name) return false;
          if (!event.repeat) formatBody(view, name);
          return true;
        },
      })),
      listNumbering,
      keymap.of([...listKeymap, ...markdownKeymap, ...defaultKeymap, ...historyKeymap]),
      writingTools(() => typography.checked),
      smartTypography(() => typography.checked),
      EditorView.lineWrapping, placeholder('본문을 작성하세요. 새 줄에서 /를 입력하면 삽입 메뉴가 열립니다.'),
      EditorView.contentAttributes.of({ 'aria-label': '본문' }),
      EditorView.updateListener.of(update => {
        position?.update(update);
        updateNavigation?.(update);
        updateOutline?.(update);
        if ((update.docChanged || update.selectionSet) && !searchPanelOpen(update.state)) updateEditorMenu(update, blockCommands);
        if (update.docChanged) {
          updateCodeBlock?.(update);
          count.textContent = update.state.doc.length.toLocaleString('ko-KR') + '자';
          if (!update.transactions.some(tr => tr.isUserEvent('input.formatSave'))) {
            needsFormat = true;
            changed();
          }
        }
      }),
    ],
  });
}
const editor = new EditorView({ parent: container, state: createEditorState(container.dataset.body) });
delete container.dataset.body;
updateOutline = setupOutline(editor);
const setBacklinkEdition = setupBacklinks();
updateNavigation = setupNavigation(editor, (open: boolean) => [
  presentation.reconfigure(presentationMode(open)), mediaFocus(editor.hasFocus),
]);

// Native label activation focuses the checkbox before change, blurring the
// active table cell. Forward the click while its caret is still available.
const modeLabel = liveMode.closest('label')!;
modeLabel.onmousedown = event => event.preventDefault();
modeLabel.onclick = event => {
  if (event.target === liveMode) return;
  event.preventDefault();
  liveMode.click();
};
liveMode.onchange = () => {
  try { localStorage.setItem('musik.editorMode', liveMode.checked ? 'live' : 'source'); } catch {}
  refreshMode();
  if (!searchPanelOpen(editor.state) && document.activeElement !== liveMode) {
    editor.focus();
    if (liveMode.checked) resumeTable(editor);
  }
};
window.addEventListener('keydown', event => {
  if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey || event.code !== 'KeyE' ||
      event.isComposing || event.keyCode === 229 || document.querySelector('dialog[open]')) return;
  event.preventDefault();
  if (!event.repeat) liveMode.click();
}, true);
document.getElementById('insert-fold')!.onclick = () => insertFold(editor);
const callout = document.querySelector<HTMLDialogElement>('#callout-dialog')!;
const calloutForm = callout.querySelector('form')!;
document.getElementById('insert-callout')!.onclick = () => {
  calloutForm.reset();
  callout.showModal();
};
document.getElementById('callout-cancel')!.onclick = () => callout.close();
callout.onclose = () => editor.focus();
calloutForm.onsubmit = event => {
  event.preventDefault();
  const edit = calloutEdit(editor.state, value('callout-type'), value('callout-fold'), value('callout-title'));
  callout.close();
  editor.dispatch({ ...edit, annotations: isolateHistory.of('full'), scrollIntoView: true });
};
setupRuby(editor);
updateCodeBlock = setupCodeBlocks(editor);
const { read: getThumbnail, show: showThumbnail, choose: chooseCover } = setupThumbnail(editor, changed);
function openFile(src: string) {
  manageFile(src, async () => {
    if (!await prepareNavigation()) return;
    const { id, revision, original, originalHash } = form.dataset;
    if (revision) return { draft: id!, revision };
    if (original && originalHash) return { post: original, revision: originalHash };
  });
}
const coverManage = document.querySelector<HTMLButtonElement>('#cover-manage');
if (coverManage) coverManage.onclick = () => openFile(getThumbnail());
const refreshAttachments = setupMedia(editor, chooseCover, openFile, state => {
  uploadingImage = state;
  updateButtons();
});
document.addEventListener('pointerdown', event => {
  for (const source of container.querySelectorAll<HTMLDetailsElement>('.live-source[open]')) {
    if (!source.contains(event.target as Node)) source.open = false;
  }
});
count.textContent = editor.state.doc.length.toLocaleString('ko-KR') + '자';
memo.oninput = changed;
const publishedAt = document.querySelector<HTMLInputElement>('#post-published');
const updatedAt = document.querySelector<HTMLInputElement>('#post-updated');
const clearUpdated = document.querySelector<HTMLButtonElement>('#clear-updated');
if (publishedAt && updatedAt && clearUpdated) {
  publishedAt.oninput = changed;
  updatedAt.oninput = () => {
    clearUpdated.disabled = !updatedAt.value && !updatedAt.validity.badInput;
    changed();
  };
  clearUpdated.onclick = () => {
    updatedAt.value = '';
    clearUpdated.disabled = true;
    changed();
  };
}

function validDates() {
  return (!publishedAt || publishedAt.reportValidity()) && (!updatedAt || updatedAt.reportValidity());
}

function previewDate(input: HTMLInputElement | null) {
  return input?.value ? new Date(input.value + '+09:00').toISOString() : undefined;
}

for (const id of ['title', 'description', 'slug']) document.getElementById(id)!.oninput = changed;

type Version = { title: string; description: string; image: string; body: string };
type Inactive = Version & { state?: EditorState; scroll?: number };
let other: Inactive | null = editionBar.dataset.personal ? JSON.parse(editionBar.dataset.personal) : null;
delete editionBar.dataset.personal;
let editingPersonal = false;

function currentVersion(): Version {
  return { title: value('title'), description: value('description'), image: getThumbnail(), body: editor.state.doc.toString() };
}

function versions() {
  const current = currentVersion();
  if (!other) return { ...current, personal: null, editingPersonal: false };
  const { title, description, body, image = '' } = other;
  const inactive = { title, description, body, image };
  return editingPersonal ? { ...inactive, personal: current, editingPersonal }
    : { ...current, personal: inactive, editingPersonal };
}

function showEditionControls() {
  editionBar.hidden = !other;
  publicTab.setAttribute('aria-pressed', String(!editingPersonal));
  personalTab.setAttribute('aria-pressed', String(editingPersonal));
  editionAction.textContent = other ? '개인용 삭제' : '개인용 추가';
  editionAction.classList.toggle('remove', !!other);
  document.getElementById('edition-note')!.textContent = other
    ? '슬러그·갤러리·날짜·메모는 공유하며 두 버전을 함께 저장합니다.'
    : '현재 글을 복사해 개인용 버전을 만듭니다.';
  updateVisibility();
}

// Keep the inactive document's undo stack and selection separate. Reuse one
// view so there is still just one set of listeners, dialogs and media widgets.
function switchEdition(personal: boolean) {
  if (!other || editingPersonal === personal || uploadingImage || publishing) return;
  if (searchPanelOpen(editor.state)) closeSearchPanel(editor);
  const next = other;
  other = { ...currentVersion(), state: editor.state, scroll: editor.scrollDOM.scrollTop };
  editingPersonal = personal;
  document.querySelector<HTMLInputElement>('#title')!.value = next.title;
  document.querySelector<HTMLTextAreaElement>('#description')!.value = next.description;
  showThumbnail(next.image ?? '');
  editor.setState(next.state ?? createEditorState(next.body));
  refreshMode();
  editor.scrollDOM.scrollTop = next.scroll ?? 0;
  count.textContent = editor.state.doc.length.toLocaleString('ko-KR') + '자';
  refreshAttachments(next.body);
  updateOutline();
  showEditionControls();
  needsFormat = true;
  updateButtons();
  const url = new URL(location.href);
  url.searchParams.delete('line');
  if (personal) url.searchParams.set('edition', 'personal');
  else url.searchParams.delete('edition');
  window.history.replaceState(null, '', url);
}
publicTab.onclick = () => switchEdition(false);
personalTab.onclick = () => switchEdition(true);
editionAction.onclick = () => {
  if (other) {
    if (!window.confirm('개인용 버전을 삭제할까요? 공개용 내용은 유지되며, 다음 발행부터 개인 사이트에도 같은 내용이 표시됩니다.')) return;
    switchEdition(false);
    other = null;
    showEditionControls();
  } else {
    other = currentVersion();
    switchEdition(true);
  }
  changed();
};

const visibility = document.querySelector<HTMLSelectElement>('#post-visibility')!;
const privacyNote = document.getElementById('post-visibility-note')!;
const hiddenGalleries = new Map<string, Map<string, string>>();
function updateVisibility() {
  const direct = visibility.value === 'private';
  const inherited = privateMemberships(Object.fromEntries(selected), hiddenGalleries);
  const hidden = direct || inherited.length > 0;
  const edition = editingPersonal || (!other && hidden) ? 'private' : 'public';
  setLinkEdition(edition);
  setBacklinkEdition?.(edition);
  visibility.options[0].text = inherited.length ? '갤러리 설정 따름 (비공개)' : '공개 (갤러리 설정 따름)';
  privacyNote.classList.toggle('privacy-notice', hidden);
  privacyNote.textContent = direct ? '이 글은 갤러리 설정과 관계없이 개인용에만 표시됩니다.'
    : hidden ? '비공개 갤러리 소속으로 개인용에만 표시됩니다. (' + inherited.join(', ') + ')'
    : other ? '공개 사이트에는 공개용, 개인 사이트에는 개인용이 표시됩니다.'
      : '발행하면 공개용과 개인용에 모두 표시됩니다.';
  return hidden;
}
visibility.onchange = () => { updateVisibility(); changed(); };

for (const select of form.querySelectorAll<HTMLSelectElement>('select[data-group]')) {
  const key = select.dataset.group!;
  const tags = document.getElementById(key)!;
  let ids: string[] = JSON.parse(tags.dataset.selected!);
  const names = new Map<string, string>();
  const hidden = new Map<string, string>();
  for (const option of select.options) {
    const title = option.dataset.privateTitle;
    names.set(option.value, title ?? option.text);
    if (title !== undefined) hidden.set(option.value, title);
  }
  hiddenGalleries.set(key, hidden);
  galleryNames.set(key, names);
  function render() {
    ids = orderedCategories(ids, key === 'mcategories');
    selected.set(key, ids);
    updateVisibility();
    tags.replaceChildren();
    for (const option of select.options) option.disabled = ids.includes(option.value);
    for (const id of ids) {
      const button = document.createElement('button');
      const name = (names.get(id) ?? id) + (hidden.has(id) ? ' · 비공개' : '');
      button.classList.toggle('private-tag', hidden.has(id));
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

showEditionControls();
const openParams = new URLSearchParams(location.search);
const targetLine = Number(openParams.get('line'));
if (openParams.get('edition') === 'personal') switchEdition(true);
if (Number.isInteger(targetLine) && targetLine > 0 && targetLine <= editor.state.doc.lines) {
  const { from } = editor.state.doc.line(targetLine);
  editor.dispatch({ selection: { anchor: from }, effects: EditorView.scrollIntoView(from, { y: 'center' }) });
  editor.focus();
  container.scrollIntoView({ block: 'center' });
}
position = rememberPosition(editor, form, targetLine, () => editingPersonal);

const blockFormats: Record<string, [string, string]> = {
  heading: ['## ', '소제목'], quote: ['> ', '인용문'], list: ['- ', '항목'],
};
for (const button of form.querySelectorAll<HTMLButtonElement>('[data-format]')) {
  const key = button.dataset.format!;
  const block = blockFormats[key];
  // Moving focus out of a live cell replaces its textarea with rendered text.
  if (!block) button.onmousedown = event => {
    if (event.button === 0) event.preventDefault();
  };
  button.onclick = () => {
    if (!block) {
      if (formatActiveCell(editor, key)) return;
      if (formatBody(editor, key) === false) {
        status.textContent = '비공개로 감쌀 문단이나 코드 블록 전체를 선택하세요.';
      }
    } else {
      const [prefix, sample] = block;
      const { from, to } = editor.state.selection.main;
      const doc = editor.state.doc;
      const start = doc.lineAt(from).from;
      const end = doc.lineAt(to).to;
      const content = doc.sliceString(start, end).replaceAll('\n', '\n' + prefix) || sample;
      const anchor = start + prefix.length;
      editor.dispatch({
        changes: { from: start, to: end, insert: prefix + content },
        selection: { anchor, head: anchor + content.length }, scrollIntoView: true,
      });
    }
    editor.focus();
  };
}

function save(manual = false): Promise<void> | undefined {
  // The pending timer belongs to the latest edit, even when an older request finishes.
  if (saving) {
    if (manual) manualQueued = true;
    return saving;
  }
  if (generation === clean && !(manual && needsFormat)) return;
  clearTimeout(timer);
  timer = undefined;
  const version = generation;
  saving = saveVersion(version, manual).finally(() => {
    saving = undefined;
    updateButtons();
    const queued = manualQueued;
    manualQueued = false;
    if (queued || (generation !== version && timer === undefined)) void save(queued);
    else if (generation !== version && error.hidden) status.textContent = '저장 대기 중';
  });
  updateButtons();
  return saving;
}

// Navigation and publication must wait for the current snapshot, including a queued Ctrl+S.
async function flushChanges() {
  if (saving) {
    while (saving) await saving;
    if (!error.hidden) return false;
  }
  if (generation !== clean) await save();
  while (saving) await saving;
  return generation === clean;
}

async function saveMemo(text: string) {
  const { id, revision, original, originalHash } = form.dataset;
  const response = await fetch('/api/memo/', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(original ? { original, originalHash, previous: savedMemo, memo: text }
      : { id, revision, memo: text }),
  });
  if (response.redirected || [401, 403].includes(response.status)) {
    throw new Error('새 탭에서 로그인 상태를 확인한 뒤 다시 저장하세요.');
  }
  const data = await response.json();
  if (!response.ok || typeof data?.memo !== 'string' || (!original && !data.revision)) {
    throw new Error(data?.error || '메모를 저장하지 못했습니다.');
  }
  if (!original) form.dataset.revision = data.revision;
  savedMemo = data.memo;
}

async function saveVersion(version: number, manual: boolean) {
  status.textContent = '저장 중…';
  error.hidden = true;
  try {
    const content = contentVersion;
    const text = memo.value.trim();
    const existing = !!form.dataset.original;
    const check = manual && version === clean;
    if (!check && savedContent === content && (existing || form.dataset.revision)) {
      if (text !== savedMemo) await saveMemo(text);
      clean = version;
      status.textContent = '메모 저장됨';
      return;
    }
    const doc = editor.state.doc;
    const snapshot = versions();
    if (publishedAt && !publishedAt.validity.valid) throw new Error('작성일을 확인하세요.');
    if (updatedAt && !updatedAt.validity.valid) throw new Error('수정일을 확인하거나 지워 주세요.');
    const response = await fetch('/api/drafts/', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...form.dataset, format: manual ? (check ? 'check' : 'save') : undefined,
        ...snapshot, private: visibility.value === 'private',
        pubDate: publishedAt?.value, updDate: updatedAt?.value,
        slug: value('slug').trim(), memo: existing ? undefined : text,
        categories: selected.get('categories'), mcategories: selected.get('mcategories'),
      }),
    });
    if (response.redirected || [401, 403].includes(response.status)) {
      throw new Error('새 탭에서 로그인 상태를 확인한 뒤 다시 저장하세요.');
    }
    if (response.status === 413) throw new Error('저장할 내용이 너무 큽니다. 글의 길이를 확인하세요.');
    const data = await response.json();
    if (response.ok && check && (data.unchanged || data.skipped)) {
      if (snapshot.editingPersonal === editingPersonal && editor.state.doc === doc) needsFormat = false;
      status.textContent = data.skipped ? '정리 생략 · 원문 유지' : '변경 사항 없음';
      return;
    }
    if (!response.ok || typeof data?.revision !== 'string' || !data.revision) {
      throw new Error(data?.error || '저장 결과를 확인하지 못했습니다. 새 탭에서 초안을 확인하세요.');
    }
    form.dataset.revision = data.revision;
    savedContent = content;
    // Only apply offsets to the very document sent. Typing during a request wins.
    const formatted = manual && snapshot.editingPersonal === editingPersonal && editor.state.doc === doc && !editor.composing;
    if (formatted) {
      needsFormat = false;
      if (data.edits?.length) {
        editor.dispatch({ changes: data.edits, userEvent: 'input.formatSave',
          annotations: isolateHistory.of('full') });
      }
    }
    if (contentVersion === content) refreshAttachments();
    if (!location.search.startsWith('?draft=')) {
      position.store();
      window.history.replaceState(null, '', '/write/?draft=' + form.dataset.id + (editingPersonal ? '&edition=personal' : ''));
      document.querySelector('h1')!.textContent = '초안 편집';
      document.title = '초안 편집 | 무식 갤러리 관리';
    }
    if (!existing) savedMemo = text;
    else if (text !== savedMemo) await saveMemo(text);
    clean = version;
    status.textContent = data.skipped ? '원문 저장됨 · 정리 생략'
      : formatted && data.edits?.length ? '정리 후 저장됨' : '저장됨';
  } catch (reason) {
    error.textContent = reason instanceof Error && !(reason instanceof SyntaxError || reason instanceof TypeError)
      ? reason.message : '저장 결과를 확인하지 못했습니다. 연결과 로그인 상태를 확인한 뒤 다시 저장하세요.';
    error.hidden = false;
    status.textContent = '저장 실패';
  }
}

form.onsubmit = event => { event.preventDefault(); void save(true); };
async function prepareNavigation() {
  if (publishing || uploadingImage) return false;
  return await flushChanges() && !publishing && !uploadingImage;
}
setupPalette(editor, form, prepareNavigation, togglePreview);
if (renameButton) renameButton.onclick = async () => {
  if (!await prepareNavigation()) return;
  const { original, originalHash, revision, id } = form.dataset;
  openSlugDialog({ kind: 'post', from: original!, revision: originalHash! }, to => {
    form.dataset.original = to;
    location.replace('/write/?' + (revision ? 'draft=' + id : 'post=' + to) + '&renamed');
  });
};
updateButtons();

if (publishButton) {
  const dialog = document.querySelector<HTMLDialogElement>('#publish-dialog')!;
  const cancel = dialog.querySelector<HTMLButtonElement>('#publish-cancel')!;
  const confirm = dialog.querySelector<HTMLButtonElement>('#publish-confirm')!;
  const state = document.getElementById('publish-state')!;
  const title = document.getElementById('publish-title')!;
  const publishTitle = title.textContent;
  const description = state.textContent;
  const wasLive = publishButton.dataset.live === 'yes';
  updateButtons();
  type Action = 'publish' | 'keepDate';
  let action: Action;
  const check = setupPreflight(editor, dialog, confirm, switchEdition);
  function ask(next: Action, only = false) {
    if (!validDates()) return;
    action = next;
    const scope = document.getElementById('publish-visibility')!;
    const isHidden = updateVisibility();
    scope.classList.toggle('privacy-notice', isHidden);
    scope.textContent = isHidden
      ? (visibility.value === 'private' ? '비공개 · 개인용에만 표시' : '비공개 갤러리 소속 · 개인용에만 표시')
      : other ? '공개 · 두 사이트에 각 버전을 함께 배포합니다.'
        : '공개 · 공개용과 개인용에 표시';
    const slug = value('slug').trim();
    const snapshot = versions();
    document.getElementById('publish-name')!.textContent = snapshot.personal ? '공개용 · ' + snapshot.title + ' / 개인용 · ' + snapshot.personal.title : snapshot.title;
    const path = '/posts/' + slug + '/';
    document.getElementById('publish-address')!.textContent =
      (isHidden ? '' : 'https://musik.gallery' + path + ' · ') + 'https://my.musik.gallery' + path;
    title.textContent = action === 'keepDate' ? '수정일을 변경하지 않고 발행할까요?' : publishTitle;
    state.textContent = description;
    cancel.textContent = only ? '닫기' : '취소';
    confirm.textContent = isHidden ? '비공개 발행' : '공개 발행';
    const dates = document.getElementById('publish-dates')!;
    dates.hidden = !publishedAt || only;
    if (publishedAt && updatedAt) {
      const updated = action === 'keepDate' ? updatedAt.value.replace('T', ' ') || '없음' : '발행 시각으로 갱신';
      dates.textContent = '작성일 ' + publishedAt.value.replace('T', ' ') + ' · 수정일 ' + updated;
    }
    if (only) title.textContent = '발행 전 검사';
    state.hidden = confirm.hidden = only;
    document.getElementById('publish-address')!.hidden = only;
    dialog.showModal();
    const fields = { slug, original: form.dataset.original,
      categories: selected.get('categories'), mcategories: selected.get('mcategories') };
    const input = ({ title, image, body }: Version, edition: 'private' | 'public') =>
      ({ ...fields, title, image, body, edition });
    const primary = isHidden && !snapshot.personal ? 'private' : 'public';
    void check([input(snapshot, primary),
      ...(snapshot.personal ? [input(snapshot.personal, 'private')] : [])]);
  }
  publishButton.onclick = () => ask('publish');
  if (keepDateButton) keepDateButton.onclick = () => ask('keepDate');
  document.getElementById('check-post')!.onclick = () => ask('publish', true);
  dialog.oncancel = event => { if (publishing) event.preventDefault(); };
  cancel.onclick = () => dialog.close();
  confirm.onclick = async () => {
    if (publishing || confirm.disabled || confirm.hidden) return;
    publishing = cancel.disabled = confirm.disabled = true;
    updateButtons();
    error.hidden = true;
    try {
      if (saving || generation !== clean) {
        state.textContent = '변경 사항을 저장하고 있습니다…';
        if (!await flushChanges() || !error.hidden) throw new Error(error.textContent || '먼저 저장하세요.');
      }
      const { id, revision } = form.dataset;
      if (!revision) throw new Error('초안을 먼저 저장하세요.');
      state.textContent = status.textContent = '블로그를 빌드하고 있습니다…';
      const expectedPrivate = updateVisibility();
      const response = await fetch('/api/publish/', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, revision, wasLive, expectedPrivate, keepUpdatedDate: action === 'keepDate' }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || '발행하지 못했습니다.');
      publishing = false;
      location.replace('/?published=' + encodeURIComponent(result.slug));
    } catch (reason) {
      error.textContent = reason instanceof Error && !(reason instanceof SyntaxError) && !(reason instanceof TypeError)
        ? reason.message : '연결이 끊겼습니다. 다시 시도하기 전에 새 탭에서 게시글 목록을 확인하세요.';
      error.hidden = false;
      status.textContent = '발행 실패';
      publishing = cancel.disabled = confirm.disabled = false;
      updateButtons();
      dialog.close();
      error.scrollIntoView({ block: 'nearest' });
    }
  };
}

const preview = document.querySelector<HTMLDialogElement>('#preview')!;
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
const includePrivate = document.querySelector<HTMLInputElement>('#preview-private')!;
includePrivate.onchange = showPreview;
function togglePreview() {
  if (preview.open) return preview.close();
  includePrivate.checked = editingPersonal || (!other && updateVisibility());
  includePrivate.parentElement!.hidden = !!other || includePrivate.checked || !editor.state.doc.toString().includes('<private>');
  showPreview();
}
function showPreview() {
  if (!validDates()) return;
  const heading = previewHeading(editor.state);
  const categories = [];
  for (const [group, ids] of selected) {
    const names = galleryNames.get(group)!;
    for (const id of ids) {
      categories.push({ title: names.get(id) ?? id, minor: group === 'mcategories' });
    }
  }
  const snapshot = previewForm.querySelector('input')!;
  snapshot.value = JSON.stringify({
    includePrivate: includePrivate.checked,
    title: value('title'), description: value('description'), categories, body: editor.state.doc.toString(),
    pubDate: previewDate(publishedAt) ?? new Date().toISOString(), updDate: previewDate(updatedAt),
    theme: document.documentElement.dataset.theme || 'light',
  });
  notice.textContent = '미리보기를 불러오는 중…';
  notice.hidden = false;
  const frame = document.createElement('iframe');
  area.querySelector('iframe')?.remove();
  frame.name = previewForm.target;
  frame.title = '발행 화면 미리보기';
  frame.onload = () => {
    const doc = frame.contentDocument;
    if (doc?.URL === 'about:blank') return;
    if (!doc?.querySelector('.post-header')) {
      notice.textContent = '미리보기를 열지 못했습니다. 로그인 상태와 본문을 확인하세요.';
      frame.remove();
      return;
    }
    notice.hidden = true;
    alignPreview(doc, heading);
    doc.addEventListener('keydown', event => {
      if ((event.ctrlKey || event.metaKey) && event.altKey && event.code === 'KeyV' && !event.repeat) {
        event.preventDefault();
        preview.close();
      }
      if (event.key === 'Escape' && !doc.querySelector('dialog[open], .toc-panel[open]')) preview.close();
    }, true);
  };
  if (!preview.open) preview.showModal();
  area.append(frame);
  previewForm.submit();
  snapshot.value = '';
}
document.getElementById('close-preview')!.onclick = () => preview.close();
preview.onclose = () => {
  if (preview.open) return;
  area.querySelector('iframe')?.remove();
  editor.focus();
};
window.addEventListener('keydown', event => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    if (!event.repeat && !event.isComposing && !publishing && !document.querySelector('#file-dialog[open]')) void save(true);
  }
});
window.addEventListener('beforeunload', event => {
  if (generation !== clean || publishing || uploadingImage) {
    event.preventDefault();
    event.returnValue = true;
  }
});
