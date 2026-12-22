// Things worn, eyes that follow, light that changes, things that grow and fade, and what they say in the prompt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Euler, Group, Quaternion, Vector3 } from 'three';
import type { Change, Vec3 } from '../types.ts';
import { cameraAt, evaluate } from '../evaluate.ts';
import { changedLayers, fingerprint, snapshotsOf } from '../fingerprint.ts';
import { buildPrompt, modelsFor, shouldShow, unsaid } from '../prompt.ts';
import { insertTime } from '../time.ts';
import { blank, human, Play } from './helpers.ts';

function scene() {
  const p = new Play(blank()), solo = human('solo'), add = (change: Change) => p.do(solo, { type: 'change', change });
  add({ op: 'add', kind: 'characters', item: { id: 'mei', name: 'Mei', height: 1.6, path: [{ t: 0, v: [0, 0, 0] }], yaw: 0.7, headTurn: [{ t: 0, v: [0.4] }] } } as unknown as Change);
  add({ op: 'add', kind: 'characters', item: { id: 'wan', name: 'Old Wan', path: [{ t: 0, v: [2, 0, 2] }] } } as unknown as Change);
  const thing = (id: string, more: object) => add({ op: 'add', kind: 'characters', item: { id, name: id, rig: 'object', path: [{ t: 0, v: [0, 0, 0] }], body: [{ shape: 'box', size: [0.3, 0.1, 0.3], pos: [0, 0, 0], material: '#222222' }], ...more } } as unknown as Change);
  thing('hat', { yaw: 0.3, held: [{ t0: 0, t1: 10, by: 'mei', on: 'head', offset: [0.02, 0.12, 0.01] }] });
  thing('fire', { path: [{ t: 0, v: [0, 1, -3] }], body: [{ shape: 'sphere', radius: 0.5, pos: [0, 0, 0], material: 'glow:#ff8833' }], scale: [{ t: 2, v: [0] }, { t: 3, v: [2], ease: 'linear' }], fade: [{ t: 4, v: [1] }, { t: 5, v: [0], ease: 'linear' }] });
  add({ op: 'add', kind: 'lights', item: { id: 'window', type: 'point', color: '#ffffff', intensity: 10, pos: [0, 2, 0], level: [{ t: 2, v: [1] }, { t: 2.2, v: [3], ease: 'step' }, { t: 4, v: [1] }] } } as unknown as Change);
  add({ op: 'shot.add', shot: { id: 'A01a', t0: 0, t1: 3, desc: 'They sit.', camera: { fov: 60, pos: { keys: [{ t: 0, v: [1, 1.6, 6] }] }, look: { keys: [{ t: 0, v: [1, 1.2, 0] }] } } } } as unknown as Change);
  add({ op: 'shot.add', shot: { id: 'A01b', t0: 3, t1: 6, desc: 'Fire.', camera: { fov: 60, pos: { keys: [{ t: 3, v: [1, 1.6, 6] }] }, look: { keys: [{ t: 3, v: [1, 1.2, 0] }] } } } } as unknown as Change);
  return { p, solo, add };
}

test('a hat sits on the head and turns with it, the way three.js would nest them', () => {
  const { p, add } = scene();
  add({ op: 'pose', name: 'bow', pose: { keys: [{ t: 0, joints: { hipsX: 0.2, spineX: 0.5, headX: 0.3, hipsY: 0.8 } }] } });
  add({ op: 'entity', id: 'mei', set: { actions: [{ t0: 0, clip: 'bow' }] } });
  const s = evaluate(p.data.scene, 1), mei = s.characters.mei, k = 1.6 / 1.7;
  const group = (parent: Group | null, pos: Vec3, rot: Vec3, scale = 1) => { const g = new Group(); g.position.set(...pos); g.rotation.set(...rot); g.scale.setScalar(scale); parent?.add(g); return g; };
  const root = group(null, mei.pos, mei.rot, k), hips = group(root, [0, mei.pose.hipsY, 0], [mei.pose.hipsX, 0, 0]), spine = group(hips, [0, 0, 0], [mei.pose.spineX, 0, 0]), head = group(spine, [0, 0.62, 0], [mei.pose.headX, mei.pose.headY, 0]);
  const hat = group(head, [0.02 / k, 0.1 + 0.12 / k, 0.01 / k], [0, 0.3, 0]);
  root.updateMatrixWorld(true);
  const at = hat.getWorldPosition(new Vector3()), q = hat.getWorldQuaternion(new Quaternion()), got = s.characters.hat;
  assert.ok(at.distanceTo(new Vector3(...got.pos)) < 1e-9, `${at.toArray()} vs ${got.pos}`);
  assert.ok(q.angleTo(new Quaternion().setFromEuler(new Euler(...got.rot))) < 1e-6);
  assert.throws(() => add({ op: 'entity', id: 'hat', set: { held: [{ t0: 0, t1: 1, by: 'mei', on: 'head', hand: 'r' }] } }), /Instead of "hand"/);
});

