import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blank } from './helpers.ts';
import type { ProjectData, Shot, Vec3 } from '../types.ts';
import { applyChange } from '../changes.ts';
import { cameraAt, evaluate, warped } from '../evaluate.ts';
import { fingerprintAll, hashesOf } from '../fingerprint.ts';
import { likeShot, motionOf, withSpeed } from '../motion.ts';

/** A corridor with pillars on both sides and a wall at the end. The camera pushes along it. */
function hall(from: Vec3, to: Vec3, seconds = 4): ProjectData {
  let d = applyChange(blank(), { op: 'shot.add', shot: { id: 'A', t0: 0, t1: seconds, desc: 'push', camera: { fov: 45, pos: { keys: [{ t: 0, v: from }, { t: seconds, v: to }] }, look: { keys: [{ t: 0, v: [0, 1.6, -60] }] } } } });
  const put = (id: string, size: Vec3, pos: Vec3) => { d = applyChange(d, { op: 'add', kind: 'set', item: { id, shape: 'box', size, pos } }); };
  put('floor', [12, 0.1, 80], [0, -0.05, -20]); put('end', [12, 8, 0.4], [0, 4, -40]);
  for (let i = 0; i < 9; i++) for (const x of [-4, 4]) put(`pillar${i}${x < 0 ? 'l' : 'r'}`, [0.8, 8, 0.8], [x, 4, 6 - i * 5]);
  return d;
}
const shot = (d: ProjectData, camera?: Shot['camera']): Shot => ({ ...d.scene.shots[0], ...(camera ? { camera } : {}) });
const near = (a: number, b: number, off: number, why = '') => assert.ok(Math.abs(a - b) <= off, `${why} ${a} is not about ${b}`);
const zAt = (d: ProjectData, s: Shot, t: number) => cameraAt(s, evaluate(d.scene, t)).pos[2];

test('the same metres are faster in a narrow place than in a wide one', () => {
  const d = hall([0, 1.6, 10], [0, 1.6, -2]), wide = { ...d, scene: { ...d.scene, set: d.scene.set.filter(p => !p.id.startsWith('pillar')) } };
  const a = motionOf(d.scene, shot(d), 16 / 9)!, b = motionOf(wide.scene, shot(wide), 16 / 9)!;
  near(a.metres, 3, 0.1); assert.equal(a.metres, b.metres);
  assert.ok(a.average > b.average * 1.15, `${a.average} against ${b.average}`);
  assert.ok(a.start < a.peak / 3, 'it starts softly');
});

test('a pace runs along the same way, and without one nothing is different', () => {
  assert.equal(warped({ speeds: [{ at: 0, speed: 1 }] }, 0.5), 0.5);
  near(warped({ speeds: [{ at: 0, speed: 0 }, { at: 1, speed: 2 }] }, 1), 1, 1e-9);
  near(warped({ speeds: [{ at: 0, speed: 0 }, { at: 1, speed: 2 }] }, 0.5), 0.25, 1e-9);
  near(warped({ start: 0.2, speeds: [{ at: 0, speed: 0.5 }] }, 1), 0.7, 1e-9);
  const d = hall([0, 1.6, 10], [0, 1.6, -2]), linear = { ...shot(d).camera, pos: { keys: [{ t: 0, v: [0, 1.6, 10] }, { t: 4, v: [0, 1.6, -2], ease: 'linear' as const }] } }, s = shot(d, { ...linear, pace: { speeds: [{ at: 0, speed: 0.5 }, { at: 1, speed: 1.5 }] } });
  near(zAt(d, s, 2), 10 - 12 * 0.375, 1e-6); near(zAt(d, s, 4), -2, 1e-6);
});

