import { Font } from 'astro:assets';
import { experimental_AstroContainer } from 'astro/container';

export const prerender = true;

// Keep Astro's exact font subsets, fallback metrics and local font URLs.
export async function GET() {
  const container = await experimental_AstroContainer.create();
  const html = await container.renderToString(Font, { props: { cssVariable: '--font-pretendard' } });
  const css = html.match(/<style>(@font-face[\s\S]*?)<\/style>/)?.[1];
  if (!css?.includes('--font-pretendard:')) throw new Error('Missing Pretendard font declarations');
  return new Response(css, { headers: { 'Content-Type': 'text/css; charset=utf-8' } });
}
