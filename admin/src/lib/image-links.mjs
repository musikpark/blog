import { coverName } from '../../../src/lib/post-thumbnail.mjs';
import { applyChanges, parseBody } from './post-lint.mjs';
import { imageAlt } from '../image-options.mjs';
import { DraftError } from './library.mjs';

const unsafe = () => new DraftError('자동으로 변경하기 어려운 이미지 경로가 있습니다. 본문을 확인하세요.', 422);

function decoded(value) {
  try { return decodeURIComponent(value); } catch { return value; }
}

// Markdown escapes punctuation in source, but the parser returns the decoded URL.
// Verify its exact span before replacing it so titles and delimiters stay intact.
function destinationLength(raw, offset, url) {
  let end = offset;
  for (let i = 0; i < url.length; i++) {
    if (raw[end] === '\\' && /[!-/:-@[-\x60{-~]/.test(url[i])) end++;
    if (raw[end++] !== url[i]) throw unsafe();
  }
  return end - offset;
}

export function imageMatch(value, { scope, from }) {
  if (typeof value !== 'string') return false;
  if (scope === 'uploads') return value === 'uploads/' + from;
  return coverName(value) === from;
}

// Only change the literal source and its own generated alt. Preserve all surrounding
// whitespace, options, comments, fences and examples, including nested MDX blocks.
export function changeImageLinks(input, path, action) {
  const { from, to = from, scope } = action;
  const bom = input.startsWith('\uFEFF') ? '\uFEFF' : '';
  const body = input.slice(bom.length);
  const edits = [];
  let count = 0;
  if (!body.includes(from) && !/(?:\\[ux]|%[a-f\d]{2}|&(?:#\w+|\w+);)/i.test(body) &&
      !(body.includes('\\') && body.replace(/\\([!-/:-@[-\x60{-~])/g, '$1').includes(from))) {
    return { body: input, count };
  }
  const edit = (start, end, insert) => edits.push({ from: start, to: end, insert });
  const suffix = (scope === 'assets' ? 'imgs/' : 'uploads/') + from;
  const unsupported = value => !/^(?:https?:)?\/\//i.test(value) &&
    value.split(/[?#]/, 1)[0].endsWith(suffix);
  function literal(node) {
    if (node?.type !== 'Literal' || typeof node.value !== 'string') return;
    const [start, end] = node.range;
    return { value: node.value, set: text => edit(start, end, JSON.stringify(text)) };
  }
  function attribute(attr) {
    if (!attr) return;
    if (typeof attr.value !== 'string') return literal(attr.value?.data?.estree?.body[0]?.expression);
    return { value: attr.value, set: text => {
      const { start, end } = attr.position;
      const value = JSON.stringify(text);
      edit(start.offset, end.offset, attr.name + '=' + (/[&{}]/.test(text) ? '{' + value + '}' : value));
    } };
  }
  function pair(src, alt) {
    if (!src) throw unsafe();
    if (!imageMatch(src.value, action)) {
      if (unsupported(decoded(src.value))) throw unsafe();
      return;
    }
    count++;
    if (from === to) return;
    src.set(src.value.slice(0, -from.length) + to);
    if (alt?.value === imageAlt(from)) alt.set(imageAlt(to));
    else if (alt?.value === from) alt.set(to);
  }
  function visit(node) {
    if (node.type === 'inlineCode' || node.type === 'code') return;
    const { start, end } = node.position;
    const raw = () => body.slice(start.offset, end.offset);
    if (node.name === 'Img' || node.name === 'ImgCollage') {
      if (node.attributes.some(a => !a.name) || new Set(node.attributes.map(a => a.name)).size !== node.attributes.length) throw unsafe();
      const attr = key => node.attributes.find(a => a.name === key);
      if (node.name === 'Img') pair(attribute(attr('src')), attribute(attr('alt')));
      else {
        const array = attr('images')?.value?.data?.estree?.body[0]?.expression;
        if (array?.type !== 'ArrayExpression') throw unsafe();
        for (const item of array.elements) {
          if (item?.type !== 'ObjectExpression' || item.properties.some(p => p.type !== 'Property' || p.computed)) throw unsafe();
          const keys = item.properties.map(p => p.key.name ?? p.key.value);
          if (new Set(keys).size !== keys.length) throw unsafe();
          const field = key => literal(item.properties.find(p => (p.key.name ?? p.key.value) === key)?.value);
          pair(field('src'), field('alt'));
        }
      }
    } else if (['image', 'definition', 'link'].includes(node.type)) {
      const url = decoded(node.url);
      if (!/^(?:https?:)?\/\//i.test(url) && imageMatch(url, action)) {
        const mark = node.type === 'definition' ? /^\[[^\n]*?\]:\s*<?/ : /^.*?\]\(\s*<?/s;
        const prefix = mark.exec(raw())?.[0];
        if (!prefix) throw unsafe();
        const offset = start.offset + prefix.length;
        count++;
        if (from !== to) {
          const changed = url.slice(0, -from.length) + to;
          edit(offset, offset + destinationLength(raw(), prefix.length, node.url), changed.split('/').map(s => encodeURIComponent(s)
            .replaceAll('(', '%28').replaceAll(')', '%29')).join('/'));
          if (node.type === 'image' && node.alt === imageAlt(from) && prefix.startsWith('![' + node.alt + ']')) {
            edit(start.offset + 2, start.offset + 2 + node.alt.length, imageAlt(to).replace(/[\[\]\\]/g, '\\$&'));
          }
        }
      } else if (unsupported(url)) throw unsafe();
    } else if ((node.attributes || ['html','mdxjsEsm','mdxFlowExpression','mdxTextExpression'].includes(node.type))) {
      const tag = node.attributes ? raw().split('>')[0] : raw();
      if (decoded(tag).includes(scope === 'assets' ? from : suffix)) throw unsafe();
    }
    node.children?.forEach(visit);
  }
  visit(parseBody(body, path));
  const next = bom + applyChanges(body, edits.sort((a,b) => a.from - b.from));
  // Reparse changed text to reject malformed escaping before staging any files.
  if (count && from !== to && changeImageLinks(next, path, { scope, from: to }).count !== count) throw unsafe();
  return { body: next, count };
}
