import { isolateHistory } from '@codemirror/commands';
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';

const ranges = ['mark', 'ins', 'del', 'collapse'];
const flags = ['showLineNumbers', 'wrap'];
const fields = ['title', 'frame', ...ranges, 'word', ...flags];

export function fenceAt(state, pos) {
  const tree = ensureSyntaxTree(state, pos, 40) ?? syntaxTree(state);
  for (const side of [-1, 1]) {
    let node = tree.resolve(pos, side);
    while (node && node.name !== 'FencedCode') node = node.parent;
    const marker = node?.firstChild;
    if (marker?.name !== 'CodeMark') continue;
    const from = marker.to, to = state.doc.lineAt(from).to;
    return { from, to, end: node.to, info: state.sliceDoc(from, to), tick: state.sliceDoc(marker.from, from).startsWith('`') };
  }
  return null;
}

// Keep hand-written metadata (including regexes, labels and repeated options)
// intact. Only the first simple option of each kind belongs to the form.
const simpleRange = /^[1-9]\d{0,5}(?:-[1-9]\d{0,5})?(?:,[1-9]\d{0,5}(?:-[1-9]\d{0,5})?)*$/;
function readOption(key, value) {
  const flag = flags.find(name => name.toLowerCase() === key.toLowerCase());
  if (flag && /^(?:true|false)?$/.test(value)) return [flag, value !== 'false'];
  if (value.startsWith('{') && ranges.includes(key || 'mark')) {
    const rows = value.slice(1, -1).replace(/\s/g, '');
    if (simpleRange.test(rows)) return [key || 'mark', rows];
  }
  const quoted = /^["']/.test(value);
  const text = quoted ? value.slice(1, -1).replace(/\\\\/g, '\\').replace(/\\([\\"'])/g, '$1') : value;
  if (key === 'frame' && /^(auto|code|terminal|none)$/.test(text)) return [key, text];
  if (key === 'title' && value) return [key, text];
  if (!key && quoted) return ['word', text];
  return [];
}

export function parseInfo(info) {
  const language = info.trimStart().match(/^\S+/)?.[0] ?? '';
  const rest = info.trimStart().slice(language.length);
  const values = { language, frame: 'auto', showLineNumbers: false, wrap: false };
  const tokens = new Map();
  // Four backslashes encode a literal backslash. Two before a quote escape it.
  const pattern = /(?:([^\s="'/{]+)\s*=\s*)?("(?:\\{4}|\\{1,3}(?!\\)"?|[^"\\])*"|'(?:\\{4}|\\{1,3}(?!\\)'?|[^'\\])*'|\/(?:\\.|[^/\\])*\/|\{[^}]*\}|\S+)/gy;
  let at = 0;
  while (at < rest.length) {
    const space = /^\s+/.exec(rest.slice(at))?.[0];
    if (!space) break;
    pattern.lastIndex = at + space.length;
    const match = pattern.exec(rest);
    if (!match || /\S/.test(rest[pattern.lastIndex] ?? '')) break;
    const [, key, raw] = match;
    const bare = !key && flags.some(name => name.toLowerCase() === raw.toLowerCase());
    const [name, value] = bare ? readOption(raw, '') : readOption(key ?? '', raw);
    if (name && !tokens.has(name)) {
      tokens.set(name, { from: at, to: pattern.lastIndex });
      values[name] = value;
    }
    at = pattern.lastIndex;
  }
  return { values, rest, tokens };
}

function option(name, value) {
  if (!value || (name === 'frame' && value === 'auto')) return '';
  if (flags.includes(name)) return name;
  if (ranges.includes(name)) return (name === 'mark' ? '' : name + '=') + '{' + value + '}';
  // Markdown consumes one level of escaping before Expressive Code reads the option.
  const quote = value.includes('"') && !value.includes("'") ? "'" : '"';
  const escaped = value.replaceAll('\\', '\\\\\\\\').replaceAll(quote, '\\\\' + quote);
  return (name === 'word' ? '' : name + '=') + quote + escaped + quote;
}

export function formatInfo({ values, rest, tokens }, next) {
  let meta = '', at = 0;
  for (const [name, { from, to }] of tokens) {
    if (next[name] === values[name]) continue;
    const replacement = option(name, next[name]);
    meta += rest.slice(at, from) + (replacement ? ' ' + replacement : '');
    at = to;
  }
  meta += rest.slice(at);
  for (const name of fields) {
    if (tokens.has(name)) continue;
    const addition = option(name, next[name]);
    if (addition) meta += ' ' + addition;
  }
  return (next.language || (meta.trim() ? 'text' : '')) + meta.trimEnd();
}

export function insertFence(state, info) {
  const { from, to } = state.selection.main;
  const end = to > from && state.doc.lineAt(to).from === to ? to - 1 : to;
  const text = state.sliceDoc(from, end);
  const marker = info.includes('`') ? '~' : '`';
  let count = 3;
  for (const match of text.matchAll(marker === '~' ? /~{3,}/g : /`{3,}/g)) count = Math.max(count, match[0].length + 1);
  const fence = marker.repeat(count);
  const before = state.sliceDoc(Math.max(0, from - 2), from);
  const after = state.sliceDoc(end, Math.min(state.doc.length, end + 2));
  const prefix = (!before || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n') + fence + info + '\n';
  const suffix = '\n' + fence + (!after || after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n');
  const body = text || '코드';
  const head = from + prefix.length + body.length;
  return { changes: { from, to: end, insert: prefix + body + suffix }, selection: { anchor: text ? head : head - body.length, head } };
}

function validRows(rows, collapse) {
  if (!rows) return true;
  if (!simpleRange.test(rows)) return false;
  let previous = 0;
  for (const part of rows.split(',')) {
    const [a, b = a] = part.split('-').map(Number);
    if (a > b || b > 500000 || (collapse && a <= previous)) return false;
    previous = b;
  }
  return true;
}

export function setupCodeBlocks(editor) {
  const dialog = document.getElementById('code-dialog');
  const form = dialog.querySelector('form');
  const field = name => form.elements.namedItem(name);
  const details = form.querySelector('details');
  let active, parsed;

  function open(block) {
    active = block;
    parsed = parseInfo(block?.info ?? '');
    const { values } = parsed;
    for (const name of ['language', ...fields]) {
      const input = field(name);
      input.setCustomValidity('');
      if (flags.includes(name)) input.checked = values[name];
      else input.value = values[name] ?? '';
    }
    details.open = [...ranges, 'word', ...flags].some(name => values[name]);
    dialog.querySelector('h2').textContent = block ? '코드 블록 수정' : '코드 블록 삽입';
    form.querySelector('[type=submit]').textContent = block ? '적용' : '삽입';
    dialog.showModal();
  }

  document.getElementById('insert-code-block').onclick = () => {
    const { from, to } = editor.state.selection.main;
    const block = fenceAt(editor.state, from);
    open(block && to <= block.end ? block : null);
  };
  editor.dom.addEventListener('contextmenu', event => {
    if (event.defaultPrevented || !editor.contentDOM.contains(event.target)) return;
    const widget = event.target.closest('.live-code');
    const pos = widget ? editor.posAtDOM(widget) + 1 : editor.posAtCoords({ x: event.clientX, y: event.clientY });
    const block = pos == null ? null : fenceAt(editor.state, pos);
    if (!block) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    open(block);
  });
  document.getElementById('code-cancel').onclick = () => dialog.close();
  dialog.onclose = () => {
    active = parsed = null;
    editor.focus();
  };
  form.oninput = event => event.target.setCustomValidity('');
  form.onsubmit = event => {
    event.preventDefault();
    function error(name, message) {
      const input = field(name);
      if (details.contains(input)) details.open = true;
      input.setCustomValidity(message);
      input.reportValidity();
    }
    const next = { language: field('language').value.trim() };
    if (/[\s`~"'{}=]/.test(next.language)) return error('language', '언어 이름 하나만 입력하세요. 예) js');
    for (const name of fields) {
      const input = field(name);
      next[name] = flags.includes(name) ? input.checked : input.value;
      if (active?.tick && input.value.includes('`')) return error(name, '백틱으로 시작하는 코드 블록에는 백틱을 넣을 수 없습니다.');
      if (!ranges.includes(name)) continue;
      const collapse = name === 'collapse';
      const rows = input.value.trim().replace(/\s*([,-])\s*/g, '$1');
      if (!validRows(rows, collapse)) return error(name, collapse ? '겹치지 않는 구간을 순서대로 입력하세요. 예) 1-3, 5-8' : '줄 번호나 범위를 입력하세요. 예) 1, 3-5');
      next[name] = collapse && rows ? rows.split(',').map(s => s.includes('-') ? s : s + '-' + s).join(',') : rows;
    }
    const info = formatInfo(parsed, next);
    if (active && editor.state.sliceDoc(active.from, active.to) !== active.info) {
      return error('language', '코드 블록이 변경되었습니다. 취소한 뒤 다시 열어 주세요.');
    }
    dialog.close();
    if (active && info === active.info) return;
    const edit = active ? { changes: { from: active.from, to: active.to, insert: info } } : insertFence(editor.state, info);
    editor.dispatch({ ...edit, annotations: isolateHistory.of('full'), scrollIntoView: true });
  };

  // A pending manual save can reformat the paragraphs above an open dialog.
  return ({ changes }) => {
    if (!active) return;
    active.from = changes.mapPos(active.from, 1);
    active.to = changes.mapPos(active.to, 1);
  };
}
