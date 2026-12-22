// Building a scene from nothing, dividing it, and taking back what an agent did.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Change, Instruction } from '../types.ts';
import { Refused, spread } from '../actions.ts';
import { shotStates } from '../status.ts';
import { evaluate, handAt } from '../evaluate.ts';
import { agent, blank, human, Play } from './helpers.ts';

const solo = human('solo'), change = (c: Change) => ({ type: 'change' as const, change: c });
const shot = (id: string, t0: number, t1: number, more = {}) => ({ op: 'shot.add' as const, shot: { id, t0, t1, desc: `${id} happens`, ...more } });

function kitchen(): Play {
  const p = new Play(blank());
  for (const c of [
    { op: 'asset', asset: { id: 'mei', kind: 'character', name: 'Mei', figure: { rig: 'mannequin', height: 1.6 } } },
    { op: 'add', kind: 'set', item: { id: 'floor', shape: 'plane', size: [6, 6], pos: [0, 0, 0] } },
    { op: 'add', kind: 'characters', item: { id: 'mei', path: [{ t: 0, v: [0, 0, 0] }, { t: 8, v: [2, 0, 0], ease: 'linear' }] } },
    { op: 'add', kind: 'lights', item: { id: 'day', type: 'sky', color: '#ffffff', ground: '#444444', intensity: 2 } },
    shot('A', 0, 3), shot('B', 3, 6), shot('C', 6, 8),
  ] as Change[]) p.do(solo, change(c));
  return p;
}

test('a scene grows from nothing, one change at a time', () => {
  const p = kitchen(), { scene } = p.data;
  assert.equal(scene.characters[0].height, 1.6, 'the figure comes from the library');
  assert.equal(scene.duration, 8);
  assert.deepEqual(scene.segments.map(g => g.shots), [['A', 'B', 'C']]);
  assert.ok(Object.values(shotStates(p.data)).every(s => s.status === 'draft'));
});

test('mistakes say how to put them right', () => {
  const p = kitchen(), bad = (c: unknown, why: RegExp) => assert.throws(() => p.do(solo, change(c as Change)), why);
  bad({ op: 'add', kind: 'set', item: { id: 'x', shape: 'box', size: [1, 1], pos: [0, 0, 0] } }, /"size".*3 numbers above 0/);
  bad({ op: 'add', kind: 'set', item: { id: 'x', shape: 'box', size: [1, 1, 1], position: [0, 0, 0], pos: [0, 0, 0] } }, /"position" is not known here. It can have: .*pos/);
  bad({ op: 'add', kind: 'set', item: { id: 'x', shape: 'pyramid', pos: [0, 0, 0] } }, /box, cylinder, sphere/);
  bad({ op: 'entity', id: 'mei', set: { actions: [{ t0: 0, clip: 'dance' }] } }, /"pose" change/);
  bad({ op: 'pose', name: 'dance', pose: { keys: [{ t: 0, joints: { knee: 1 } }] } }, /Joints: hipsY/);
  bad({ op: 'shot.camera', shot: 'A', camera: { fov: 40, pos: [0, 1, 2], look: [0, 0, 0] } }, /"keys"/);
  bad(shot('D', 7, 9), /overlaps C/);
  bad({ op: 'paint' }, /no change called "paint"/);
});

test('making room in the middle leaves every other shot as it was', () => {
  const p = kitchen();
  p.do(solo, change({ ...shot('A2', 3, 4.5), push: true }));
  assert.deepEqual(p.data.scene.shots.map(s => [s.id, s.t0]), [['A', 0], ['A2', 3], ['B', 4.5], ['C', 7.5]]);
  p.do(solo, change({ op: 'shot.remove', shot: 'A2', close: true }));
  assert.deepEqual(p.data.scene.shots.map(s => [s.id, s.t0]), [['A', 0], ['B', 3], ['C', 6]]);
  // In a finished film nothing has to be made again because of it.
  const film = new Play(), at = film.data.scene.shots[4].t0;
  film.do(solo, change({ ...shot('S4b', at, at + 2), push: true }));
  assert.deepEqual(Object.entries(shotStates(film.data)).filter(([, x]) => x.status !== 'locked').map(([id]) => id), ['S4b']);
  film.do(solo, change({ op: 'shot.remove', shot: 'S4b', close: true }));
  assert.ok(Object.values(shotStates(film.data)).every(x => x.status === 'locked'));
});

