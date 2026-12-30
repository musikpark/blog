import type { APIRoute } from 'astro';
import { publishedLinks } from '../../lib/post-navigation.mjs';

export const GET: APIRoute = async ({ url }) => {
  const index = await publishedLinks(url.searchParams.get('edition') === 'private' ? 'private' : 'public');
  const target = url.searchParams.get('headings') ?? url.searchParams.get('backlinks');
  return Response.json(target === null ? index.list : await index.lookup(target, url.searchParams.has('backlinks')));
};
