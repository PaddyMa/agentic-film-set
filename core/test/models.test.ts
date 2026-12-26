// The shapes things are made of: what is accepted, and how much room each one takes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Change, Solid, Vec3 } from '../types.ts';
import { solidBounds } from '../visibility.ts';
import { blank, human, Play } from './helpers.ts';

const near = (a: [Vec3, Vec3], b: [Vec3, Vec3]) => a.forEach((p, i) => p.forEach((v, k) => assert.ok(Math.abs(v - b[i][k]) < 1e-9, `${JSON.stringify(a)} is not ${JSON.stringify(b)}`)));

test('every solid says how much room it takes', () => {
  const cases: [Solid, [Vec3, Vec3]][] = [
    [{ shape: 'box', size: [2, 4, 6], round: 0.1 }, [[-1, -2, -3], [1, 2, 3]]],
    [{ shape: 'cylinder', radius: 1, height: 2, top: 3 }, [[-3, -1, -3], [3, 1, 3]]],
    [{ shape: 'capsule', radius: 0.5, height: 3 }, [[-0.5, -1.5, -0.5], [0.5, 1.5, 0.5]]],
    [{ shape: 'sphere', radius: 1, stretch: [2, 1, 0.5] }, [[-2, -1, -0.5], [2, 1, 0.5]]],
    [{ shape: 'torus', radius: 2, tube: 0.5 }, [[-2.5, -0.5, -2.5], [2.5, 0.5, 2.5]]],
    [{ shape: 'lathe', profile: [[0, -1], [2, 0], [1, 5]] }, [[-2, -1, -2], [2, 5, 2]]],
    [{ shape: 'extrude', outline: [[-1, 0], [4, 0], [0, 3]], depth: 2 }, [[-1, 0, -1], [4, 3, 1]]],
    [{ shape: 'tube', points: [[0, 0, 0], [3, 1, 0]], radius: 0.1, end: 0.5 }, [[-0.5, -0.5, -0.5], [3.5, 1.5, 0.5]]],
  ];
  for (const [solid, want] of cases) near(solidBounds(solid), want);
});

test('wrong parts are refused, and the message says what is right', () => {
  const p = new Play(blank()), solo = human('solo'), add = (part: object, more: object = {}) => p.do(solo, { type: 'change', change: { op: 'add', kind: 'characters', item: { id: 'thing', name: 'Thing', rig: 'object', path: [{ t: 0, v: [0, 0, 0] }], body: [{ pos: [0, 0, 0], material: '#888888', ...part }], ...more } } as unknown as Change });
  assert.throws(() => add({ shape: 'lathe', profile: [[-1, 0], [1, 1]] }), /profile.*\[\[radius, height\]/);
  assert.throws(() => add({ shape: 'extrude', outline: [[0, 0], [1, 1]], depth: 1 }), /at least 3 points/);
  assert.throws(() => add({ shape: 'tube', points: [[0, 0, 0]], radius: 0.1 }), /at least 2 points/);
  assert.throws(() => add({ shape: 'pyramid' }), /lathe/);
  assert.throws(() => add({ shape: 'box', size: [1, 1, 1], material: 'velvet:#112233' }), /cloth/);
  assert.throws(() => add({ shape: 'box', size: [1, 1, 1] }, { rig: 'mannequin', attach: ['wings'] }), /fedora/);
  add({ shape: 'blob', radius: 1, rough: 0.5, seed: 2, material: 'glow:#ff8833' });
  assert.equal(p.data.scene.characters.length, 1);
});
