import { getSiteContent, oncePerBuild } from './site-content';

function pages<T>(items: T[], size: number) {
  return Array.from({ length: Math.max(1, Math.ceil(items.length / size)) },
    (_, i) => items.slice(i * size, (i + 1) * size));
}

async function countPosts() {
  const { posts } = await getSiteContent();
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
  const { posts, galleries } = await getSiteContent();
  const recent = [...posts].sort((a, b) => b.data.pubDate.getTime() - a.data.pubDate.getTime() || a.id.localeCompare(b.id));
  const sorted = [...galleries].sort((a, b) => (a.data.yomi || a.data.title).localeCompare(b.data.yomi || b.data.title, 'ko'));
  return {
    recentPages: pages(recent.slice(0, 30), 6),
    galleryPages: pages(sorted, 14),
  };
}

export const getSiteStats = oncePerBuild(countPosts);
export const getSidebarPages = oncePerBuild(sidebarPages);
