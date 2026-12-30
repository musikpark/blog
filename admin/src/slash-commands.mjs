import { dateText } from './editor-inserts.mjs';
import { isolateHistory } from '@codemirror/commands';
import { syntaxTree } from '@codemirror/language';
import { inlineEdit, insertFootnote } from './inline-format.mjs';

// Keep the command list local. Dialogs and widgets use the same actions as the toolbar.
const commands = [
  ['표', 'table', '테이블', 'insert-table'],
  ['이미지', 'image', 'img 사진 그림 이미지모음 콜라주 collage', 'insert-images'],
  ['코드 블록', 'code', '코드블럭 codeblock', 'insert-code-block'],
  ['콜아웃', 'callout', '강조 상자 note', 'insert-callout'],
  ['접는 글', 'fold', '접기 펼치기 토글 toggle details', 'insert-fold'],
  ['유튜브', 'youtube', 'yt video 동영상 영상', 'insert-video'],
  ['내부 링크', 'wiki', '위키 내부링크 wikilink', 'wiki'],
  ['링크', 'link', '외부링크 url', 'link'],
  ['루비', 'ruby', '후리가나 루비문자 읽는법 발음 furigana', 'insert-ruby'],
  ['각주', 'footnote', '주석 비고 fn', 'footnote'],
  ['참고 문헌', 'cite', '인용출처 출처 서지 citation', 'insert-citation'],
  ['인용문', 'quote', '인용 blockquote', '> '],
  ['소제목 2', 'h2', '제목 heading 소제목', '## '],
  ['소제목 3', 'h3', '제목3 heading3', '### '],
  ['소제목 4', 'h4', '제목4 heading4', '#### '],
  ['목록', 'list', '글머리 기호 bullet ul', '- '],
  ['번호 목록', 'number', '순서 숫자 ordered ol', '1. '],
  ['할 일 목록', 'todo', '체크리스트 작업 task checklist', '- [ ] '],
  ['날짜', 'date', '오늘 today', 'date'],
  ['시간', 'time', '시각 지금 now', 'time'],
  ['구분선', 'hr', '수평선 가로선 divider line', 'rule'],
].map(([title, name, aliases, action]) => ({
  title, hint: '/' + name, action, keys: [name, title.replaceAll(' ', ''), ...aliases.split(' ')],
}));

export function searchCommands(query) {
  if (!query) return commands;
  const key = query.toLowerCase();
  const hits = [[], [], []];
  for (const item of commands) {
    if (item.keys.includes(key)) hits[0].push(item);
    else if (item.keys.some(s => s.startsWith(key))) hits[1].push(item);
    else if (item.keys.some(s => s.includes(key))) hits[2].push(item);
  }
  return hits.flat();
}

export function slashTarget(state) {
  const { head, empty } = state.selection.main;
  if (!head || !empty || state.readOnly || state.selection.ranges.length !== 1) return;
  const { from, to } = state.doc.lineAt(head);
  if (to !== head || to - from > 32) return;
  const text = state.sliceDoc(from, to);
  if (!/^\/[\p{L}\p{M}\d]*$/u.test(text)) return;
  const tree = syntaxTree(state);
  if (tree.length < head) return;
  for (let node = tree.resolveInner(from, 1); node; node = node.parent) {
    if (/^(FencedCode|CodeBlock|InlineCode|HTMLBlock|HTMLTag|Comment|CommentBlock|Table|Link|Image|LinkReference)$/.test(node.name)) return;
  }
  // Unfinished MDX props and multiline link targets may still be plain paragraphs.
  const before = state.sliceDoc(Math.max(0, from - 1024), from);
  if (/<[a-z][\w.:-]*\s[^<>]*$/i.test(before) || /\]\(\s*$/.test(before)) return;
  return { from, to, query: text.slice(1) };
}

export function runCommand(view, target, action) {
  const { state } = view;
  const { from, to, query } = target;
  if (state.readOnly || state.selection.main.head !== to || state.sliceDoc(from, to) !== '/' + query) return;
  const block = target.blockCommands?.[action];
  if (block) return block(view, target);
  if (action === 'footnote') return insertFootnote(view, ref => ({ from, to, insert: ref }));

  let button;
  if (action.startsWith('insert-')) {
    button = document.getElementById(action);
    if (!button || button.disabled) return;
  }
  let insert = button ? '' : action;
  if (action === 'date' || action === 'time') insert = dateText(action);
  if (action === 'rule') {
    // A dash underline directly below a paragraph makes it a Setext heading.
    const before = state.sliceDoc(Math.max(0, from - 2), from);
    const after = state.sliceDoc(to, Math.min(state.doc.length, to + 2));
    insert = (before.length > 1 && before !== '\n\n' ? '\n' : '') +
      '---' + '\n'.repeat(2 - after.match(/^\n*/)[0].length);
  }
  const edit = action === 'wiki' || action === 'link'
    ? inlineEdit(action, from, from, () => '')
    : { insert, anchor: from + insert.length, head: from + insert.length };
  view.dispatch({
    changes: { from, to, insert: edit.insert },
    selection: { anchor: edit.anchor, head: edit.head },
    annotations: isolateHistory.of('full'), scrollIntoView: true,
  });
  if (button) button.click();
}
