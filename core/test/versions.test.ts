import { test } from 'node:test';
import { clipsOf, countNotes } from '../review.ts';
import assert from 'node:assert/strict';
import { agent, blank, human, load, Play } from './helpers.ts';
import type { Change, ClipContent, ProjectData } from '../types.ts';
import { applyChange, dragChange, keepTheirOwn, undoOf, valueBefore } from '../changes.ts';
import { shotStates } from '../status.ts';
import { fingerprintAll, hashesOf } from '../fingerprint.ts';
import { checkScene, evaluate } from '../evaluate.ts';
import { asScene, currentVersion, differentClips, freeze, oddSets, splice, startVersions, versionsOf } from '../versions.ts';
import { eachWorld, inClip } from '../world.ts';
import { shiftTime } from '../time.ts';
import { Refused, takeBack } from '../actions.ts';
import { renameInScene } from '../numbering.ts';

/** The alley divided into three clips. */
const divided = (): ProjectData => { const d = load(), ids = d.scene.shots.map(s => s.id); return applyChange(d, { op: 'segments', segments: [{ id: 'A01', shots: ids.slice(0, 3) }, { id: 'A02', shots: ids.slice(3, 6) }, { id: 'A03', shots: ids.slice(6) }] }); };
const prints = (d: ProjectData) => hashesOf(fingerprintAll(d));
const stale = (d: ProjectData) => Object.entries(shotStates(d)).filter(([, s]) => s.status === 'stale').map(([id]) => id);
const director = human('director'), solo = human('solo');
/** Keeps the contents the server would write to files. */
class Shelf extends Play {
  files = new Map<string, ClipContent>();
  override do(...a: Parameters<Play['do']>) { const r = super.do(...a); for (const k of this.last.keep ?? []) { assert.ok(!this.files.has(k.file), 'a kept version is never written over'); this.files.set(k.file, structuredClone(k.content)); } return r; }
  use(clip: string, version: number, who = solo) { const v = versionsOf(this.data, clip).find(x => x.n === version); return this.do(who, { type: 'previsUse', clip, version, content: v?.file ? this.files.get(v.file) : undefined }); }
}

test('a kept clip put back is exactly the clip that was there', () => {
  for (const d of [divided(), load('illustrations')]) {
    for (const g of d.scene.segments) {
      const { scene, renamed } = splice(d.scene, g.id, structuredClone(freeze(d.scene, g.id)));
      assert.deepEqual(renamed, {});
      assert.deepEqual(prints({ ...d, scene }), prints(d), g.id);
      assert.ok(scene.segments.every(x => !x.world), 'the same set is shared again');
    }
  }
});

test('a kept clip plays on its own from 0, the same as in the scene', () => {
  const d = divided(), g = d.scene.segments.at(-1)!, c = freeze(d.scene, g.id), alone = asScene('x', c);
  assert.equal(alone.shots[0].t0, 0);
  assert.deepEqual(checkScene(alone), []);
  for (const t of [0, 0.7, 1.9]) assert.deepEqual(evaluate(alone, t).characters.gliese.pos.map(n => n.toFixed(4)), evaluate(d.scene, c.t0 + t).characters.gliese.pos.map(n => n.toFixed(4)));
  const there = shiftTime(shiftTime(d.scene, 3.5), -3.5);
  assert.deepEqual(prints({ ...d, scene: there }), prints(d));
});

test('versions: start one, go on working, go back, and the takes are up to date again', () => {
  const p = new Shelf(divided()), clip = p.data.scene.segments.find(g => g.shots.includes('S5'))!.id, others = p.data.scene.segments.filter(g => g.id !== clip).map(g => g.id);
  assert.equal(currentVersion(p.data, clip).n, 1);
  p.do(solo, { type: 'previsNew', clips: [clip], why: 'A lower camera' });
  assert.deepEqual(versionsOf(p.data, clip).map(v => [v.n, !!v.current, !!v.file, v.why]), [[1, false, true, ''], [2, true, false, 'A lower camera']]);
  assert.deepEqual(stale(p.data), [], 'nothing changed yet');
  const cam = p.data.scene.shots.find(s => s.id === 'S5')!.camera;
  p.do(solo, { type: 'change', change: { op: 'shot.camera', shot: 'S5', camera: { ...cam, fov: cam.fov + 12 } } });
  assert.deepEqual(stale(p.data), ['S5']);
  p.use(clip, 1);
  assert.deepEqual(stale(p.data), [], 'version 1 is what the takes were made from');
  assert.ok(p.data.scene.segments.every(g => !g.world));
  const r = p.use(clip, 2);
  assert.deepEqual(r.affected, ['S5']);
  assert.equal(p.data.board.S5.reopened?.note, `Previs ${clip} v1 → v2`);
  assert.deepEqual(versionsOf(p.data, clip).map(v => !!v.current), [false, true]);
  for (const o of others) assert.equal(versionsOf(p.data, o).length, 1);
  assert.throws(() => p.use(clip, 2), /in use already/);
  assert.throws(() => p.use(clip, 9), /has no version 9|content/);
});

