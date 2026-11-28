import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Components use the React automatic JSX runtime (as Next.js does).
  esbuild: { jsx: 'automatic' },
  test: {
    include: ['tests/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/.next/**', '**/dist/**', '**/*.e2e.ts'],
    fileParallelism: false,
  },
});
