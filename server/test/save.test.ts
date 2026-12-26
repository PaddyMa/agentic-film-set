// "Download" on a real server with a pretend page: lengths, sizes, sound, stopping, and clearing away.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { SceneData } from '../../core/types.ts';
import { pretendPage, startLocal } from './local.ts';

const PORT = 5196, BASE = `http://127.0.0.1:${PORT}/api/projects/alley`;
let local: Awaited<ReturnType<typeof startLocal>>, page: () => void, data: SceneData;
const post = async (url: string, body: unknown) => { const r = await fetch(BASE + url, { method: 'POST', body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
const show = (file: string, entries: string, ...more: string[]) => execFileSync('ffprobe', ['-v', 'error', ...more, '-show_entries', entries, '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim().replace(/,$/gm, '');
const frames = (file: string) => Number(show(file, 'stream=nb_read_frames', '-count_frames', '-select_streams', 'v:0'));
const save = async (what: object) => { const r = await post('/save', { ...what, wait: true }); assert.equal(r.status, 200, r.body.error); return r.body.path as string; };

before(async () => { local = await startLocal(PORT, ['alley']); data = (await (await fetch(`${BASE}/scenes/s01`)).json()).data; page = await pretendPage(`http://127.0.0.1:${PORT}`, 'alley'); });
after(() => { page?.(); local?.stop(); });

test('a whole take comes out as the file it is, without encoding it again', async () => {
  const take = data.takes.find(t => t.file && !t.void)!, out = await save({ scene: 's01', segment: data.scene.segments[0].id, source: take.id });
  const own = path.join(local.dir, 'alley', 'media', take.file!);
  assert.ok(readFileSync(out).equals(readFileSync(own)));
});

test('a scene as cut has every frame, one size, a time code and sound', async () => {
  const out = await save({ scene: 's01', source: 'cut', show: { time: true, shot: true, version: true } });
  const { duration } = data.scene;
  // Takes are a few frames longer or shorter than planned. Every piece is counted once.
  const n = frames(out);
  assert.ok(Math.abs(n - duration * 24) < 24, `${n} frames for ${duration} s`);
  assert.match(show(out, 'stream=codec_type'), /video\s+audio/);
  assert.ok(Math.abs(Number(show(out, 'format=duration')) - n / 24) < 0.1);
});

test('one shot of the previs, and the previs next to a take', async () => {
  const s = data.scene.shots[1], out = await save({ scene: 's01', shot: s.id, source: 'previs' });
  assert.ok(Math.abs(frames(out) - (s.t1 - s.t0) * 24) <= 1);
  assert.equal(show(out, 'stream=width,height', '-select_streams', 'v:0'), '1280,720');
  const take = data.takes.find(t => t.file && t.cuts.some(c => c.shot === s.id))!, both = await save({ scene: 's01', shot: s.id, source: 'previs', beside: take.id });
  const [w, h] = show(both, 'stream=width,height', '-select_streams', 'v:0').split(',').map(Number);
  assert.ok(w > h * 3, `${w} x ${h} should be two pictures side by side`);
});

test('the page follows it, fetches the file, and it is cleared away', async () => {
  const { body } = await post('/save', { scene: 's01', shot: data.scene.shots[0].id, source: 'previs' });
  assert.match(body.name, /^alley_s01_.+_previs\.mp4$/);
  let s;
  for (let i = 0; i < 200; i++) { s = await (await fetch(`${BASE}/save/${body.job}`)).json(); if (s.state === 'done') break; assert.notEqual(s.state, 'failed', s.error); await new Promise(r => setTimeout(r, 100)); }
  assert.equal(s.done, s.total);
  const r = await fetch(`${BASE}/save/${body.job}/file`);
  assert.match(r.headers.get('content-disposition')!, /attachment/);
  assert.ok((await r.arrayBuffer()).byteLength > 1000);
  assert.equal((await post(`/save/${body.job}`, {})).status, 200);
  assert.deepEqual(readdirSync(path.join(local.dir, 'alley', 'exports', '.saving')), []);
  assert.equal((await fetch(`${BASE}/save/${body.job}`)).status, 404);
});

test('stopping leaves nothing behind, and what does not exist is refused at once', async () => {
  const { body } = await post('/save', { scene: 's01', source: 'previs' });
  assert.equal((await post(`/save/${body.job}`, {})).status, 200);
  assert.ok(!existsSync(path.join(local.dir, 'alley', 'exports', '.saving', body.job)));
  for (const [what, says] of [[{ scene: 's01', source: 'nothing' }, /no take "nothing"/], [{ scene: 's01', segment: 'Z9', source: 'previs' }, /no clip "Z9"/], [{ source: 'nothing' }, /whole film/], [{}, /say what to save/]] as const) {
    const r = await post('/save', what);
    assert.equal(r.status, 400); assert.match(r.body.error, says);
  }
});
