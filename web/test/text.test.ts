import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { LAYERS, PROJECT_PERMISSIONS } from '../../core/types.ts';
import { ROLE_PRESETS } from '../../core/roles.ts';
import { makeSay, translated } from '../src/text.ts';

test('every text on the page has a Chinese version', () => {
  const src = new URL('../src/', import.meta.url), used = new Set<string>([...['waiting', 'working', 'asking', 'done', 'kept', 'undone'].map(s => `told:${s}`), ...LAYERS, ...PROJECT_PERMISSIONS, ...ROLE_PRESETS.map(r => r.name)]);
  for (const f of readdirSync(src)) {
    if (!f.endsWith('.tsx')) continue;
    // Strings inside say(...), both sides of a "yes ? a : b" included.
    for (const [, inside] of readFileSync(new URL(f, src), 'utf8').matchAll(/\bsay\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g))
      for (const [, , s] of inside.replace(/,\s*\{[\s\S]*$/, '').replace(/===\s*'[^']*'/g, '').matchAll(/(['"])((?:(?!\1).)+)\1/g)) used.add(s);
  }
  // Everything the log can say.
  for (const [, s] of readFileSync(new URL('../../core/actions.ts', import.meta.url), 'utf8').matchAll(/\blog\('(\w+)'/g)) used.add(`did:${s}`);
  // Names kept in lists: [id, 'Name', ...].
  for (const f of ['App.tsx', 'panels.tsx', 'clip.tsx']) for (const [, s] of readFileSync(new URL(f, src), 'utf8').matchAll(/\['[a-z]*', '([A-Z±][^']+)'/g)) used.add(s);
  const missing = [...used].filter(s => /[a-z]{2}/i.test(s) && !translated.has(s) && !s.includes('${'));
  assert.ok(used.size > 150);
  assert.deepEqual(missing, []);
});

test('values are filled in, in both languages', () => {
  assert.equal(makeSay('en')('{n} scenes', { n: 2 }), '2 scenes');
  assert.equal(makeSay('zh')('{n} scenes', { n: 2 }), '2 场');
  assert.equal(makeSay('en')('{n} scenes', { n: 1 }), '1 scene');
  assert.equal(makeSay('en')('status:stale'), 'needs redo');
  assert.equal(makeSay('zh')('A title nobody translated'), 'A title nobody translated');
});
