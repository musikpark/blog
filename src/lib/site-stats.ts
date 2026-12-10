import { getCollection } from 'astro:content';

async function countPosts() {
  const posts = await getCollection('post');
  const formatter = new Intl.NumberFormat('ko-KR');
  let characters = 0;
  for (const post of posts) {
    for (const character of post.body ?? '') {
      if (/\S/u.test(character)) characters++;
    }
  }
  return {
    postCount: formatter.format(posts.length),
    characterCount: formatter.format(characters),
  };
}

let buildStats: ReturnType<typeof countPosts>;

export function getSiteStats() {
  if (import.meta.env.DEV) return countPosts();
  return buildStats ??= countPosts();
}