test('a speed that was asked for is what comes out', () => {
  const d = hall([0, 1.6, 10], [0, 1.6, -20]), was = motionOf(d.scene, shot(d), 16 / 9)!, want = was.average * 0.7;
  const r = withSpeed(d.scene, shot(d), 16 / 9, [{ at: 0, speed: want }]), now = motionOf(d.scene, shot(d, r.camera), 16 / 9)!;
  near(now.average, want, want * 0.12, 'average'); near(now.start, want, want * 0.25, 'start');
  assert.ok(r.covers < 0.8 && r.runsOut === undefined);
  assert.ok(r.camera.pace!.speeds.length <= 5, 'few points, so it can be adjusted by hand');
  near(zAt(d, shot(d, r.camera), 0), 10, 1e-6, 'it begins where it did');
  const back = withSpeed(d.scene, shot(d), 16 / 9, [{ at: 0, speed: want }], { hold: 'end' });
  near(zAt(d, shot(d, back.camera), 4), -20, 0.7, 'it arrives where it did');
});

test('one shot can feel like another, and a way that is too short is told', () => {
  const d = hall([0, 1.6, 10], [0, 1.6, -20]), slow = motionOf(d.scene, shot(d, { ...shot(d).camera, pos: { keys: [{ t: 0, v: [0, 1.6, 4] }, { t: 4, v: [0, 1.6, -4] }] } }), 16 / 9)!;
  const r = withSpeed(d.scene, shot(d), 16 / 9, likeShot(slow)), now = motionOf(d.scene, shot(d, r.camera), 16 / 9)!;
  near(now.average, slow.average, slow.average * 0.15); assert.ok(now.start < now.average / 2, 'soft at the start, like the other');
  const fast = motionOf(d.scene, shot(d), 16 / 9)!, short = shot(d, { ...shot(d).camera, pos: { keys: [{ t: 0, v: [0, 1.6, 4] }, { t: 4, v: [0, 1.6, 0] }] } });
  const out = withSpeed(d.scene, short, 16 / 9, [{ at: 0, speed: fast.average }]);
  assert.ok(out.runsOut! > 0.2 && out.runsOut! < 2.5, String(out.runsOut));
  const on = withSpeed(d.scene, short, 16 / 9, [{ at: 0, speed: fast.average }], { extend: true }), m = motionOf(d.scene, { ...short, camera: on.camera }, 16 / 9)!;
  assert.equal(on.runsOut, undefined); near(m.average, fast.average, fast.average * 0.2);
  const { pace: _p, ...without } = on.camera; for (const t of [0, 2, 4]) near(zAt(d, shot(d, without), t), zAt(d, { ...short, camera: { ...short.camera, pos: { keys: [{ t: 0, v: [0, 1.6, 4] }, { t: 4, v: [0, 1.6, 0], ease: 'linear' }] } } }, t), 1e-6, 'without the pace it is as long as before');
  const back = withSpeed(d.scene, short, 16 / 9, [{ at: 0, speed: fast.average }], { extend: true, hold: 'end' }); near(zAt(d, { ...short, camera: back.camera }, 4), 0, 0.8, 'it arrives where it did'); assert.ok(zAt(d, { ...short, camera: back.camera }, 0) > 6);
  assert.throws(() => withSpeed(d.scene, { ...short, camera: { ...short.camera, pos: { keys: [{ t: 0, v: [0, 1.6, 4] }] } } }, 16 / 9, [{ at: 0, speed: 5 }]), /does not move/);
});

test('a pace is checked, kept, and counts as camera', () => {
  const d = hall([0, 1.6, 10], [0, 1.6, -2]), camera = shot(d).camera, put = (pace: unknown) => applyChange(d, { op: 'shot.camera', shot: 'A', camera: { ...camera, pace } as never });
  assert.throws(() => put({ speeds: [] }), /pace is/); assert.throws(() => put({ speeds: [{ at: 0.5, speed: 1 }, { at: 0.2, speed: 1 }] }), /pace is/);
  const e = put({ speeds: [{ at: 0, speed: 0.5 }] }), a = hashesOf(fingerprintAll(d)).A, b = hashesOf(fingerprintAll(e)).A;
  assert.deepEqual(Object.keys(a).filter(l => a[l as 'camera'] !== b[l as 'camera']), ['camera']);
});
