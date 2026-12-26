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

export function lintBody(body, path) {
  if (!/^[ \t]|[ \t]$|  |\|/m.test(body) && !/^\uFEFF*\r?\n|\n\r?\n$/.test(body)) return body;
  // The parser strips a leading byte order mark before measuring source offsets.
  const bom = /^\uFEFF*/.exec(body)[0];
  body = body.slice(bom.length);
  const tree = parseBody(body, path);
  if (!tree.children.length) return bom;

  // Copy every span outside prose verbatim, including hard breaks and component props.
  const parts = [bom];
  let cursor = 0;
  function replace(start, end, value) {
    if (body.slice(start, end) === value) return;
    parts.push(body.slice(cursor, start), value);
    cursor = end;
  }

  function prose(node, topLevel) {
    const { start, end } = node.position;
    if (node.type === 'text') {
      const raw = body.slice(start.offset, end.offset);
      const text = raw.replace(/[ \t]+/g, (spaces, index) => {
        // A text node can end before emphasis, a link, or another inline element.
        const from = start.offset + index;
        const after = body[from + spaces.length];
        if (after === '\n' || after === '\r') return body[from - 1] === '\\' ? spaces : '';
        if (!topLevel && body[from - 1] === '>') return spaces;
        if (from === 0 || body[from - 1] === '\n') return topLevel ? '' : spaces;
        return spaces.length > 1 && !spaces.includes('\t') ? ' ' : spaces;
      });
      replace(start.offset, end.offset, text);
    } else if (node.type === 'break' && topLevel) {
      let next = end.offset;
      while (body[next] === ' ' || body[next] === '\t') next++;
      replace(end.offset, next, '');
    } else if (['paragraph', 'strong', 'emphasis', 'delete'].includes(node.type)) {
      for (const child of node.children) prose(child, topLevel);
    }
  }

  function visit(node, topLevel) {
    if (node.type === 'table' && topLevel) {
      const { start, end } = node.position;
      const raw = body.slice(start.offset, end.offset);
      const data = readTable(raw);
      if (data && data.width === node.align.length && data.rows.length === node.children.length) {
        replace(start.offset, end.offset, tableText(data, raw.includes('\r\n') ? '\r\n' : '\n'));
      }
    } else if (node.type === 'paragraph') {
      // Raw HTML in .md can open a preformatted span across multiple siblings.
      if (node.children.some(child => child.type === 'html')) return;
      const { start, end } = node.position;
      const line = start.offset - start.column + 1;
      if (topLevel && /^[ \t]+$/.test(body.slice(line, start.offset))) replace(line, start.offset, '');
      prose(node, topLevel);
      const tail = node.children.at(-1)?.position.end.offset ?? end.offset;
      if (/^[ \t]+$/.test(body.slice(tail, end.offset))) replace(tail, end.offset, '');
    } else if (['list', 'listItem', 'blockquote', 'footnoteDefinition'].includes(node.type)) {
      blocks(node.children, false);
    }
  }

  // Only touch gaps between blocks. Blank lines inside fenced code, HTML,
  // MDX attributes and other literal content belong to their enclosing node.
  function blocks(children, topLevel) {
    let previous;
    for (const child of children) {
      const { offset, column } = child.position.start;
      const start = offset - column + 1;
      if (previous !== undefined && previous < start) {
        const gap = body.slice(previous, start);
        replace(previous, start, gap.replace(/(?<=\n)[ \t]+(?=\r?\n)/g, ''));
      }
      visit(child, topLevel);
      previous = child.position.end.offset;
    }
  }

  const first = tree.children[0].position.start;
  const last = tree.children.at(-1).position.end.offset;
  cursor = first.offset - first.column + 1;
  blocks(tree.children, true);
  // Keep a single existing line ending, without forcing one onto a file without it.
  const tail = body.slice(last);
  const newline = /\r?\n/.exec(tail);
  if (newline) replace(last + newline.index + newline[0].length, body.length, '');
  parts.push(body.slice(cursor));
  return parts.join('');
}
