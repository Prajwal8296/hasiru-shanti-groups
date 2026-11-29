import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const app = resolve(import.meta.dirname, '../..');
const root = resolve(app, '../..');

describe('society app bootstrap', () => {
  it('declares the @hasiru/society package with lifecycle scripts', () => {
    const manifest = JSON.parse(readFileSync(resolve(app, 'package.json'), 'utf8'));
    expect(manifest.name).toBe('@hasiru/society');
    expect(manifest.private).toBe(true);
    expect(manifest.type).toBe('module');
    for (const script of ['dev', 'build', 'test', 'test:e2e', 'db:migrate', 'db:seed', 'db:change-password']) {
      expect(manifest.scripts[script], `${script} script`).toBeTypeOf('string');
    }
  });

  it('documents the required environment variables', () => {
    const env = readFileSync(resolve(app, '.env.example'), 'utf8');
    expect(env).toMatch(/^DATABASE_URL=/m);
    expect(env).toMatch(/^SESSION_SECRET=/m);
  });

  it('has the app and database config files', () => {
    for (const path of [
      'tsconfig.json',
      'next.config.ts',
      'drizzle.config.ts',
      'vitest.config.ts',
      'playwright.config.ts',
    ]) {
      expect(existsSync(resolve(app, path)), `${path} should exist`).toBe(true);
    }
  });

  it('exposes the app through root workspace scripts', () => {
    const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
    for (const script of ['dev:society', 'build:society', 'test:society']) {
      expect(manifest.scripts[script], `${script} root script`).toBeTypeOf('string');
    }
  });
});
