import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blank } from './helpers.ts';
import type { ProjectData } from '../types.ts';
import { applyChange, layersOf, undoOf, valueBefore } from '../changes.ts';
import { handover, pieceTimes } from '../handover.ts';
import { buildPrompt, modelsFor } from '../prompt.ts';
import { fingerprintAll, hashesOf } from '../fingerprint.ts';

const camera = (z: number) => ({ fov: 40, pos: { keys: [{ t: 0, v: [0, 1.6, z] }] }, look: { keys: [{ t: 0, v: [0, 1.2, 0] }] } });
function film(): ProjectData {
  let d = blank();
  const put = (c: object) => { d = applyChange(d, c as never); };
  put({ op: 'shot.add', shot: { id: 'A', t0: 0, t1: 3, desc: 'wide', camera: camera(8), lines: [{ who: 'guard', text: 'Halt!', t: 1 }] } });
  put({ op: 'shot.add', shot: { id: 'B', t0: 3, t1: 5.4, desc: 'close', camera: camera(2.5) } });
  put({ op: 'add', kind: 'characters', item: { id: 'guard', name: 'Guard', height: 1.8 } });
  put({ op: 'add', kind: 'set', item: { id: 'wall', shape: 'box', size: [10, 4, 0.2], pos: [0, 2, -2] } });
  for (const i of [1, 2]) put({ op: 'add', kind: 'set', item: { id: `iron-gate-${i}`, shape: 'box', size: [1, 3, 0.2], pos: [i * 1.2 - 1.8, 1.5, -1] } });
  return d;
}

test('the handover says in numbers what the previs shows', () => {
  const d = film(); d.comments.push({ id: 'n1', time: '', by: { kind: 'human', name: 'Ann', role: 'director' }, shot: 'B', layer: null, t: 4, x: null, y: null, text: 'Closer', resolvedBy: null }, { id: 'n2', time: '', by: { kind: 'human', name: 'Ann', role: 'director' }, shot: 'B', layer: null, t: 4, x: null, y: null, text: 'Done', resolvedBy: 'Bo' });
  const scene = { duration: 5.4 }, { t0, t1 } = pieceTimes(scene, 0, 5.4, { handles: 0.5 }), h = handover(d, ['A', 'B'], t0, t1);
  assert.deepEqual(h.cuts, [{ at: 3, frame: 3 * d.project.fps, to: 'B' }]);
  const [a, b] = h.shots, tall = (s: typeof a) => s.inPicture!.find(x => x.what === 'Guard')!.tall;
  assert.ok(tall(b) > tall(a) && tall(a) > 15 && tall(a) < 45, `${tall(a)} then ${tall(b)}`);
  assert.deepEqual([a.lines![0].from, a.lines![0].who, a.lines![0].measured], [1, 'Guard', false]);
  assert.equal(a.camera!.lens, 40); assert.equal(a.camera!.end, undefined, 'a camera that stands is said once');
  assert.ok(a.inPicture!.some(x => x.what === 'wall' && x.metres[1] === 4));
  assert.deepEqual(h.openNotes.map(n => n.text), ['Closer']);
});

test('a piece can be made exactly as long as a model wants it', () => {
  assert.deepEqual(pieceTimes({ duration: 20 }, 5, 9.4, { handles: 0.5 }), { t0: 4.5, t1: 9.9 });
  const p = pieceTimes({ duration: 20 }, 5, 9.4, { handles: 0.5, seconds: 5 }); assert.ok(Math.abs(p.t1 - p.t0 - 5) < 1e-9 && p.t0 < 5 && p.t1 > 9.4);
  const early = pieceTimes({ duration: 9.4 }, 0, 9.4, { handles: 0.5, seconds: 10 }); assert.deepEqual(early, { t0: 0, t1: 10 });
  assert.throws(() => pieceTimes({ duration: 20 }, 5, 9.4, { handles: 0, seconds: 4 }), /at least 5/);
  const whole = { id: 'm', name: 'M', minSeconds: 4, maxSeconds: 15, wholeSeconds: true };
  assert.match(modelsFor([whole], 9.4, '', 0)[0].problems![0], /"seconds": 10/); assert.equal(modelsFor([whole], 10, '', 0)[0].problems, undefined);
});

test('what is meant and what only stands in goes into the prompt', () => {
  let d = film(); const before = hashesOf(fingerprintAll(d)).A;
  assert.doesNotMatch(buildPrompt(d, ['A'], 0, 3, 'x.mp4').text, /From the previs/);
  const gates = { op: 'copy' as const, marks: { 'iron-gate-1': 'exact' as const, 'iron-gate-2': 'exact' as const } }, was = valueBefore(d, gates), plain = d;
  assert.deepEqual(layersOf(d, gates), ['art']); d = applyChange(d, gates);
  assert.deepEqual(applyChange(d, undoOf(gates, was)!).scene.set, plain.scene.set, 'it can be taken back');
  assert.throws(() => applyChange(d, { op: 'copy', marks: { nobody: 'exact' } }), /no person or thing "nobody"/);
  d = applyChange(d, { op: 'entity', id: 'guard', set: { copy: 'place' } });
  const { text } = buildPrompt(d, ['A'], 0, 3, 'x.mp4');
  assert.match(text, /exactly as the previs shows them: the iron gate\./); assert.match(text, /never their shape, clothes or colours: Guard\./);
  assert.throws(() => applyChange(d, { op: 'entity', id: 'guard', set: { copy: 'maybe' } }), /exact/);
  const now = hashesOf(fingerprintAll(d)).A;
  assert.deepEqual(Object.keys(now).filter(l => now[l as 'art'] !== before[l as 'art']).sort(), ['art', 'styling']);
});
