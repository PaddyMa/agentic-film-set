import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, blank, human, Play } from './helpers.ts';
import type { Change, ModelContent, ProjectData, Scene, Setting } from '../types.ts';
import { applyChange, modelFrom, ownChanges, undoOf, valueBefore } from '../changes.ts';
import { contentFrom, exchange, inPlainLight, modelScene, modelSize, newerModels, pictureNow, picturesOf, workOf } from '../assets.ts';
import { checkScene, evaluate } from '../evaluate.ts';
import { Refused } from '../actions.ts';
import { canonical } from '../fingerprint.ts';

const box = (id: string, pos: number[], size = [1, 1, 1]) => ({ id, shape: 'box', size, pos });
const change = (d: ProjectData, ...c: Change[]) => c.reduce((x, y) => applyChange(x, y), d);
const solo = human('solo'), helper = agent('solo');
/** A film with a hall, a chair and a person. */
function film(): ProjectData {
  const d = change(blank(), { op: 'asset', asset: { id: 'hall', kind: 'place', name: 'Hall' } }, { op: 'asset', asset: { id: 'chair', kind: 'prop', name: 'Chair' } }, { op: 'asset', asset: { id: 'mei', kind: 'character', name: 'Mei' } },
    { op: 'setting', setting: { id: 'hall-look', layer: 'art', appliesTo: ['hall'], title: 'Hall', text: 'Stone.', images: ['refs/a.jpg'] } },
    { op: 'shot.add', shot: { id: 'A', t0: 0, t1: 3, desc: 'x' } }, { op: 'shot.add', shot: { id: 'B', t0: 3, t1: 6, desc: 'y' } }, { op: 'segments', segments: [{ id: 'G1', shots: ['A'] }, { id: 'G2', shots: ['B'] }] });
  return d;
}
const hall1 = () => modelFrom(film(), { set: [box('floor', [0, 0, 0], [10, 0.1, 10]), box('wall', [0, 1.5, -5], [10, 3, 0.2]), box('pillar', [2, 1, 0], [0.5, 2, 0.5])] as never });
const add = (asset: string, content: ModelContent, extra: object = {}): Change => ({ op: 'model.version', asset, version: { why: 'First' }, content, file: `sets/${asset}-x.json`, ...extra });

test('what a crate does in one scene is not part of the model, and stays when the model is exchanged', () => {
  const crate = { ...box('crate', [1, 0.5, 0]), layer: 'art' }, fall = { t0: 1, dur: 0.5, pos: [1, 0.5, 2], rot: [1, 0, 0] }, d = film(), scene = { ...d.scene, props: [{ ...crate, fall }] } as never as Scene;
  const one = contentFrom(scene), two = { ...one, props: one.props.map(p => ({ ...p, material: 'wood' })) } as ModelContent;
  assert.equal(one.props[0].fall, undefined);
  const r = exchange(scene, one, two);
  assert.deepEqual([r.kept, r.scene.props[0].material, r.scene.props[0].fall], [[], 'wood', fall]);
});

test('new pictures of a setting become a version, words alone do not', () => {
  const p = new Play(film()), s = () => p.data.settings.find(x => x.id === 'hall-look')!, base = s();
  p.do(helper, { type: 'change', change: { op: 'setting', setting: { ...base, text: 'Grey stone.' } } });
  assert.equal(s().versions, undefined);
  p.do(helper, { type: 'change', change: { op: 'setting', setting: { ...s(), images: ['refs/b.jpg'] } }, note: 'Warmer' });
  assert.deepEqual(picturesOf(s()).map(v => [v.n, v.images[0], v.why, v.by]), [[1, 'refs/a.jpg', '', ''], [2, 'refs/b.jpg', 'Warmer', 'claude']]);
  p.do(helper, { type: 'change', change: { op: 'picture.version', setting: 'hall-look', version: { images: ['refs/c.jpg'], views: { 'refs/c.jpg': 'Towards the door' }, why: 'Wider', prompt: 'a hall', cost: 4, task: 'job-7' } } });
  assert.deepEqual([s().version, s().images, s().views], [3, ['refs/c.jpg'], { 'refs/c.jpg': 'Towards the door' }]);
  p.do(solo, { type: 'change', change: { op: 'picture.use', setting: 'hall-look', version: 1 } });
  assert.deepEqual([s().images, s().text, s().views], [['refs/a.jpg'], 'Grey stone.', undefined]);
  assert.throws(() => p.do(solo, { type: 'change', change: { op: 'picture.use', setting: 'hall-look', version: 8 } }), /no version 8. It has: 1, 2, 3/);
  assert.throws(() => p.do(helper, { type: 'change', change: { op: 'picture.version', setting: 'hall-look', version: { images: ['refs/c.jpg'], why: '' } } }), /say why/);
});

