import { defineConfig } from 'astro/config';
import common, { siteSettings } from './astro.config.mjs';

const settings = siteSettings('private');
export default defineConfig({
  ...common,
  ...settings,
  vite: { ...common.vite, ...settings.vite },
});
