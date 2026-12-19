import { getCollection } from 'astro:content';

function pages<T>(items: T[], size: number) {
  return Array.from({ length: Math.max(1, Math.ceil(items.length / size)) },
    (_, i) => items.slice(i * size, (i + 1) * size));
}

async function countPosts() {
  const posts = await getCollection('post');
  const formatter = new Intl.NumberFormat('ko-KR');
  let characters = 0;
  for (const post of posts) {
    for (const character of post.body ?? '') {
      if (/\S/u.test(character)) characters++;
    }
  }
  return { postCount: formatter.format(posts.length), characterCount: formatter.format(characters) };
}

async function sidebarPages() {
  const [posts, galleries] = await Promise.all([getCollection('post'), getCollection('gallery')]);
  posts.sort((a, b) => b.data.pubDate.getTime() - a.data.pubDate.getTime() || a.id.localeCompare(b.id));
  galleries.sort((a, b) => (a.data.yomi || a.data.title).localeCompare(b.data.yomi || b.data.title, 'ko'));
  return {
    recentPages: pages(posts.slice(0, 30), 6),
    galleryPages: pages(galleries, 14),
  };
}

// Share work across static pages, but always pick up local edits in development.
function oncePerBuild<T>(load: () => Promise<T>) {
  let cached: Promise<T> | undefined;
  return () => import.meta.env.DEV ? load() : (cached ??= load());
}

export const getSiteStats = oncePerBuild(countPosts);
export const getSidebarPages = oncePerBuild(sidebarPages);
