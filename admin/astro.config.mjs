import { defineConfig, sessionDrivers } from 'astro/config';
import node from '@astrojs/node';
import { maxImageBytes } from './src/image-options.mjs';
import { pretendard } from '../src/lib/shared-font-css.mjs';
import { webHost } from './src/lib/access.mjs';

export default defineConfig({
  output: 'server',
  // Preview CSP allows first-party script files only, even for small components.
  vite: { build: { assetsInlineLimit: 0 } },
  adapter: node({ mode: 'standalone', bodySizeLimit: maxImageBytes }),
  server: { host: '127.0.0.1', port: 4380 },
  security: { allowedDomains: [
    { hostname: '127.0.0.1', protocol: 'http' },
    { hostname: webHost, protocol: 'https' },
  ] },
  session: {
    driver: sessionDrivers.memory(),
    cookie: { name: process.env.MUSIK_SERVER ? 'musik_server_admin' : 'musik_admin', sameSite: 'strict', secure: false },
    ttl: 12 * 3600,
  },
  devToolbar: { enabled: false },
  trailingSlash: 'always',
  fonts: [{
    provider: pretendard(),
    name: 'Pretendard Variable', cssVariable: '--font-pretendard',
    weights: ['45 920'], styles: ['normal'], display: 'swap',
    fallbacks: ['Malgun Gothic', 'Apple SD Gothic Neo', 'sans-serif'],
  }],
});
