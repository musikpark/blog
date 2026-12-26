import { StateField } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import { Decoration, EditorView, WidgetType, keymap } from '@codemirror/view';
import { isolateHistory, undo, redo } from '@codemirror/commands';
import { cellInput, formatted } from './render-images.mjs';
import { readTable, tableText, emptyRow, encodeCell } from './table-markdown.mjs';

function indexTables(state, previous) {
  const ranges = [];
  const doc = state.doc;
  const old = previous.iter();
  // CodeMirror incrementally parses GFM. Skip prose, fences and nested blocks.
  syntaxTree(state).iterate({ enter(node) {
    if (node.name === 'Document') return;
    if (node.name !== 'Table') return false;
    const from = doc.lineAt(node.from).from;
    let to = doc.lineAt(node.to).to;
    while (old.value && old.from < from) old.next();
    if (old.value && old.from === from && old.to === to &&
        old.value.widget.raw === doc.sliceString(from, to)) {
      ranges.push(old.value.range(from, to));
      return false;
    }
    // Lezer may include following prose or a standalone MDX component as a row.
    for (let row = node.node.firstChild?.nextSibling?.nextSibling; row; row = row.nextSibling) {
      const text = doc.sliceString(row.from, row.to);
      if (!text.includes('|') || /^\s*<(?:Img|YouTube)/.test(text)) {
        to = doc.lineAt(row.from).from - 1;
        break;
      }
    }
    const raw = doc.sliceString(from, to);
    const data = readTable(raw);
    if (data) ranges.push(Decoration.replace({ block: true, widget: new TableWidget(raw, data) }).range(from, to));
    return false;
  } });
  return Decoration.set(ranges);
}

export const tableField = StateField.define({
  create: state => indexTables(state, Decoration.none),
  update(value, tr) {
    if (!tr.docChanged && syntaxTree(tr.startState) === syntaxTree(tr.state)) return value;
    return indexTables(tr.state, value.map(tr.changes));
  },
  provide: field => [
    EditorView.decorations.from(field),
    EditorView.atomicRanges.of(view => view.state.field(field)),
  ],
});

function button(text, title) {
  const el = document.createElement('button');
  el.type = 'button';
  el.textContent = text;
  el.title = title;
  el.setAttribute('aria-label', title);
  return el;
}

function renderCell(cell, text) {
  cell.replaceChildren(formatted(text, 'live-cell'));
}

class TableWidget extends WidgetType {
  constructor(raw, data) {
    super();
    this.raw = raw;
    this.data = data;
  }

  eq(other) { return this.raw === other.raw; }
  get estimatedHeight() { return this.data.rows.length * 39 + 36; }

  // Retain the actual textarea during typing, especially during IME composition.
  updateDOM(root) { return root.tableSource === this.raw; }

