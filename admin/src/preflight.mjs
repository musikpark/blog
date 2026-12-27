import { jump } from './outline.mjs';

export function setupPreflight(editor, dialog, confirm) {
  const report = dialog.querySelector('#publish-report');
  let pending;
  dialog.addEventListener('close', () => { if (!dialog.open) pending?.abort(); });

  function focus(target) {
    dialog.close();
    if (typeof target === 'number') {
      const { doc } = editor.state;
      jump(editor, doc.line(Math.min(doc.lines, Math.max(1, target))).from);
      return;
    }
    const field = target === 'categories' || target === 'mcategories'
      ? document.querySelector('select[data-group="' + target + '"]') : document.getElementById(target);
    field?.scrollIntoView({ block: 'center' });
    field?.focus();
  }

  return async input => {
    pending?.abort();
    report.hidden = !input;
    confirm.disabled = !!input;
    if (!input) return;
    const { signal } = pending = new AbortController();
    report.textContent = '본문과 내부 링크를 확인하고 있습니다…';
    try {
      const response = await fetch('/api/preflight/', {
        signal, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
      });
      const issues = await response.json();
      if (signal.aborted) return;
      if (!response.ok || !Array.isArray(issues)) {
        report.textContent = issues?.error || '검사에 실패했습니다. 다시 시도하세요.';
        return;
      }
      const blocked = issues.some(i => i.blocking);
      report.textContent = !issues.length ? '검사한 항목에서 문제가 발견되지 않았습니다.'
        : (blocked ? '오류를 수정한 뒤 다시 검사하세요.' : '주의 사항이 있지만 발행할 수 있습니다.')
          + (issues.length === 60 ? ' 최대 60개만 표시합니다.' : '');
      for (const { target, message, blocking } of issues) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = blocking ? 'issue blocking' : 'issue';
        button.textContent = (blocking ? '오류 · ' : '주의 · ') +
          (typeof target === 'number' ? target + '행 · ' : '') + message;
        button.onclick = () => focus(target);
        report.append(button);
      }
      report.scrollTop = 0;
      confirm.disabled = blocked;
    } catch {
      if (!signal.aborted) report.textContent = '검사하지 못했습니다. 연결 상태를 확인한 뒤 다시 시도하세요.';
    }
  };
}