test('settling: people do it, agents only with somebody\'s words, and then it stays', () => {
  const p = new Play(film()), s = () => p.data.settings.find(x => x.id === 'hall-look')!;
  assert.throws(() => p.do(helper, { type: 'change', change: { op: 'settle', setting: 'hall-look', approval: {} } }), e => e instanceof Refused && /exact words/.test(e.message));
  p.do(helper, { type: 'change', change: { op: 'settle', setting: 'hall-look', approval: { who: 'Mei', words: 'Yes, this one', source: 'chat' } } }, 'T1');
  assert.deepEqual(pictureNow(s())!.settled, { by: 'Mei', time: 'T1', words: 'Yes, this one', source: 'chat', via: 'claude' });
  assert.throws(() => p.do(helper, { type: 'change', change: { op: 'setting', setting: { ...s(), images: ['refs/z.jpg'] } } }), Refused);
  assert.throws(() => p.do(helper, { type: 'change', change: { op: 'settle', setting: 'hall-look', approval: null } }), Refused);
  assert.throws(() => p.do(helper, { type: 'change', change: { op: 'restore', what: 'setting', id: 'hall-look', value: null } }), /no change called/);
  // Whatever an agent sends along as history is not taken.
  p.do(helper, { type: 'change', change: { op: 'setting', setting: { ...s(), title: 'The hall', versions: [], version: 1 } as Setting } });
  assert.ok(pictureNow(s())!.settled);
  p.do(helper, { type: 'change', change: { op: 'picture.version', setting: 'hall-look', version: { images: ['refs/b.jpg'], why: 'Another idea' } } });
  assert.deepEqual([s().version, picturesOf(s()).length, s().images[0]], [1, 2, 'refs/a.jpg'], 'it waits beside the settled one');
  assert.throws(() => p.do(helper, { type: 'change', change: { op: 'picture.use', setting: 'hall-look', version: 2 } }), Refused);
  p.do(solo, { type: 'change', change: { op: 'picture.use', setting: 'hall-look', version: 2 } });
  assert.equal(s().images[0], 'refs/b.jpg');
  assert.throws(() => p.do(human('sound'), { type: 'change', change: { op: 'settle', setting: 'hall-look', approval: {} } }), Refused);
});

test('how far things are is worked out from what is there', () => {
  const p = new Play(film()), state = (id: string) => workOf(p.data.library.find(a => a.id === id)!, p.data.settings, p.data.instructions);
  assert.deepEqual([state('hall').state, state('chair').state], ['look', 'todo']);
  p.do(solo, { type: 'change', change: { op: 'settle', setting: 'hall-look', approval: {} } });
  assert.equal(state('hall').state, 'settled');
  p.do(helper, { type: 'change', change: add('hall', hall1()) });
  assert.deepEqual(state('hall').parts.map(x => [x.kind, x.state]), [['pictures', 'settled'], ['model', 'look']]);
  assert.equal(state('hall').state, 'look');
  p.do(solo, { type: 'instruct', text: 'Taller', asset: 'hall' });
  assert.equal(state('hall').state, 'redo');
  p.do(helper, { type: 'answer', instruction: p.data.instructions[0].id, state: 'working' });
  assert.equal(state('hall').state, 'working');
  p.do(solo, { type: 'change', change: { op: 'asset.mark', asset: 'chair', first: true, parked: true } });
  assert.deepEqual([state('chair').state, state('chair').first], ['parked', true]);
  p.do(solo, { type: 'change', change: { op: 'asset.mark', asset: 'chair', parked: false } });
  assert.deepEqual([state('chair').state, p.data.library.find(a => a.id === 'chair')!.parked], ['todo', undefined]);
  // Writing the asset again does not lose any of it.
  p.do(helper, { type: 'change', change: { op: 'asset', asset: { id: 'hall', kind: 'place', name: 'Great hall' } } });
  assert.equal(p.data.library.find(a => a.id === 'hall')!.models!.length, 1);
});

test('a model in a scene: put in, exchanged, and what the scene changed itself stays', () => {
  const one = hall1(), two = modelFrom(film(), one, [{ op: 'entity', id: 'wall', set: { size: [10, 4, 0.2] } }, { op: 'entity', id: 'pillar', set: { size: [0.8, 2, 0.8] } }, { op: 'add', kind: 'set', item: box('door', [4, 1, -4.9]) }, { op: 'remove', id: 'floor' }] as Change[]);
  let d = change(film(), add('hall', one), { op: 'use', asset: 'hall', content: one });
  assert.deepEqual([d.scene.place, d.scene.uses, d.scene.set.length], ['hall', [{ asset: 'hall', model: 'main', version: 1 }], 3]);
  d = change(d, { op: 'entity', id: 'pillar', set: { pos: [3, 1, 0] } }, { op: 'add', kind: 'props', item: box('cup', [0, 1, 0]) }, add('hall', two));
  assert.deepEqual(newerModels(d.scene, d.library).map(x => [x.asset, x.have, x.now]), [['hall', 1, 2]]);
  assert.deepEqual(ownChanges(d.scene, d.scene.uses![0], one), ['pillar']);
  d = change(d, { op: 'use', asset: 'hall', content: two, was: one });
  const at = (id: string) => d.scene.set.find(x => x.id === id) as { pos: number[]; size: number[] } | undefined;
  assert.deepEqual([at('wall')!.size[1], at('pillar')!.pos[0], at('pillar')!.size[0], !!at('door'), !!at('floor'), d.scene.props.length], [4, 3, 0.5, true, false, 1]);
  assert.deepEqual(newerModels(d.scene, d.library), []);
  // Only for one clip.
  const clip = change(d, { op: 'use', asset: 'hall', version: 1, content: one, was: two, clip: 'G2' });
  assert.equal(clip.scene.uses![0].version, 2);
  assert.equal(clip.scene.segments[1].world!.uses![0].version, 1);
  assert.throws(() => applyChange(d, { op: 'use', asset: 'mei', content: one }), /is a person/);
  assert.throws(() => applyChange(d, { op: 'use', asset: 'chair', content: one }), /has no model yet/);
});

