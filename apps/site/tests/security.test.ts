import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../../..');

function htmlFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((entry) => {
    const path = resolve(dir, entry);
    return statSync(path).isDirectory()
      ? htmlFiles(path)
      : path.endsWith('.html')
        ? [path]
        : [];
  });
}

describe('security gates', () => {
  it('no overclaim strings in built HTML', () => {
    execFileSync('pnpm', ['--filter', '@hasiru/site', 'build'], { cwd: root, stdio: 'pipe' });
    const banned = [
      /\bwe are a bank\b/i,
      /\bRBI regulated\b/i,
      /\bdeposits are insured\b/i,
      /\bDICGC insured\b/i,
      /\bfully insured\b/i,
    ];
    for (const file of htmlFiles(resolve(root, 'apps/site/dist/client'))) {
      const html = readFileSync(file, 'utf8');
      for (const pattern of banned) {
        expect(pattern.test(html), `${file} must not claim ${pattern}`).toBe(false);
      }
    }
  });

  it('CI workflow includes tests, CodeQL, gitleaks and required production reviewers', () => {
    const ci = readFileSync(resolve(root, '.github/workflows/ci.yml'), 'utf8');
    expect(ci).toContain('pnpm test');
    expect(ci).toContain('test:e2e');
    expect(ci).toContain('gitleaks');
    expect(ci).toContain('environment: production');
    const codeql = readFileSync(resolve(root, '.github/workflows/codeql.yml'), 'utf8');
    expect(codeql).toContain('github/codeql-action');
    const dependabot = readFileSync(resolve(root, '.github/dependabot.yml'), 'utf8');
    expect(dependabot).toContain('package-ecosystem');
  });

  it('security.txt is published', () => {
    expect(existsSync(resolve(root, 'apps/site/public/security.txt'))).toBe(true);
    expect(existsSync(resolve(root, 'apps/site/dist/client/security.txt'))).toBe(true);
  });

  it('verify:content fails while TODO_CLIENT placeholders remain', () => {
    let failed = false;
    let output = '';
    try {
      output = execFileSync('pnpm', ['verify:content'], { cwd: root, encoding: 'utf8', stdio: 'pipe' });
    } catch (error) {
      failed = true;
      output = `${(error as { stdout?: string }).stdout ?? ''}${(error as { stderr?: string }).stderr ?? ''}`;
    }
    expect(failed, 'verify:content exits non-zero while placeholders remain').toBe(true);
    expect(output).toContain('TODO_CLIENT');
  });
});
