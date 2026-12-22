import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Scene } from '../types.ts';
import { cameraAt, checkScene, evaluate, shotAt } from '../evaluate.ts';
import { sample } from '../track.ts';
import { ROLE_PRESETS } from '../roles.ts';

const alley: Scene = JSON.parse(readFileSync(new URL('../../projects/alley/seed/scenes/s01/scene.json', import.meta.url), 'utf8'));
const near = (a: number[], b: number[], eps = 1e-9) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < eps, `${a} vs ${b}`));

test('tracks: hold the ends, ease into each key', () => {
  const tr = [{ t: 1, v: [0] }, { t: 2, v: [10] }, { t: 3, v: [20], ease: 'linear' as const }, { t: 4, v: [5], ease: 'step' as const }];
  assert.deepEqual([0, 1.25, 2.25, 3.9, 4, 9].map(t => sample(tr, t)[0]), [0, 1.5625, 12.5, 20, 5, 5]);
});

test('alley scene file is valid and has the nine shots back to back', () => {
  assert.deepEqual(checkScene(alley), []);
  assert.deepEqual(alley.shots.map(s => s.id), ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9']);
  assert.equal(alley.shots.at(-1)!.t1, alley.duration);
});

test('checkScene reports overlaps, unknown characters and duplicate ids', () => {
  const s = structuredClone(alley);
  s.shots[1].t0 = 2.5;
  s.shots[2].camera.look = { lookAt: 'nobody.head' };
  s.props[1].id = s.props[0].id;
  assert.equal(checkScene(s).length, 3);
});

test('shotAt: a cut belongs to the incoming shot, the end to the last one', () => {
  assert.equal(shotAt(alley, 5).id, 'S5');
  assert.equal(shotAt(alley, 5.999).id, 'S5');
  assert.equal(shotAt(alley, 10.5).id, 'S9');
});

test('S1 camera follows her, its look point only along the alley', () => {
  const st = evaluate(alley, 1.3), cam = cameraAt(shotAt(alley, 1.3), st), g = st.characters.gliese.pos;
  near(cam.pos, [g[0] + 0.35, 1.6, g[2] + 4.5]);
  near(cam.look, [0, 1.3, g[2] - 6]);
});

test('crates stand until she hits them, then stay where they fell', () => {
  near(evaluate(alley, 3.2).props['crate-5'].pos, [0.33, 0.9, -9.75]);
  near(evaluate(alley, 6).props['crate-5'].pos, [0.8, 0.3, -7.1]);
});

test('the scan is on only while the drone looks at her, and climbs', () => {
  assert.equal(evaluate(alley, 5.9).beams.scan, undefined);
  assert.equal(evaluate(alley, 7.4).beams.scan, undefined);
  assert.ok(evaluate(alley, 6.2).beams.scan.to[1] < evaluate(alley, 6.9).beams.scan.to[1]);
});

test('role presets: only director and solo can sign, only solo and producer can spend', () => {
  const who = (p: 'sign' | 'spend') => ROLE_PRESETS.filter(r => r.project.includes(p)).map(r => r.id);
  assert.deepEqual(who('sign'), ['solo', 'director']);
  assert.deepEqual(who('spend'), ['solo', 'producer']);
  const ad = ROLE_PRESETS.find(r => r.id === 'ad')!;
  assert.deepEqual(ad.layers.blocking, ['view', 'comment', 'edit']);
  assert.deepEqual(ad.layers.camera, ['view', 'comment']);
});
