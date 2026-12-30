import { parseFragment } from 'parse5';
import { parseBody } from './post-lint.mjs';

const protectedTag = /^(?:code|pre|kbd|script|style)$/i;
export const routes = { post: 'posts', gallery: 'g', 'minor-gallery': 'm' };

// Match a whole path segment or gallery parameter on this site. Leave query
// ordering, escaping, anchors and the visible label exactly as authored.
export function renameUrl(url, { kind, from, to }) {
  const parts = /^((?:https?:)?\/\/(?:(?:www|my)\.)?musik\.gallery(?=\/|[?#]|$))?([^?#]*)(\?[^#]*)?(#.*)?$/i.exec(url);
  if (!parts) return url;
  const [, origin = '', path, query = '', hash = ''] = parts;
  if (!origin && /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(path)) return url;
  const section = routes[kind];
  const prefix = '(?:/|(?:\\.\\./){2,})' + section + '/';
  const pattern = new RegExp('^(' + prefix + (kind === 'post' ? '|\\.\\./' : '') + ')' + from + '(?=/|$)');
  const nextPath = path.replace(pattern, (_, start) => start + to);
  const nextQuery = kind === 'post' ? query : query.replace(
    new RegExp('(^\\?|&(?:amp;)?)' + section + '=' + from + '(?=&|$)', 'g'), '$1' + section + '=' + to);
  return origin + nextPath + nextQuery + hash;
}

export function renameLinks(body, path, input) {
  const { kind, from, to } = input;
  const edits = [];
  if (!body.includes(from) || !(body.includes('/' + routes[kind] + '/' + from) ||
    (kind === 'post' ? body.includes('[[') || body.includes('../' + from) : body.includes(routes[kind] + '=' + from)))) {
    return { body, links: 0 };
  }
  function urlAt(raw, start) {
    const next = renameUrl(raw, input);
    if (next !== raw) edits.push({ start, end: start + raw.length, next });
  }
  // Markdown can split inline HTML into separate opening and closing nodes.
  // Block HTML stays in a single node. Parse only fragments with possible anchors.
  const protectedTags = [];
  function html(text, offset) {
    const tag = /^<(\/?)(code|pre|kbd|script|style)\b[^>]*>$/i.exec(text);
    if (tag) {
      const name = tag[2].toLowerCase();
      if (!tag[1]) protectedTags.push(name);
      else if (protectedTags.at(-1) === name) protectedTags.pop();
      return;
    }
    if (protectedTags.length || !/<a\s/i.test(text)) return;
    function walk(element) {
      if (protectedTag.test(element.tagName)) return;
      const href = element.tagName === 'a' && element.sourceCodeLocation?.attrs?.href;
      if (href) {
        const attr = text.slice(href.startOffset, href.endOffset);
        const prefix = /^href\s*=\s*["']?/i.exec(attr)?.[0];
        if (prefix) urlAt(attr.slice(prefix.length).replace(/["']$/, ''), offset + href.startOffset + prefix.length);
      }
      element.childNodes?.forEach(walk);
    }
    walk(parseFragment(text, { sourceCodeLocationInfo: true }));
  }
  function visit(node) {
    if (protectedTag.test(node.name)) return;
    const raw = () => body.slice(node.position.start.offset, node.position.end.offset);
    if (node.type === 'html') return html(raw(), node.position.start.offset);
    if (protectedTags.length) return;
    if (node.type === 'wikiLink' && kind === 'post') {
      const match = /^\[\[\s*([^#|\\\]\s]+)\s*(?=#|\\?\||\]\])/.exec(raw());
      if (match?.[1] === from) {
        const start = node.position.start.offset + match[0].indexOf(from);
        edits.push({ start, end: start + from.length, next: to });
      }
    } else if (node.type === 'link' || node.type === 'definition') {
      // The destination follows the label. Do not replace identical text inside it.
      const offset = node.children?.at(-1)?.position.end.offset ??
        node.position.start.offset + Number(node.type === 'link' && raw().startsWith('[]'));
      const suffix = body.slice(offset, node.position.end.offset);
      const match = node.type === 'definition' ? /^\[(?:\\.|[^\]])*\]:\s*<?/u.exec(suffix)
        : /^\]\(\s*<?/.exec(suffix);
      if (match) {
        const destination = suffix.slice(match[0].length).match(/^[^\s>]+/)?.[0] ?? '';
        urlAt(destination.replace(/\)$/, ''), offset + match[0].length);
      } else if (raw() === node.url || raw() === '<' + node.url + '>') {
        urlAt(node.url, node.position.start.offset + Number(raw().startsWith('<')));
      }
    } else if (node.attributes && node.name === 'a') {
      for (const attr of node.attributes) {
        if (attr.name !== 'href') continue;
        if (typeof attr.value !== 'string') {
          const literal = attr.value?.data?.estree?.body[0]?.expression;
          if (literal?.type === 'Literal' && typeof literal.value === 'string') {
            urlAt(body.slice(literal.start + 1, literal.end - 1), literal.start + 1);
          }
          continue;
        }
        const { start, end } = attr.position;
        const text = body.slice(start.offset, end.offset);
        const match = /^href\s*=\s*(["'])(.*?)\1$/s.exec(text);
        if (match) urlAt(match[2], end.offset - 1 - match[2].length);
      }
    }
    node.children?.forEach(visit);
  }
  const bom = body.startsWith('\uFEFF') ? '\uFEFF' : '';
  body = body.slice(bom.length);
  visit(parseBody(body, path));
  let result = bom, cursor = 0;
  for (const { start, end, next } of edits.sort((a,b) => a.start - b.start)) {
    result += body.slice(cursor, start) + next;
    cursor = end;
  }
  return { body: result + body.slice(cursor), links: edits.length };
}
