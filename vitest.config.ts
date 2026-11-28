import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Components use the React automatic JSX runtime (as Next.js does).
  esbuild: { jsx: 'automatic' },
  test: {
    exclude: ['**/node_modules/**', '**/dist/**', '**/.superpowers/**', '**/e2e/**'],
    fileParallelism: false,
  },
});