test('eyes go to whoever is looked at, as far as a neck goes, and the prompt says so', () => {
  const { p, add } = scene();
  add({ op: 'entity', id: 'mei', set: { gaze: [{ t: 1, at: 'wan' }, { t: 4, at: null }] } });
  const yaw = (t: number) => evaluate(p.data.scene, t).characters.mei.pose.headY;
  assert.equal(yaw(0.5), 0.4);
  assert.ok(Math.abs(yaw(2) + 0.7 - Math.atan2(2, 2)) < 1e-9, 'body and head together point at him');
  assert.equal(yaw(5), 0.4);
  add({ op: 'entity', id: 'mei', set: { yaw: Math.PI } });
  assert.ok(Math.abs(yaw(2)) <= 1.35);
  const text = buildPrompt(p.data, ['A01a', 'A01b'], 0, 6).text;
  assert.match(text, /They sit\..*Eyes: Mei looks at Old Wan\./);
  assert.match(text, /Fire\..*Eyes: Mei looks at Old Wan\./);
  assert.throws(() => add({ op: 'entity', id: 'mei', set: { gaze: [{ t: 0, at: 'nobody' }] } }), /looks at "nobody"/);
});

test('a whole scene may be written in any order: two people look at each other', () => {
  const p = new Play(blank()), who = (id: string, at: string, x: number) => ({ id, name: id, layer: 'blocking' as const, rig: 'mannequin' as const, path: [{ t: 0, v: [x, 0, 0] }], gaze: [{ t: 0, at }] });
  const write = (b: string) => p.do(human('solo'), { type: 'change', change: { op: 'scene', content: { characters: [who('a', 'b', 0), who('b', b, 2)], shots: [{ id: 'A01a', t0: 0, t1: 2, desc: 'They look.' }] } } as unknown as Change });
  assert.throws(() => write('c'), /b: looks at "c"/);
  write('a');
  assert.equal(p.data.scene.characters.length, 2);
});

test('light, size and fading change over time, move along with inserted time, and only touch their own layer', () => {
  const { p, add } = scene(), at = (t: number, s = p.data.scene) => evaluate(s, t);
  assert.equal(at(2.1).levels.window, 1); assert.equal(at(2.3).levels.window > 2.9, true);
  assert.equal(at(1).characters.fire.visible, false); assert.equal(at(2.5).characters.fire.scale, 1);
  assert.equal(at(4.5).characters.fire.fade, 0.5); assert.equal(at(5).characters.fire.visible, false);
  const later = insertTime(p.data.scene, 1, 2);
  assert.equal(at(4.5, later).characters.fire.scale, 1); assert.equal(at(4.1, later).levels.window, 1);
  assert.deepEqual(cameraAt(p.data.scene.shots[0], at(0)).pos, [1, 1.6, 6]);
  const shot = p.data.scene.shots[0], before = fingerprint(p.data, shot);
  add({ op: 'entity', id: 'window', set: { level: [{ t: 1, v: [0] }] } });
  assert.deepEqual(changedLayers(fingerprint(p.data, p.data.scene.shots[0]), before.hashes, snapshotsOf({ x: before })), ['lighting']);
  assert.throws(() => add({ op: 'entity', id: 'mei', set: { scale: [{ t: 0, v: [2] }] } }), /for things/);
});

test('before it is generated: what nobody wrote, who should be there, which model takes it', () => {
  const { p, add } = scene();
  assert.deepEqual(unsaid(p.data, ['A01a']), { A01a: ['lighting', 'art', 'styling', 'sound'] });
  add({ op: 'shot.notes', shot: 'A01a', layer: 'lighting', text: 'Dim.' });
  add({ op: 'shot.set', shot: 'A01a', set: { lines: [{ who: 'mei', text: 'Tea?' }] } });
  assert.deepEqual(unsaid(p.data, ['A01a']).A01a, ['art', 'styling']);
  assert.deepEqual(shouldShow(p.data, ['A01a']), { A01a: ['Mei', 'Old Wan'] });
  const [a, b] = modelsFor([{ id: 'a', name: 'A', minSeconds: 4, maxSeconds: 30, maxPrompt: 5, costPerSecond: 2 }, { id: 'b', name: 'B', minSeconds: 2, maxSeconds: 9 }], 6, 'too long', 1);
  assert.match(a.problems![0], /8 characters, it takes 5/); assert.equal(a.estimatedCost, 12); assert.equal(b.problems, undefined);
});

test('an upright film says so in the prompt; a scene may have its own shape', () => {
  const { p } = scene(), text = (aspect: [number, number], own?: [number, number]) => buildPrompt({ ...p.data, project: { ...p.data.project, aspect }, scene: { ...p.data.scene, aspect: own } }, ['A01a'], 0, 3).text;
  assert.match(text([9, 16]), /^Format\nUpright picture, 9:16/);
  assert.doesNotMatch(text([16, 9]), /Format/);
  assert.doesNotMatch(text([9, 16], [16, 9]), /Format/);
});
