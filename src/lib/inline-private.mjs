import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkMdx from 'remark-mdx';

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMdx);
const open = '<private>';
const close = '</private>';

function invalid(line) {
  throw new Error('비공개 구간을 확인하세요. (' + line + '행) <private>와 </private>를 짝지어 쓰고 여러 문단은 태그를 별도 줄에 두세요.');
}

// Resolve the original source offsets before any Markdown transforms can
// collect headings, definitions, links or images. Leave code examples intact.
export function privateSections(body, tree) {
  if (!/<\/?private\b/i.test(body)) return [];
  const bom = Number(body.startsWith('\uFEFF'));
  if (!tree) {
    try { tree = parser.parse(body); }
    catch (error) { invalid(error.line ?? 1); }
  }
  const sections = [], literals = [], tags = new Set();
  function visit(node) {
    const pos = node.position;
    if (node.type === 'code' || node.type === 'inlineCode') {
      const start = pos.start.offset + bom, end = pos.end.offset + bom;
      // Markdown accepts an unfinished fence through EOF. A private marker
      // there might be an actual note accidentally swallowed by the example.
      if (node.type === 'code' && /<\/?private\b/i.test(body.slice(start, end))) {
        const last = body.slice(Math.max(start, end - pos.end.column + 1), end);
        const contentLines = node.value.split(/\r\n?|\n/).length;
        if (pos.end.line - pos.start.line !== contentLines + 1 || !/(?:\x60{3,}|~{3,})[ \t]*$/.test(last)) {
          throw new Error('비공개 태그가 닫히지 않은 코드 블록 안에 있습니다. (' + pos.start.line + '행) 코드 블록을 먼저 닫으세요.');
        }
      }
      literals.push([start, end]);
      return;
    }
    if (node.name === 'private' && (node.type === 'mdxJsxTextElement' || node.type === 'mdxJsxFlowElement')) {
      const start = pos.start.offset + bom, end = pos.end.offset + bom;
      if (!body.startsWith(open, start) || !body.startsWith(close, end - close.length)) invalid(pos.start.line);
      tags.add(start);
      tags.add(end - close.length);
      sections.push({ start, end });
    }
    node.children?.forEach(visit);
  }
  visit(tree);
  // Never silently publish a mistyped marker or one embedded in an attribute.
  let i = 0;
  for (const { index } of body.matchAll(/<\/?private\b/gi)) {
    if (tags.has(index)) continue;
    while (i < literals.length && literals[i][1] <= index) i++;
    if (!literals[i] || literals[i][0] > index) invalid(body.slice(0, index).split('\n').length);
  }
  return sections;
}

export function editionBody(body, personal, sections = privateSections(body)) {
  if (!sections.length) return body;
  const cuts = [];
  for (const { start, end } of sections) {
    if (personal) cuts.push([start, start + open.length], [end - close.length, end]);
    else cuts.push([start, end]);
  }
  let result = '', offset = 0;
  for (const [start, end] of cuts.sort((a, b) => a[0] - b[0])) {
    if (start < offset) continue; // Already removed by a surrounding private block.
    result += body.slice(offset, start);
    offset = end;
  }
  return result + body.slice(offset);
}
