// The scene as a row of clips: directions and notes for a whole clip, one main take, single shots from another.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Change, Event } from '../types.ts';
import type { NewTake } from '../actions.ts';
import { clipsOf, countNotes, nameShots, takeNumber } from '../review.ts';
import { fingerprintAll } from '../fingerprint.ts';
import { shotStates } from '../status.ts';
import { buildPrompt, unsaid } from '../prompt.ts';
import { agent, human, load, Play } from './helpers.ts';

const change = (p: Play, c: Change) => p.do(human('solo'), { type: 'change', change: c });
/** The scene with its shots back to "nothing chosen", and one more take of all of them. */
function open() {
  const d = load(), base = d.takes.find(t => t.id === 'live-happywan-1')!, p = new Play({ ...d, board: {}, comments: [], requests: [], takes: [{ ...base, time: '2026-01-01T00:00:00Z' }] });
  p.do(human('solo'), { type: 'registerTake', take: { ...base, id: 'second', inputs: undefined } as unknown as NewTake, request: null });
  return { p, first: base.id };
}

test('a direction for the whole clip reaches all its shots and the prompt once, and nothing is out of date before it is written', () => {
  const p = new Play(), before = fingerprintAll(p.data), g = p.data.scene.segments[0], quiet = unsaid(p.data, g.shots);
  change(p, { op: 'segment.notes', segment: g.id, layer: 'sound', text: 'No music.' });
  assert.equal(p.data.scene.segments[0].notes?.sound, 'No music.');
  const after = fingerprintAll(p.data);
  for (const id of g.shots) { assert.notEqual(after[id].hashes.sound, before[id].hashes.sound); assert.equal(after[id].hashes.camera, before[id].hashes.camera); }
  const { text } = buildPrompt(p.data, g.shots, 0, 10.5);
  assert.equal(text.split('No music.').length, 2, 'said once');
  assert.ok(Object.values(quiet).some(l => l.includes('sound')) && !Object.values(unsaid(p.data, g.shots)).some(l => l.includes('sound')));
  // Taken back: everything is as it was.
  change(p, { op: 'segment.notes', segment: g.id, layer: 'sound', text: '' });
  assert.equal(p.data.scene.segments[0].notes, undefined);
  assert.deepEqual(Object.values(fingerprintAll(p.data)).map(f => f.hashes), Object.values(before).map(f => f.hashes));
});

test('directions of a clip belong to their layer and stay with the shots when the division changes', () => {
  const p = new Play(), g = p.data.scene.segments[0];
  const r = p.do(human('editor'), { type: 'change', change: { op: 'segment.notes', segment: g.id, layer: 'lighting', text: 'Cold.' } });
  assert.equal(r.applied, false, 'the editor asks the cinematographer');
  change(p, { op: 'segment.notes', segment: g.id, layer: 'lighting', text: 'Cold.' });
  const halves = [{ id: g.id, shots: g.shots.slice(0, 4) }, { id: 'later', shots: g.shots.slice(4), notes: { lighting: 'Warm.' } }];
  p.do(human('editor'), { type: 'change', change: { op: 'segments', segments: halves } });
  assert.deepEqual(p.data.scene.segments.map(x => x.notes?.lighting), ['Cold.', 'Cold.']);
});

test('a clip that waits for approval does not say it is being made', () => {
  const { p } = open(), g = p.data.scene.segments[0], state = () => clipsOf(p.data)[0].state;
  const r = p.do(agent('gensup'), { type: 'requestGeneration', shots: g.shots, redo: g.shots, t0: 0, t1: p.data.scene.duration, model: 'x', prompt: 'x', refs: [], cost: 1, count: 1 });
  assert.equal(state(), 'asked');
  const request = p.data.requests.at(-1)!;
  assert.equal(request.status, 'open', JSON.stringify(r));
  p.do(human('solo'), { type: 'decide', request: request.id, accept: true });
  assert.equal(state(), 'busy');
});

test('one main take, single shots from another, and the main take again', () => {
  const { p, first } = open(), all = p.data.scene.segments[0].shots;
  let c = clipsOf(p.data)[0];
  assert.deepEqual([c.state, c.main, c.takes.map(t => takeNumber(c, t.take.id))], ['choose', null, [2, 1]]);
  p.do(human('solo'), { type: 'sign', shots: all, take: first, asIs: true });
  p.do(human('solo'), { type: 'sign', shots: ['S3'], take: 'second' });
  c = clipsOf(p.data)[0];
  assert.deepEqual([c.state, c.main?.id, Object.entries(c.swapped).map(([s, t]) => [s, t.id])], ['picked', first, [['S3', 'second']]]);
  p.do(human('solo'), { type: 'sign', shots: all, take: 'second' });
  c = clipsOf(p.data)[0];
  assert.deepEqual([c.main?.id, c.swapped], ['second', {}]);
});

