import { editedBlock } from './live-edit.mjs';
import { cleanPastedUrl } from './editor-inserts.mjs';
import { wrap, japanesePairs, japaneseClosers, pairBefore } from './writing-tools.mjs';
import { updateCompletion, completionKey } from './wiki-completion.mjs';
import { formatCell, formatShortcut, pastedCellLink, insertFootnote } from './inline-format.mjs';
import { tableSpans } from '../../src/lib/table-spans.mjs';
import { Annotation, StateField } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import { Decoration, EditorView, WidgetType, keymap } from '@codemirror/view';
import { isolateHistory, undo, redo } from '@codemirror/commands';
import { cellInput, formatted } from './render-images.mjs';
import { cellPositions, readTable, tableRow, tableText, emptyRow, encodeCell, deleteTableRange, clearCells, copyCells, writeCells, readCells, pasteCells, expandRange, mergeCells } from './table-markdown.mjs';

const rowEdit = Annotation.define();

export function formatActiveCell(view, name) {
  const input = view.dom.ownerDocument.activeElement;
  if (!input?.formatSelection || !view.dom.contains(input)) return false;
  input.formatSelection(name);
  return true;
}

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
    const mapped = value.map(tr.changes);
    const block = tr.docChanged && editedBlock(tr);
    if (block?.name === 'Paragraph') return mapped;
    const edit = tr.annotation(rowEdit);
    if (block?.name === 'Table' && edit) {
      // Only a normalized cell edit supplies the updated source and row.
      // Fall back if the parser absorbed adjacent prose or moved a boundary.
      const from = tr.newDoc.lineAt(block.from).from, to = tr.newDoc.lineAt(block.to).to;
      const old = mapped.iter(from);
      if (edit.from === from && old.value && old.from === from && old.to === to &&
          edit.source === tr.newDoc.sliceString(from, to)) {
        const data = old.value.widget.data;
        const rows = data.rows.slice();
        rows[edit.index] = edit.cells;
        const widget = new TableWidget(edit.source, { ...data, rows });
        return mapped.update({
          filterFrom: from, filterTo: to, filter: start => start !== from,
          add: [Decoration.replace({ block: true, widget }).range(from, to)],
        });
      }
    }
    return indexTables(tr.state, mapped);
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
    const frame = document.createElement('div');
    frame.className = 'live-table-frame';
    frame.append(table);
    scroll.append(frame);
    root.append(scroll);
    scroll.tabIndex = -1;
    const { width, align } = this.data;
    const rows = this.data.rows.map(row => row.slice());
    const data = { width, align, rows };
    for (const [edge, title, run] of [
      ['top', '맨 위에 행 추가', () => add(0, 0)],
      ['bottom', '맨 아래에 행 추가', () => add(rows.length, 0)],
      ['left', '왼쪽에 열 추가', () => add(0, 0, true)],
      ['right', '오른쪽에 열 추가', () => add(0, width, true)],
    ]) {
      const control = button('＋', title);
      control.className = 'live-edge live-edge-' + edge;
      control.onclick = run;
      frame.append(control);
    }
    const start = () => view.posAtDOM(root);

    const spans = tableSpans(rows);
    // Freeze measured widths only while editing large tables. Keep automatic
    // sizing for merged headers, and restore it when leaving the table.
    function lockColumns() {
      if (rows.length * width < 1000 || table.style.tableLayout || head.rows[0].cells.length !== width) return;
      const widths = Array.from(head.rows[0].cells, cell => cell.getBoundingClientRect().width);
      const total = table.getBoundingClientRect().width;
      if (!total) return;
      for (const [i, cell] of Array.from(head.rows[0].cells).entries()) {
        cell.style.width = (100 * widths[i] / total) + '%';
      }
      table.style.width = total + 'px';
      table.style.tableLayout = 'fixed';
    }
    function unlockColumns(event) {
      if (!table.style.tableLayout || table.contains(event.relatedTarget)) return;
      for (const cell of head.rows[0].cells) cell.style.removeProperty('width');
      table.style.removeProperty('width');
      table.style.removeProperty('table-layout');
    }
    const grid = rows.map(() => Array(width));
    const head = table.createTHead(), body = table.createTBody();
    let index = 0;
    rows.forEach((row, r) => {
      const tr = (r ? body : head).insertRow();
      for (let c = 0; c < width; c++) {
        if (grid[r][c]) continue;
        const cell = document.createElement(r ? 'td' : 'th');
        const span = spans[index];
        if (span && span.top === r && span.left === c) {
          cell.bounds = span;
          cell.rowSpan = span.bottom - r + 1;
          cell.colSpan = span.right - c + 1;
          for (let i = r; i <= span.bottom; i++) grid[i].fill(cell, c, span.right + 1);
          index++;
        } else {
          cell.bounds = { top: r, bottom: r, left: c, right: c };
          grid[r][c] = cell;
        }
        if (!r) cell.scope = cell.colSpan > 1 ? 'colgroup' : 'col';
        if (align[c]) cell.style.textAlign = align[c];
        renderCell(cell, row[c] ?? '');
        tr.append(cell);
      }
    });
    root.editCell = (r, c, caret) => edit(Math.min(rows.length - 1, r), Math.min(width - 1, c), caret);

    // Normalize older tables once. Subsequent edits only serialize the active
    // row. CodeMirror's line offsets include the Markdown separator after row 0.
    let normalized = false;
    function commit(insert, separate, rowIndex) {
      const base = start();
      let offset = 0;
      let raw = root.tableSource;
      const typing = rowIndex !== undefined;
      if (typing && normalized) {
        const doc = view.state.doc;
        const line = doc.line(doc.lineAt(base).number + rowIndex + (rowIndex ? 1 : 0));
        offset = line.from - base;
        raw = line.text;
      }
      if (insert === raw) return;
      let a = 0, b = raw.length, end = insert.length;
      while (a < b && a < end && raw[a] === insert[a]) a++;
      while (b > a && end > a && raw[b - 1] === insert[end - 1]) { b--; end--; }
      const annotations = separate ? [isolateHistory.of(separate)] : [];
      if (typing) {
        const source = root.tableSource;
        root.tableSource = normalized
          ? source.slice(0, offset) + insert + source.slice(offset + raw.length)
          : insert;
        if (normalized) annotations.push(rowEdit.of({
          from: base, source: root.tableSource, index: rowIndex, cells: rows[rowIndex].slice(),
        }));
        normalized = true;
      }
      view.dispatch({
        changes: { from: base + offset + a, to: base + offset + b, insert: insert.slice(a, end) },
        annotations, userEvent: 'input.type',
      });
    }

    function add(r, c, column = false) {
      const from = start();
      if (column) {
        const nextAlign = align.slice();
        nextAlign.splice(c, 0, '');
        for (const row of rows) row.splice(c, 0, '');
        commit(tableText({ rows, width: width + 1, align: nextAlign }), 'full');
      } else {
        // Never split a neighbouring vertical span with a blank cell.
        const row = [];
        for (const span of spans) {
          if (span.top < r && r <= span.bottom) {
            while (row.length < span.left) row.push('');
            for (let i = span.left; i <= span.right; i++) row[i] = '^^';
          }
        }
        rows.splice(r, 0, row);
        commit(tableText({ rows, width, align }), 'full');
      }
      focusCell(view, from, r, c);
    }

    function edit(rowIndex, column, caret = 'end') {
      const cell = grid[rowIndex][column];
      const { top: r, left: c, bottom, right: last } = cell.bounds;
      if (cell.querySelector('textarea')) return;
      const input = document.createElement('textarea');
      input.enterKeyHint = 'next';
      input.setAttribute('aria-label', (r ? r + '행 ' : '머리글 ') + (c + 1) + '열');
      input.rows = 1;
      input.value = cellInput(rows[r][c] ?? '');
      input.spellcheck = false;
      input.sourcePosition = (offset = input.selectionStart) => {
        const doc = view.state.doc;
        const line = doc.line(doc.lineAt(start()).number + r + (r ? 1 : 0));
        const cell = cellPositions(line.text)[c];
        if (!cell) return line.to;
        const before = encodeCell(input.value.slice(0, offset)).trimStart();
        return line.from + cell.from + Math.min(before.length, cell.text.length);
      };
      const cellWidth = cell.offsetWidth;
      lockColumns();
      cell.style.minWidth = cellWidth + 'px';
      cell.replaceChildren(input);
      let first = true;
      function syncCell(separate) {
        const row = rows[r];
        while (row.length <= c) row.push('');
        row[c] = encodeCell(input.value).replace(/^[ \t]+|[ \t]+$/g, '');
        commit(normalized ? tableRow(row, width) : tableText(data), separate, r);
        first = false;
        updateCompletion(view, input, syncCell);
        view.requestMeasure();
      };
      input.oninput = () => syncCell(first ? 'before' : undefined);
      input.onselectionchange = () => updateCompletion(view, input, syncCell);
      input.onblur = event => {
        unlockColumns(event);
        cell.style.removeProperty('min-width');
        renderCell(cell, rows[r][c] ?? '');
        view.requestMeasure();
      };
      let composition;
      function completePair(key, from, to, selected) {
        const close = japanesePairs[key];
        const next = input.value[to];
        if (!close) {
          if (selected || next !== key || !japaneseClosers.includes(key)) return false;
          // Skip an existing matching closer without adding a second one.
          if (from !== to) {
            input.setRangeText('', from, to, 'start');
            syncCell('after');
          }
          input.setSelectionRange(from + 1, from + 1);
          return true;
        }
        if (!selected && next && !/\s/.test(next) && !pairBefore.includes(next)) return false;
        input.setRangeText(key + selected + close, from, to, 'end');
        input.setSelectionRange(from + 1, from + 1 + selected.length);
        syncCell('after');
        return true;
      }
      input.addEventListener('compositionstart', () => {
        const from = input.selectionStart, to = input.selectionEnd;
        composition = { from, selected: input.value.slice(from, to), length: input.value.length - (to - from) };
      });
      input.addEventListener('compositionend', ({ data }) => {
        const before = composition;
        composition = null;
        if (!before || data?.length !== 1 || !(japanesePairs[data] || japaneseClosers.includes(data))) return;
        setTimeout(() => {
          const { from, selected, length } = before;
          if (!composition && input === document.activeElement && input.value.length === length + 1 &&
              input.value[from] === data && input.selectionStart === from + 1 && input.selectionEnd === from + 1) {
            completePair(data, from, from + 1, selected);
          }
        }, 0);
      });
      // Some on-screen keyboards emit only a beforeinput event for Enter.
      input.onbeforeinput = event => {
        if (event.inputType === 'insertText' && event.cancelable && !event.isComposing &&
            !composition && event.data?.length === 1) {
          const a = input.selectionStart, b = input.selectionEnd;
          if (a === b) {
            if ((japanesePairs[event.data] || japaneseClosers.includes(event.data)) &&
                completePair(event.data, a, b, '')) event.preventDefault();
            return;
          }
          const text = wrap(input.value.slice(a, b), event.data, document.getElementById('smart-typography').checked);
          if (text) {
            event.preventDefault();
            input.setRangeText(text, a, b, 'end');
            input.setSelectionRange(a + 1, b + 1);
            syncCell('full');
            return;
          }
        }
        if (event.inputType === 'insertLineBreak' && event.cancelable && !event.isComposing && !softBreak) {
          event.preventDefault();
          add(bottom + 1, c);
        }
      };
      let softBreak = false;
      input.onkeyup = () => { softBreak = false; };
      input.onpaste = event => {
        const url = pastedCellLink(event.clipboardData, input);
        const raw = event.clipboardData?.getData('text/plain') ?? '';
        const cleaned = cleanPastedUrl(raw);
        if (!url && (raw === cleaned || input.selectionStart !== input.selectionEnd || event.clipboardData.files?.length)) return;
        event.preventDefault();
        event.stopPropagation();
        if (url) formatCell(input, 'link', url);
        else input.setRangeText(cleaned, input.selectionStart, input.selectionEnd, 'end');
        syncCell('full');
      };
      input.formatSelection = name => {
        if (name === 'footnote') {
          insertFootnote(view, ref => {
            const pos = input.selectionEnd;
            const row = rows[r];
            while (row.length <= c) row.push('');
            row[c] = encodeCell(input.value.slice(0, pos) + ref + input.value.slice(pos)).trim();
            const from = start();
            return { from, to: from + root.tableSource.length, insert: tableText(data) };
          });
        } else if (formatCell(input, name)) syncCell('full');
      };
      input.onkeydown = event => {
        softBreak = event.shiftKey;
        if (event.isComposing || event.keyCode === 229) return;
        const caret = input.selectionStart;
        if (event.key === 'Backspace' && !event.altKey && !event.ctrlKey && !event.metaKey &&
            caret === input.selectionEnd && caret < input.value.length &&
            japanesePairs[input.value[caret - 1]] === input.value[caret]) {
          event.preventDefault();
          event.stopPropagation();
          input.setRangeText('', caret - 1, caret + 1, 'end');
          syncCell('full');
          return;
        }
        if (completionKey(event)) {
          event.stopPropagation();
          return;
        }
        const name = formatShortcut(event);
        if (name) {
          event.preventDefault();
          event.stopPropagation();
          if (event.repeat) return;
          input.formatSelection(name);
          return;
        }
        const key = event.key;
        if ((event.ctrlKey || event.metaKey) && /^(z|y)$/i.test(key)) {
          event.preventDefault();
          const from = start();
          (event.shiftKey || key.toLowerCase() === 'y' ? redo : undo)(view);
          focusCell(view, from, r, c);
          return;
        }
        if ((key === 'ArrowLeft' || key === 'ArrowRight') &&
            !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
          const right = key === 'ArrowRight';
          const { selectionStart: a, selectionEnd: b, value } = input;
          const atEdge = a === b && a === (right ? value.length : 0);
          const next = right ? last + 1 : c - 1;
          if ((atEdge || (a === 0 && b === value.length)) && next >= 0 && next < width) {
            event.preventDefault();
            edit(r, next, right ? 'start' : 'end');
          }
          return;
        }
        if (key === 'Enter' && event.shiftKey) return;
        if (key === 'Enter') {
          event.preventDefault();
          add(bottom + 1, c);
        } else if (key === 'Tab') {
          event.preventDefault();
          const step = event.shiftKey ? -1 : 1;
          let next = r * width + c + step;
          while (next >= 0 && next < rows.length * width) {
            const at = grid[Math.floor(next / width)][next % width].bounds;
            if (at.top * width + at.left === next) break;
            next += step;
          }
          if (next < 0) leave(view, start(), -1);
          else if (next >= rows.length * width) add(rows.length, 0);
          else edit(Math.floor(next / width), next % width);
        } else if (key === 'Escape') {
          event.preventDefault();
          leave(view, start() + root.tableSource.length, 1);
        } else if ((key === 'ArrowDown' || key === 'ArrowUp') && !event.shiftKey && !input.value.includes('\n')) {
          event.preventDefault();
          const next = key === 'ArrowDown' ? bottom + 1 : r - 1;
          if (next < 0) leave(view, start(), -1);
          else if (next >= rows.length) leave(view, start() + root.tableSource.length, 1);
          else edit(next, c);
        }
      };
      input.focus({ preventScroll: true });
      const pos = typeof caret === 'number' ? caret : caret === 'start' ? 0 : input.value.length;
      input.setSelectionRange(pos, pos);
      cell.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      view.requestMeasure();
    }

    let drag, range;
    function clearRange() {
      if (!range) return;
      if (menu.matches(':popover-open')) menu.hidePopover();
      paint(range, false);
      range = undefined;
    }

    // Only touch cells entering or leaving the selection. The two rectangles
    // may overlap, shrink or reverse when dragging past the initial cell.
    function paint({ top, bottom, left, right }, selected, except) {
      for (let r = top; r <= bottom; r++) {
        const overlap = except && r >= except.top && r <= except.bottom;
        for (let c = left; c <= right; c++) {
          if (overlap && c >= except.left && c <= except.right) {
            c = except.right;
            continue;
          }
          grid[r][c].classList.toggle('live-range', selected);
        }
      }
    }

    function showRange(first, last) {
      if (range?.first === first && range.last === last) return;
      const bounds = expandRange({
        top: Math.min(first.bounds.top, last.bounds.top),
        bottom: Math.max(first.bounds.bottom, last.bounds.bottom),
        left: Math.min(first.bounds.left, last.bounds.left),
        right: Math.max(first.bounds.right, last.bounds.right),
      }, spans);
      if (!range) scroll.focus({ preventScroll: true });
      else paint(range, false, bounds);
      paint(bounds, true, range);
      range = { first, last, ...bounds };
    }

    function replaceRange(insert, r, c) {
      if (!insert) return;
      const from = start();
      clearRange();
      commit(insert, 'full');
      focusCell(view, from, r, c);
    }

    root.oncopy = root.oncut = event => {
      if (!range || !event.clipboardData) return;
      writeCells(event.clipboardData, copyCells(data, range));
      event.preventDefault();
      event.stopPropagation();
      if (event.type === 'cut') replaceRange(clearCells(data, range), range.top, range.left);
    };
    root.onpaste = event => {
      if (!event.clipboardData) return;
      const cell = event.target.closest('td, th');
      if (!range && !cell) return;
      const cells = readCells(event.clipboardData, !!range);
      if (!cells) return;
      event.preventDefault();
      event.stopPropagation();
      const r = range?.top ?? cell.bounds.top;
      const c = range?.left ?? cell.bounds.left;
      const insert = pasteCells(data, r, c, cells);
      if (!insert) return window.alert('붙여넣을 범위가 너무 큽니다. 표를 나누어 붙여넣어 주세요.');
      replaceRange(insert, r, c);
    };

    // Native popovers dismiss on outside click or Escape without document listeners.
    const menu = button('', '셀 병합');
    menu.className = 'live-merge';
    menu.popover = 'auto';
    root.append(menu);
    table.oncontextmenu = event => {
      const cell = event.target.closest('td, th');
      if (!cell) return;
      const split = cell.rowSpan > 1 || cell.colSpan > 1;
      const selected = cell.classList.contains('live-range');
      const bounds = selected ? range : cell.bounds;
      const single = bounds.top === bounds.bottom && bounds.left === bounds.right;
      if (single || (!selected && !split)) return;
      event.preventDefault();
      const unmerge = split && ['top', 'left', 'bottom', 'right'].every(k => cell.bounds[k] === bounds[k]);
      const blocked = bounds.top === 0 && bounds.bottom > 0;
      if (!selected) showRange(cell, cell);
      menu.textContent = blocked ? '머리글과 본문은 따로 병합하세요' : unmerge ? '병합 해제' : '셀 병합';
      menu.title = menu.textContent;
      menu.setAttribute('aria-label', menu.textContent);
      menu.disabled = blocked;
      menu.onclick = () => {
        menu.hidePopover();
        replaceRange(mergeCells(data, bounds, unmerge), bounds.top, bounds.left);
      };
      menu.showPopover();
      menu.style.left = Math.max(0, Math.min(event.clientX, innerWidth - menu.offsetWidth - 6)) + 'px';
      menu.style.top = Math.max(0, Math.min(event.clientY, innerHeight - menu.offsetHeight - 6)) + 'px';
      if (!blocked) menu.focus({ preventScroll: true });
    };

    // Capture on the starting cell so releasing outside the table still
    // finishes the gesture. Keep native touch scrolling and text selection.
    table.ondragstart = event => event.preventDefault();
    table.onpointerdown = event => {
      if (event.button !== 0 || !event.isPrimary) return;
      const cell = event.target.closest('td, th');
      if (!cell) return;
      if (event.shiftKey && event.target.tagName !== 'TEXTAREA') {
        const anchor = range?.first ?? table.querySelector('textarea')?.parentElement;
        showRange(anchor ?? cell, cell);
        return;
      }
      clearRange();
      if (event.pointerType === 'touch') return;
      drag = { cell, id: event.pointerId, x: event.clientX, y: event.clientY, editing: event.target.tagName === 'TEXTAREA' };
      (drag.editing ? event.target : cell).setPointerCapture(event.pointerId);
    };
    table.onpointermove = event => {
      if (drag?.id !== event.pointerId || !(event.buttons & 1)) return;
      const { clientX: x, clientY: y } = event;
      if (!range && Math.hypot(x - drag.x, y - drag.y) < 5) return;
      const cell = document.elementFromPoint(x, y)?.closest('td, th');
      if (!cell || !table.contains(cell) || (!range && drag.editing && cell === drag.cell)) return;
      if (drag.editing && !range) drag.cell.setPointerCapture(event.pointerId);
      showRange(drag.cell, cell);
    };
    table.onpointerup = table.onpointercancel = () => { drag = undefined; };
    root.addEventListener('focusout', event => {
      if (!root.contains(event.relatedTarget)) clearRange();
    });
    root.onkeydown = event => {
      if (!range || event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        clearRange();
        view.focus();
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) replaceRange(deleteTableRange(data, range), range.top, range.left);
      }
    };

    root.onmousedown = event => {
      if (event.target.closest('td, th') && event.target.tagName !== 'TEXTAREA') event.preventDefault();
    };
    table.onclick = event => {
      const cell = event.target.closest('td, th');
      if (cell && !range) edit(cell.bounds.top, cell.bounds.left);
    };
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

