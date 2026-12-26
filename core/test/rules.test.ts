import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, human, load, models, Play } from './helpers.ts';
import type { Change, Character, ProjectData, Setting, Shot } from '../types.ts';
import { applyChange, dragChange, undoOf, valueBefore } from '../changes.ts';
import { visibleIn } from '../visibility.ts';
import { findScenes, sceneStage, shotStates, toMake } from '../status.ts';
import { reuse } from '../reuse.ts';
import { fingerprintAll } from '../fingerprint.ts';
import { todoFor } from '../todo.ts';
import { redoPlan } from '../segments.ts';
import { act, broughtBack, previewChange, Refused, type NewTake } from '../actions.ts';
import { buildPrompt } from '../prompt.ts';
import { matchCuts, shapeWarning } from '../cuts.ts';
import { reviewOf } from '../review.ts';
import { letter, slate } from '../numbering.ts';

const shot = (d: ProjectData, id: string) => d.scene.shots.find(s => s.id === id)!;
const stale = (d: ProjectData) => Object.entries(shotStates(d)).filter(([, s]) => s.status === 'stale').map(([id]) => id);
const hits = (d: ProjectData, c: Change) => previewChange(d, c).affected.map(a => a.shot);
const moveS5 = (d: ProjectData) => dragChange(d, { what: 'camera', shot: 'S5' }, [0.3, 0, 0], 5.5)!;
const droneText = (d: ProjectData, text = 'A flat rounded diamond, table-sized, four ducted fans.'): Change =>
  ({ op: 'setting', setting: { ...d.settings.find(s => s.id === 'drone-design')!, text } });
const throws = (f: () => unknown, re: RegExp, type: new (...a: never[]) => Error = Error) => assert.throws(f, e => e instanceof type && re.test((e as Error).message));

// ---------- Which shots a change reaches ----------

test('the demo opens with every shot locked', () => {
  for (const id of ['alley', 'illustrations']) for (const [k, s] of Object.entries(shotStates(load(id)))) assert.equal(s.status, 'locked', `${id} ${k}`);
});

test('moving the S5 camera reaches S5 only, in the camera layer', () => {
  const d = load();
  assert.deepEqual(previewChange(d, moveS5(d)).affected, [{ shot: 'S5', layers: ['camera'] }]);
});

test('designing the drone reaches only the shots that see it', () => {
  const d = load();
  const seen = d.scene.shots.filter(s => visibleIn(d.scene, s, 16 / 9).has('drone')).map(s => s.id);
  assert.deepEqual(seen, ['S5', 'S8']);
  assert.deepEqual(hits(d, droneText(d)), ['S5', 'S8']);
});

test('a walk change late in the scene leaves early shots alone', () => {
  const d = load(), c = dragChange(d, { what: 'entity', id: 'gliese' }, [0.4, 0, 0], 9.5)!;
  assert.deepEqual(hits(d, c).filter(id => ['S1', 'S2', 'S3', 'S4', 'S5'].includes(id)), []);
  assert.ok(hits(d, c).includes('S9'));
});

test('trimming a shot touches that shot only, and only its edit layer', () => {
  const d = load();
  assert.deepEqual(previewChange(d, { op: 'shot.time', shot: 'S1', t0: 0, t1: 2.3 }).affected, [{ shot: 'S1', layers: ['edit'] }]);
});

test('a light outside the frame still counts, a new look reaches everything', () => {
  const d = load(), all = d.scene.shots.map(s => s.id);
  assert.deepEqual(hits(d, { op: 'entity', id: 'gas', set: { intensity: 30 } }), all);
  assert.deepEqual(hits(d, { op: 'look', look: 'look-anime' }), all);
});

test('putting the old value back restores the lock by itself', () => {
  const d = load();
  for (const c of [moveS5(d), droneText(d), { op: 'shot.time', shot: 'S1', t0: 0, t1: 2.3 }, { op: 'look', look: 'look-anime' }, { op: 'shot.notes', shot: 'S7', layer: 'blocking', text: 'She blinks.' }] as Change[]) {
    const back = undoOf(c, valueBefore(d, c))!, changed = applyChange(d, c);
    assert.ok(stale(changed).length > 0);
    assert.deepEqual(stale(applyChange(changed, back)), []);
  }
});

test('dragging sets one key for a person, shifts the whole camera, and fallen crates keep their stack', () => {
  const d = load(), before = (d.scene.characters[0] as Character).path;
  const g = applyChange(d, dragChange(d, { what: 'entity', id: 'gliese' }, [0.5, 0, 0], 9)!).scene.characters[0].path;
  assert.equal(g.length, before.length + 1);
  assert.deepEqual(g.slice(0, before.length), before);
  const c = applyChange(d, dragChange(d, { what: 'entity', id: 'crate-5' }, [0, 0, 1], 6.3)!).scene.props[4];
  assert.deepEqual(c.pos, d.scene.props[4].pos);
  assert.equal(c.fall!.pos[2], -6.1);
});

