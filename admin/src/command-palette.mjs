import { positions, positionKey } from './editor-position.mjs';
import { insertClock } from './editor-inserts.mjs';
import { searchCommands } from './slash-commands.mjs';

const byId = id => document.getElementById(id);
const normalize = text => text.toLowerCase().normalize('NFC').replace(/[\s_-]+/g, '');

export function setupPalette(view, form, saveBeforeLeaving) {
  const dialog = byId('command-dialog'), field = byId('command-query'), list = byId('command-list');
  const message = byId('command-status');
  const clean = byId('clean-urls');
  try { clean.checked = localStorage.getItem('musik.cleanUrls') === 'yes'; } catch {}
  clean.onchange = () => {
    try { localStorage.setItem('musik.cleanUrls', clean.checked ? 'yes' : 'no'); } catch {}
  };
  let items, results, index, request, busy = false, cache, mode;
  const click = id => () => byId(id).click();

  function commands() {
    const actions = [
      ['게시글 빠른 전환', 'Ctrl+O', () => open('posts')],
      [byId('live-mode').getAttribute('aria-pressed') === 'true' ? '원문 모드로 전환' : '라이브 미리보기로 전환',
        'Ctrl+Shift+E', click('live-mode')],
      ['미리보기', 'Ctrl+Alt+V', click('show-preview')],
      ['초안 저장 및 서식 정리', 'Ctrl+S', () => form.requestSubmit()],
      ['찾기 및 바꾸기', 'Ctrl+F', click('find-text')],
      [byId('toggle-folds').getAttribute('aria-label'), '', click('toggle-folds')],
    ];
    if (byId('publish')) actions.push(['발행 전 검사', '', click('check-post')]);
    for (const [id, label] of [['live-images','미디어 미리보기'], ['live-tables','표 편집'],
      ['smart-typography','기호 자동 변환'], ['clean-urls','URL 추적 매개변수 정리']]) {
      actions.push([label, byId(id).checked ? '켜짐' : '꺼짐', click(id)]);
    }
    for (const button of form.querySelectorAll('button[data-format]')) {
      actions.push([button.getAttribute('aria-label'), button.getAttribute('aria-keyshortcuts') || '', () => button.click()]);
    }
    for (const { action, title, hint } of searchCommands('')) {
      if (action.startsWith('insert-')) actions.push([title + ' 삽입', hint, click(action)]);
      else if (['date', 'time'].includes(action)) actions.push([title + ' 삽입', hint, () => insertClock(view, action)]);
    }
    return actions.map(([title, hint, run]) => ({ title, hint, run }));
  }

  function select(next) {
    if (!results.length) return;
    list.children[index]?.setAttribute('aria-selected', 'false');
    index = (next + results.length) % results.length;
    const row = list.children[index];
    row.setAttribute('aria-selected', 'true');
    field.setAttribute('aria-activedescendant', row.id);
    row.scrollIntoView({ block: 'nearest' });
  }

  function render() {
    if (!items) return;
    const key = normalize(field.value);
    results = items.filter(item => !key || normalize(item.title + ' ' + item.hint).includes(key)).slice(0, 60);
    list.replaceChildren();
    field.removeAttribute('aria-activedescendant');
    message.textContent = !results.length ? '일치하는 항목이 없습니다.' : mode === 'posts'
      ? 'Enter로 이동 · Ctrl+Enter로 새 탭에서 열기' : '↑ ↓ 선택 · Enter 실행 · Esc 닫기';
    for (const [i, item] of results.entries()) {
      const row = document.createElement('div');
      row.id = 'command-' + i;
      row.setAttribute('role', 'option');
      const title = document.createElement('span'), hint = document.createElement('small');
      title.textContent = item.title;
      hint.textContent = item.hint;
      row.append(title, hint);
      row.onmousedown = e => e.preventDefault();
      row.onclick = e => choose(i, e.ctrlKey || e.metaKey);
      list.append(row);
    }
    select(0);
  }

  async function choose(i, newTab) {
    const item = results[i];
    if (busy || !item) return;
    if (item.run) {
      dialog.close();
      view.focus();
      item.run();
      return;
    }
    const url = '/write/?' + item.key;
    if (newTab) {
      window.open(url, '_blank', 'noopener,noreferrer');
      dialog.close();
      return;
    }
    busy = field.readOnly = true;
    message.textContent = '변경 사항을 저장하고 있습니다…';
    try {
      if (await saveBeforeLeaving()) location.assign(url);
      else message.textContent = byId('error').textContent || '저장 상태를 확인한 뒤 다시 시도하세요.';
    } finally { busy = field.readOnly = false; }
  }

  async function open(next) {
    if (busy) return;
    mode = next;
    const posts = mode === 'posts';
    const version = request = Symbol();
    field.value = '';
    field.placeholder = posts ? '제목 또는 슬러그 검색' : '명령어 검색';
    byId('command-heading').textContent = posts ? '게시글 빠른 전환' : '명령 팔레트';
    list.replaceChildren();
    results = [];
    items = null;
    if (!dialog.open) dialog.showModal();
    field.focus();
    if (!posts) { items = commands(); return render(); }
    message.textContent = '게시글을 불러오는 중…';
    try {
      if (!cache || Date.now() - cache.time > 10000) {
        const response = await fetch('/api/switch-posts/');
        if (!response.ok) throw new Error();
        cache = { items: await response.json(), time: Date.now() };
      }
      if (request !== version || !dialog.open) return;
      const recent = new Map(positions().map((p,i) => [p.key,i]));
      const current = positionKey(form);
      items = cache.items.filter(p => p.key !== current)
        .sort((a,b) => (recent.get(a.key) ?? 99) - (recent.get(b.key) ?? 99));
      render();
    } catch {
      if (request === version) message.textContent = '목록을 열지 못했습니다. 연결을 확인하세요.';
    }
  }
  // Another tab may have renamed or removed a draft while this one was hidden.
  window.addEventListener('focus', () => { cache = undefined; });
  byId('open-commands').onclick = () => open('commands');
  byId('open-posts').onclick = () => open('posts');
  byId('command-close').onclick = () => { if (!busy) dialog.close(); };
  dialog.oncancel = e => { if (busy) e.preventDefault(); };
  dialog.onclick = e => { if (e.target === dialog && !busy) dialog.close(); };
  field.oninput = render;
  field.onkeydown = e => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') select(index + (e.key === 'ArrowUp' ? -1 : 1));
    else if (e.key === 'Enter' && !e.repeat) choose(index, e.ctrlKey || e.metaKey);
    else return;
    e.preventDefault();
  };
  window.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.isComposing || e.keyCode === 229) return;
    const preview = byId('preview');
    if (e.altKey && !e.shiftKey && e.code === 'KeyV' && !document.querySelector('dialog[open]:not(#preview)')) {
      e.preventDefault();
      if (!e.repeat) preview.open ? preview.close() : byId('show-preview').click();
      return;
    }
    if (e.altKey || document.querySelector('dialog[open]:not(#command-dialog)')) return;
    const key = e.shiftKey ? (e.code === 'KeyP' ? 'commands' : '') : e.code === 'KeyO' ? 'posts' : '';
    if (key) {
      e.preventDefault();
      if (!e.repeat) open(key);
    }
  }, true);
}