test('a version of another length moves the clips after it, and names that are taken give way', () => {
  const p = new Shelf(divided()), [first] = p.data.scene.segments, after = p.data.scene.shots.find(s => !first.shots.includes(s.id))!;
  const was = prints(p.data), t0 = after.t0, s = p.data.scene.shots.find(x => x.id === first.shots[0])!;
  p.do(solo, { type: 'previsNew', clips: [first.id], why: 'Longer' });
  p.do(solo, { type: 'change', change: { op: 'shot.time', shot: s.id, t0: s.t0, t1: s.t1 + 1.5, ripple: true } });
  const start = (id: string) => p.data.scene.shots.find(x => x.id === id)!.t0;
  assert.equal(start(after.id), t0 + 1.5);
  p.use(first.id, 1);
  assert.ok(Math.abs(start(after.id) - t0) < 1e-6);
  assert.deepEqual(stale(p.data), []);
  assert.deepEqual(prints(p.data)[s.id], was[s.id]);
  p.use(first.id, 2);
  assert.ok(Math.abs(start(after.id) - t0 - 1.5) < 1e-6);
  // The same clip as a version of another one: its shots get names of their own.
  const other = p.data.scene.segments[1].id, content = structuredClone(freeze(p.data.scene, first.id));
  p.do(solo, { type: 'previsImport', clip: other, why: 'Tried here', from: { scene: 's01', clip: first.id }, content });
  const r = p.use(other, 2);
  assert.ok(Object.keys(r.renamed as object).length === content.shots.length);
  assert.deepEqual(checkScene(p.data.scene), []);
});

test('importing keeps the notes with their version, and changes nothing in the scene', () => {
  const p = new Shelf(divided()), from = divided(), clip = p.data.scene.segments[1].id, src = from.scene.segments[0], was = prints(p.data);
  const note = { id: 'n1', time: '', by: director, shot: src.shots[0], layer: null, t: 0.5, x: null, y: null, text: 'Too dark', resolvedBy: null };
  const r = p.do(solo, { type: 'previsImport', clip, why: 'From the old scene', from: { project: 'sets', scene: 's12' }, named: 'sets / s12', content: structuredClone(freeze(from.scene, src.id)), notes: [note, { ...note, id: 'n2', take: 't1' }] });
  assert.deepEqual([r.version, r.notes], [2, 1]);
  assert.deepEqual(prints(p.data), was);
  assert.equal(versionsOf(p.data, clip)[1].from, 'sets / s12');
  assert.ok(!clipsOf(p.data).some(c => Object.values(c.notes.shots).flat().some(x => x.text === 'Too dark')), 'not among the notes of the version in use');
  // On a version that is not in use a note can be about a shot of that version only.
  const strange = { ...structuredClone(freeze(from.scene, src.id)) };
  strange.shots = strange.shots.map(s => ({ ...s, id: `old-${s.id}` })); strange.segment = { ...strange.segment, shots: strange.segment.shots.map(s => `old-${s}`) };
  p.do(solo, { type: 'previsImport', clip, why: 'Other names', from: { scene: 's02' }, content: strange });
  p.do(director, { type: 'comment', shot: `old-${src.shots[0]}`, version: 3, layer: null, t: 1, x: null, y: null, text: 'Here' });
  assert.equal(p.data.comments.at(-1)!.version, 3);
  assert.throws(() => p.do(director, { type: 'comment', shot: `old-${src.shots[0]}`, layer: null, t: 1, x: null, y: null, text: 'Here' }), /no shot/);
  const x = p.data.comments.at(-1)!;
  p.use(clip, 3);
  const now = p.data.comments.find(c => c.id === x.id)!;
  assert.ok(Math.abs(now.t - 1 - p.data.scene.shots.find(s => s.id === now.shot)!.t0) < 1e-6, 'it moved with its clip');
  assert.ok(clipsOf(p.data).find(c => c.segment.id === clip)!.notes.shots[now.shot].some(c => c.id === x.id));
});