test('nonsense never gets in', () => {
  const d = load(), bad: [Change, RegExp][] = [
    [{ op: 'entity', id: 'gas', set: { intensity: 'bright' } }, /not valid/],
    [{ op: 'entity', id: 'gas', set: { id: 'x' } }, /cannot be changed/],
    [{ op: 'entity', id: 'gas', set: { constructor: 1 } }, /not known here/],
    [{ op: 'entity', id: 'gliese', set: { path: [{ t: 0, v: [0, null, 0] }] } }, /not valid/],
    [{ op: 'entity', id: 'gliese', set: { path: [{ t: 2, v: [0, 0, 0] }, { t: 1, v: [0, 0, 0] }] } }, /time order/],
    [{ op: 'shot.time', shot: 'S2', t0: 2, t1: 3.3 }, /overlaps/],
    [{ op: 'shot.camera', shot: 'S5', camera: { ...shot(d, 'S5').camera, fov: 500 } }, /field of view/],
    [{ op: 'setting', setting: { ...d.settings[0], images: ['../../secret.png'] } as Setting }, /media\/refs/],
    [{ op: 'entity', id: 'nobody', set: { pos: [0, 0, 0] } }, /nothing in the scene/],
  ];
  for (const [c, re] of bad) throws(() => applyChange(d, c), re);
});

test('things that only drift into frame are not blamed on their department', () => {
  const d = load(), c = dragChange(d, { what: 'look', shot: 'S5' }, [0, -2.5, 0], 5.5)!;
  const seen = (x: ProjectData) => [...visibleIn(x.scene, shot(x, 'S5'), 16 / 9)].filter(id => id.startsWith('crate')).length;
  assert.ok(seen(applyChange(d, c)) > seen(d));
  assert.deepEqual(previewChange(d, c).affected, [{ shot: 'S5', layers: ['camera'] }]);
  // A new object that somebody put there is.
  assert.deepEqual(previewChange(d, { op: 'entity', id: 'crate-1', set: { fall: { t0: 3.25, dur: 0.55, pos: [0, 0.3, -7], rot: [0, 0, 0] } } }).affected.find(a => a.shot === 'S9')?.layers ?? ['art'], ['art']);
});

test('a person mid-run bends through the new point', () => {
  const d = load(), c = applyChange(d, dragChange(d, { what: 'entity', id: 'gliese' }, [0.3, 0, 0], 1.5)!);
  assert.deepEqual(stale(c).filter(id => !['S1', 'S2'].includes(id)), []);
});

// ---------- Redo pieces ----------

test('S5 and S8 become one 5.0–9.0 s piece, S6 and S7 ride along', () => {
  const d = load(), plan = redoPlan(d.scene.shots, ['S5', 'S8'], models[0]);
  assert.deepEqual(plan.segments, [{ shots: ['S5', 'S6', 'S7', 'S8'], redo: ['S5', 'S8'], t0: 5, t1: 9, tooLong: false, tooShort: false }]);
});

test('a short shot grows to the model minimum, a far one stays apart, a long run is split', () => {
  const shots = load().scene.shots, video = (n: number, len: number): Shot[] => Array.from({ length: n }, (_, i) => ({ ...shots[0], id: `V${i}`, t0: i * len, t1: (i + 1) * len }));
  const one = redoPlan(shots, ['S5'], models[0]).segments[0];
  assert.ok(one.t1 - one.t0 >= 2 && one.redo.length === 1);
  assert.equal(redoPlan(shots, ['S1', 'S9'], models[0]).segments.length, 2);
  assert.deepEqual(redoPlan(video(6, 10), video(6, 10).map(s => s.id), { minSeconds: 4, maxSeconds: 30 }).segments.map(s => s.shots.length), [3, 3]);
  assert.equal(redoPlan(video(1, 40), ['V0'], { minSeconds: 4, maxSeconds: 30 }).segments[0].tooLong, true);
  assert.deepEqual(redoPlan(shots, [], models[0]), { segments: [], couldMerge: [] });
});

test('a project without takes starts with everything to make', () => {
  const d = { ...load(), takes: [], board: {}, snapshots: {} };
  assert.deepEqual(redoPlan(d.scene.shots, toMake(shotStates(d)), models[0]).segments.map(s => [s.t0, s.t1, s.redo.length]), [[0, 10.5, 9]]);
  assert.deepEqual(toMake(shotStates(load())), []);
});

// ---------- Who may do what ----------

test('a change to someone else\'s layer becomes a request and changes nothing', () => {
  const p = new Play(), before = p.data;
  const r = p.do(human('dp'), { type: 'change', change: droneText(p.data), note: 'It has no design.' });
  assert.equal(r.applied, false);
  assert.deepEqual(r.askedOf, ['Art Director']);
  assert.deepEqual(p.data.settings, before.settings);
  assert.deepEqual(stale(p.data), []);
  throws(() => p.do(human('dp'), { type: 'decide', request: r.request as string, accept: true }), /no "approve on art"/, Refused);
  p.do(human('art'), { type: 'decide', request: r.request as string, accept: true });
  assert.deepEqual(stale(p.data), ['S5', 'S8']);
  assert.equal(p.data.board.S5.reopened!.by, 'dp');
});

