// Versions of the previs and of models on the real server: what is written where, and what comes back.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Actor, ProjectData, Scene } from '../../core/types.ts';
import { shotStates } from '../../core/status.ts';
import { pretendPage, startLocal } from './local.ts';

const PORT = 5198, BASE = `http://127.0.0.1:${PORT}`, solo: Actor = { kind: 'human', name: 'Mei', role: 'solo' }, helper: Actor = { kind: 'agent', name: 'claude', role: 'solo' };
let local: Awaited<ReturnType<typeof startLocal>>, page: () => void;
const call = async (url: string, body?: unknown) => { const r = await fetch(`${BASE}/api/projects/${url}`, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
const state = async (p = 'alley', s = 's01'): Promise<ProjectData> => ({ ...(await call(p)).body, ...(await call(`${p}/scenes/${s}`)).body.data });
/** An action that must work. */
const act = async (actor: Actor, action: object, instruction?: string, p = 'alley', scene: string | null = 's01') => {
  const d = await state(p, scene ?? 's01'), op = (action as { change?: { op: string } }).change?.op ?? '', film = !scene || ['setting', 'asset', 'settle', 'model.version', 'model.use', 'picture.version', 'asset.mark'].includes(op);
  const r = await call(scene ? `${p}/scenes/${scene}/act` : `${p}/act`, { rev: film ? d.project.rev : d.scene.rev, actor, action, instruction });
  assert.equal(r.status, 200, r.body.error);
  return r.body;
};
const change = (c: object, instruction?: string, who = helper) => act(who, { type: 'change', change: c }, instruction);
const versions = async (p = 'alley') => ((await state(p)).versions ?? []).map(v => [v.clip, v.n, !!v.current, v.why]);
const tell = async (text: string, extra: object = {}) => (await act(solo, { type: 'instruct', text, shot: 'S5', t: 5, ...extra })).instruction as string;
const done = (instruction: string) => act(helper, { type: 'answer', instruction, state: 'done', text: 'Done.' }, instruction, 'alley', null);
const fov = async (id: string) => (await state()).scene.shots.find(s => s.id === id)!.camera.fov;
const camera = async (id: string, n: number) => ({ op: 'shot.camera', shot: id, camera: { ...(await state()).scene.shots.find(s => s.id === id)!.camera, fov: n } });

before(async () => {
  local = await startLocal(PORT, ['alley', 'illustrations']); page = await pretendPage(BASE, 'alley');
  const ids = (await state()).scene.shots.map(s => s.id);
  await act(solo, { type: 'change', change: { op: 'segments', segments: [{ id: 'A01', shots: ids.slice(0, 3) }, { id: 'A02', shots: ids.slice(3, 6) }, { id: 'A03', shots: ids.slice(6) }] } });
});
after(() => { page?.(); local?.stop(); });

test('finishing an instruction makes one version, for the clips it changed; the next round makes the next', async () => {
  const dir = path.join(local.dir, 'alley/scenes/s01'), was = await fov('S5');
  assert.ok(!existsSync(path.join(dir, 'versions.json')), 'nothing new in a project that has no versions');
  const x = await tell('Closer on the drone');
  await change(await camera('S5', 30), x); await change(await camera('S5', 28), x);
  assert.deepEqual(await versions(), []);
  assert.deepEqual((await done(x)).versions, [{ scene: 's01', clip: 'A02', version: 2 }]);
  assert.deepEqual(await versions(), [['A02', 1, false, ''], ['A02', 2, true, 'Closer on the drone']]);
  // Tweaking by hand afterwards belongs to version 2. Then the person wants more.
  await change(await camera('S4', 33), undefined, solo);
  await act(solo, { type: 'reply', instruction: x, text: 'Even closer' }, undefined, 'alley', null);
  await change(await camera('S5', 20), x);
  await done(x);
  assert.deepEqual(await versions(), [['A02', 1, false, ''], ['A02', 2, false, 'Closer on the drone'], ['A02', 3, true, 'Even closer']]);
  const v2 = (await call('alley/scenes/s01/previs/A02?version=2')).body as { scene: Scene; t0: number }, of = (s: Scene, id: string) => s.shots.find(y => y.id === id)!;
  assert.deepEqual([of(v2.scene, 'S5').camera.fov, of(v2.scene, 'S4').camera.fov, v2.scene.shots[0].t0], [28, 33, 0]);
  const files = readdirSync(path.join(dir, 'previs')), before = files.map(f => readFileSync(path.join(dir, 'previs', f), 'utf8'));
  assert.equal(files.length, 2);
  // Back to the first: the take is up to date again. Nothing that was kept is written over.
  await act(solo, { type: 'previsUse', clip: 'A02', version: 1 });
  assert.equal(await fov('S5'), was);
  assert.equal(shotStates(await state()).S5.status, 'locked');
  assert.deepEqual(files.map(f => readFileSync(path.join(dir, 'previs', f), 'utf8')), before);
  assert.deepEqual((await versions()).map(v => v[2]), [true, false, false]);
  // The next instruction goes on from the version in use, and gets the next free number.
  const y = await tell('Wider');
  await change(await camera('S5', 60), y); await done(y);
  assert.deepEqual((await versions()).at(-1), ['A02', 4, true, 'Wider']);
  // Taking it back takes its version away, and version 1 stands there again.
  await act(solo, { type: 'comment', shot: 'S5', layer: null, t: 5, x: null, y: null, text: 'On the wide one' });
  assert.equal((await state()).comments.at(-1)!.version, 4);
  const undone = (await call('alley/undo', { actor: solo, instruction: y })).body;
  assert.deepEqual(undone, { undone: true, kept: [] });
  assert.deepEqual((await versions()).map(v => [v[1], v[2]]), [[1, true], [2, false], [3, false]]);
  assert.equal((await state()).comments.at(-1)!.version, 1);
  assert.equal(await fov('S5'), was);
});

test('one version is saved as a video, and next to another', async () => {
  for (const what of [{ source: 'previs:3' }, { source: 'previs:2', beside: 'previs' }]) {
    const r = await call('alley/save', { scene: 's01', segment: 'A02', ...what, show: { version: true }, wait: true });
    assert.equal(r.status, 200, r.body.error);
    assert.match(r.body.path, /alley_s01_A02_previs-v\d(_vs_previs)?\.mp4$/);
  }
  assert.match((await call('alley/save', { scene: 's01', segment: 'A02', source: 'previs:9' })).body.error, /no version 9/);
});

test('words alone make no version, and a version begun by the agent stands for the work', async () => {
  const before = await versions(), x = await tell('Say it is raining');
  await change({ op: 'shot.notes', shot: 'S2', layer: 'art', text: 'Rain.' }, x);
  assert.equal((await done(x)).versions, undefined);
  assert.deepEqual(await versions(), before);
  const y = await tell('Try both clips lower', { shot: 'S2' });
  await act(helper, { type: 'previsNew', clips: ['A01', 'A03'], why: 'Both from below' }, y);
  await change(await camera('S2', 44), y);
  assert.equal((await done(y)).versions, undefined);
  assert.deepEqual((await versions()).filter(v => v[0] !== 'A02'), [['A01', 1, false, ''], ['A01', 2, true, 'Both from below'], ['A03', 1, false, ''], ['A03', 2, true, 'Both from below']]);
});

test('a clip of another scene comes in as a version with its notes', async () => {
  const add = await act(solo, { type: 'sceneAdd', scene: { name: 'Old try' } }, undefined, 'alley', null), { id: _i, rev: _r, ...content } = (await state()).scene;
  await act(solo, { type: 'change', change: { op: 'scene', content } }, undefined, 'alley', add.scene);
  await act(solo, { type: 'instruct', shot: 'S1', t: 0.5, text: 'The gate is too low' }, undefined, 'alley', add.scene);
  const r = await act(helper, { type: 'previsImport', clip: 'A01', why: 'The old try', from: { scene: add.scene, clip: 'A01' } });
  assert.deepEqual([r.version, r.notes], [3, 1]);
  const note = (await state()).comments.at(-1)!;
  assert.deepEqual([note.text, note.version, note.by.name], ['The gate is too low', 3, 'Mei']);
  assert.equal((await call('alley/scenes/s01/act', { rev: null, actor: helper, action: { type: 'previsImport', clip: 'A01', why: 'x', from: { scene: 'nope' } } })).status, 404);
  const all = await act(helper, { type: 'previsImport', clip: 'A03', why: 'Everything in one', from: { scene: add.scene } });
  assert.equal((await state()).versions!.find(v => v.clip === 'A03' && v.n === all.version)!.shots.length, content.shots.length);
  await act(solo, { type: 'renumber' });
  assert.ok((await versions()).some(v => v[0] === 'A03'));
});

test('a model from a scene, its next version, exchanged in the scene, looked at by itself', async () => {
  const scene = (await state()).scene, piece = scene.set.find(x => x.shape === 'box')!;
  await change({ op: 'model.version', asset: 'alley', version: { why: 'From the scene', cameras: [{ name: 'Towards the gate', pos: [0, 1.6, 6], look: [0, 1.5, 0], fov: 40 }] }, from: { scene: 's01' } });
  const one = (await state()).library.find(a => a.id === 'alley')!.models![0].versions[0], file = path.join(local.dir, 'alley', one.file), kept = readFileSync(file, 'utf8');
  assert.deepEqual([one.n, one.by, one.madeFrom, one.cameras.length, one.pieces], [1, 'claude', 's01', 1, scene.set.length + scene.props.length]);
  const changed = (d: ProjectData) => Object.values(shotStates(d)).map(x => x.changed.join()), early = changed(await state());
  await change({ op: 'use', asset: 'alley' });
  const linked = await state();
  assert.deepEqual([linked.scene.uses!.length, linked.scene.set.length], [1, scene.set.length], 'the pieces were there already');
  assert.deepEqual(changed(linked), early, 'no take is older for it');
  await change({ op: 'model.version', asset: 'alley', version: { why: 'Higher' }, from: { version: 1, changes: [{ op: 'entity', id: piece.id, set: { pos: [(piece.pos as number[])[0], 9, 0] } }] } });
  assert.equal(readFileSync(file, 'utf8'), kept, 'version 1 is untouched');
  assert.notDeepEqual((await state()).scene.set.find(x => x.id === piece.id)!.pos[1], 9, 'nothing moves in the scene by itself');
  await change({ op: 'use', asset: 'alley', clip: 'A02', version: 2 });
  const own = await state();
  assert.deepEqual([own.scene.segments[1].world!.uses![0].version, own.scene.uses![0].version], [2, 1]);
  await change({ op: 'set.share', clip: 'A02' });
  assert.equal((await state()).scene.set.find(x => x.id === piece.id)!.pos[1], 9);
  // Contents and files are the server's own business.
  const forged = await call('alley/scenes/s01/act', { rev: (await state()).project.rev, actor: helper, action: { type: 'change', change: { op: 'model.version', asset: 'alley', version: { why: 'x' }, content: { set: [], props: [], lights: [] }, file: '../project.json' } } });
  assert.equal(forged.status, 400);
  assert.match(forged.body.error, /say what the model is made from/);
  const view = (await call('alley/model/alley?version=1')).body as Scene;
  assert.equal(view.shots[0].desc, 'Towards the gate');
  for (const [url, body] of [['alley/look', { asset: 'alley' }], ['alley/scenes/s01/look', { clip: 'A02', version: 2 }]] as const) { const r = await call(url, body); assert.equal(r.status, 200, r.body.error); assert.ok(existsSync(r.body.path)); }
  assert.deepEqual((await call('alley/scenes/s01/models')).body, [{ asset: 'alley', own: [] }]);
});

test('versions stand side by side in one picture', async () => {
  const all = (await state()).versions ?? [], clip = all[0].clip, r = await call('alley/scenes/s01/compare', { clip, versions: all.filter(v => v.clip === clip).slice(0, 2).map(v => v.n) });
  assert.equal(r.status, 200, r.body.error); assert.ok(existsSync(r.body.path)); assert.equal(r.body.order.length, 2); assert.match(r.body.order[0][0], /^v\d/);
  const setting = ((await call('illustrations')).body.settings as ProjectData['settings']).find(s => s.images.length)!, one = await call('illustrations/compare', { setting: setting.id });
  assert.equal(one.status, 200, one.body.error); assert.ok(existsSync(one.body.path));
  assert.match((await call('illustrations/compare', { setting: setting.id, versions: [9] })).body.error, /not 9/);
  assert.match((await call('alley/compare', {})).body.error, /say what to compare/);
});