test('one generation stays inside one segment', () => {
  const p = kitchen();
  p.do(solo, change({ op: 'segments', segments: [{ id: 'G1', shots: ['A'] }, { id: 'G2', shots: ['B', 'C'] }] }));
  const ask = { type: 'requestGeneration' as const, model: 'x', prompt: 'x', refs: [], cost: 1 };
  assert.throws(() => p.do(solo, { ...ask, shots: ['A', 'B'], redo: ['A'], t0: 0, t1: 6 }), /different segments/);
  assert.equal(p.do(solo, { ...ask, shots: ['B', 'C'], redo: ['B', 'C'], t0: 3, t1: 8 }).status, 'accepted');
  assert.throws(() => p.do(solo, change({ op: 'segments', segments: [{ id: 'G1', shots: ['A', 'C'] }, { id: 'G2', shots: ['B'] }] })), /story order/);
});

test('scenes: added, renamed, moved, cut from the film', () => {
  const p = new Play(blank());
  assert.equal(p.do(solo, { type: 'sceneAdd', scene: { name: 'Two' } }).scene, 's02');
  assert.equal(p.last.created![0].id, 's02');
  p.do(solo, { type: 'sceneMove', scene: 's02', after: null });
  p.do(solo, { type: 'sceneSet', scene: 's01', set: { omitted: true } });
  assert.deepEqual(p.data.project.scenes.map(s => [s.id, !!s.omitted]), [['s02', false], ['s01', true]]);
  assert.throws(() => p.do(human('dit'), { type: 'sceneAdd', scene: { name: 'Three' } }), Refused);
});

test('a film-wide change reaches the shots of another scene, with its author', () => {
  const p = new Play(), old = p.data.settings.find(s => s.layer === 'styling' && s.appliesTo.length)!, { data, hit } = spread(p.data, { op: 'setting', setting: { ...old, text: 'All in red.' } }, human('art'), 'New costume.', '2026-12-22T00:00:00.000Z');
  assert.ok(hit.length);
  assert.equal(data.board[hit[0]].reopened!.role, 'art');
  assert.equal(shotStates(data)[hit[0]].status, 'stale');
});

const told = (p: Play, role = 'solo'): string => p.do(human(role), { type: 'instruct', text: 'Do it.' }).instruction as string;
const now = '2026-12-22T00:00:00.000Z', item = (p: Play, id: string): Instruction => p.data.instructions.find(x => x.id === id)!;

test('an agent works on an instruction with the rights of whoever gave it', () => {
  const p = new Play(), id = told(p, 'dp'), cam = p.data.scene.shots[4].camera;
  assert.equal(item(p, id).state, 'waiting');
  assert.throws(() => p.do(agent('director'), change({ op: 'shot.camera', shot: 'S5', camera: { ...cam, fov: 30 } }), now, id), /came from "dp"/);
  p.do(agent('dp'), change({ op: 'shot.camera', shot: 'S5', camera: { ...cam, fov: 30 } }), now, id);
  assert.deepEqual([p.last.did!.op, p.last.did!.shots], ['shot.camera', ['S5']]);
  assert.equal(p.do(agent('dp'), change({ op: 'entity', id: 'crate-1', set: { pos: [0, 0.3, -9] } }), now, id).applied, false);
  assert.ok(p.last.did!.request, 'what belongs to somebody else becomes a request');
  assert.throws(() => p.do(agent('dp'), { type: 'answer', instruction: id, state: 'done' }), /say what you did/);
  p.do(agent('dp'), { type: 'answer', instruction: id, state: 'done', text: 'Tighter lens.' });
  assert.throws(() => p.do(agent('dp'), { type: 'keep', instruction: id }), Refused);
  p.do(human('dp'), { type: 'reply', instruction: id, text: 'Tighter still.' });
  assert.equal(item(p, id).state, 'waiting', 'a reply puts it back on the list');
});

test('a thing goes where the hand goes, and rests on its path otherwise', () => {
  const p = new Play(blank()), add = (item: object) => p.do(solo, change({ op: 'add', kind: 'characters', item } as unknown as Change));
  add({ id: 'ann', name: 'Ann', height: 1.7, yaw: Math.PI / 2, path: [{ t: 0, v: [1, 0, 0] }, { t: 4, v: [3, 0, 0], ease: 'linear' }] });
  add({ id: 'bag', name: 'Bag', rig: 'object', body: [{ shape: 'box', size: [0.3, 0.3, 0.1], pos: [0, 0.15, 0], material: '#333' }], path: [{ t: 0, v: [5, 0, 0] }], held: [{ t0: 1, t1: 3, by: 'ann', hand: 'r', offset: [0, -0.3, 0] }] });
  const at = (t: number) => evaluate(p.data.scene, t).characters, near = (a: number[], b: number[]) => a.forEach((n, i) => assert.ok(Math.abs(n - b[i]) < 0.02, `${a} is not ${b}`));
  near(at(0).bag.pos, [5, 0, 0]);
  // The arm hangs down. She faces +x, so her right side is at -z.
  near(handAt(p.data.scene.characters[0], at(2).ann, 'r'), [2, 0.91, -0.2]);
  near(at(2).bag.pos, [2, 0.61, -0.2]);
  near(at(3).bag.pos, [5, 0, 0]);
  assert.throws(() => p.do(solo, change({ op: 'entity', id: 'bag', set: { held: [{ t0: 0, t1: 1, by: 'nobody', hand: 'r' }] } })), /held by "nobody"/);
  assert.throws(() => p.do(solo, change({ op: 'remove', id: 'ann' })), /held by "ann"/);
});

