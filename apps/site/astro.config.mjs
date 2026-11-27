import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import node from '@astrojs/node';

const site = process.env.SITE_URL || 'http://localhost:4321';

export default defineConfig({
  site,
  output: 'static',
  adapter: node({ mode: 'standalone' }),
  // The contact endpoint performs its own same-origin check so that plain HTML
  // form submissions (no JavaScript) work for low-bandwidth visitors.
  security: { checkOrigin: false },
  i18n: {
    defaultLocale: 'kn',
    locales: ['kn', 'en', 'hi'],
  },
  integrations: [sitemap()],
  vite: {
    server: {
      headers: {
        'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
      },
    },
  },
});
