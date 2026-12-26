import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, blank, human, Play } from './helpers.ts';
import type { Asset, Change, ModelContent, ProjectData, Setting } from '../types.ts';
import { applyChange, modelFrom } from '../changes.ts';
import { picturesOf } from '../assets.ts';
import { bound, filesIn, handOver, news, renamed } from '../share.ts';
import { takeBack } from '../actions.ts';

const solo = human('solo'), helper = agent('solo');
const change = (d: ProjectData, ...c: Change[]) => c.reduce((x, y) => applyChange(x, y), d);
const content = (h: number) => modelFrom(blank(), { set: [{ id: 'floor', shape: 'box', size: [10, h, 10], pos: [0, 0, 0] }] as never }) as ModelContent;
const picture = (setting: string, file: string, why: string): Change => ({ op: 'picture.version', setting, version: { images: [file], views: { [file]: 'Main view' }, why } });
const model = (asset: string, h: number): Change => ({ op: 'model.version', asset, version: { why: `${h} m` }, content: content(h), file: `sets/${asset}-${h}.json` });
/** The project that owns the library: a hall with pictures and a model, and a person with two costumes. */
const owner = (): ProjectData => change(blank(),
  { op: 'asset', asset: { id: 'hall', kind: 'place', name: 'Hall' } }, { op: 'asset', asset: { id: 'mei', kind: 'character', name: 'Mei', figure: { height: 1.7 }, voice: { voice: 'Anna' } } },
  { op: 'setting', setting: { id: 'hall-look', layer: 'art', appliesTo: ['hall'], title: 'Hall', text: 'Stone.', images: ['refs/a.jpg'] } }, picture('hall-look', 'refs/b.jpg', 'Colder'),
  { op: 'setting', setting: { id: 'mei-coat', layer: 'styling', appliesTo: ['mei'], title: 'Coat', text: 'A grey coat.', images: [] } }, model('hall', 1), model('hall', 2));
const take = (from: ProjectData, assets: string[], extra: object = {}): Change => ({ op: 'share.take', from: 'long-film', assets, content: handOver(from, assets), ...extra });
const asset = (d: ProjectData, id: string) => d.library.find(a => a.id === id) as Asset, setting = (d: ProjectData, id: string) => d.settings.find(s => s.id === id) as Setting;

test('entries come over with the version in use, and remember where they are from', () => {
  const d = change(blank(), take(owner(), ['hall', 'mei']));
  assert.deepEqual(asset(d, 'hall').models!.map(m => [m.current, m.versions.map(v => [v.n, v.file]), m.linked!.version]), [[2, [[2, 'sets/hall-2.json']], 2]]);
  assert.deepEqual([setting(d, 'hall-look').images, picturesOf(setting(d, 'hall-look')).map(v => v.n), setting(d, 'hall-look').linked!.project], [['refs/b.jpg'], [2], 'long-film']);
  assert.equal(setting(d, 'mei-coat').text, 'A grey coat.');
  assert.deepEqual(news(d, 'long-film', owner()), [], 'nothing is newer right after taking it over');
});

test('something newer is only heard of, and taken when somebody says so', () => {
  let d = change(blank(), take(owner(), ['hall', 'mei']));
  const later = change(owner(), picture('hall-look', 'refs/c.jpg', 'Warmer again'), model('hall', 3), { op: 'setting', setting: { ...setting(owner(), 'mei-coat'), text: 'A red coat.' } }, { op: 'asset', asset: { ...asset(owner(), 'mei'), figure: { height: 1.8 } } });
  assert.deepEqual(news(d, 'long-film', later).map(n => [n.asset, n.what, n.id, n.have, n.now]), [['hall', 'model', 'main', 2, 3], ['hall', 'pictures', 'hall-look', 2, 3], ['mei', 'about', undefined, undefined, undefined], ['mei', 'pictures', 'mei-coat', undefined, undefined]]);
  d = change(d, take(later, ['hall', 'mei']));
  assert.deepEqual([asset(d, 'hall').models![0].current, asset(d, 'hall').models![0].versions.map(v => v.n)], [3, [2, 3]], 'the old one is still there');
  assert.deepEqual(picturesOf(setting(d, 'hall-look')).map(v => [v.n, v.why]), [[2, 'Colder'], [3, 'Warmer again']]);
  assert.deepEqual([setting(d, 'mei-coat').text, asset(d, 'mei').figure!.height], ['A red coat.', 1.8]);
  assert.deepEqual(news(d, 'long-film', later), []);
});

