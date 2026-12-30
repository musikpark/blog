type Target = { kind: string; from: string; revision: string };

export function openSlugDialog(target: Target, done: (slug: string) => void) {
  const dialog = document.querySelector<HTMLDialogElement>('#slug-dialog')!;
  const form = dialog.querySelector('form')!;
  const input = form.querySelector('input')!;
  const submit = form.querySelector<HTMLButtonElement>('[type=submit]')!;
  const cancel = form.querySelector<HTMLButtonElement>('[type=button]')!;
  const state = form.querySelector<HTMLElement>('[role=status]')!;
  const error = form.querySelector<HTMLElement>('[role=alert]')!;
  const minor = target.kind === 'minor-gallery';
  const post = target.kind === 'post';
  const prefix = post ? '/posts/' : minor ? '/m/' : '/g/';
  let busy = false, token = '';
  function reset() {
    token = '';
    error.hidden = true;
    state.textContent = '';
    submit.textContent = '변경 내용 확인';
    submit.disabled = !input.value || input.value === target.from;
  }
  form.querySelector('#old-path')!.textContent = '현재 주소  ' + prefix + target.from + '/';
  form.querySelector('#slug-rule')!.textContent = minor ? '영문 소문자와 단어 사이의 하이픈' : '영문 소문자, 숫자와 단어 사이의 하이픈';
  input.pattern = minor ? '[a-z]+(-[a-z]+)*' : '[a-z0-9]+(-[a-z0-9]+)*';
  input.maxLength = post ? 200 : 180;
  input.value = target.from;
  input.oninput = reset;
  reset();
  cancel.onclick = () => dialog.close();
  dialog.oncancel = event => { if (busy) event.preventDefault(); };
  form.onsubmit = async event => {
    event.preventDefault();
    if (busy || submit.disabled) return;
    const to = input.value;
    busy = input.readOnly = submit.disabled = cancel.disabled = true;
    state.textContent = token ? '블로그를 다시 빌드하고 있습니다…' : '연결된 문서를 확인하고 있습니다…';
    error.hidden = true;
    try {
      const response = await fetch('/api/rename/', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...target, to, token: token || undefined }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result) throw new Error(result?.error || '처리 결과를 확인하지 못했습니다. 목록을 새로 고쳐 확인하세요.');
      if (token) {
        state.textContent = '변경했습니다. 새 주소를 여는 중입니다…';
        done(to);
        return;
      }
      token = result.token;
      const { posts, drafts, trash, galleries, links } = result.counts;
      state.textContent = '새 주소  ' + prefix + to + '/\n' +
        '게시글 ' + posts + '건 · 초안 ' + drafts + '건 · 휴지통 ' + trash + '건\n' +
        '갤러리 ' + galleries + '건 · 내부 링크 ' + links + '개' +
        (result.published ? '' : '\n이 글은 아직 배포되지 않았습니다.');
      submit.textContent = '변경 및 재빌드';
    } catch (reason) {
      reset();
      error.textContent = reason instanceof Error ? reason.message : '변경하지 못했습니다.';
      error.hidden = false;
    }
    busy = input.readOnly = submit.disabled = cancel.disabled = false;
    if (token) submit.focus();
    else input.focus();
  };
  dialog.showModal();
  input.select();
}
