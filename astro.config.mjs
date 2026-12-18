// @ts-check
import { defineConfig } from 'astro/config';

import mdx from '@astrojs/mdx';
import expressiveCode from 'astro-expressive-code';
import { unified } from '@astrojs/markdown-remark';
import { postMarkdown, postCode } from './src/lib/post-markdown.mjs';
import remarkPublish from './src/lib/remark-publish.mjs';
import sharedFontCss, { pretendard } from './src/lib/shared-font-css.mjs';

// https://astro.build/config
export default defineConfig({
  site: 'https://musik.gallery',
  output: 'static',
  trailingSlash: 'always',
  vite: {
    build: {
      // Cache the shared quote widget script instead of repeating it in every page.
      assetsInlineLimit: (filePath) => filePath.includes('QuoteWidget.astro') && filePath.endsWith('.js') ? false : undefined,
    },
  },
  markdown: {
    processor: unified(process.env.MUSIK_PUBLISH_BUILD === '1'
      ? { ...postMarkdown, remarkPlugins: [remarkPublish, ...postMarkdown.remarkPlugins] }
      : postMarkdown),
  },
  integrations: [
    expressiveCode(postCode),
    mdx(),
    sharedFontCss('--font-pretendard'),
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