test('a take from before a change: signing says so, and signing it as it is rules that the change does not matter', () => {
  const { p, first } = open();
  p.do(human('solo'), { type: 'sign', shots: ['S3'], take: first, asIs: true });
  change(p, { op: 'shot.notes', shot: 'S3', layer: 'camera', text: 'Lower.' });
  assert.equal(clipsOf(p.data)[0].state, 'redo');
  assert.deepEqual(clipsOf(p.data)[0].changed, ['S3']);
  assert.throws(() => p.do(human('solo'), { type: 'sign', shots: ['S3'], take: first }), /changed after this take/);
  p.do(human('solo'), { type: 'sign', shots: ['S3'], take: first, asIs: true });
  const s = shotStates(p.data).S3;
  assert.deepEqual([s.status, s.entry.waivedBy, s.changed], ['locked', 'solo', []]);
  assert.ok((p.events as Event[]).some(e => e.type === 'waive' && e.target === 'S3'));
  assert.throws(() => p.do(agent('solo'), { type: 'sign', shots: ['S3'], take: first, asIs: true }), /never/);
});

test('notes on two levels: a person\'s note on a shot asks for a new one, a note on the whole clip or a check does not mark shots', () => {
  const { p, first } = open(), note = (more: object, by = human('solo')) => p.do(by, { type: 'comment', shot: 'S2', layer: null, t: 2.7, x: null, y: null, text: 'x', ...more });
  note({ whole: true }); note({}, agent('solo'));
  let c = clipsOf(p.data)[0];
  assert.deepEqual([c.state, c.redo, c.notes.whole.length, Object.keys(c.notes.shots)], ['choose', [], 1, ['S2']]);
  // About a take that is not the one shown: nothing to redo.
  note({ take: first, t: 3 });
  assert.deepEqual(clipsOf(p.data)[0].redo, []);
  // About the previs: the takes are not to blame.
  note({});
  assert.deepEqual(clipsOf(p.data)[0].redo, []);
  note({ take: clipsOf(p.data)[0].shown!.id, t: 3 });
  c = clipsOf(p.data)[0];
  assert.deepEqual([c.state, c.redo], ['redo', ['S2']]);
  // Once it is signed, what is left is for the editor.
  p.do(human('solo'), { type: 'sign', shots: p.data.scene.segments[0].shots, take: 'second' });
  assert.deepEqual([clipsOf(p.data)[0].state, clipsOf(p.data)[0].redo], ['picked', []]);
});

test('an instruction points at a clip and a second of it, and keeps doing so after renumbering', () => {
  const p = new Play();
  p.do(human('solo'), { type: 'instruct', shot: 'S3', t: 4, whole: true, take: 'live-happywan-1', text: 'Slower.' });
  const x = p.data.instructions.at(-1)!, start = p.data.scene.shots[0].t0;
  assert.deepEqual([x.segment, x.at, x.whole, x.shot, x.take], [p.data.scene.segments[0].id, 4 - start, true, 'S3', 'live-happywan-1']);
  assert.throws(() => p.do(human('solo'), { type: 'instruct', shot: 'S3', take: 'nothing', text: 'x' }), /no take/);
  p.do(human('solo'), { type: 'renumber' });
  assert.deepEqual([p.data.instructions.at(-1)!.segment, p.data.instructions.at(-1)!.shot], ['A01', 'A01c']);
});

test('what people told their agents counts as notes until they close it, and a recommended take is not a chosen one', () => {
  const { p, first } = open(), clip = () => clipsOf(p.data)[0], shots = clip().segment.shots;
  p.do(human('solo'), { type: 'instruct', text: 'Slower.', shot: shots[1], t: p.data.scene.shots[1].t0 });
  p.do(human('solo'), { type: 'instruct', text: 'Colder, all of it.', shot: shots[0], t: 0, whole: true });
  p.do(human('solo'), { type: 'instruct', text: 'The cup is gone.', shot: shots[1], t: p.data.scene.shots[1].t0, take: first });
  // Each version has its own: the previs two, the take one.
  assert.deepEqual([countNotes(clip(), null, shots[1]), countNotes(clip(), null), countNotes(clip(), first), countNotes(clip(), 'second')], [1, 2, 1, 0]);
  assert.equal(clip().told.whole.length, 1);
  assert.equal(clip().chosen, false);
  p.do(human('solo'), { type: 'sign', shots: [shots[0]], take: first, asIs: true });
  assert.equal(clip().chosen, true);
});

test('shots are named by their clip when all of it is meant', () => {
  const g = [{ id: 'A01', shots: ['A01a', 'A01b'] }, { id: 'A02', shots: ['A02a', 'A02b'] }];
  assert.equal(nameShots(g, ['A01b', 'A02a', 'A01a', 'elsewhere']), 'A01, A02a, elsewhere');
});
