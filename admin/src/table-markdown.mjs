// Keep the original Markdown in every cell, including escapes and inline markup.
function splitRow(line) {
  const cells = [];
  const trim = s => s.replace(/^[ \t]+|[ \t]+$/g, '');
  let start = 0;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\') { i++; continue; }
    if (line[i] !== '|') continue;
    const cell = trim(line.slice(start, i));
    if (start || cell) cells.push(cell);
    start = i + 1;
  }
  const last = trim(line.slice(start));
  if (last) cells.push(last);
  return cells;
}

const rowText = cells => '| ' + cells.join(' | ') + ' |';
export const emptyRow = width => rowText(Array(width).fill(''));
export const encodeCell = text => text.replace(/\r?\n/g, '<br />').replace(/\\.|[|\\]/g, token =>
  token === '|' ? '\\|' : token === '\\' ? '\\\\' : token);

export function readTable(raw) {
  const lines = raw.split(/\r?\n/);
  if (lines.length < 2 || lines.some(line => !line.includes('|'))) return;
  const [header, separator, ...rest] = lines.map(splitRow);
  const rows = [header, ...rest];
  const width = separator.length;
  if (!width || !separator.every(value => /^:?-+:?$/.test(value)) || header.length !== width || rows.some(row => row.length > width)) return;
  const align = separator.map(s => s.endsWith(':') ? (s.startsWith(':') ? 'center' : 'right')
    : s.startsWith(':') ? 'left' : '');
  return { rows, align, width };
}

export function tableText({ rows, align, width }, newline = '\n') {
  const lines = rows.map(row => rowText(row.concat(Array(width - row.length).fill(''))));
  lines.splice(1, 0, rowText(align.map(value =>
    value === 'center' ? ':---:' : value === 'right' ? '---:' : value === 'left' ? ':---' : '---')));
  return lines.join(newline);
}
