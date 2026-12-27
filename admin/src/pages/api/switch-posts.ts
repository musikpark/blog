import type { APIRoute } from 'astro';
import { switchPosts } from '../../lib/post-navigation.mjs';

export const GET: APIRoute = async () => Response.json(await switchPosts());