test('asking for a decision: the approver fills it in while accepting', () => {
  const p = new Play(), empty: Change = { op: 'setting', setting: p.data.settings.find(s => s.id === 'drone-design')! };
  throws(() => p.do(human('dp'), { type: 'change', change: empty }), /changes nothing/);
  const r = p.do(human('dp'), { type: 'change', change: empty, note: 'Two models drew two drones. Please decide.' }), request = r.request as string;
  throws(() => p.do(human('art'), { type: 'decide', request, accept: true }), /Nothing is decided/);
  throws(() => p.do(human('art'), { type: 'decide', request, accept: true, change: { op: 'entity', id: 'crate-1', set: { pos: [0, 0, 0] } } }), /answer the request/);
  assert.deepEqual(todoFor(p.data, human('art')).map(t => t.kind), ['request']);
  assert.deepEqual(todoFor(p.data, human('dp')), []);
  p.do(human('art'), { type: 'decide', request, accept: true, change: droneText(p.data) });
  assert.deepEqual(stale(p.data), ['S5', 'S8']);
  // One change, one thing to look at.
  assert.deepEqual(todoFor(p.data, human('director')).map(t => t.kind === 'reopened' && [t.shots, t.changed]), [[['S5', 'S8'], ['art']]]);
});

test('a request goes out of date when the value moves', () => {
  const p = new Play(), r = p.do(human('dp'), { type: 'change', change: droneText(p.data) });
  p.do(human('art'), { type: 'change', change: droneText(p.data, 'Something else.') });
  throws(() => p.do(human('art'), { type: 'decide', request: r.request as string, accept: true }), /out of date/);
  p.do(human('art'), { type: 'decide', request: r.request as string, accept: false });
});

test('in solo mode the same change simply applies', () => {
  const p = new Play();
  assert.equal(p.do(human('solo'), { type: 'change', change: droneText(p.data) }).applied, true);
});

test('agents: never sign, never manage, and need a loan for the rest', () => {
  const p = new Play(), take = 'live-happywan-1';
  throws(() => p.do(agent('director'), { type: 'sign', shots: ['S1'], take }), /never "sign"/, Refused);
  throws(() => p.do(agent('solo'), { type: 'sign', shots: ['S1'], take }), /never "sign"/, Refused);
  throws(() => p.do(agent('director'), { type: 'setRole', role: p.data.project.roles[1] }), /never "manage"/, Refused);
  throws(() => p.do(agent('solo'), { type: 'recommend', shots: ['S1'], take: 'live-seedance-1' }), /Nobody has lent/, Refused);
  throws(() => p.do(agent('producer'), { type: 'lend', role: 'gensup', permission: 'spend', layers: [], within: [], maxCost: 9, expires: null }), /Only a person/, Refused);
  throws(() => p.do(human('director'), { type: 'lend', role: 'gensup', permission: 'sign', layers: [], within: [], maxCost: null, expires: null }), /never be lent/, Refused);
  throws(() => p.do(human('dp'), { type: 'lend', role: 'gensup', permission: 'approve', layers: ['art'], within: [], maxCost: null, expires: null }), /no "approve on art"/, Refused);
});

test('a loan is limited by shots, layers, time and money, and can be taken back', () => {
  const p = new Play();
  p.do(human('gensup'), { type: 'lend', role: 'editor', permission: 'review', layers: [], within: ['s01/S1', 's01/S2'], maxCost: null, expires: '2026-12-23T00:00:00.000Z' });
  const rec = (shots: string[]) => ({ type: 'recommend' as const, shots, take: 'live-seedance-1' });
  p.do(agent('editor'), rec(['S1']));
  throws(() => p.do(agent('editor'), rec(['S1', 'S5'])), /does not cover these shots/, Refused);
  throws(() => p.do(agent('gensup'), rec(['S1'])), /Nobody has lent/, Refused);
  throws(() => p.do(agent('editor'), rec(['S2']), '2026-12-24T00:00:00.000Z'), /expired/, Refused);
  p.do(human('director'), { type: 'revoke', delegation: p.data.project.delegations[0].id });
  throws(() => p.do(agent('editor'), rec(['S2'])), /revoked/, Refused);
});

const generation = (p: Play, cost: number) => ({ type: 'requestGeneration' as const, shots: ['S5', 'S6', 'S7', 'S8'], redo: ['S5', 'S8'], t0: 4.5, t1: 9.5, model: 'happywan', prompt: buildPrompt(p.data, ['S5', 'S6', 'S7', 'S8'], 4.5, 9.5).text, refs: [], cost });

test('spending: waits for a person, or passes inside a lent budget and is counted', () => {
  const p = new Play();
  assert.equal(p.do(agent('gensup'), generation(p, 80)).status, 'open');
  const q = new Play();
  q.do(human('producer'), { type: 'lend', role: 'gensup', permission: 'spend', layers: [], within: [], maxCost: 100, expires: null });
  assert.equal(q.do(agent('gensup'), generation(q, 80)).status, 'accepted');
  assert.equal(q.data.project.delegations[0].spent, 80);
  q.data = { ...q.data, requests: [] };
  assert.equal(q.do(agent('gensup'), generation(q, 30)).status, 'open');
  throws(() => q.do(agent('gensup'), generation(q, 1)), /already covers/);
});

test('one role must always be able to sign and manage', () => {
  const p = new Play();
  throws(() => p.do(human('director'), { type: 'removeRole', role: 'director' }), /must keep "sign"/);
  p.do(human('director'), { type: 'setRole', role: { id: 'showrunner', name: 'Showrunner', layers: {}, project: ['sign', 'manage'] } });
  p.do(human('director'), { type: 'removeRole', role: 'director' });
  assert.ok(!p.data.project.roles.some(r => r.id === 'director'));
});

