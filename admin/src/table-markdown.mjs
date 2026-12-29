import { LEFT, UP, tableSpans } from '../../src/lib/table-spans.mjs';

// Keep the original Markdown in every cell, including escapes and inline markup.
function splitRow(line, offsets) {
  const cells = [];
  const trim = s => s.replace(/^[ \t]+|[ \t]+$/g, '');
  let start = 0;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\') { i++; continue; }
    if (line[i] !== '|') continue;
    const cell = trim(line.slice(start, i));
    if (start || cell) {
      if (offsets) offsets.push(start + line.slice(start, i).match(/^[ \t]*/)[0].length);
      cells.push(cell);
    }
    start = i + 1;
  }
  const last = trim(line.slice(start));
  if (last) {
    if (offsets) offsets.push(start + line.slice(start).match(/^[ \t]*/)[0].length);
    cells.push(last);
  }
  return cells;
}

// Only mode changes need source offsets. Reuse the same escaped-pipe rules.
export function cellPositions(line) {
  const offsets = [];
  const cells = splitRow(line, offsets);
  return cells.map((text, column) => ({ from: offsets[column], text }));
}

const rowText = cells => '| ' + cells.join(' | ') + ' |';
export const emptyRow = width => rowText(Array(width).fill(''));
export const encodeCell = text => text.replace(/\r?\n/g, '<br />').replace(/\\.|[|\\]/g, token =>
  token === '|' ? '\\|' : token === '\\' ? '\\\\' : token);

export function readTable(raw) {
  const lines = raw.split(/\r?\n/);
  if (lines.length < 2 || lines.some(line => !line.includes('|'))) return;
  const [header, separator, ...rest] = lines.map(line => splitRow(line));
  const rows = [header, ...rest];
  const width = separator.length;
  if (!width || !separator.every(value => /^:?-+:?$/.test(value)) || header.length !== width || rows.some(row => row.length > width)) return;
  const align = separator.map(s => s.endsWith(':') ? (s.startsWith(':') ? 'center' : 'right')
    : s.startsWith(':') ? 'left' : '');
  return { rows, align, width };
}

export function tableRow(row, width) {
  return rowText(row.length === width ? row : row.concat(Array(width - row.length).fill('')));
}

export function tableText({ rows, align, width }, newline = '\n') {
  const lines = rows.map(row => tableRow(row, width));
  lines.splice(1, 0, rowText(align.map(value =>
    value === 'center' ? ':---:' : value === 'right' ? '---:' : value === 'left' ? ':---' : '---')));
  return lines.join(newline);
}

// The header is structural. A full-table selection must not erase the table.
export function deleteTableRange(data, range) {
  const { rows, width, align } = data;
  const { top, bottom, left, right } = range;
  const fullRows = left === 0 && right === width - 1;
  const fullColumns = top === 0 && bottom === rows.length - 1;
  if (fullRows && fullColumns) return;
  if (fullRows && bottom > 0) {
    return tableText({ rows: rows.filter((_, i) => !i || i < top || i > bottom), width, align });
  }
  if (fullColumns) {
    const omit = row => row.slice(0, left).concat(row.slice(right + 1));
    return tableText({ rows: rows.map(omit), width: width - (right - left + 1), align: omit(align) });
  }
  return clearCells(data, range);
}

export function clearCells({ rows, width, align }, { top, bottom, left, right }) {
  const next = rows.map((row, r) => r < top || r > bottom ? row : row.slice().fill('', left, right + 1));
  return tableText({ rows: next, width, align });
}

export function copyCells({ rows }, { top, bottom, left, right }) {
  return rows.slice(top, bottom + 1).map(row =>
    Array.from({ length: right - left + 1 }, (_, c) => row[left + c] ?? ''));
}

// Keep literal tabs in our own cells. Plain text also works with spreadsheets.
const cellFormat = 'application/x-musik-table';
export function writeCells(clipboard, cells) {
  clipboard.setData('text/plain', cells.map(row => row.map(s => s.replaceAll('\t', ' ')).join('\t')).join('\n'));
  clipboard.setData(cellFormat, JSON.stringify(cells));
}

export function readCells(clipboard, inRange) {
  const raw = clipboard.getData(cellFormat);
  if (raw) {
    try {
      const cells = JSON.parse(raw);
      if (Array.isArray(cells) && cells.length && cells.every(row =>
        Array.isArray(row) && row.length && row.every(s => typeof s === 'string'))) return cells;
    } catch { /* Use the plain text fallback. */ }
  }
  const text = clipboard.getData('text/plain');
  // In a textarea, leave normal multi-line prose to the browser.
  if (!text || (!inRange && !text.includes('\t'))) return;
  return text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').map(line => line.split('\t'));
}

export function pasteCells(data, top, left, cells) {
  const width = cells.reduce((w, row) => Math.max(w, left + row.length), data.width);
  const height = Math.max(data.rows.length, top + cells.length);
  // Avoid expanding a sparse clipboard into an enormous rectangular DOM.
  if (width * height > Math.max(50000, data.width * data.rows.length)) return;
  const rows = Array.from({ length: height }, (_, r) => data.rows[r]?.slice() ?? []);
  // Pasting into part of a span splits it, so old markers cannot absorb new cells.
  for (const span of tableSpans(data.rows)) {
    const hits = cells.some((line, r) => top + r >= span.top && top + r <= span.bottom &&
      left <= span.right && left + line.length > span.left);
    if (!hits) continue;
    for (let r = span.top; r <= span.bottom; r++) {
      rows[r].fill('', span.left + (r === span.top ? 1 : 0), span.right + 1);
    }
  }
  for (let r = 0; r < cells.length; r++) {
    const dest = rows[top + r];
    while (dest.length < left) dest.push('');
    cells[r].forEach((s, c) => { dest[left + c] = encodeCell(s.replace(/\r\n?/g, '\n')).trim(); });
  }
  const align = data.align.concat(Array(width - data.width).fill(''));
  return tableText({ rows, width, align });
}

// Expand to whole cells, even when a second span touches the new boundary.
export function expandRange(bounds, spans) {
  const result = { ...bounds };
  let changed;
  do {
    changed = false;
    for (const span of spans) {
      if (span.top > result.bottom || span.bottom < result.top ||
          span.left > result.right || span.right < result.left) continue;
      for (const key of ['top', 'bottom', 'left', 'right']) {
        const edge = (key === 'top' || key === 'left' ? Math.min : Math.max)(result[key], span[key]);
        if (edge !== result[key]) changed = true;
        result[key] = edge;
      }
    }
  } while (changed);
  return result;
}

export function mergeCells(data, { top, bottom, left, right }, split = false) {
  if ((!top && bottom) || (top === bottom && left === right)) return;
  const rows = data.rows.map(row => row.slice());
  const content = [];
  for (let r = top; r <= bottom; r++) {
    while (rows[r].length <= right) rows[r].push('');
    for (let c = left; c <= right; c++) {
      const text = rows[r][c];
      if (text && ![LEFT, UP, '<<'].includes(text)) content.push(text);
      rows[r][c] = split ? '' : r === top ? LEFT : UP;
    }
  }
  rows[top][left] = content.join('<br />');
  return tableText({ ...data, rows });
}
