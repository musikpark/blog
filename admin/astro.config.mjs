import { defineConfig, sessionDrivers } from 'astro/config';
import node from '@astrojs/node';
import { maxImageBytes } from './src/image-options.mjs';
import { pretendard } from '../src/lib/shared-font-css.mjs';

export default defineConfig({
  output: 'server',
  adapter: node({ mode: 'standalone', bodySizeLimit: maxImageBytes }),
  server: { host: '127.0.0.1', port: 4380 },
  security: { allowedDomains: [{ hostname: '127.0.0.1', protocol: 'http' }] },
  session: {
    driver: sessionDrivers.memory(),
    cookie: { name: 'musik_admin', sameSite: 'strict', secure: false },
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
