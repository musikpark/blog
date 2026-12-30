import type { APIRoute, GetStaticPaths } from 'astro';
import { getSiteQuotes } from '../../lib/site-quotes';

const { json, version } = await getSiteQuotes();

export const getStaticPaths: GetStaticPaths = () => [{ params: { version } }];

export const GET: APIRoute = () => new Response(json, {
  headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'public, max-age=31536000, immutable',
  },
});