test('a clip can have a set of its own, share it, and lose it by going back', () => {
  const d = divided(), [a, b] = d.scene.segments, piece = d.scene.set[0].id, c: Change = { op: 'entity', id: piece, set: { pos: [9, 9, 9] }, clip: b.id };
  const one = applyChange(d, c);
  assert.equal(one.scene.set, d.scene.set, 'the rest of the scene keeps its set');
  assert.deepEqual(inClip(one.scene, b.id).set[0], { ...d.scene.set[0], pos: [9, 9, 9] });
  assert.equal(eachWorld(one.scene).length, 2);
  assert.deepEqual(oddSets(one.scene), [b.id]);
  assert.deepEqual(differentClips(d.scene, one.scene, d.project).filter(x => x !== b.id), []);
  const same = Object.entries(prints(one)).filter(([id]) => a.shots.includes(id));
  assert.deepEqual(same, Object.entries(prints(d)).filter(([id]) => a.shots.includes(id)));
  // Undoing brings the shared one back.
  const back = applyChange(one, undoOf(c, valueBefore(d, c))!);
  assert.ok(!back.scene.segments.some(g => g.world));
  const all = applyChange(one, { op: 'set.share', clip: b.id });
  assert.ok(!all.scene.segments.some(g => g.world));
  assert.deepEqual((all.scene.set[0] as { pos: number[] }).pos, [9, 9, 9]);
  assert.deepEqual(oddSets(all.scene), []);
  // What is changed for the whole scene also reaches it, except where it has something else.
  const other = d.scene.set[1].id, wide = applyChange(one, { op: 'entity', id: other, set: { pos: [1, 2, 3] } });
  assert.deepEqual((inClip(wide.scene, b.id).set[1] as { pos: number[] }).pos, [1, 2, 3]);
  const mine: Change = { op: 'entity', id: piece, set: { pos: [7, 7, 7] } };
  assert.deepEqual((inClip(applyChange(one, mine).scene, b.id).set[0] as { pos: number[] }).pos, [9, 9, 9]);
  assert.deepEqual([keepTheirOwn(one, mine), keepTheirOwn(one, { op: 'entity', id: other, set: { pos: [1, 2, 3] } })], [[b.id], []]);
  assert.ok(!applyChange(applyChange(one, { ...mine, set: { pos: [9, 9, 9] } }), { op: 'duration', duration: one.scene.duration }).scene.segments.some(g => g.world) , 'equal again, so it shares again');
  // Time that is put in moves both.
  const s = one.scene.shots[0], longer = applyChange(one, { op: 'shot.time', shot: s.id, t0: s.t0, t1: s.t1 + 2, ripple: true });
  assert.deepEqual(Object.entries(prints(longer)).filter(([id]) => id !== s.id).map(([id, h]) => [id, h.camera]), Object.entries(prints(one)).filter(([id]) => id !== s.id).map(([id, h]) => [id, h.camera]));
  assert.throws(() => applyChange(d, { ...c, clip: 'nope' } as Change), /no segment/);
  // The whole scene can be read, sent back, and is the same.
  const { id: _i, rev: _r, ...content } = one.scene;
  assert.deepEqual(prints(applyChange(one, { op: 'scene', content })), prints(one));
});

