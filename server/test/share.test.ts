// Two projects on the real server that share a library: files, what is newer, and going on alone.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { Actor, FilmData } from '../../core/types.ts';
import { startLocal } from './local.ts';

const PORT = 5199, BASE = `http://127.0.0.1:${PORT}`, solo: Actor = { kind: 'human', name: 'Mei', role: 'solo' };
let local: Awaited<ReturnType<typeof startLocal>>, short = '';
const call = async (url: string, body?: unknown) => { const r = await fetch(`${BASE}/api/projects${url && `/${url}`}`, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
const film = async (p: string): Promise<FilmData> => (await call(p)).body;
const change = async (p: string, c: object, scene?: string) => call(scene ? `${p}/scenes/${scene}/act` : `${p}/act`, { rev: (await film(p)).project.rev, actor: solo, action: { type: 'change', change: c } });
const works = async (...a: Parameters<typeof change>) => { const r = await change(...a); assert.equal(r.status, 200, r.body.error); return r.body; };
const picture = async (p: string, name: string, bytes: Buffer) => (await (await fetch(`${BASE}/api/projects/${p}/picture?name=${name}`, { method: 'POST', body: new Uint8Array(bytes) })).json()).file as string;
const inode = (p: string, f: string) => statSync(path.join(local.dir, p, f), { bigint: true }).ino;
let one: Buffer, two: Buffer;

before(async () => {
  local = await startLocal(PORT, ['alley']);
  short = (await call('', { name: 'Short one', aspect: [16, 9] })).body.id;
  // Any two pictures that come with the demo.
  [one, two] = ['effie-live.jpg', 'gliese-live.jpg'].map(f => readFileSync(path.join(local.dir, 'alley/media/refs', f)));
  await works('alley', { op: 'asset', asset: { id: 'crate', kind: 'prop', name: 'Crate' } });
  await works('alley', { op: 'setting', setting: { id: 'crate-look', layer: 'art', appliesTo: ['crate'], title: 'Crate', text: 'Pine.', images: [await picture('alley', 'crate', one)] } });
  await works('alley', { op: 'model.version', asset: 'crate', from: { content: { set: [], props: [{ id: 'box', shape: 'box', size: [1, 1, 1], pos: [0, 0.5, 0] }] } }, version: { why: 'First' } });
});
after(() => local?.stop());

test('files are shared on the disk, not stored twice, and the model opens in the other project', async () => {
  // The other project has a different picture under the same name.
  assert.equal(await picture(short, 'crate', two), 'refs/crate.jpg');
  await works(short, { op: 'share.take', from: 'alley', assets: ['crate'] });
  const f = await film(short), a = f.library.find(x => x.id === 'crate')!, s = f.settings.find(x => x.id === 'crate-look')!, file = a.models![0].versions[0].file;
  assert.deepEqual(s.images, ['refs/crate-2.jpg']);
  assert.equal(inode(short, 'media/refs/crate-2.jpg'), inode('alley', 'media/refs/crate.jpg'));
  assert.equal(inode(short, file), inode('alley', file));
  assert.equal((await call(`${short}/model/crate`)).body.props.length, 1);
  assert.deepEqual((await call(`${short}/shared`)).body, { from: [{ project: 'alley', name: f.project.name && (await film('alley')).project.name, entries: 1 }], news: [] });
});

test('something newer is announced, and changes nothing until it is taken over', async () => {
  await works('alley', { op: 'model.version', asset: 'crate', from: { version: 1, changes: [{ op: 'entity', id: 'box', set: { size: [2, 1, 1] } }] }, version: { why: 'Wider' } });
  const { news } = (await call(`${short}/shared`)).body;
  assert.deepEqual(news.map((n: Record<string, unknown>) => [n.asset, n.what, n.have, n.now, n.why]), [['crate', 'model', 1, 2, 'Wider']]);
  assert.equal((await film(short)).library.find(x => x.id === 'crate')!.models![0].current, 1);
  await works(short, { op: 'share.take', from: 'alley', assets: ['crate'] });
  assert.deepEqual([(await film(short)).library.find(x => x.id === 'crate')!.models![0].versions.map(v => v.n), (await call(`${short}/shared`)).body.news], [[1, 2], []]);
  assert.equal((await film(short)).settings.find(x => x.id === 'crate-look')!.images.length, 1, 'the picture was here already');
  assert.ok(!existsSync(path.join(local.dir, short, 'media/refs/crate-3.jpg')));
});

test('the chooser says what is here, and mistakes are told plainly', async () => {
  const there = (await call(`${short}/shared/alley`)).body.entries as { id: string; here: string | null; models: number }[];
  assert.deepEqual(there.filter(e => e.here).map(e => [e.id, e.here, e.models]), [['crate', 'linked', 1]]);
  assert.match((await change(short, { op: 'share.take', from: 'alley', assets: ['nobody'] })).body.error, /has no "nobody"/);
  assert.match((await change(short, { op: 'share.take', from: short, assets: ['crate'] })).body.error, /this project itself/);
  assert.equal((await change(short, { op: 'share.take', from: 'not-there', assets: ['crate'] })).status, 404);
});

test('without the other project everything still works', async () => {
  await works(short, { op: 'share.own', assets: ['crate'] });
  assert.ok(!JSON.stringify([(await film(short)).library, (await film(short)).settings]).includes('linked'));
  const del = await call('alley/delete', { actor: solo, name: (await film('alley')).project.name });
  assert.equal(del.status, 200, del.body.error);
  assert.equal((await call(`${short}/model/crate`)).body.props.length, 1);
  assert.equal((await fetch(`${BASE}/api/media/${short}/refs/crate-2.jpg`)).status, 200);
});
