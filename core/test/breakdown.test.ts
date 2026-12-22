// Breaking a script down: the plan, what it makes, and what the page reads out of the film.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byType, clipParts, groupOf, looksOf, partsOf, plannedIn, sectionOf, unnamedViews, viewFrom } from '../breakdown.ts';
import { applyChange, undoOf, valueBefore } from '../changes.ts';
import { DELIVERY_TEMPLATES, deliveryPlan } from '../deliver.ts';
import { buildPrompt } from '../prompt.ts';
import { fingerprintAll, hashesOf } from '../fingerprint.ts';
import { agent, blank, human, load, Play } from './helpers.ts';
import { Refused } from '../actions.ts';
import type { Asset, Setting } from '../types.ts';

const solo = human('solo'), claude = agent('solo');
const empty = () => { const b = blank(); return new Play({ ...b, project: { ...b.project, scenes: [] } }); };
const scene = (more: object = {}) => ({ name: 'Kitchen', synopsis: 'She finds it.', seconds: 40, clips: 3, ...more });

test('a plan becomes scenes, people, places and things, with a setting for each', () => {
  const p = empty(), plan = {
    type: 'plan', people: [{ name: 'Mei', text: 'About 30.', looks: [{ name: 'Coat', text: 'Grey.', scenes: [2, 2] }] }, { name: '林梅' }, 'Guard'], places: ['Kitchen'], things: [{ name: 'Letter' }, { id: 'car-1', name: 'Car' }],
    scenes: [scene({ people: ['Mei', '林梅'], things: ['Letter'], place: 'Kitchen', script: 'INT. KITCHEN' }), scene({ name: 'Station', people: ['Mei'], things: ['car-1'] })],
  };
  const { plan: id } = p.do(claude, plan as never), now = p.data.project.start!.plan!;
  assert.deepEqual(plannedIn(now, 'people', { name: 'Mei' }), [1, 2]);
  assert.deepEqual(now.scenes[1].things, ['Car'], 'an id is as good as the name');
  p.do(solo, { type: 'instruct', text: 'Make them one scene.', planned: 'scene 1 and 2' });
  p.do(claude, { type: 'answer', instruction: p.data.instructions[0].id, state: 'done', text: 'Done.' });
  p.do(solo, { type: 'agree', plan: id as string, build: 'none' });
  assert.deepEqual(p.data.library.map(a => `${a.kind} ${a.id}`), ['character mei', 'character person', 'character guard', 'place kitchen', 'prop letter', 'prop car-1']);
  assert.deepEqual(p.data.settings.filter(s => s.appliesTo.includes('mei')).map(s => [s.title, s.text, s.scenes]), [['Mei', 'About 30.', undefined], ['Mei, Coat', 'Grey.', ['s02']]]);
  assert.equal(p.data.settings.find(s => s.appliesTo.includes('guard'))!.text, null, 'nobody decided it, so it is undecided');
  const [one, two] = p.last.created!;
  assert.deepEqual([one.place, one.breakdown], ['kitchen', { script: 'INT. KITCHEN', people: ['mei', 'person'], things: ['letter'], seconds: 40, clips: 3 }]);
  assert.deepEqual([two.place, two.breakdown!.things], [undefined, ['car-1']]);
  assert.equal(p.data.project.start!.plan!.scenes[0].script, undefined, 'the text is kept once');
  assert.deepEqual([p.data.instructions.length, p.data.instructions[0].state], [1, 'kept'], 'build none gives no new instruction, and notes on the plan are closed');
});

test('a plan that does not fit together is refused with what would be right', () => {
  const p = empty(), propose = (x: object) => () => p.do(claude, { type: 'plan', scenes: [scene()], ...x } as never);
  assert.throws(propose({ scenes: [scene({ people: ['Mai'] })], people: ['Mei'] }), /scene 1: "Mai" is not in people. That list has: Mei/);
  assert.throws(propose({ people: ['Mei', { name: 'Mei' }] }), /twice/);
  assert.throws(propose({ people: [{ name: 'Mei', looks: [{ name: 'Coat', scenes: [2] }] }] }), /from 1 to 1/);
  assert.throws(propose({ things: [{ id: 'A B', name: 'Car' }] }), /not a valid id/);
});