// ---------- The whole line, as in the script ----------

const newTake: NewTake = {
  id: 'redo-1', t0: 4.5, t1: 9.5, file: 'takes/redo-1.mp4', original: 'redo-1.mp4', duration: 5, thumb: 'thumbs/redo-1.jpg', look: 'look-live', model: 'HappyWan',
  prompt: null, refs: [], seed: null, cost: 80, cuts: [{ shot: 'S5', in: 0.5, out: 1.5 }, { shot: 'S6', in: 1.5, out: 2.2 }, { shot: 'S7', in: 2.2, out: 2.9 }, { shot: 'S8', in: 2.9, out: 4.5 }],
};

test('from a camera move to a new signature', () => {
  const p = new Play(), status = (id: string) => shotStates(p.data)[id].status;
  p.do(human('dp'), { type: 'change', change: moveS5(p.data) });
  assert.deepEqual(stale(p.data), ['S5']);
  const r = p.do(human('dp'), { type: 'change', change: droneText(p.data) });
  p.do(human('art'), { type: 'decide', request: r.request as string, accept: true });
  const g = p.do(agent('gensup'), generation(p, 80));
  throws(() => p.do(agent('gensup'), { type: 'registerTake', take: newTake, request: g.request as string }), /open, not approved/);
  throws(() => p.do(agent('gensup'), { type: 'decide', request: g.request as string, accept: true }), /Nobody has lent/, Refused);
  p.do(human('producer'), { type: 'decide', request: g.request as string, accept: true });
  assert.deepEqual([status('S5'), status('S6'), status('S8')], ['generating', 'locked', 'generating']);
  p.do(agent('gensup'), { type: 'registerTake', take: newTake, request: g.request as string });
  assert.deepEqual([status('S5'), status('S6'), status('S8')], ['review', 'locked', 'review']);
  // Checking the cuts is optional now; it still works.
  p.do(human('gensup'), { type: 'confirmCuts', take: 'redo-1', cuts: newTake.cuts });
  p.do(human('gensup'), { type: 'trim', take: 'redo-1', shot: 'S5', in: 0.42, out: 1.5 });
  p.do(human('director'), { type: 'sign', shots: ['S5', 'S8'], take: 'redo-1' });
  for (const [id, s] of Object.entries(shotStates(p.data))) assert.equal(s.status, 'locked', id);
  assert.equal(p.data.board.S6.take, 'live-happywan-1');
  assert.ok(p.data.takes.some(t => t.id === 'live-happywan-1'), 'old takes stay');
  assert.ok(p.events.length >= 9);
});

test('a change made while the clip was being generated still shows', () => {
  const p = new Play();
  p.do(human('dp'), { type: 'change', change: moveS5(p.data) });
  const g = p.do(human('solo'), { ...generation(p, 1), redo: ['S5'] });
  p.do(human('dp'), { type: 'change', change: moveS5(p.data) });
  p.do(agent('gensup'), { type: 'registerTake', take: newTake, request: g.request as string });
  assert.equal(shotStates(p.data).S5.status, 'stale');
  p.do(human('gensup'), { type: 'confirmCuts', take: 'redo-1', cuts: newTake.cuts });
  throws(() => p.do(human('director'), { type: 'sign', shots: ['S5'], take: 'redo-1' }), /changed after this take/);
});

test('waiving a change locks the shot again, until the next change', () => {
  const p = new Play();
  p.do(human('dp'), { type: 'change', change: moveS5(p.data) });
  throws(() => p.do(human('dp'), { type: 'waive', shots: ['S5'] }), /no "review"/, Refused);
  p.do(human('gensup'), { type: 'waive', shots: ['S5'], note: 'Cannot see it.' });
  assert.equal(shotStates(p.data).S5.status, 'locked');
  assert.equal(p.data.board.S5.waivedBy, 'gensup');
  p.do(human('dp'), { type: 'change', change: moveS5(p.data) });
  assert.equal(shotStates(p.data).S5.status, 'stale');
});

// ---------- Stills, prompt, cuts, playbook ----------

test('the still project follows the same rules', () => {
  const p = new Play('illustrations');
  p.do(human('dp'), { type: 'change', change: { op: 'shot.option', shot: 'P1', option: 'A' } });
  assert.deepEqual(shotStates(p.data).P1.changed, ['camera']);
  assert.equal(shot(p.data, 'P1').camera.fov, 34);
  throws(() => p.do(human('director'), { type: 'sign', shots: ['P1'], take: 'ch14-first' }), /not kept/);
  p.do(human('dp'), { type: 'change', change: { op: 'shot.option', shot: 'P1', option: 'C' } });
  assert.equal(shotStates(p.data).P1.status, 'locked');
});

test('the prompt says what each reference is for, and names what nobody designed', () => {
  const d = load(), b = buildPrompt(d, ['S5', 'S6', 'S7', 'S8'], 4.5, 9.5, 'ref.mp4');
  assert.deepEqual(b.refs.map(r => r.file), ['ref.mp4', 'refs/gliese-live.jpg', 'refs/effie-live.jpg'], 'Effie drops behind the wall in the first moment of S5');
  assert.deepEqual(b.undecided, ['Drone']);
  assert.match(b.text, /- 0\.5–1\.5 s: Wide, low angle/);
  assert.match(b.text, /1\. Use it only for camera/);
  assert.ok(!b.text.includes('undefined') && !b.text.includes('null'));
});