test('numbers and rights: renaming keeps versions, and whoever may not change a layer cannot switch it', () => {
  const p = new Shelf(divided()), clip = p.data.scene.segments.find(g => g.shots.includes('S5'))!.id;
  p.do(solo, { type: 'previsNew', clips: [clip], why: 'Try' });
  const cam = p.data.scene.shots.find(s => s.id === 'S5')!.camera;
  p.do(solo, { type: 'change', change: { op: 'shot.camera', shot: 'S5', camera: { ...cam, fov: 70 } } });
  assert.throws(() => p.use(clip, 1, human('sound')), Refused);
  const r = renameInScene(p.data, { S5: 'A01a' }, { [clip]: 'A01' });
  assert.deepEqual(r.versions!.map(v => [v.clip, v.shots.includes('S5')]), [['A01', true], ['A01', false]]);
  assert.throws(() => p.do(solo, { type: 'previsNew', clips: [], why: 'x' }), /which clips/);
  assert.throws(() => p.do(solo, { type: 'previsNew', clips: ['zz'], why: 'x' }), /no clip "zz"/);
});

test('a switch made for an instruction can be taken back', () => {
  const p = new Shelf(divided()), clip = p.data.scene.segments[0].id;
  p.do(solo, { type: 'previsNew', clips: [clip], why: 'Try' });
  const s = p.data.scene.shots[0];
  p.do(solo, { type: 'change', change: { op: 'shot.camera', shot: s.id, camera: { ...s.camera, fov: 77 } } });
  const { id: _i, rev: _r, ...before } = p.data.scene, print = prints(p.data);
  p.use(clip, 1);
  const r = takeBack(p.data, [p.last.did!], before);
  assert.deepEqual(r.kept, []);
  assert.deepEqual(prints(r.data), print);
});

test('notes on another version are counted there, not on the clip as it is now', () => {
  const p = new Play(divided()), clip = p.data.scene.segments[0].id, shot = p.data.scene.segments[0].shots[0];
  p.data = startVersions(p.data, p.data.scene, [clip], { why: 'Higher', by: 'claude', kind: 'agent', time: 't' }, () => 'k').data;
  const note = (id: string, version?: number) => ({ id, shot, t: null, text: 'x', by: 'director', kind: 'human' as const, time: 't', resolved: false, ...(version ? { version } : {}) });
  p.data = { ...p.data, comments: [note('a', 1), note('b', 2), note('c')] } as unknown as ProjectData;
  const c = clipsOf(p.data, shotStates(p.data)).find(x => x.segment.id === clip)!;
  assert.equal(c.version, 2);
  assert.deepEqual(c.others.map(o => [o.n, o.notes.map(n => n.id)]), [[1, ['a', 'c']]], 'a note from before there were versions is about the first');
  assert.equal(countNotes(c, 'previs:1'), 2);
});

test('dragging something in a clip with a set of its own moves it only there', () => {
  let d = divided();
  const [one, two] = d.scene.segments, thing = d.scene.set[0];
  d = applyChange(d, { op: 'entity', id: thing.id, set: { pos: [9, 0, 9] }, clip: two.id } as Change);
  const at = d.scene.shots.find(s => s.id === two.shots[0])!, c = dragChange(d, { what: 'entity', id: thing.id } as never, [1, 0, 0], at.t0 + 0.01)!;
  const after = applyChange(d, c);
  assert.deepEqual((inClip(after.scene, two.id).set.find(x => x.id === thing.id) as { pos: number[] }).pos, [10, 0, 9]);
  assert.deepEqual(inClip(after.scene, one.id).set.find(x => x.id === thing.id), thing);
});

test('the first version of an empty clip is not a version', () => {
  const d = blank(), one = applyChange(d, { op: 'shot.add', shot: { id: 'A', t0: 0, t1: 3, desc: 'x' } });
  assert.deepEqual(differentClips(d.scene, one.scene, d.project), []);
  const two = applyChange(one, { op: 'add', kind: 'props', item: { id: 'box', shape: 'box', size: [1, 1, 1], pos: [0, 0.5, 0] } });
  assert.deepEqual(differentClips(one.scene, two.scene, d.project), [], 'nothing had been built');
  const three = applyChange(two, { op: 'entity', id: 'box', set: { pos: [1, 0.5, 0] } });
  assert.deepEqual(differentClips(two.scene, three.scene, d.project), [three.scene.segments[0].id]);
  const r = startVersions(three, two.scene, [three.scene.segments[0].id], { why: 'Moved', by: 'claude', kind: 'agent', time: 't' }, () => 'k');
  assert.deepEqual((r.keep[0].content.world.props[0] as { pos: number[] }).pos, [0, 0.5, 0]);
  void agent;
});