test('people who are in the library already are used, and whoever may not decide on looks leaves them open', () => {
  const p = empty();
  p.do(solo, { type: 'change', change: { op: 'asset', asset: { id: 'heroine', kind: 'character', name: 'Mei' } } });
  const { plan } = p.do(claude, { type: 'plan', scenes: [scene({ people: ['Mei'] })], people: [{ name: 'Mei', text: 'Red hair.' }] } as never);
  assert.throws(() => p.do(solo, { type: 'agree', plan: plan as string, build: 'first' }), /what your agent should build/);
  assert.throws(() => p.do(claude, { type: 'agree', plan: plan as string, build: 'none' }), Refused);
  p.do(human('director'), { type: 'agree', plan: plan as string, build: 'none' });
  assert.deepEqual([p.data.library.map(a => a.id), p.data.settings.map(s => s.text)], [['heroine'], [null]]);
});

test('what the script asks for is written down without touching anything finished', () => {
  const p = new Play(), before = hashesOf(fingerprintAll(p.data)), set = (s: object, who = solo) => p.do(who, { type: 'change', change: { op: 'breakdown', set: s } });
  p.do(solo, { type: 'change', change: { op: 'asset', asset: { id: 'umbrella', kind: 'prop', name: 'Umbrella' } } });
  set({ script: 'EXT. ALLEY', people: ['gliese', 'effie'], things: ['umbrella', 'drone'] });
  assert.deepEqual(hashesOf(fingerprintAll(p.data)), before, 'no shot goes back for a redo');
  const parts = partsOf(p.data.scene, p.data.library);
  assert.deepEqual([parts.absent, parts.written, parts.place, parts.guess], [['umbrella'], true, 'alley', undefined]);
  assert.deepEqual([...parts.has].sort(), ['drone', 'effie', 'gliese', 'umbrella']);
  set({ things: null });
  assert.deepEqual(p.data.scene.breakdown, { script: 'EXT. ALLEY', people: ['gliese', 'effie'] });
  assert.throws(() => set({ people: ['nobody'] }), /no person "nobody"\. Add it first/);
  assert.throws(() => set({ place: 'alley' }), /The place is set with "environment"/);
  assert.throws(() => set({}), /nothing to change/);
  p.do(solo, { type: 'change', change: { op: 'scene', content: {} } });
  assert.equal(p.data.scene.breakdown!.script, 'EXT. ALLEY', 'building the scene anew keeps the script');
});

test('looks: which scenes have none, and which have two', () => {
  const look = (id: string, scenes?: string[], more: Partial<Setting> = {}): Setting => ({ id, layer: 'styling', appliesTo: ['mei'], title: id, text: id, images: [], ...(scenes ? { scenes } : {}), ...more });
  const all = [look('face'), look('coat', ['s01', 's02']), look('gown', ['s02']), look('other', ['s03'], { look: 'anime' }), look('his', ['s03'], { appliesTo: ['bo'] })], r = looksOf(all, 'mei', ['s01', 's02', 's03'], 'live');
  assert.deepEqual([r.always.map(s => s.id), r.some.map(s => s.id), r.open, r.twice], [['face'], ['coat', 'gown'], ['s03'], ['s02']]);
  assert.deepEqual(looksOf([look('face')], 'mei', ['s01'], 'live').open, [], 'one look for the whole film leaves nothing open');
});

test('clips and shots of a scene, and what counts as a thing', () => {
  const d = load(), clips = clipParts(d);
  assert.deepEqual(clips.flatMap(c => c.shots.map(s => s.id)), d.scene.shots.map(s => s.id));
  assert.ok(clips.some(c => c.shots.some(s => s.has.includes('effie') && s.desc)));
  assert.deepEqual(d.library.map(a => `${a.id} ${groupOf(a)}`), ['gliese people', 'effie people', 'drone things', 'alley places']);
});

test('a note on a person belongs to the film', () => {
  const p = new Play();
  p.do(solo, { type: 'instruct', text: 'Shorter hair.', asset: 'effie' });
  assert.equal(p.data.instructions.at(-1)!.asset, 'effie');
  assert.throws(() => p.do(solo, { type: 'instruct', text: 'x', asset: 'nobody' }), /no "nobody"/);
});

