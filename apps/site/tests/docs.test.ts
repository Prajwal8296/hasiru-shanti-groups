import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../../..');
const read = (path: string) => readFileSync(resolve(root, path), 'utf8');

describe('documentation', () => {
  it('README documents the core commands', () => {
    const readme = read('README.md');
    for (const command of ['pnpm dev', 'pnpm build', 'pnpm test', 'pnpm verify:content']) {
      expect(readme, `README documents ${command}`).toContain(command);
    }
  });

  it('launch checklist lists all client facts as blockers', () => {
    const checklist = read('docs/launch-checklist.md');
    for (const item of [
      'legal publisher',
      'RTI',
      'CERT-In Point of Contact',
      'document corpus',
      'CMS preference',
    ]) {
      expect(checklist, `checklist covers ${item}`).toContain(item);
    }
  });

  it('authoring guide explains locales and entity scoping', () => {
    const guide = read('docs/content-authoring.md');
    expect(guide).toContain('Kannada');
    expect(guide).toContain('entity');
    expect(guide).toContain('shared');
  });
});
