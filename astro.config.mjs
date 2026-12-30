// @ts-check
import { editionSource } from './src/lib/post-editions.mjs';
import { readFile, rm, unlink } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { unusedOriginals } from './src/lib/release-assets.mjs';
import { defineConfig } from 'astro/config';

import mdx from '@astrojs/mdx';
import expressiveCode from 'astro-expressive-code';
import { unified } from '@astrojs/markdown-remark';
import { postMarkdown, postCode } from './src/lib/post-markdown.mjs';
import remarkPublish from './src/lib/remark-publish.mjs';
import sharedFontCss, { pretendard } from './src/lib/shared-font-css.mjs';

// Both editor builds apply the same restrictions to author-supplied MDX.
const publishing = process.env.MUSIK_PUBLISH_BUILD === '1';

/** @param {'public' | 'private'} edition */
export function siteSettings(edition) {
  return {
    site: edition === 'private' ? 'https://my.musik.gallery' : 'https://musik.gallery',
    outDir: './dist/' + edition,
    cacheDir: edition === 'private' ? './node_modules/.astro-private' : './node_modules/.astro',
    vite: { define: { 'import.meta.env.MUSIK_EDITION': JSON.stringify(edition) } },
  };
}

const settings = siteSettings('public');

// Astro 7.5 skips 'g' when emptying outDir (new Set(".git")). Never retain
// a previously public gallery or its old paginated routes after a rebuild.
/** @type {URL} */
let output;
let publicBuild = true;

export default defineConfig({
  ...settings,
  output: 'static',
  trailingSlash: 'always',
  vite: {
    ...settings.vite,
    build: {
      // Cache the shared quote widget script instead of repeating it in every page.
      assetsInlineLimit: (filePath) => filePath.includes('QuoteWidget.astro') && filePath.endsWith('.js') ? false : undefined,
    },
  },
  markdown: {
    processor: unified(publishing
      ? { ...postMarkdown, remarkPlugins: [remarkPublish, ...postMarkdown.remarkPlugins] }
      : postMarkdown),
  },
  integrations: [
    {
      name: 'post-editions',
      hooks: {
        'astro:config:setup': ({ config, updateConfig }) => {
          const edition = config.vite.define?.['import.meta.env.MUSIK_EDITION'];
          const personal = edition === '"private"';
          updateConfig({ vite: { plugins: [{
            name: 'post-editions',
            enforce: 'pre',
            async load(id) {
              if (!id.endsWith('.mdx') || !id.includes('/src/content/post/')) return;
              return editionSource(await readFile(id, 'utf8'), personal);
            },
          }] } });
        },
      },
    },
    expressiveCode(postCode),
    mdx(),
    sharedFontCss('--font-pretendard'),
    {
      name: 'clean-edition-output',
      hooks: {
        'astro:config:done': ({ config }) => {
          output = config.outDir;
          publicBuild = config.vite.define?.['import.meta.env.MUSIK_EDITION'] !== '"private"';
        },
        'astro:build:start': async () => {
          const galleryDir = new URL('g/', output);
          if (['public', 'private'].some(name =>
            galleryDir.href === new URL('./dist/' + name + '/g/', import.meta.url).href
          )) {
            await rm(galleryDir, { recursive: true, force: true, maxRetries: 3 });
          }
        },
        'astro:build:done': async ({ dir, logger }) => {
          if (publicBuild) {
            const { cleanPublicOutput } = await import('./src/lib/public-output.mjs');
            const removed = await cleanPublicOutput(fileURLToPath(dir));
            logger.info('Excluded ' + removed + ' unreferenced images from public output.');
            return;
          }
          const images = fileURLToPath(new URL('./src/assets/imgs/', import.meta.url));
          for (const path of await unusedOriginals(fileURLToPath(dir), images)) await unlink(path);
        },
      },
    },
  ],
  fonts: [
    {
      provider: pretendard(),
      name: 'Pretendard Variable',
      cssVariable: '--font-pretendard',
      weights: ['45 920'],
      styles: ['normal'],
      display: 'swap',
      fallbacks: [
        'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR', 'Hiragino Sans',
        'Yu Gothic', 'Meiryo', 'Noto Sans JP', 'Apple Color Emoji', 'Segoe UI Emoji', 'Segoe UI Symbol', 'sans-serif',
      ],
    },
  ],
});
