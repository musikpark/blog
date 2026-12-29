import { previewRenderer } from '../lib/preview.mjs';

export const prerender = true;

export async function GET() {
  const { baseStyles, themeStyles } = await previewRenderer();
  return new Response(baseStyles + themeStyles, { headers: { 'Content-Type': 'text/css; charset=utf-8' } });
}
