// Sizes of the small copies, for wide and for upright pictures.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { probe, tile, webCopy } from '../ffmpeg.ts';

const dir = mkdtempSync(path.join(tmpdir(), 'filmset-sizes-')), at = (f: string) => path.join(dir, f);
after(() => rmSync(dir, { recursive: true, force: true }));
const draw = (size: string, to: string, ...more: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=red:s=${size}:r=10:d=0.3`, ...more, at(to)]);
const size = async (f: string) => { const p = await probe(at(f)); return [p.width, p.height]; };

test('the copy for the page has a long side of 1280 at most, whichever side that is', async () => {
  for (const [from, to] of [['1920x1080', [1280, 720]], ['1080x1920', [720, 1280]], ['404x720', [404, 720]], ['1080x1080', [1280, 1280].map(() => 1080)]] as const) {
    draw(from, 'in.mp4'); await webCopy(at('in.mp4'), at('out.mp4'));
    assert.deepEqual(await size('out.mp4'), [...to], from);
  }
});

test('pictures side by side stay readable in both shapes', async () => {
  draw('720x1280', 'u%05d.jpg', '-frames:v', '1', '-start_number', '0');
  await tile(at('u%05d.jpg'), 1, at('one.jpg'));
  assert.deepEqual(await size('one.jpg'), [720, 1280]);
  draw('1280x720', 'w%05d.jpg', '-frames:v', '1', '-start_number', '0');
  await tile(at('w%05d.jpg'), 1, at('wide.jpg'));
  assert.deepEqual(await size('wide.jpg'), [1280, 720]);
});