test('a reference of a person keeps its name label and height ruler, clothes and things do not', () => {
  const d = load(), at = ['S5', 'S6', 'S7', 'S8'], people = 'Ignore pose, framing, background and any other text. The name label and height ruler identify the person and set their height relative to others; do not draw them into the image.', things = 'Ignore pose, framing, background and any text.';
  const sheet = (layer: 'styling' | 'art') => ({ ...structuredClone(d.settings[0]), id: 'sheet', layer, title: 'sheet', text: '', images: ['refs/sheet.jpg'], appliesTo: ['effie'], look: undefined, scenes: undefined });
  const ignored = (layer: 'styling' | 'art', kind: 'character' | 'prop') => buildPrompt({ ...d, library: [...d.library.filter(a => a.id !== 'effie'), { id: 'effie', kind, name: 'Effie' }], settings: [sheet(layer)] }, at, 4.5, 9.5).text.split('\n').find(l => l.includes('how sheet looks'))!;
  assert.ok(ignored('styling', 'character').endsWith(people));
  assert.ok(ignored('styling', 'prop').endsWith(things));
  assert.ok(ignored('art', 'prop').endsWith(things));
  assert.match(buildPrompt(d, at, 4.5, 9.5).text, /- Text, captions, labels or watermarks in the picture\./);
});

test('cuts: small drift is followed, extra and missing cuts are reported', () => {
  const s = load().scene.shots, jump = (...t: number[]) => t.map(x => ({ t: x, score: 0.3 }));
  const ok = matchCuts(jump(2.625, 3.333, 4.333, 5.042, 6.042, 6.708, 7.458, 9.042), s, { t0: 0, t1: 10.5 }, 11.042);
  assert.deepEqual(ok.warnings, []);
  assert.deepEqual(ok.cuts, load().takes[0].cuts);
  const extra = matchCuts(jump(1.458, 2.625, 3.292, 4.292, 5, 6, 6.667, 7.333, 9), s, { t0: 0, t1: 10.5 }, 11.042);
  assert.deepEqual(extra.warnings, ['Unplanned cut at 1.46 s.']);
  const part = matchCuts(jump(1.54, 2.2, 2.9), s.slice(4, 8), { t0: 4.5, t1: 9.5 }, 5);
  assert.deepEqual(part.cuts.map(c => [c.shot, c.in, c.out]), [['S5', 0.5, 1.54], ['S6', 1.54, 2.2], ['S7', 2.2, 2.9], ['S8', 2.9, 4.5]]);
  const edges = matchCuts([{ t: 0.458, score: 0.5 }, ...jump(1.54, 2.2, 2.9), { t: 4.58, score: 0.5 }], s.slice(4, 8), { t0: 4.5, t1: 9.5 }, 5);
  assert.deepEqual([edges.cuts[0].in, edges.cuts[3].out, edges.warnings], [0.458, 4.58, []], 'cuts at the edge of the spare length are used, not reported');
  assert.equal(matchCuts([], s.slice(0, 2), { t0: 0, t1: 3.3 }, 2).warnings.length, 1);
});

test('agents offer playbook lines, the supervisor takes them in', () => {
  const p = new Play(), r = p.do(agent('gensup'), { type: 'playbook', text: 'Short handles\nhelp.' });
  assert.equal(r.applied, false);
  p.do(human('gensup'), { type: 'decide', request: r.request as string, accept: true });
  assert.ok(p.data.playbook.endsWith('- Short handles help.\n'));
});

// ---------- Found in the chapter 13 test ----------

test('alone on a project, a person lends to their own agent, and the agent may then take in a clip', () => {
  const p = new Play();
  p.do(human('solo'), { type: 'lend', role: 'solo', permission: 'review', layers: [], within: [], maxCost: null, expires: null });
  const take: NewTake = { ...p.data.takes[0], id: 'lovart-1', request: undefined } as unknown as NewTake;
  p.do(agent('solo'), { type: 'registerTake', take, request: null });
  assert.ok(p.data.takes.some(t => t.id === 'lovart-1'));
  throws(() => p.do(agent('solo'), { type: 'sign', shots: ['S1'], take: 'lovart-1' }), /never "sign"|Agents can never/, Refused);
});

test('a take put forward that a translation made out of date: one ruling clears it, wording changes come as one card', () => {
  const d = load(), first = d.takes[0];
  // S1 has no take in use, only this one put forward.
  const p = new Play({ ...d, board: { ...d.board, S1: { ...d.board.S1, take: null, signedBy: null, signedAt: null, candidate: { take: first.id, by: 'claude', note: '' } } } });
  assert.equal(shotStates(p.data).S1.status, 'review');
  p.do(agent('solo'), { type: 'change', change: { op: 'shot.notes', shot: 'S1', layer: 'camera', text: 'Said in other words.' }, wording: true });
  p.do(agent('solo'), { type: 'change', change: { op: 'shot.notes', shot: 'S2', layer: 'blocking', text: 'Same meaning, new words.' }, wording: true });
  assert.equal(shotStates(p.data).S1.status, 'stale');
  const cards = todoFor(p.data, human('solo')).filter(t => t.kind === 'reopened');
  assert.equal(cards.length, 1);
  assert.ok(cards[0].kind === 'reopened' && cards[0].wording && cards[0].shots.includes('S1') && cards[0].shots.includes('S2'));
  p.do(human('solo'), { type: 'waive', shots: ['S1', 'S2'], note: 'Only translated.' });
  assert.equal(shotStates(p.data).S1.status, 'review');
  // The ruling holds when the take is signed.
  p.do(human('solo'), { type: 'sign', shots: ['S1'], take: first.id });
  assert.equal(shotStates(p.data).S1.status, 'locked');
});

