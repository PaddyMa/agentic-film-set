// Fine figures and big sets outdoors: what is accepted, and what a hand does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Change } from '../types.ts';
import { evaluate } from '../evaluate.ts';
import { FINE, SIMPLE_ONLY, WEAR } from '../wear.ts';
import { blank, human, Play } from './helpers.ts';

const play = () => { const p = new Play(blank()); return { p, add: (change: object) => p.do(human('solo'), { type: 'change', change: change as Change }) }; };
const person = (id: string, attach: string[], x = 0) => ({ op: 'add', kind: 'characters', item: { id, name: id, rig: 'mannequin', path: [{ t: 0, v: [x, 0, 0] }], attach } });

test('a fine figure says which clothes only the simple one has', () => {
  const { p, add } = play();
  add(person('ann', ['fine', 'woman', 'waves', 'robe', 'cape']));
  add(person('bob', ['hair', 'tie']));
  assert.throws(() => add(person('cat', ['crowd', 'tie', 'scarf'])), /"crowd".*cannot wear "tie", "scarf"/);
  assert.throws(() => add({ op: 'entity', id: 'bob', set: { attach: ['crown', 'tie'] } }), /"crown".*"tie"/);
  assert.equal(p.data.scene.characters.length, 2);
  for (const name of [...Object.keys(FINE), ...SIMPLE_ONLY]) assert.ok(Object.hasOwn(WEAR, name), name);
});

test('a hand closes around what it holds, and only then', () => {
  const { p, add } = play();
  add(person('ann', ['fine']));
  add({ op: 'add', kind: 'characters', item: { id: 'cup', name: 'Cup', rig: 'object', path: [{ t: 0, v: [2, 0, 0] }], body: [{ shape: 'box', size: [0.1, 0.1, 0.1], pos: [0, 0, 0], material: '#333333' }], held: [{ t0: 1, t1: 2, by: 'ann', hand: 'l' }] } });
  assert.equal(evaluate(p.data.scene, 0.5).characters.ann.grip, undefined);
  assert.deepEqual(evaluate(p.data.scene, 1.5).characters.ann.grip, { l: true });
});

test('a sky, suns that stand in it, and shadows over a big set', () => {
  const { p, add } = play(), e = { background: '#223344', fog: { color: '#d9c9a8', density: 0.001 }, exposure: 1 };
  add({ op: 'environment', environment: { ...e, sky: { top: '#5b7fa6' } } });
  assert.deepEqual(p.data.scene.environment.sky, { top: '#5b7fa6' });
  assert.throws(() => add({ op: 'environment', environment: { ...e, sky: { top: 'blue' } } }), /a sky is \{top/);
  add({ op: 'environment', environment: e });
  assert.equal(p.data.scene.environment.sky, undefined);
  const sun = (id: string, more: object) => add({ op: 'add', kind: 'lights', item: { id, type: 'sun', color: '#ffffff', intensity: 2, pos: [1, 1, 0], target: [0, 0, 0], ...more } });
  sun('big', { disc: 2.5, area: 80, shadow: 2048 });
  assert.throws(() => sun('wide', { disc: 90 }), /disc.*at most 60/);
  assert.throws(() => sun('none', { area: 0 }), /area.*above 0/);
});
