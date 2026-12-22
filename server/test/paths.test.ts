import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tidyName } from '../material.ts';
import { safeJoin } from '../paths.ts';

const root = path.resolve('projects');
test('safeJoin keeps paths inside the root', () => {
  assert.equal(safeJoin(root, 'alley', 'scene.json'), path.join(root, 'alley', 'scene.json'));
  for (const bad of ['..', '../SPEC.md', '..\\SPEC.md', 'alley/../../x', 'C:\\Windows\\win.ini', 'C:x', '/etc/passwd', 'a\0b'])
    assert.throws(() => safeJoin(root, bad), /not allowed/, bad);
  assert.throws(() => safeJoin(root, 'alley', '../../projects-old/x'), /not allowed/);
});

test('names of dropped files are made storable everywhere, and never lead out of the folder', () => {
  assert.equal(tidyName('refs\\Act 1: "Night"?.jpg'), 'refs/Act 1_ _Night__.jpg');
  assert.equal(tidyName('CON.txt'), '_CON.txt');
  assert.equal(tidyName('第一场/剧本.fountain'), '第一场/剧本.fountain');
  for (const bad of ['../x', 'a/../../x', '', '/']) assert.throws(() => tidyName(bad), /not allowed|needs a name/, bad);
});
