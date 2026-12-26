// A rectangle starts at the content cell. Its first row uses left markers
// and each additional row must have an up marker across the entire width.
export const LEFT = '\\<\\<';
export const UP = '^^';

export function tableSpans(rows, header = true) {
  const spans = [];
  for (let top = 0; top < rows.length; top++) {
    const row = rows[top];
    for (let left = 0; left < row.length; left++) {
      if ([LEFT, '<<', UP].includes(row[left])) continue;
      let right = left, bottom = top;
      while (row[right + 1] === LEFT || row[right + 1] === '<<') right++;
      if (!header || top > 0) {
        more: while (bottom + 1 < rows.length) {
          for (let c = left; c <= right; c++) {
            if (rows[bottom + 1][c] !== UP) break more;
          }
          bottom++;
        }
      }
      if (right > left || bottom > top) spans.push({ top, left, bottom, right });
      left = right;
    }
  }
  return spans;
}

export default function rehypeTableSpans() {
  function apply(group) {
    const rows = group.children.filter(n => n.tagName === 'tr');
    const cells = rows.map(row => row.children.filter(n => n.tagName === 'td' || n.tagName === 'th'));
    const text = cells.map(row => row.map(cell =>
      cell.children.length === 1 && cell.children[0].type === 'text' ? cell.children[0].value : ''));
    const hidden = new Set();
    for (const { top, left, bottom, right } of tableSpans(text, false)) {
      const anchor = cells[top][left];
      if (right > left) anchor.properties.colSpan = right - left + 1;
      if (bottom > top) anchor.properties.rowSpan = bottom - top + 1;
      for (let r = top; r <= bottom; r++) {
        for (let c = left; c <= right; c++) if (r !== top || c !== left) hidden.add(cells[r][c]);
      }
    }
    if (hidden.size) for (const row of rows) row.children = row.children.filter(cell => !hidden.has(cell));
  }
  function visit(node) {
    if (node.tagName === 'thead' || node.tagName === 'tbody') apply(node);
    for (const child of node.children ?? []) visit(child);
  }
  return visit;
}
