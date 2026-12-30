import { getCollection } from 'astro:content';
import { publicLinkPolicy } from './public-links.mjs';

// Only the personal site includes private entries.
const edition = import.meta.env.MUSIK_EDITION;
const includePrivate = edition === 'private';

// Share work across static pages, but always pick up local edits in development.
export function oncePerBuild<T>(load: () => Promise<T>) {
  let cached: Promise<T> | undefined;
  return () => import.meta.env.DEV ? load() : (cached ??= load());
}

// Filter before creating routes, lists, gallery contexts or statistics.
// A post must belong exclusively to visible galleries of both kinds.
export const getSiteContent = oncePerBuild(async () => {
  const [allPosts, galleries, minors] = await Promise.all([
    getCollection('post', ({ data }) => includePrivate || !data.private),
    getCollection('gallery', ({ data }) => includePrivate || !data.private),
    getCollection('minorGallery', ({ data }) => includePrivate || !data.private),
  ]);
  const galleriesById = new Map(galleries.map(g => [g.id, g]));
  const minorsById = new Map(minors.map(g => [g.id, g]));
  const posts = includePrivate ? allPosts : allPosts.filter(({ data }) =>
    data.categories.every(({ id }) => galleriesById.has(id)) &&
    data.mcategories.every(({ id }) => minorsById.has(id))
  );
  const isPublicLink = includePrivate ? undefined : publicLinkPolicy({ posts, galleriesById, minorsById });
  return { posts, galleries, minors, galleriesById, minorsById, includePrivate, isPublicLink };
});
