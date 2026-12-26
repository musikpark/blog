import { linkCatalog } from '../../lib/article-links.mjs';
import type { APIRoute } from 'astro';
import { originals, splitDocument } from '../../lib/library.mjs';
import { liveSlugs } from '../../lib/publish.mjs';
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { releasesRoot } from '../../../paths.mjs';

// Only the editor requests this list. Don't read drafts or send their metadata.
async function buildIndex() {
  const [files, live] = await Promise.all([originals(), liveSlugs()]);
  const posts = files.filter(p => !live || live.has(p.slug));
  const entries: { title: string; slug: string; path: string; date: string }[] = [];
  for (let i = 0; i < posts.length; i += 16) {
    await Promise.all(posts.slice(i, i + 16).map(async ({ path, slug }) => {
      try {
        const { meta } = splitDocument(await readFile(path, 'utf8'), true);
        if (typeof meta.title === 'string') {
          entries.push({ path, slug, title: meta.title, date: String(meta.updDate ?? meta.pubDate ?? '') });
        }
      } catch {
        // A malformed or concurrently removed file shouldn't block the other links.
      }
    }));
  }
  entries.sort((a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug));
  return linkCatalog(entries);
}

// Publishing atomically replaces the html symlink, even when reusing a slot.
// Keep one release in memory and share the initial read between editor tabs.
let cached: { version: string; posts: ReturnType<typeof buildIndex> } | undefined;
async function catalog() {
  if (!releasesRoot) return buildIndex();
  const stat = await lstat(join(releasesRoot, 'html'), { bigint: true });
  const version = String(stat.ino) + '-' + stat.ctimeNs;
  if (cached?.version !== version) cached = { version, posts: buildIndex() };
  const current = cached;
  try {
    return await current.posts;
  } catch (error) {
    if (current === cached) cached = undefined;
    throw error;
  }
}

export const GET: APIRoute = async ({ url }) => {
  const index = await catalog();
  const target = url.searchParams.get('headings') ?? url.searchParams.get('backlinks');
  return Response.json(target === null ? index.list : await index.lookup(target, url.searchParams.has('backlinks')));
};
