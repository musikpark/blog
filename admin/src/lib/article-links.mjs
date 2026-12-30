import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'parse5';
import { releasesRoot } from '../../paths.mjs';
import { splitDocument } from './library.mjs';

// Read actual anchors from the published article, excluding navigation, TOCs and related posts.
export function articleLinks(html, slug) {
  const headings = [], links = new Set();
  const attr = (node, key) => node.attrs?.find(a => a.name === key)?.value;
  function label(node) {
    if (attr(node, 'class')?.split(' ').includes('visually-hidden')) return '';
    return node.value ?? (node.childNodes ?? []).map(label).join('');
  }
  function walk(node, inside) {
    if (node.tagName === 'dialog' || node.tagName === 'pre' || node.tagName === 'code') return;
    inside ||= attr(node, 'class')?.split(' ').includes('post-content');
    if (inside) {
      const id = attr(node, 'id');
      if (/^h[1-6]$/.test(node.tagName) && id) {
        headings.push({ title: label(node).trim(), slug: id });
      }
      if (node.tagName === 'a') {
        try {
          const url = new URL(attr(node, 'href') || '', 'https://musik.gallery/posts/' + slug + '/');
          const post = /^\/posts\/([^/]+)\/?$/.exec(url.pathname);
          if (post && ['musik.gallery', 'www.musik.gallery', 'my.musik.gallery'].includes(url.hostname)) {
            const target = decodeURIComponent(post[1]);
            if (target !== slug) links.add(target);
          }
        } catch { /* Ignore malformed URLs. */ }
      }
    }
    for (const child of node.childNodes ?? []) walk(child, inside);
  }
  walk(parse(html), false);
  return { headings, links };
}

async function readArticle({ slug, path }, edition) {
  if (releasesRoot) {
    const html = await readFile(join(releasesRoot, 'html', edition, 'posts', slug, 'index.html'), 'utf8');
    return articleLinks(html, slug);
  }
  const { renderPreview } = await import('./preview.mjs');
  const { body, meta } = splitDocument(await readFile(path, 'utf8'));
  const { sections } = await renderPreview(edition === 'private' ? meta.personal?.body ?? body : body, edition === 'private');
  return articleLinks('<div class="post-content">' + sections.map(s => s.html).join('') + '</div>', slug);
}

// Only build the reverse index on first request, sharing work with heading lookups.
export function linkCatalog(posts, articles = new Map(), edition = 'public') {
  const bySlug = new Map(posts.map(p => [p.slug, p]));
  function article(post) {
    if (!articles.has(post.slug)) articles.set(post.slug, readArticle(post, edition).catch(error => {
      articles.delete(post.slug);
      throw error;
    }));
    return articles.get(post.slug);
  }
  async function reverseIndex() {
    const result = new Map();
    for (const post of posts) {
      for (const slug of (await article(post)).links) {
        if (!result.has(slug)) result.set(slug, []);
        result.get(slug).push({ slug: post.slug, title: post.title });
      }
    }
    return result;
  }
  let reverse;
  return {
    list: posts.map(({ slug, title }) => ({ slug, title })),
    async lookup(slug, backlinks) {
      const post = bySlug.get(slug);
      if (!post) return [];
      if (!backlinks) return (await article(post)).headings;
      reverse ??= reverseIndex().catch(error => { reverse = undefined; throw error; });
      return (await reverse).get(slug) ?? [];
    },
  };
}
