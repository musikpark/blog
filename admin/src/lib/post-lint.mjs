import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkMdx from 'remark-mdx';
import { postMarkdown } from '../../../src/lib/post-markdown.mjs';
import { readTable, tableText } from '../table-markdown.mjs';
import { DraftError } from './library.mjs';

// Parse only. Do not run the render transforms or serialize the Markdown tree.
const markdown = unified().use(remarkParse).use(remarkGfm).use(postMarkdown.remarkPlugins);
const mdx = markdown().use(remarkMdx);

export function parseBody(body, path) {
  try {
    return (path.endsWith('.mdx') ? mdx : markdown).parse(body);
  } catch (error) {
    if (!error.reason) throw error;
    throw new DraftError(`본문 문법을 확인하세요. (${error.line}행 ${error.column}열)\n${error.reason}`, 422);
  }
}

// Offsets use UTF-16 in the original document, just like CodeMirror.
// Record individual whitespace changes so a manual save preserves selections and undo.
export function lintChanges(body, path) {
  const bom = /^\uFEFF*/.exec(body)[0].length;
  body = body.slice(bom);
  if (!/^[ \t]|[ \t]$|  |\||^(?:#{1,6}(?:\s|$)|`{3}|~{3}|<[A-Z]|[=-]+$)/m.test(body) && !/^\r?\n|\n\r?\n$/.test(body)) return [];
  const tree = parseBody(body, path);
  const edits = [];
  // Only remove a list's share of the indentation on a literal blank line.
  // A real block separator is cleaned in full by blocks() instead.
  const blankIndents = new Map();
  function replace(from, to, insert = '') {
    if (body.slice(from, to) !== insert) edits.push({ from: from + bom, to: to + bom, insert });
  }
  if (!tree.children.length) {
    replace(0, body.length);
    return edits;
  }

  // CommonMark assigns 1–4 spaces to a marker. Moving its content column also
  // moves the continuation prefix on subsequent lines, never the code within it.
  function listSpacing(item, nextItem) {
    const { start, end } = item.position;
    const from = start.offset;
    const marker = /^(?:[-+*]|\d{1,9}[.)])/.exec(body.slice(from, from + 10));
    if (!marker) return;
    const gap = from + marker[0].length;
    const spaces = /^ {1,4}(?=\S)/.exec(body.slice(gap, gap + 5));
    if (!spaces) return;
    const width = spaces[0].length;
    const content = gap + width;
    if (width === 1) return;
    const lineStart = from - start.column + 1;
    const column = content - lineStart;
    // An indented sibling (even a separate list or a quote) could become a child.
    if (nextItem && nextItem.position.start.column - 1 >= column - width + 1) return;
    // A tab's visual column depends on its starting position.
    if (body.slice(lineStart, from).includes('\t')) return;
    if (start.line === end.line) return replace(gap + 1, content);
    const shifts = [];
    for (let line = body.indexOf('\n', from) + 1; line && line < end.offset;
         line = body.indexOf('\n', line) + 1) {
      const prefix = body.slice(line, Math.min(line + column, end.offset));
      if (/^[ >]*\t/.test(prefix)) return;
      const blank = /^ *(?=\r?\n|$)/.exec(body.slice(line));
      if (blank) {
        const count = Math.min(column, blank[0].length) - (column - width + 1);
        if (count > 0) shifts.push({ line, count });
        continue;
      }
      if (prefix.length < column || !/^[ >]*$/.test(prefix)) continue;
      if (!prefix.endsWith(' '.repeat(width - 1))) return;
      shifts.push({ pos: line + column });
    }
    replace(gap + 1, content);
    for (const { pos, line, count } of shifts) {
      if (pos !== undefined) replace(pos - width + 1, pos);
      else blankIndents.set(line, (blankIndents.get(line) ?? 0) + count);
    }
  }

  const componentBreaks = new Set();

  function prose(node, topLevel, taskStart) {
    const { start, end } = node.position;
    if (node.type === 'text') {
      const raw = body.slice(start.offset, end.offset);
      for (const match of raw.matchAll(/[ \t]+/g)) {
        const from = start.offset + match.index;
        const to = from + match[0].length;
        if (from === taskStart && /\[[ xX]\][ \t]$/.test(body.slice(from - 4, from))) {
          replace(from, to);
        } else if (body[to] === '\n' || body[to] === '\r') {
          if (body[from - 1] !== '\\') replace(from, to);
        } else if (from === 0 || body[from - 1] === '\n') {
          if (topLevel && !componentBreaks.has(from)) replace(from, to);
        } else if (match[0].length > 1 && !match[0].includes('\t') &&
                   (topLevel || body[from - 1] !== '>')) {
          replace(from + 1, to);
        }
      }
    } else if (node.type === 'break') {
      const raw = body.slice(start.offset, end.offset);
      const extra = /^ {2,}(?=\r?\n)/.exec(raw);
      if (componentBreaks.has(end.offset)) {
        if (extra) replace(start.offset, start.offset + extra[0].length);
        return;
      }
      if (extra) replace(start.offset + 2, start.offset + extra[0].length);
      if (!topLevel) return;
      let next = end.offset;
      while (body[next] === ' ' || body[next] === '\t') next++;
      replace(end.offset, next);
    } else if (['paragraph', 'heading', 'strong', 'emphasis', 'delete'].includes(node.type)) {
      for (const child of node.children) prose(child, topLevel, taskStart);
    }
  }

  // MDX can parse <Fold>text</Fold> as inline JSX even on its own line.
  function standaloneComponent(node) {
    if (node?.type !== 'mdxJsxTextElement' || !/^[A-Z]/.test(node.name ?? '')) return false;
    const { start, end } = node.position;
    const line = start.offset - start.column + 1;
    // A backslash before a hard break would become literal at a paragraph end.
    if (body[line - (body[line - 2] === '\r' ? 3 : 2)] === '\\') return false;
    return /^[ \t]*$/.test(body.slice(line, start.offset)) &&
      /^[ \t]*(?:\r?\n|$)/.test(body.slice(end.offset));
  }

  function separateBlock(node, side) {
    return node.type === 'heading' || node.type === 'code' ||
      (node.type === 'mdxJsxFlowElement' && /^[A-Z]/.test(node.name ?? '')) ||
      (node.type === 'paragraph' && standaloneComponent(node.children.at(side)));
  }

  // Include indentation in the edit so a second save won't change it again.
  function separateLine(line) {
    if (componentBreaks.has(line)) return;
    componentBreaks.add(line);
    let to = line;
    while (body[to] === ' ' || body[to] === '\t') to++;
    replace(line, to, body[line - 2] === '\r' ? '\r\n' : '\n');
  }

  function standaloneComponents(paragraph) {
    for (const child of paragraph.children) {
      if (!standaloneComponent(child)) continue;
      const { start, end } = child.position;
      if (start.line > paragraph.position.start.line) separateLine(start.offset - start.column + 1);
      if (end.line < paragraph.position.end.line) separateLine(body.indexOf('\n', end.offset) + 1);
    }
  }

  function plainParagraph(node) {
    return node?.type === 'paragraph' && !node.children.some(child => child.type === 'html');
  }

  function visit(node, topLevel, next, task) {
    if (node.type === 'table' && topLevel) {
      const { start, end } = node.position;
      const raw = body.slice(start.offset, end.offset);
      const data = readTable(raw);
      if (data && data.width === node.align.length && data.rows.length === node.children.length) {
        replace(start.offset, end.offset, tableText(data, raw.includes('\r\n') ? '\r\n' : '\n'));
      }
    } else if (node.type === 'heading' && body[node.position.start.offset] === '#') {
      const { start, end } = node.position;
      const raw = body.slice(start.offset, end.offset);
      const head = /^(#{1,6})( +)(?=\S)/.exec(raw);
      if (!head || !node.children.length || node.children.some(child => child.type === 'html')) return;
      replace(start.offset + head[1].length + 1, start.offset + head[0].length);
      prose(node, false);
      const tail = node.children.at(-1).position.end.offset;
      const close = /^[ \t]+(#+)?[ \t]*$/.exec(body.slice(tail, end.offset));
      if (close) replace(tail, end.offset, close[1] ? ' ' + close[1] : '');
    } else if (plainParagraph(node)) {
      if (topLevel) standaloneComponents(node);
      const { start, end } = node.position;
      const line = start.offset - start.column + 1;
      if (topLevel && /^[ \t]+$/.test(body.slice(line, start.offset))) replace(line, start.offset, '');
      prose(node, topLevel, task ? start.offset : undefined);
      const tail = node.children.at(-1)?.position.end.offset ?? end.offset;
      if (/^[ \t]+$/.test(body.slice(tail, end.offset))) replace(tail, end.offset, '');
    } else if (node.type === 'mdxJsxFlowElement' && ['Fold', 'private'].includes(node.name)) {
      blocks(node.children, topLevel);
    } else if (node.type === 'list') {
      // A following top-level paragraph loses its leading spaces in this same pass.
      blocks(node.children, false, false, topLevel && plainParagraph(next) ? undefined : next);
    } else if (['listItem', 'blockquote', 'footnoteDefinition'].includes(node.type)) {
      if (node.type === 'listItem') listSpacing(node, next);
      blocks(node.children, false, node.checked != null);
    }
  }

  let doubleNewline;
  // Only touch gaps between blocks. Blank lines inside fenced code, HTML,
  // MDX attributes and other literal content belong to their enclosing node.
  function blocks(children, topLevel, task = false, following) {
    let previous;
    for (const [i, child] of children.entries()) {
      const { offset, column } = child.position.start;
      const start = offset - column + 1;
      const separate = topLevel && i > 0 && (separateBlock(children[i - 1], -1) || separateBlock(child, 0));
      if (separate && previous >= start && /^[ \t]*$/.test(body.slice(previous, offset))) {
        // Adjacent self-closing JSX blocks can share a line.
        doubleNewline ??= body.includes('\r\n') ? '\r\n\r\n' : '\n\n';
        replace(previous, offset, doubleNewline);
      } else if (previous !== undefined && previous < start) {
        const gap = body.slice(previous, start);
        // Only normalize block boundaries in the document or a top-level wrapper.
        // A blank line inside a list or quote can change how Markdown renders it.
        if (separate && /^[ \t]*(?:\r?\n[ \t]*)+$/.test(gap)) {
          const firstBreak = gap.indexOf('\n');
          replace(previous + firstBreak + 1, start, gap[firstBreak - 1] === '\r' ? '\r\n' : '\n');
        } else {
          for (const match of gap.matchAll(/(?<=\n)[ \t]+(?=\r?\n)/g)) {
            blankIndents.set(previous + match.index, match[0].length);
          }
        }
      }
      visit(child, topLevel, children[i + 1] ?? following, task && i === 0);
      previous = child.position.end.offset;
    }
  }

  const first = tree.children[0].position.start;
  const last = tree.children.at(-1).position.end.offset;
  replace(0, first.offset - first.column + 1);
  blocks(tree.children, true);
  for (const [line, count] of blankIndents) replace(line, line + count);
  // Keep a single existing line ending, without forcing one onto a file without it.
  const tail = body.slice(last);
  const newline = /\r?\n/.exec(tail);
  if (newline) replace(last + newline.index + newline[0].length, body.length, '');
  return edits.sort((a, b) => a.from - b.from);
}

export function applyChanges(body, edits) {
  if (!edits.length) return body;
  const parts = [];
  let cursor = 0;
  for (const { from, to, insert } of edits) {
    if (from < cursor) throw new Error('Overlapping Markdown edits');
    parts.push(body.slice(cursor, from), insert);
    cursor = to;
  }
  parts.push(body.slice(cursor));
  return parts.join('');
}

export function lintBody(body, path) {
  return applyChanges(body, lintChanges(body, path));
}