test('a picture says what it shows: in the prompt and in the file name for the edit, and no shot goes back for it', () => {
  const p = new Play(), before = hashesOf(fingerprintAll(p.data)), images = ['refs/alley-1.jpg', 'refs/alley-2.jpg'];
  const set = (more: object) => p.do(solo, { type: 'change', change: { op: 'setting', setting: { id: 'alley-views', layer: 'art', appliesTo: ['alley'], title: 'The alley', text: 'Wet brick.', images, ...more } } });
  set({});
  const marked = hashesOf(fingerprintAll(p.data)), it = () => p.data.settings.find(s => s.id === 'alley-views')!;
  assert.notDeepEqual(marked, before, 'new pictures do count');
  assert.deepEqual(unnamedViews(it(), p.data.library), images);
  set({ views: { 'refs/alley-1.jpg': ' Towards the wall ', 'refs/alley-2.jpg': '' } });
  assert.deepEqual([it().views, unnamedViews(it(), p.data.library)], [{ 'refs/alley-1.jpg': 'Towards the wall' }, ['refs/alley-2.jpg']]);
  assert.deepEqual(hashesOf(fingerprintAll(p.data)), marked, 'naming a picture changes nothing in it');
  const shot = p.data.scene.shots[0], text = buildPrompt(p.data, [shot.id], shot.t0, shot.t1).text;
  assert.match(text, /see reference \d: Towards the wall/);
  assert.match(text, /the room of The alley, view "Towards the wall": walls/);
  assert.match(text, /the room of The alley: walls/, 'the one without a name reads as before');
  const tpl = { ...DELIVERY_TEMPLATES[0], references: 'refs/{name}' };
  assert.ok(deliveryPlan(p.data, tpl, '2026-12-22', null).files.some(f => /alley-1.Towards.the.wall\.jpg$/.test(f.to)));
  set({ text: 'Dry brick.' });
  assert.equal(it().views!['refs/alley-1.jpg'], 'Towards the wall', 'whoever leaves them out has not looked at them');
  set({ images: ['refs/alley-2.jpg'] });
  assert.equal(it().views, undefined, 'a name goes with its picture');
  assert.throws(() => set({ views: { 'refs/other.jpg': 'Left' } }), /not in images. This setting has: refs\/alley-1.jpg, refs\/alley-2.jpg/);
  const c = { op: 'setting' as const, setting: { ...it(), views: { 'refs/alley-2.jpg': 'Left' } } };
  assert.deepEqual(applyChange(applyChange(p.data, c), undoOf(c, valueBefore(p.data, c))!).settings, p.data.settings, 'undo takes the names back too');
});

test('a file name only becomes the name of a picture when it says something', () => {
  assert.deepEqual(['hall_towards-windows.png', 'C:\\x\\食堂_朝窗.jpg', 'IMG_2031.jpg', 'Screenshot 2026-12-22 (2).png', 'a81f03c2d9.webp', '微信图片_20261222.jpg'].map(viewFrom), ['hall towards windows', '食堂 朝窗', null, null, null, null]);
});

test('props, animals, vehicles and words of your own', () => {
  const p = empty(), asset = (a: object) => p.do(solo, { type: 'change', change: { op: 'asset', asset: a as Asset } });
  const { plan } = p.do(claude, { type: 'plan', scenes: [scene({ things: ['Dog', 'Cab'] })], things: [{ name: 'Dog', type: 'animal' }, { name: 'Cab', type: 'vehicle' }] } as never);
  p.do(solo, { type: 'agree', plan: plan as string, build: 'none' });
  assert.deepEqual(p.data.library.map(a => [a.id, a.type]), [['dog', 'animal'], ['cab', 'vehicle']]);
  // It starts to walk. It still stands among the things, and its setting stays with it.
  asset({ id: 'dog', kind: 'character', type: 'animal', name: 'Dog', figure: { rig: 'mannequin' } });
  assert.deepEqual([groupOf(p.data.library[0]), sectionOf(p.data.settings[0], p.data.library)], ['things', 'things']);
  asset({ id: 'stew', kind: 'prop', type: 'food', name: 'Stew' });
  assert.deepEqual([undefined, 'food', 'vehicle', 'prop', 'animal'].sort(byType), ['prop', 'animal', 'vehicle', 'food', undefined]);
  assert.throws(() => asset({ id: 'dog', kind: 'place', name: 'Dog' }), /already a character/);
  assert.throws(() => asset({ id: 'yard', kind: 'place', type: 'vehicle', name: 'Yard' }), /A place has none/);
  assert.throws(() => p.do(claude, { type: 'plan', scenes: [scene()] } as never), /has its scenes already/);
});
