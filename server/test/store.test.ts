import { test } from 'node:test';
import assert from 'node:assert/strict';
import { patiently } from '../store.ts';

const busy = (code: string) => Object.assign(new Error(`${code}: operation not permitted, rename 'x.tmp'`), { code });

test('a file another program holds for a moment is tried again', async () => {
  let n = 0;
  assert.equal(await patiently(async () => { if (++n < 4) throw busy('EPERM'); return 'saved'; }), 'saved');
  assert.equal(n, 4);
});

test('other errors and a file that stays busy are reported, not hidden', async () => {
  let n = 0;
  await assert.rejects(patiently(async () => { n++; throw busy('ENOSPC'); }), /ENOSPC/);
  assert.equal(n, 1);
  await assert.rejects(patiently(async () => { throw busy('EBUSY'); }, 3), /EBUSY/);
});
