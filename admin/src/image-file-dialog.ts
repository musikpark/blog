import { coverName } from '../../src/lib/post-thumbnail.mjs';
import { uploadName, imageAlt, validBase } from './image-options.mjs';

type Owner = { post: string; revision: string } | { draft: string; revision: string };
export function manageFile(src: string, save?: () => Promise<Owner | undefined>) {
  const dialog = document.querySelector<HTMLDialogElement>('#file-dialog');
  if (!dialog || dialog.open) return;
  const scope = src.startsWith('uploads/') ? 'uploads' : 'assets';
  const from = scope === 'assets' ? coverName(src) : src.slice(8);
  if (!uploadName.test(from)) return;
  const base = imageAlt(from);
  const ext = from.slice(base.length);
  const form = dialog.querySelector('form')!;
  const name = form.querySelector('input')!;
  const cancel = form.querySelector<HTMLButtonElement>('[data-cancel]')!;
  const submit = form.querySelector<HTMLButtonElement>('[type=submit]')!;
  const remove = form.querySelector<HTMLButtonElement>('[data-delete]')!;
  const state = form.querySelector<HTMLElement>('[role=status]')!;
  const error = form.querySelector<HTMLElement>('[role=alert]')!;
  const hint = form.querySelector<HTMLElement>('.note')!;
  const preview = form.querySelector('img')!;
  preview.hidden = false;
  preview.onerror = () => { preview.hidden = true; };
  preview.src = '/api/images/?scope=' + scope + '&name=' + encodeURIComponent(from);
  form.querySelector('strong')!.textContent = from;
  name.nextElementSibling!.textContent = ext;
  name.value = base;
  name.closest('label')!.hidden = !save;
  let busy = false;
  let pending: { token: string; owner?: Owner; to?: string } | undefined;
  function reset() {
    pending = undefined;
    state.textContent = '';
    error.hidden = true;
    name.readOnly = false;
    submit.hidden = !save;
    submit.disabled = name.value.trim() === base;
    submit.textContent = '변경 내용 확인';
    submit.className = 'primary';
    remove.hidden = false;
    remove.disabled = false;
    cancel.disabled = false;
    hint.textContent = '열려 있는 다른 글을 먼저 저장하세요. 이름 변경 시 본문과 섬네일의 경로를 함께 바꿉니다.';
    hint.hidden = !save;
  }
  name.oninput = reset;
  cancel.onclick = () => dialog.close();
  dialog.oncancel = event => { if (busy) event.preventDefault(); };
  async function run(deleting: boolean) {
    if (busy) return;
    const next = name.value.trim().normalize('NFC');
    if (!deleting && (!validBase(next) || next === base)) {
      error.textContent = '새 파일명을 확인하세요. 확장자는 자동으로 붙습니다.';
      error.hidden = false;
      return;
    }
    const to = deleting ? undefined : next + ext;
    const apply = !!pending;
    busy = name.readOnly = submit.disabled = cancel.disabled = remove.disabled = true;
    state.textContent = apply ? (to ? '파일과 참조 경로를 변경하고 있습니다…' : '사용처를 다시 확인하고 있습니다…') : '사용처를 확인하고 있습니다…';
    error.hidden = true;
    try {
      const owner = pending?.owner ?? await save?.();
      if (save && !owner) throw new Error('작성 중인 글을 저장하지 못했습니다. 초안 저장 상태를 확인하세요.');
      const response = await fetch('/api/image-files/', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: !save ? 'unused' : deleting ? 'delete' : 'rename',
          from, scope, to, owner, token: pending?.token }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result || response.redirected) throw new Error(result?.error || '처리 결과를 확인할 수 없습니다. 새로고침 후 확인하세요.');
      if (apply) {
        if (!result.done) throw new Error('처리 결과를 다시 확인하세요.');
        state.textContent = '완료했습니다. 새로고침 중입니다…';
        location.reload();
        return;
      }
      const { posts, drafts, trash, references } = result.counts;
      state.textContent = (to ? '새 이름  ' + to : '삭제할 원본  ' + from) +
        '\n게시글 ' + posts + '건 · 초안 ' + drafts + '건 · 휴지통 ' + trash + '건 · 참조 ' + references + '개' +
        (result.usages.length ? '\n' + result.usages.join('\n') : '');
      hint.hidden = false;
      hint.textContent = to ? '파일명과 같은 대체 텍스트도 변경합니다. 사이트에는 다음 발행 또는 전체 재빌드 때 반영됩니다.'
        : (references ? '본문과 섬네일 경로는 그대로 남습니다. 참조를 정리하기 전까지 다음 빌드가 실패할 수 있습니다. ' : '') +
          '원본만 영구 삭제합니다. 현재 배포본은 유지되며 삭제한 파일은 복원할 수 없습니다.';
      pending = { to, owner, token: result.token };
      remove.hidden = true;
      submit.hidden = false;
      submit.textContent = to ? '이름 변경' : '원본 영구 삭제';
      submit.className = to ? 'primary' : 'danger';
      name.readOnly = !to || !save;
      cancel.disabled = submit.disabled = false;
      cancel.focus();
    } catch (reason) {
      reset();
      error.textContent = reason instanceof Error ? reason.message : '파일을 변경하지 못했습니다.';
      error.hidden = false;
    } finally { busy = false; }
  }
  remove.onclick = () => { void run(true); };
  form.onsubmit = event => {
    event.preventDefault();
    if (!submit.disabled && !submit.hidden) void run(!!pending && !pending.to);
  };
  reset();
  dialog.showModal();
  if (save) name.select();
  else remove.focus();
}
