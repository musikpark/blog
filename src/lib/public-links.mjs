import { parseFragment } from 'parse5';

const main = new URL('https://musik.gallery');
const publicHosts = new Set(['musik.gallery', 'www.musik.gallery']);

// Use the same allowlist as getStaticPaths, including inherited privacy.
// Unknown post/gallery destinations are also hidden (drafts, old slugs).
export function publicLinkPolicy({ posts, galleriesById, minorsById }) {
  const collections = { posts: new Set(posts.map(post => post.id)), g: galleriesById, m: minorsById };
  return (href, base = main) => {
    if (!href || href.startsWith('#')) return true;
    let url;
    try { url = new URL(href, base); } catch { return false; }
    if (!['http:', 'https:'].includes(url.protocol)) return true;
    const host = url.hostname.replace(/\.$/, '');
    if (host === 'my.musik.gallery' || host === 'admin.musik.gallery') return false;
    if (!publicHosts.has(host)) return true;
    let path;
    try { path = decodeURIComponent(url.pathname); } catch { return false; }
    const [, kind, slug] = path.replace(/\\/g, '/').split(/\/+/);
    if (Object.hasOwn(collections, kind) && slug && !collections[kind].has(slug)) return false;
    if (kind === 'posts') {
      for (const [key, id] of url.searchParams) {
        if ((key === 'g' || key === 'm') && id && !collections[key].has(id)) return false;
      }
    }
    return true;
  };
}

// Patch only affected source ranges. Serializing all HTML would modify MDX,
// syntax highlighting, templates and scripts embedded by components.
export function filterArticle(html, headings, visible, slug) {
  if (!visible || !/<a\s/i.test(html)) return { html, headings, originals: undefined };
  const base = new URL('/posts/' + encodeURIComponent(slug) + '/', main);
  const changes = [];
  const hiddenHeadings = new Map();
  const localLinks = [];
  const originals = new Set();
  const attr = (node, key) => node.attrs?.find(a => a.name === key)?.value;
  function visit(node, heading) {
    if (/^h[1-6]$/.test(node.tagName)) heading = node;
    const original = attr(node, 'data-original');
    if (original) originals.add(original);
    const href = node.tagName === 'a' && attr(node, 'href');
    if (href && !visible(href, base)) {
      const loc = node.sourceCodeLocation;
      if (!loc?.endTag) throw new Error('공개 글에서 내부 링크의 끝을 찾을 수 없습니다. ' + slug);
      changes.push([loc.startOffset, loc.endOffset, '비공개']);
      const id = heading && attr(heading, 'id');
      if (id && !hiddenHeadings.has(id)) {
        let safe = 'section-' + (hiddenHeadings.size + 1);
        while (headings.some(h => h.slug === safe)) safe += '-';
        hiddenHeadings.set(id, safe);
        const range = heading.sourceCodeLocation.attrs.id;
        changes.push([range.startOffset, range.endOffset, 'id="' + safe + '"']);
      }
      return;
    }
    if (href && href.includes('#')) localLinks.push([node, href]);
    for (const child of node.content?.childNodes ?? node.childNodes ?? []) visit(child, heading);
  }
  visit(parseFragment(html, { sourceCodeLocationInfo: true }));
  if (!changes.length) return { html, headings, originals: undefined };
  // A heading can be referenced before its definition. Keep same-page jumps
  // working without copying the old heading slug or alias into public markup.
  if (hiddenHeadings.size) {
    for (const [node, href] of localLinks) {
      const url = new URL(href, base);
      if (!publicHosts.has(url.hostname) || url.pathname !== base.pathname) continue;
      let id;
      try { id = decodeURIComponent(url.hash.slice(1)); } catch { continue; }
      const safe = hiddenHeadings.get(id);
      if (safe) {
        const loc = node.sourceCodeLocation;
        changes.push([loc.startOffset, loc.endOffset, '<a href="#' + safe + '">비공개</a>']);
      }
    }
  }
  let start = 0;
  const parts = [];
  for (const [from, to, text] of changes.sort((a, b) => a[0] - b[0])) {
    if (from < start) throw new Error('공개 글에서 내부 링크가 겹칩니다. ' + slug);
    parts.push(html.slice(start, from), text);
    start = to;
  }
  parts.push(html.slice(start));
  return {
    html: parts.join(''), originals,
    headings: headings.map(h => hiddenHeadings.has(h.slug)
      ? { ...h, slug: hiddenHeadings.get(h.slug), text: '비공개' } : h),
  };
}