test('the film name and notice belong to whoever manages; an agent is told to ask', () => {
  const p = new Play();
  throws(() => p.do(agent('solo'), { type: 'film', set: { name: 'Other' } }), /ask the person/, Refused);
  p.do(human('solo'), { type: 'film', set: { name: 'Other', notice: 'Demo only.' } });
  assert.equal(p.data.project.notice, 'Demo only.');
  p.do(human('solo'), { type: 'film', set: { notice: '' } });
  assert.equal(p.data.project.notice, undefined);
});

test('a picture of a place is used for the room, not thrown away as background', () => {
  const d = load(), place = d.scene.place ?? 'alley', set: Setting = { id: 'room', layer: 'art', appliesTo: [place], title: 'The alley', text: 'Wet bricks.', images: ['refs/x.jpg'] };
  const withPlace: ProjectData = { ...d, scene: { ...d.scene, place }, settings: [...d.settings, set] };
  const r = buildPrompt(withPlace, ['S1'], 0, 1).refs.find(x => x.file === 'refs/x.jpg')!;
  assert.match(r.use, /room/);
  assert.doesNotMatch(r.ignore, /background/);
});

test('reviewing by generation: alternatives in one request, a repair under its take, put aside with a reason', () => {
  const p = new Play(), d = p.data, base = d.takes.find(t => t.id === 'live-happywan-1')!;
  p.do(human('solo'), { type: 'change', change: { op: 'shot.notes', shot: 'S3', layer: 'camera', text: 'Lower.' } });
  const r = p.do(agent('solo'), { type: 'requestGeneration', shots: ['S3'], redo: ['S3'], t0: 3, t1: 7, model: 'Seedance 2.6', prompt: 'p', refs: [], cost: 20, count: 2 });
  p.do(human('solo'), { type: 'decide', request: r.request as string, accept: true });
  const s3 = shot(p.data, 'S3'), one = (id: string): NewTake => ({ ...base, id, t0: 3, t1: 7, duration: 4, cuts: [{ shot: 'S3', in: 0, out: s3.t1 - s3.t0 }], patches: base.id } as unknown as NewTake);
  const first = p.do(agent('solo'), { type: 'registerTake', take: one('fix-a'), request: r.request as string });
  assert.equal(first.stillToCome, 1);
  p.do(agent('solo'), { type: 'registerTake', take: one('fix-b'), request: r.request as string });
  assert.equal(p.data.requests.find(x => x.id === r.request)!.status, 'done');
  // The first alternative stays put forward; a person compares.
  assert.equal(shotStates(p.data).S3.entry.candidate?.take, 'fix-a');
  const g = reviewOf(p.data)[0], parent = g.takes.find(x => x.take.id === base.id)!;
  assert.deepEqual(parent.repairs.map(x => x.take.id).sort(), ['fix-a', 'fix-b']);
  throws(() => p.do(human('solo'), { type: 'void', take: 'fix-a', note: '' }), /Say why/);
  p.do(human('solo'), { type: 'void', take: 'fix-a', note: 'Two Effies.' });
  assert.equal(shotStates(p.data).S3.entry.candidate, null);
  throws(() => p.do(human('solo'), { type: 'recommend', take: 'fix-a' }), /put aside/);
  p.do(human('solo'), { type: 'restore', take: 'fix-a' });
  p.do(human('solo'), { type: 'recommend', take: 'fix-b' });
  assert.equal(shotStates(p.data).S3.entry.candidate?.take, 'fix-b');
  // Signing needs no checked cuts any more.
  p.do(human('solo'), { type: 'sign', shots: ['S3'], take: 'fix-b' });
  assert.equal(shotStates(p.data).S3.status, 'locked');
  throws(() => p.do(human('solo'), { type: 'void', take: 'fix-b', note: 'x' }), /signed/);
  // A note on a take lands on the shot at that second.
  p.do(agent('solo'), { type: 'comment', shot: '', take: 'fix-b', layer: null, t: 0.2, x: null, y: null, text: 'QC: fine.' });
  assert.equal(p.data.comments.at(-1)!.shot, 'S3');
});

test('numbering shots the way a set does: A01a, A01b…, no i, l or o, and nothing else changes', () => {
  const p = new Play(), before = shotStates(p.data);
  p.do(human('solo'), { type: 'renumber' });
  const ids = p.data.scene.shots.map(s => s.id);
  assert.deepEqual(ids, ['A01a', 'A01b', 'A01c', 'A01d', 'A01e', 'A01f', 'A01g', 'A01h', 'A01j']);
  assert.equal(p.data.scene.segments[0].id, 'A01');
  const after = shotStates(p.data);
  before && Object.values(before).forEach((s, i) => assert.equal(after[ids[i]].status, s.status));
  assert.ok(p.data.takes.every(t => t.cuts.every(c => c.shot === null || ids.includes(c.shot))));
  assert.equal(slate(p.data.project, 's01', 'A01e'), 'S01A01e');
  assert.equal(letter(8), 'j');
  assert.deepEqual(p.do(human('solo'), { type: 'renumber' }), { renamed: 0 });
  throws(() => p.do(human('dp'), { type: 'renumber' }), /edit/, Refused);
});

