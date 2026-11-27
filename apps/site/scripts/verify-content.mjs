import { readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const extensions = ['.ts', '.astro', '.mjs', '.json', '.md', '.txt'];
const found = [];

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const path = resolve(dir, entry);
    if (statSync(path).isDirectory()) {
      walk(path);
    } else if (extensions.some((ext) => path.endsWith(ext))) {
      const text = readFileSync(path, 'utf8');
      text.split('\n').forEach((line, index) => {
        if (line.includes('TODO_CLIENT:')) found.push(`${path.replace(`${root}/`, '')}:${index + 1}`);
      });
    }
  }
}

walk(resolve(root, 'src'));
walk(resolve(root, 'public'));

if (found.length > 0) {
  console.error(`TODO_CLIENT placeholders remain (${found.length}). Replace and verify before launch:`);
  for (const location of found.slice(0, 40)) console.error(`  ${location}`);
  if (found.length > 40) console.error(`  ...and ${found.length - 40} more`);
  process.exit(1);
}

console.log('Content verification passed: no TODO_CLIENT placeholders.');
