// Keep the editor palette in step with PostArticle's callout styles.
export const callouts = [
  ['note', '참고', 'link'],
  ['info', '정보', 'link'],
  ['todo', '할 일', 'link'],
  ['abstract', '요약', 'success', 'summary', 'tldr'],
  ['tip', '팁', 'success', 'hint', 'important'],
  ['success', '성공', 'success', 'check', 'done'],
  ['question', '질문', 'warning', 'help', 'faq'],
  ['warning', '주의', 'warning', 'attention', 'caution'],
  ['failure', '실패', 'danger', 'fail', 'missing'],
  ['danger', '위험', 'danger', 'error'],
  ['bug', '오류', 'danger'],
  ['example', '예시', 'visited'],
  ['quote', '인용', 'secondary', 'cite'],
];

const colors = new Map();
for (const [type, , color, ...aliases] of callouts) {
  for (const key of [type, ...aliases]) colors.set(key, color);
}

export function calloutColor(prefix) {
  const match = /^>[ \t]*\[!([a-z]+)\]/i.exec(prefix);
  return match && colors.get(match[1].toLowerCase());
}

export function calloutEdit(state, type, fold, title) {
  const { doc } = state;
  const { from, to } = state.selection.main;
  // Selecting through the start of the next line must not consume that line.
  const end = to > from && doc.lineAt(to).from === to ? to - 1 : to;
  const text = state.sliceDoc(from, end);
  const body = text.trim() ? text : '내용';
  const header = '> [!' + type + ']' + fold + (title.trim() ? ' ' + title.trim() : '');
  const quoted = body.split('\n').map(line => line ? '> ' + line : '>').join('\n');
  // Separate the block from adjacent paragraphs and quotes, including lazy continuations.
  function padding(edge, before) {
    const part = before ? state.sliceDoc(Math.max(0, edge - 2), edge)
      : state.sliceDoc(edge, Math.min(doc.length, edge + 2));
    if (!part || part === '\n' || part === '\n\n') return '';
    return (before ? part.endsWith('\n') : part.startsWith('\n')) ? '\n' : '\n\n';
  }
  const prefix = padding(from, true) + header + '\n';
  const insert = prefix + quoted + padding(end, false);
  const head = from + prefix.length + quoted.length;
  return {
    changes: { from, to: end, insert },
    selection: { anchor: text.trim() ? head : head - body.length, head },
  };
}
