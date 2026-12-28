import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { releasesRoot } from '../../paths.mjs';
import { liveSlugs } from './publish.mjs';
import { draftTitles, draftTitleVersion, postListVersion, mapFiles, originals, splitDocument } from './library.mjs';
import { linkCatalog } from './article-links.mjs';

// A deployment replaces the html symlink even when a previous slot is reused.
// Share the HTML parsing promises across headings, backlinks and preflight.
let current;
async function release() {
  if (!releasesRoot) return { articles: new Map() };
  const stat = await lstat(join(releasesRoot, 'html'), { bigint: true });
  const version = stat.ino + '-' + stat.ctimeNs;
  if (current?.version !== version) current = { version, articles: new Map() };
  return current;
}

export async function preflightLinks(posts) {
  return linkCatalog(posts, (await release()).articles);
}

async function buildPosts(cache) {
  const [files, live] = await Promise.all([originals(), liveSlugs()]);
  // After the short list cache expires, check for direct edits from VS Code
  // without loading every unchanged article and parsing its YAML again.
  const next = new Map();
  const posts = await mapFiles(files, async ({ path, slug }) => {
    try {
      const stat = await lstat(path, { bigint: true });
      if (!stat.isFile()) return;
      const previous = cache.metadata?.get(path);
      let item = previous;
      if (!previous || previous.ino !== stat.ino || previous.ctime !== stat.ctimeNs) {
        const { meta } = splitDocument(await readFile(path, 'utf8'), true);
        if (typeof meta.title !== 'string') return;
        item = { ino: stat.ino, ctime: stat.ctimeNs, title: meta.title, date: String(meta.updDate ?? meta.pubDate ?? '') };
      }
      next.set(path, item);
      return { path, slug, title: item.title, date: item.date, visible: !live || live.has(slug) };
    } catch {
      // A malformed or concurrently removed file shouldn't hide other posts.
    }
  });
  cache.metadata = next;
  const entries = posts.filter(Boolean).sort((a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug));
  return {
    catalog: linkCatalog(entries.filter(p => p.visible), cache.articles),
    choices: entries.map(({ title, slug, visible }) => ({
      key: 'post=' + encodeURIComponent(slug), title: title || slug,
      hint: (visible ? '발행됨' : '미발행') + ' · ' + slug,
    })),
  };
}

// Bound the lifetime of metadata for edits made outside the admin app.
// Keep a single in-flight load and discard failures so the next request can retry.
function cached(cache, key, version, read) {
  const entry = cache[key];
  if (entry?.version === version && entry.until > Date.now()) return entry.value;
  const value = read().catch(error => {
    if (cache[key]?.value === value) delete cache[key];
    throw error;
  });
  cache[key] = { version, until: Date.now() + 30000, value };
  return value;
}

function posts(cache) {
  return cached(cache, 'posts', postListVersion(), () => buildPosts(cache));
}

export async function publishedLinks() {
  return (await posts(await release())).catalog;
}

export async function switchPosts() {
  const cache = await release();
  const { choices } = await posts(cache);
  const drafts = await cached(cache, 'drafts', draftTitleVersion(), draftTitles);
  return [...drafts, ...choices];
}
