import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

describe('monorepo scaffold', () => {
  it('has workspace manifests for site, studio and ui', () => {
    for (const path of [
      'apps/site/package.json',
      'apps/studio/package.json',
      'packages/ui/package.json',
      'turbo.json',
    ]) {
      expect(existsSync(resolve(root, path)), `${path} should exist`).toBe(true);
    }
  });

  it('builds the site to dist/index.html', () => {
    execFileSync('pnpm', ['--filter', '@hasiru/site', 'build'], {
      cwd: root,
      stdio: 'pipe',
    });
    const built = [
      'apps/site/dist/index.html',
      'apps/site/dist/client/index.html',
    ].some((path) => existsSync(resolve(root, path)));
    expect(built, 'a built index.html exists in dist').toBe(true);
  });
});