  toDOM(view) {
    const root = document.createElement('div');
    root.className = 'live-table';
    root.tableSource = this.raw;
    const table = document.createElement('table');
    const scroll = document.createElement('div');
    scroll.className = 'live-table-scroll';
    scroll.append(table);
    const addRow = button('＋ 행', '맨 아래에 행 추가');
    const addColumn = button('＋ 열', '오른쪽에 열 추가');
    root.append(scroll, addRow, addColumn);
    const { width, align } = this.data;
    const rows = this.data.rows.map(row => row.slice());
    const start = () => view.posAtDOM(root);

    const head = table.createTHead(), body = table.createTBody();
    rows.forEach((row, r) => {
      const tr = (r ? body : head).insertRow();
      for (let c = 0; c < width; c++) {
        const cell = document.createElement(r ? 'td' : 'th');
        if (!r) cell.scope = 'col';
        if (align[c]) cell.style.textAlign = align[c];
        renderCell(cell, row[c] ?? '');
        tr.append(cell);
      }
    });

    // Emit a single minimal CodeMirror change. The first edit also removes
    // alignment padding from an older table. Leave untouched tables alone.
    function commit(insert, separate, retain) {
      const raw = root.tableSource;
      if (insert === raw) return;
      const base = start();
      let a = 0, b = raw.length, end = insert.length;
      while (a < b && a < end && raw[a] === insert[a]) a++;
      while (b > a && end > a && raw[b - 1] === insert[end - 1]) { b--; end--; }
      if (retain) root.tableSource = insert;
      view.dispatch({
        changes: { from: base + a, to: base + b, insert: insert.slice(a, end) },
        annotations: separate ? isolateHistory.of(separate) : undefined,
        userEvent: 'input.type',
      });
    }

    function add(r, c, column = false) {
      const from = start();
      if (column) {
        commit(tableText({ rows, width: width + 1, align: [...align, ''] }), 'full');
      } else {
        rows.splice(r, 0, []);
        commit(tableText({ rows, width, align }), 'full');
      }
      focusCell(view, from, r, c);
    }

    function edit(r, c) {
      const cell = table.rows[r].cells[c];
      if (cell.querySelector('textarea')) return;
      const input = document.createElement('textarea');
      input.enterKeyHint = 'next';
      input.setAttribute('aria-label', (r ? r + '행 ' : '머리글 ') + (c + 1) + '열');
      input.rows = 1;
      input.value = cellInput(rows[r][c] ?? '');
      input.spellcheck = false;
      cell.style.minWidth = cell.offsetWidth + 'px';
      cell.replaceChildren(input);
      let first = true;
      input.oninput = () => {
        const row = rows[r];
        while (row.length <= c) row.push('');
        row[c] = encodeCell(input.value).replace(/^[ \t]+|[ \t]+$/g, '');
        commit(tableText({ rows, width, align }), first ? 'before' : undefined, true);
        first = false;
        view.requestMeasure();
      };
      input.onblur = () => {
        cell.style.removeProperty('min-width');
        renderCell(cell, rows[r][c] ?? '');
        view.requestMeasure();
      };
      // Some on-screen keyboards emit only a beforeinput event for Enter.
      input.onbeforeinput = event => {
        if (event.inputType === 'insertLineBreak' && event.cancelable && !event.isComposing && !softBreak) {
          event.preventDefault();
          add(r + 1, c);
        }
      };
      let softBreak = false;
      input.onkeyup = () => { softBreak = false; };
      input.onkeydown = event => {
        softBreak = event.shiftKey;
        if (event.isComposing || event.keyCode === 229) return;
        const key = event.key;
        if ((event.ctrlKey || event.metaKey) && /^(z|y)$/i.test(key)) {
          event.preventDefault();
          const from = start();
          (event.shiftKey || key.toLowerCase() === 'y' ? redo : undo)(view);
          focusCell(view, from, r, c);
          return;
        }
        if (key === 'Enter' && event.shiftKey) return;
        if (key === 'Enter') {
          event.preventDefault();
          add(r + 1, c);
        } else if (key === 'Tab') {
          event.preventDefault();
          const next = r * width + c + (event.shiftKey ? -1 : 1);
          if (next < 0) leave(view, start(), -1);
          else if (next >= rows.length * width) add(rows.length, 0);
          else edit(Math.floor(next / width), next % width);
        } else if (key === 'Escape') {
          event.preventDefault();
          leave(view, start() + root.tableSource.length, 1);
        } else if ((key === 'ArrowDown' || key === 'ArrowUp') && !event.shiftKey && !input.value.includes('\n')) {
          event.preventDefault();
          const next = r + (key === 'ArrowDown' ? 1 : -1);
          if (next < 0) leave(view, start(), -1);
          else if (next >= rows.length) leave(view, start() + root.tableSource.length, 1);
          else edit(next, c);
        }
      };
      input.focus({ preventScroll: true });
      input.select();
      cell.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      view.requestMeasure();
    }

    root.onmousedown = event => {
      if (event.target.closest('td, th') && event.target.tagName !== 'TEXTAREA') event.preventDefault();
    };
    table.onclick = event => {
      const cell = event.target.closest('td, th');
      if (cell) edit(cell.parentElement.rowIndex, cell.cellIndex);
    };
    addRow.onclick = () => add(rows.length, 0);
    addColumn.onclick = () => add(0, width, true);
    return root;
  }
}

function leave(view, edge, direction) {
  const anchor = edge + direction;
  if (anchor < 0 || anchor > view.state.doc.length) {
    const insert = direction < 0 ? '\n' : '\n\n';
    view.dispatch({ changes: { from: edge, insert }, selection: { anchor: direction < 0 ? 0 : edge + 2 } });
  } else view.dispatch({ selection: { anchor }, scrollIntoView: true });
  view.focus();
}

function focusCell(view, from, r, c) {
  const root = [...view.dom.querySelectorAll('.live-table')].find(el => view.posAtDOM(el) === from);
  const rows = root?.querySelector('table').rows;
  const cells = rows?.[Math.min(rows.length - 1, r)]?.cells;
  const cell = cells?.[Math.min(cells.length - 1, c)];
  if (cell) cell.click();
  else view.focus();
}

function enter(view, down) {
  const cursor = view.state.selection.main;
  if (!cursor.empty || view.composing) return false;
  const line = view.state.doc.lineAt(cursor.head);
  const pos = down ? line.to + 1 : line.from - 1;
  if (pos < 0 || pos > view.state.doc.length) return false;
  const it = view.state.field(tableField).iter(pos);
  if (!it.value || it.from > pos || it.to < pos) return false;
  if (view.moveToLineBoundary(cursor, down).head !== (down ? line.to : line.from)) return false;
  focusCell(view, it.from, down ? 0 : it.value.widget.data.rows.length - 1, 0);
  return true;
}

export const liveTables = [tableField, keymap.of([
  { key: 'ArrowDown', run: view => enter(view, true) },
  { key: 'ArrowUp', run: view => enter(view, false) },
])];

export function insertTable(view) {
  const { doc, selection } = view.state;
  let pos = selection.main.to;
  const current = view.state.field(tableField, false)?.iter(pos);
  if (current?.value && current.from <= pos) pos = current.to;
  const before = doc.sliceString(Math.max(0, pos - 2), pos);
  const after = doc.sliceString(pos, pos + 2);
  const prefix = before ? '\n'.repeat(2 - before.match(/\n*$/)[0].length) : '';
  const suffix = '\n'.repeat(2 - after.match(/^\n*/)[0].length);
  const from = pos + prefix.length;
  const insert = prefix + '| 제목 1 | 제목 2 |\n| --- | --- |\n' + emptyRow(2) + suffix;
  view.dispatch({ changes: { from: pos, insert }, selection: { anchor: view.state.field(tableField, false) ? pos + insert.length : from + 2 },
    annotations: isolateHistory.of('full'), scrollIntoView: true });
  focusCell(view, from, 0, 0);
}