test('a clip of another shape than the scene is pointed out; rounded sizes are fine', () => {
  assert.equal(shapeWarning(864, 496, [16, 9]), null);
  assert.equal(shapeWarning(496, 864, [9, 16]), null);
  assert.match(shapeWarning(1280, 720, [9, 16])!, /1280×720.*9:16 \(upright\)/);
  assert.match(shapeWarning(720, 1280, [16, 9])!, /16:9\./);
});

test('a scene is described by what needs work first, and found by a few words', () => {
  assert.equal(sceneStage({ status: {}, shots: 0 }), 'empty');
  assert.equal(sceneStage({ status: { stale: 1, review: 4 }, shots: 5 }), 'redo');
  assert.equal(sceneStage({ status: { review: 1, locked: 4 }, shots: 5 }), 'look');
  assert.equal(sceneStage({ status: { locked: 4, draft: 1 }, shots: 5 }), 'making');
  assert.equal(sceneStage({ status: { locked: 5 }, shots: 5 }), 'finished');
  const scenes = [{ id: 's01', name: 'Harbour at Dawn', cast: ['Kira'] }, { id: 's02', name: 'Mess Hall', synopsis: 'Kira is late.' }, { id: 's12', name: 'Harbour, night' }];
  assert.deepEqual(findScenes(scenes, 'kira').map(s => s.id), ['s01', 's02']);
  assert.deepEqual(findScenes(scenes, ' night HARB ').map(s => s.id), ['s12']);
  assert.equal(findScenes(scenes, '  '), scenes);
});

test('what is read again and did not change stays the same object', () => {
  const old = { list: [{ id: 'a', v: [1, 2] }, { id: 'b', v: [3] }], text: 'x', gone: 1 }, again = structuredClone(old);
  assert.equal(reuse(old, again), old);
  const next = reuse(old, { list: [{ id: 'new', v: [0] }, { id: 'a', v: [1, 2] }, { id: 'b', v: [4] }], text: 'x' } as unknown as typeof old);
  assert.notEqual(next, old);
  assert.deepEqual(next, { list: [{ id: 'new', v: [0] }, { id: 'a', v: [1, 2] }, { id: 'b', v: [4] }], text: 'x' });
  assert.equal(next.list[1], old.list[0], 'found by its id, although it moved');
  assert.notEqual(next.list[2], old.list[1]);
  assert.deepEqual(old.list.map(x => x.id), ['a', 'b'], 'the old one is left as it was');
  assert.notEqual(reuse({ a: undefined }, {} as { a?: number }), undefined);
  assert.deepEqual(Object.keys(reuse({ a: undefined } as object, {})), []);
  assert.deepEqual(reuse([1, 2, 3], [1, 2]), [1, 2]);
  assert.deepEqual(reuse([1], { 0: 1 }), { 0: 1 });
});

test('fingerprints found again are the ones that would be worked out anew', () => {
  const src = load(), all = (d: typeof src) => JSON.stringify(Object.values(fingerprintAll(d)).map(f => f.hashes));
  const fresh = (d: typeof src) => all(structuredClone(d));
  const steps: ((d: typeof src) => typeof src)[] = [
    d => d,
    d => ({ ...d, scene: { ...d.scene, shots: d.scene.shots.map((s, i) => (i ? s : { ...s, notes: { ...s.notes, art: 'Rust.' } })) } }),
    d => ({ ...d, scene: { ...d.scene, segments: d.scene.segments.map((g, i) => (i ? g : { ...g, notes: { lighting: 'Dim.' } })) } }),
    d => ({ ...d, scene: { ...d.scene, characters: d.scene.characters.map((c, i) => (i ? c : { ...c, path: c.path.map(k => ({ ...k, v: [k.v[0] + 1, k.v[1], k.v[2]] as typeof k.v })) })) } }),
    d => ({ ...d, settings: d.settings.map(s => ({ ...s, text: `${s.text} More.` })) }),
    d => ({ ...d, project: { ...d.project, aspect: [9, 16] as [number, number] } }),
    d => ({ ...d, scene: { ...d.scene, aspect: [1, 1] as [number, number] } }),
  ];
  let d = src;
  for (const [i, step] of steps.entries()) { all(d); d = step(d); assert.equal(all(d), fresh(d), `step ${i}`); }
  assert.equal(all(src), fresh(src), 'and the first version is still itself');
});

test('an agent changes the film settings when a person who manages asked for it in the page', () => {
  const p = new Play(), ask = (role: string) => p.do(human(role), { type: 'instruct', text: 'Call it Night Bus.' }).instruction as string, set = (role: string, id?: string) => p.do(agent(role), { type: 'film', set: { name: 'Night Bus' } }, undefined, id);
  const id = ask('solo'), other = ask('dp');
  throws(() => set('solo'), /pass the id of that instruction/, Refused);
  throws(() => set('dp', other), /belong to/, Refused);
  throws(() => set('dp', id), /came from "solo"/, Refused);
  set('solo', id);
  assert.equal(p.data.project.name, 'Night Bus');
  p.do(agent('solo'), { type: 'answer', instruction: id, state: 'done', text: 'Done.' });
  throws(() => set('solo', id), /belong to/, Refused);
});

