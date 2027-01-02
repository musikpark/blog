import { defineConfig } from 'astro/config';
import node from '@astrojs/node';
import { fileURLToPath } from 'node:url';
import { pretendard } from '../src/lib/shared-font-css.mjs';
export default defineConfig({
  output: 'server',
  vite: {
    server: {
      fs: {
        allow: [
          '.',
          '../src/styles/global.css',
          '../src/lib/themes.ts',
          '../public/favicon/favicon-96x96.png',
          '../public/brand-title.svg',
        ].map((path) => fileURLToPath(new URL(path, import.meta.url))),
      },
    },
  },
  adapter: node({ mode: 'standalone', bodySizeLimit: 8 * 1024 * 1024 }),
  server: { host: '127.0.0.1', port: 4383 },
  security: {
    allowedDomains: [
      { hostname: 'fit.musik.gallery', protocol: 'https' },
      { hostname: '127.0.0.1', protocol: 'http' },
    ],
  },
  trailingSlash: 'always',
  devToolbar: { enabled: false },
  fonts: [
    {
      provider: pretendard(),
      name: 'Pretendard Variable',
      cssVariable: '--font-pretendard',
      weights: ['45 920'],
      styles: ['normal'],
      display: 'swap',
      fallbacks: ['Malgun Gothic', 'Apple SD Gothic Neo', 'sans-serif'],
    },
  ],
});