test('a message says which part of which thing is wrong', () => {
  const p = new Play(blank()), ball = { shape: 'sphere', radius: 1, pos: [0, 0, 0] };
  assert.throws(() => p.do(solo, change({ op: 'add', kind: 'characters', item: { id: 'cart', name: 'Cart', rig: 'object', body: [{ ...ball, material: '#999' }, { ...ball, material: 'gold' }] } } as unknown as Change)), /cart: "body" is not valid: part 2 of 2: "material" is not valid\. Expected a colour.*metal, puddle/);
  // A pet or a car can live in the library like a person.
  p.do(solo, change({ op: 'asset', asset: { id: 'cat', kind: 'character', name: 'Cat', figure: { rig: 'object', body: [{ ...ball, material: '#999' }] } } } as unknown as Change));
  p.do(solo, change({ op: 'add', kind: 'characters', item: { id: 'cat', path: [{ t: 0, v: [0, 1, 0] }] } } as unknown as Change));
  assert.equal(p.data.scene.characters[0].rig, 'object');
});

test('a new film: material and wishes, a list of scenes, and nothing is built before a person agrees', () => {
  const empty = blank(), p = new Play({ ...empty, project: { ...empty.project, scenes: [] } }), claude = agent('solo');
  assert.throws(() => p.do(solo, { type: 'start', begin: 'Go.' }), /Add something first/);
  assert.throws(() => p.do(claude, { type: 'start', wishes: 'x' }), Refused);
  assert.throws(() => p.do(human('dit'), { type: 'start', wishes: 'x' }), Refused);
  assert.throws(() => p.do(solo, { type: 'start', add: [{ name: 'x', file: '../x' }] }), /not allowed/);
  p.do(solo, { type: 'start', add: [{ name: 'Hamlet.fountain', file: 'Hamlet.fountain' }, { name: 'refs', path: '/refs', folder: true }, { name: 'refs', path: '/refs', folder: true }] });
  assert.deepEqual(p.data.project.start!.material.map(m => m.kind), ['script', 'folder'], 'the same thing is only listed once');
  assert.equal(p.do(solo, { type: 'start', remove: p.data.project.start!.material[0].id }).removed, 'Hamlet.fountain');
  p.do(solo, { type: 'start', wishes: 'Cold and quiet.', begin: 'Read it.' });
  p.do(solo, { type: 'start', begin: 'Read it.' });
  assert.equal(p.data.instructions.length, 1, 'handing it over twice is one instruction');

  const scene = { name: 'Midnight', synopsis: 'Two guards.', seconds: 40.4, clips: 2 }, propose = (scenes: object[]) => p.do(claude, { type: 'plan', scenes, people: ['Horatio'] } as never);
  assert.throws(() => propose([{ ...scene, synopsis: '' }]), /one or two sentences/);
  assert.throws(() => propose([{ ...scene, clips: 0 }]), /estimate/);
  const old = propose([scene]).plan as string, now = propose([scene, { ...scene, name: 'Dawn' }]).plan as string;
  assert.throws(() => p.do(claude, { type: 'agree', plan: now, build: 'all', text: 'Build.' }), Refused);
  assert.throws(() => p.do(solo, { type: 'agree', plan: old, build: 'all', text: 'Build.' }), /changed the list/);
  assert.equal(p.data.project.scenes.length, 0);
  p.do(solo, { type: 'agree', plan: now, build: 'first', text: 'Build the first.' });
  assert.deepEqual([p.data.project.scenes.map(s => `${s.id} ${s.name}`), p.last.created!.map(s => s.id), p.data.instructions.at(-1)!.text], [['s01 Midnight', 's02 Dawn'], ['s01', 's02'], 'Build the first.']);
  assert.throws(() => propose([scene]), /has its scenes already/);
});