test('the picture shape stays once something was generated', () => {
  const p = new Play(), shape = (made: boolean) => act(p.data, human('solo'), { type: 'film', set: { aspect: [9, 16] } }, { now: 'x', id: () => 'x', models: [], made });
  throws(() => shape(true), /no longer fit/);
  assert.deepEqual(shape(false).data.project.aspect, [9, 16]);
});

test('deleting a scene: a person only, and what counted only there does not count everywhere afterwards', () => {
  const p = new Play(), solo = human('solo'), shared = (id: string, scenes: string[]): Setting => ({ id, layer: 'styling', appliesTo: [], title: id, text: id, images: [], scenes });
  for (const name of ['Two', 'Three']) p.do(solo, { type: 'sceneAdd', scene: { name } });
  p.data = { ...p.data, settings: [...p.data.settings, shared('only-two', ['s02']), shared('two-and-three', ['s02', 's03'])] };
  p.do(solo, { type: 'lend', role: 'dp', permission: 'review', layers: [], within: ['s02'], maxCost: null, expires: null });
  p.do(solo, { type: 'lend', role: 'dp', permission: 'review', layers: [], within: ['s02/A', 's03'], maxCost: null, expires: null });
  const loans = p.data.project.delegations.slice(-2).map(d => d.id), here = p.data.scene;
  p.data = { ...p.data, instructions: [...p.data.instructions, { id: 'i2', time: '2026-12-01', by: solo, scene: 's02', shot: null, t: null, text: 'x', state: 'waiting', replies: [], did: [] }] };
  const before = p.data, remove = { type: 'sceneRemove', scene: 's02' } as const;
  throws(() => p.do(agent('solo'), remove), /omitted/, Refused);
  throws(() => p.do(human('dp'), remove), /manage/, Refused);
  throws(() => p.do(solo, { type: 'sceneRemove', scene: 's09' }), /no scene "s09"/);
  p.do(solo, remove);
  const { project, settings, instructions, scene } = p.data, loan = (i: number) => project.delegations.find(d => d.id === loans[i])!;
  assert.deepEqual(project.scenes.map(s => s.id), ['s01', 's03']);
  assert.equal(scene, here);
  assert.deepEqual([settings.some(s => s.id === 'only-two'), settings.find(s => s.id === 'two-and-three')!.scenes], [false, ['s03']]);
  assert.deepEqual([loan(0).revoked, loan(1).revoked, loan(1).within], [true, false, ['s03']]);
  assert.ok(!instructions.some(i => i.id === 'i2'));
  // Its number is not given to another scene.
  assert.equal(act(p.data, solo, { type: 'sceneAdd', scene: { name: 'New' } }, { now: 'x', id: () => 'x', models: [], putAside: ['s04'] }).result.scene, 's05');
  // Back again: in its place, with its number or another one.
  const back = broughtBack(p.data, p.last.removed!, 's02');
  assert.deepEqual([back.project.scenes, back.instructions], [before.project.scenes, before.instructions]);
  assert.deepEqual([...back.settings.find(s => s.id === 'two-and-three')!.scenes!].sort(), ['s02', 's03']);
  assert.deepEqual(broughtBack(p.data, p.last.removed!, 's07').settings.find(s => s.id === 'only-two')!.scenes, ['s07']);
});

test('preview voices go along at once only when a person chose it for the film', () => {
  const audio = { use: 'timbre' as const, files: ['media/voice/a.wav'], voices: ['Mei: google, Kore'] };
  const start = () => { const p = new Play(); p.do(human('producer'), { type: 'lend', role: 'gensup', permission: 'spend', layers: [], within: [], maxCost: 100, expires: null }); return p; };
  const p = start();
  const r = p.do(agent('gensup'), { ...generation(p, 80), audio });
  assert.equal(r.status, 'open', 'a lent budget is no yes to the voices');
  assert.equal(p.data.project.delegations[0].spent, 0, 'and nothing is taken from it');
  assert.deepEqual((p.data.requests[0] as { audio?: object }).audio, audio);
  const q = start();
  throws(() => q.do(agent('director'), { type: 'film', set: { previewAudio: 'timbre' } }), /for a person to decide/, Refused);
  q.do(human('director'), { type: 'film', set: { previewAudio: 'timbre' } });
  throws(() => q.do(agent('gensup'), { ...generation(q, 1), audio: { ...audio, files: [] } }), /as export_reference gives it/);
  assert.equal(q.do(agent('gensup'), { ...generation(q, 80), audio }).status, 'accepted');
});

test('a piece may run a little past the end of its scene, for a model that needs whole seconds', () => {
  const p = new Play(), last = p.data.scene.shots.at(-1)!, end = p.data.scene.duration, ask = (t1: number) => p.do(agent('gensup'), { ...generation(p, 5), shots: [last.id], redo: [last.id], t0: last.t0, t1 });
  assert.equal(ask(end + 1).status, 'open');
  throws(() => ask(end + 6), /at most 5 s past/);
});