test('a voice, a name or a figure of its own stays', () => {
  let d = change(blank(), { op: 'asset', asset: { id: 'mei', kind: 'character', name: 'Aunt Mei', voice: { voice: 'Yunxi' } } });
  d = change(d, take(owner(), ['mei']));
  assert.deepEqual([asset(d, 'mei').name, asset(d, 'mei').voice!.voice, asset(d, 'mei').figure], ['Aunt Mei', 'Yunxi', undefined], 'the scenes look as they did');
  d = change(d, { op: 'asset', asset: { ...asset(d, 'mei'), figure: { height: 1.6 } } }, take(change(owner(), { op: 'asset', asset: { ...asset(owner(), 'mei'), figure: { height: 1.9 } } }), ['mei']));
  assert.equal(asset(d, 'mei').figure!.height, 1.6);
});

test('versions made here keep their numbers, the one taken over gets the next', () => {
  let d = change(blank(), take(owner(), ['hall']), model('hall', 9), picture('hall-look', 'refs/own.jpg', 'Our own'));
  const later = change(owner(), model('hall', 3), picture('hall-look', 'refs/c.jpg', 'Theirs'));
  d = change(d, take(later, ['hall']));
  assert.deepEqual(asset(d, 'hall').models![0].versions.map(v => [v.n, v.file]), [[2, 'sets/hall-2.json'], [3, 'sets/hall-9.json'], [4, 'sets/hall-3.json']]);
  assert.deepEqual(picturesOf(setting(d, 'hall-look')).map(v => [v.n, v.images[0]]), [[2, 'refs/b.jpg'], [3, 'refs/own.jpg'], [4, 'refs/c.jpg']]);
  assert.deepEqual([asset(d, 'hall').models![0].linked!.version, setting(d, 'hall-look').linked!.version], [3, 3], 'by its number there');
});

test('a costume for some scenes needs to be told in which scenes it holds here', () => {
  const o = owner(), two = { ...o, settings: o.settings.map(s => (s.id === 'mei-coat' ? { ...s, scenes: ['s04'] } : s)) } as ProjectData, h = handOver(two, ['mei']);
  assert.deepEqual(bound(h).map(s => s.id), ['mei-coat']);
  const without = change(blank(), take(two, ['mei']));
  assert.equal(setting(without, 'mei-coat'), undefined);
  assert.deepEqual(news(without, 'long-film', two), [], 'nobody asked for it, so nobody hears of it');
  assert.deepEqual(setting(change(without, take(two, ['mei'], { scenes: { 'mei-coat': ['s01'] } })), 'mei-coat').scenes, ['s01']);
});

test('an agent cannot replace what a person settled by taking something newer', () => {
  const p = new Play(change(blank(), take(owner(), ['hall'])));
  p.do(solo, { type: 'change', change: { op: 'settle', setting: 'hall-look', approval: {} } });
  p.do(solo, { type: 'change', change: { op: 'settle', asset: 'hall', approval: {} } });
  const later = change(owner(), model('hall', 3), picture('hall-look', 'refs/c.jpg', 'Theirs'));
  p.do(helper, { type: 'change', change: take(later, ['hall']) });
  assert.deepEqual([setting(p.data, 'hall-look').version, asset(p.data, 'hall').models![0].current], [2, 2]);
  assert.deepEqual([picturesOf(setting(p.data, 'hall-look')).length, asset(p.data, 'hall').models![0].versions.length], [2, 2], 'they wait beside it');
});

test('cutting the tie keeps everything and hears nothing more', () => {
  const d = change(blank(), take(owner(), ['hall']), { op: 'share.own', assets: ['hall'] });
  assert.ok(!JSON.stringify([d.library, d.settings]).includes('linked'));
  assert.deepEqual(news(d, 'long-film', change(owner(), model('hall', 3))), []);
});

test('taking over can be taken back', () => {
  const p = new Play(blank());
  p.do(solo, { type: 'instruct', text: 'Take the hall' });
  const job = p.data.instructions[0].id, before = JSON.stringify([p.data.library, p.data.settings]);
  p.do(helper, { type: 'change', change: take(owner(), ['hall', 'mei']) }, undefined, job);
  assert.equal(p.data.library.length, 2);
  const r = takeBack(p.data, [p.last.did!], null);
  assert.deepEqual([r.kept, JSON.stringify([r.data.library, r.data.settings])], [[], before]);
  assert.ok(JSON.stringify(p.last.did).length < 1500, 'only the ids are kept');
});

test('files that had to be renamed are renamed everywhere', () => {
  const h = handOver(owner(), ['hall']);
  assert.deepEqual(filesIn(h), ['refs/b.jpg']);
  const d = change(blank(), { op: 'share.take', from: 'long-film', assets: ['hall'], content: { ...h, files: { 'refs/b.jpg': 'refs/b-2.jpg' } } }), s = setting(d, 'hall-look');
  assert.deepEqual([s.images, s.views, picturesOf(s)[0].images], [['refs/b-2.jpg'], { 'refs/b-2.jpg': 'Main view' }, ['refs/b-2.jpg']]);
  assert.deepEqual(news(d, 'long-film', owner()), []);
  assert.deepEqual(renamed({ a: 'refs/x.jpg' }), { a: 'refs/x.jpg' });
});