test('a thing stands where it is put, turned, or moves as one body, and goes again', () => {
  const chair = modelFrom(film(), { set: [box('seat', [5, 0.5, 5], [1, 0.1, 1]), box('back', [5, 1, 4.5], [1, 1, 0.1]), box('far', [50, 1, 0])] as never }, [], ['seat', 'back']);
  assert.deepEqual(modelSize(chair), [1, 1.05, 1.05]);
  let d = change(film(), add('chair', chair), { op: 'use', asset: 'chair', as: 'c1', pos: [2, 0, 1], rot: Math.PI / 2, content: chair });
  const back = d.scene.set.find(x => x.id === 'c1-back')! as { pos: number[] };
  assert.ok(back.pos[0] < 2 && Math.abs(back.pos[2] - 1) < 1e-3, `turned a quarter: ${back.pos}`);
  assert.deepEqual(checkScene(d.scene), []);
  d = change(d, { op: 'use', asset: 'chair', as: 'c1', pos: [4, 0, 1], content: chair, was: chair });
  assert.ok((d.scene.set.find(x => x.id === 'c1-back')! as { pos: number[] }).pos[0] > 3, 'moved, still turned');
  d = change(d, { op: 'use', asset: 'chair', as: 'c2', moves: true, content: chair });
  assert.equal(evaluate(d.scene, 1).characters.c2.visible, true);
  assert.throws(() => applyChange(d, { op: 'use', asset: 'chair', as: 'c2', moves: false, content: chair, was: chair }), /take it out first/);
  d = change(d, { op: 'use', asset: 'chair', as: 'c1', remove: true, was: chair }, { op: 'use', asset: 'chair', as: 'c2', remove: true, was: chair });
  assert.deepEqual([d.scene.set, d.scene.characters, d.scene.uses], [[], [], undefined]);
});

test('a model by itself is a scene seen through its check cameras', () => {
  const c = hall1(), s: Scene = modelScene('m', c, [{ name: 'Towards the wall', pos: [0, 1.6, 4], look: [0, 1.5, -5], fov: 45 }]);
  assert.deepEqual(checkScene(s), []);
  assert.equal(s.shots[0].desc, 'Towards the wall');
  assert.deepEqual(checkScene(modelScene('m', c)), []);
  const plain = inPlainLight(s, [4, 3, 4]);
  assert.deepEqual(checkScene(plain), []);
  assert.equal(plain.environment.fog.density, 0);
  assert.deepEqual(plain.set, s.set, 'only the light is another');
  assert.equal(canonical(contentFrom(s).set), canonical(c.set));
  assert.throws(() => modelFrom(film(), c, [{ op: 'add', kind: 'characters', item: { id: 'x' } }]), /change 1: a model has only/);
  assert.throws(() => modelFrom(film(), c, [], ['nope']), /"nope" is not there. It has: floor, wall, pillar/);
  assert.throws(() => modelFrom(film(), {}), /nothing in this model/);
});

test('every one of these changes can be taken back', () => {
  const d = change(film(), add('hall', hall1())), list: Change[] = [
    { op: 'picture.version', setting: 'hall-look', version: { images: ['refs/b.jpg'], why: 'x' } }, { op: 'settle', setting: 'hall-look', approval: {} }, { op: 'settle', asset: 'hall', approval: {} },
    { op: 'asset.mark', asset: 'chair', first: true }, add('hall', hall1()), add('chair', hall1()), { op: 'forget', what: 'asset', id: 'chair' }, { op: 'forget', what: 'setting', id: 'hall-look' },
    { op: 'setting', setting: { id: 'hall-look', layer: 'art', appliesTo: ['hall'], title: 'Hall', text: 'Stone.', images: ['refs/q.jpg'] } },
  ];
  const sorted = (x: ProjectData) => canonical([[...x.library].sort((a, b) => a.id.localeCompare(b.id)), x.settings]);
  for (const c of list) { const now = applyChange(d, c); assert.notEqual(sorted(now), sorted(d), c.op); assert.equal(sorted(applyChange(now, undoOf(c, valueBefore(d, c))!)), sorted(d), c.op); }
});