export function activeCellPosition(view) {
  const input = view.dom.ownerDocument.activeElement;
  return view.dom.contains(input) ? input?.sourcePosition?.() : undefined;
}

export function resumeTable(view) {
  const { doc, selection } = view.state;
  const pos = selection.main.head;
  const it = view.state.field(tableField, false)?.iter(pos);
  if (!selection.main.empty || !it?.value || it.from > pos || it.to < pos) return;
  const line = doc.lineAt(pos);
  const row = line.number - doc.lineAt(it.from).number;
  const cells = cellPositions(line.text);
  const column = Math.max(0, cells.findLastIndex(cell => line.from + cell.from <= pos));
  const cell = cells[column];
  const caret = cell ? cellInput(cell.text.slice(0, Math.max(0, pos - line.from - cell.from))).length : 0;
  focusCell(view, it.from, Math.max(0, row - 1), column, caret);
}

function focusCell(view, from, r, c, caret) {
  const root = [...view.dom.querySelectorAll('.live-table')].find(el => view.posAtDOM(el) === from);
  if (root) root.editCell(r, c, caret);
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

export function insertTable(view, command) {
  const { doc, selection } = view.state;
  let pos = command?.from ?? selection.main.to;
  const current = view.state.field(tableField, false)?.iter(pos);
  if (!command && current?.value && current.from <= pos) pos = current.to;
  const before = doc.sliceString(Math.max(0, pos - 2), pos);
  const end = command?.to ?? pos;
  const after = doc.sliceString(end, end + 2);
  const prefix = before ? '\n'.repeat(2 - before.match(/\n*$/)[0].length) : '';
  const suffix = '\n'.repeat(2 - after.match(/^\n*/)[0].length);
  const from = pos + prefix.length;
  const insert = prefix + '| 제목 1 | 제목 2 |\n| --- | --- |\n' + emptyRow(2) + suffix;
  view.dispatch({ changes: { from: pos, to: end, insert }, selection: { anchor: view.state.field(tableField, false) ? pos + insert.length : from + 2 },
    annotations: isolateHistory.of('full'), scrollIntoView: true });
  focusCell(view, from, 0, 0);
}
