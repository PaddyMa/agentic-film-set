// Runs the real server on a copy of the demo projects, with a pretend page and colour-block clips. Nothing is generated or paid for.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Actor, Change, FilmData, ProjectData } from '../../core/types.ts';
import { shotStates } from '../../core/status.ts';
import { colourClip, pretendPage, ROOT, startLocal } from './local.ts';

const PORT = 5191, BASE = `http://127.0.0.1:${PORT}`;
let local: Awaited<ReturnType<typeof startLocal>>, ALLEY = '';
const human = (role: string): Actor => ({ kind: 'human', name: role, role }), agent = (role: string): Actor => ({ kind: 'agent', name: 'claude', role });

const call = async (url: string, body?: unknown, init: RequestInit = {}) => {
  const r = await fetch(BASE + url, body === undefined ? init : { method: 'POST', body: JSON.stringify(body), ...init });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const S1 = '/api/projects/alley/scenes/s01', FILM_OPS = ['setting', 'look', 'asset', 'forget'], FILM_ACTS = ['setTemplate', 'useTemplate', 'deliver', 'lend'];
const state = async (project = 'alley', scene = 's01') => {
  const [film, s] = await Promise.all([call(`/api/projects/${project}`), call(`/api/projects/${project}/scenes/${scene}`)]);
  return { data: { ...film.body, ...s.body.data } as ProjectData & { outline: unknown[] }, events: s.body.events as { type: string }[], originals: s.body.originals as string[] };
};
const act = async (actor: Actor, action: any, rev?: number) => {
  const film = (action?.type === 'change' && FILM_OPS.includes(action.change?.op)) || FILM_ACTS.includes(action?.type);
  if (rev === undefined) { const { data } = await state(); rev = film ? data.project.rev : data.scene.rev; }
  return call(`${S1}/act`, { rev, actor, action });
};
const status = async () => shotStates((await state()).data);
const ffprobe = (file: string, entries: string) => execFileSync('ffprobe', ['-v', 'error', '-show_entries', entries, '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim();

before(async () => { local = await startLocal(PORT, ['alley', 'illustrations']); ALLEY = path.join(local.dir, 'alley'); colourClip(ALLEY, 'redo.mp4'); });
after(() => local?.stop());

test('opens from seed files and lists the projects', async () => {
  assert.deepEqual((await call('/api/projects')).body.map((p: { id: string }) => p.id), ['alley', 'illustrations']);
  assert.ok(existsSync(path.join(ALLEY, 'project.json')));
  // The first opening copies the seed. Requests that come together share that copy.
  cpSync(path.join(ALLEY, 'seed'), path.join(local.dir, 'twin', 'seed'), { recursive: true });
  assert.deepEqual((await Promise.all(['', '/todo?role=solo', '', '/scenes/s01'].map(u => call(`/api/projects/twin${u}`)))).map(r => r.status), [200, 200, 200, 200]);
});

test('an old version is refused, nothing is overwritten', async () => {
  const rev = (await state()).data.scene.rev, note = (text: string) => ({ type: 'change', change: { op: 'shot.notes', shot: 'S9', layer: 'camera', text } as Change });
  const two = await Promise.all([act(human('dp'), note('one'), rev), act(human('dp'), note('two'), rev)]);
  assert.deepEqual(two.map(r => r.status).sort(), [200, 409]);
  assert.equal((await state()).data.scene.rev, rev + 1);
  const back = (await state()).data;
  await act(human('dp'), note(JSON.parse(readFileSync(path.join(ALLEY, 'seed/scenes/s01/scene.json'), 'utf8')).shots[8].notes.camera), back.scene.rev);
  assert.equal((await status()).S9.status, 'locked');
});

test('going around the page does not help: the server refuses', async () => {
  const move = { type: 'change', change: { op: 'entity', id: 'crate-1', set: { pos: [0, 0.3, -9] } } };
  assert.equal((await act(human('dp'), move)).body.applied, false);
  assert.equal((await act(agent('director'), { type: 'sign', shots: ['S1'], take: 'live-happywan-1' })).status, 403);
  assert.equal((await act(human('editor'), { type: 'setTemplate', template: {} })).status, 403);
  assert.equal((await call('/api/projects/alley/deliver', { actor: human('editor') })).status, 403);
  assert.equal((await act(human('dit'), { type: 'deliver', template: 'whole', folder: 'x' })).status, 400);
  for (const bad of [{ type: 'constructor' }, null, 5, {}]) assert.equal((await act(human('solo'), bad)).status, 400);
  const open = (await state()).data.requests[0];
  await act(human('art'), { type: 'decide', request: open.id, accept: false });
});

test('paths cannot leave the project, other sites cannot call', async () => {
  for (const p of ['..%2F..%2Fproject.json', '..%5C..%5Cx', 'C%3A%5CWindows%5Cwin.ini', '%2Fetc%2Fpasswd', 'takes']) assert.ok((await call(`/api/media/alley/${p}`)).status >= 400, p);
  assert.equal((await call('/api/projects/..%2Falley')).status, 404);
  for (const file of ['../project.json', 'C:\\Windows\\win.ini', '../../../x.mp4', 'nope.mp4']) assert.ok((await call(`${S1}/register`, { actor: human('solo'), file })).status >= 400, file);
  try {
    symlinkSync(path.join(ROOT, 'projects/alley/media/takes'), path.join(ALLEY, 'inbox', 'link'), 'junction');
    assert.equal((await call(`${S1}/register`, { actor: human('solo'), file: 'link/live-happywan-1.mp4' })).body.error, 'path not allowed');
  } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EPERM') throw e; }
  assert.equal((await fetch(`${BASE}/api/projects`, { headers: { origin: 'http://evil.example' } })).status, 403);
  assert.equal((await call('/api/projects/alley/reveal', { path: 'C:\\Windows' })).status, 404);
});

test('without an open page the previs export says so', async () => {
  const r = await call(`${S1}/reference`, { shots: ['S5'] });
  assert.match(r.body.error, /open it in a browser/);
});

test('the whole line: change, request, reference, budget, clip, cuts, signature, delivery', async () => {
  const close = await pretendPage(BASE, 'alley'), d0 = (await state()).data, cam = structuredClone(d0.scene.shots[4].camera);
  if ('keys' in cam.pos) cam.pos.keys[0].v[0] += 0.3;
  await act(human('dp'), { type: 'change', change: { op: 'shot.camera', shot: 'S5', camera: cam } });
  const pic = (await call(`${S1}/frame`, { take: 'live-seedance-1', time: 5.4, name: 'Drone design' })).body.file;
  assert.equal(pic, 'refs/drone-design.jpg');
  const drone = { ...d0.settings.find(s => s.id === 'drone-design')!, text: 'A flat rounded diamond.', images: [pic] };
  const asked = (await act(human('dp'), { type: 'change', change: { op: 'setting', setting: drone }, note: 'Two models, two drones.' })).body;
  await act(human('art'), { type: 'decide', request: asked.request, accept: true });
  assert.deepEqual(Object.entries(await status()).filter(([, s]) => s.status === 'stale').map(([k]) => k), ['S5', 'S8']);

  const shots = ['S5', 'S6', 'S7', 'S8'], ref = (await call(`${S1}/reference`, { shots })).body;
  // The previs without names is a file of its own and leaves the other one as it was.
  assert.notEqual((await call(`${S1}/reference`, { shots, labels: false })).body.previs.file, ref.previs.file);
  assert.deepEqual([ref.t0, ref.t1, ref.undecided], [4.5, 9.5, []]);
  assert.equal(ffprobe(ref.previs.path, 'stream=nb_frames'), '120');
  assert.ok(existsSync(ref.frames.first.path) && existsSync(ref.frames.last.path));
  assert.deepEqual([ref.cuts.map((c: { to: string }) => c.to), ref.spare, ref.shots.length], [['S6', 'S7', 'S8'], { before: 0.5, after: 0.5 }, 4]);
  assert.ok(ref.shots[0].camera.start.pos.length === 3 && ref.shots[0].inPicture.length > 0);
  assert.ok(existsSync(ref.sheet.path) && ref.references.every((r: { path: string }) => existsSync(r.path)));

  const gen = (await act(agent('gensup'), { type: 'requestGeneration', shots, redo: ['S5', 'S8'], t0: ref.t0, t1: ref.t1, model: 'happywan', prompt: ref.prompt, refs: [], cost: 80 })).body;
  assert.equal((await call(`${S1}/register`, { actor: agent('gensup'), file: 'redo.mp4', request: gen.request })).status, 400);
  await act(human('producer'), { type: 'decide', request: gen.request, accept: true });
  const reg = (await call(`${S1}/register`, { actor: agent('gensup'), file: 'redo.mp4', request: gen.request })).body;
  assert.deepEqual(reg.cuts.map((c: { in: number }) => c.in), [0.5, 1.625, 2.208, 2.917]);
  assert.deepEqual(reg.warnings, []);
  assert.deepEqual(readdirSync(path.join(ALLEY, 'media/originals/s01')), ['s01-happywan-r1.mp4']);

  await act(human('gensup'), { type: 'confirmCuts', take: reg.take, cuts: reg.cuts });
  await act(human('director'), { type: 'sign', shots: ['S5', 'S8'], take: reg.take });
  assert.ok(Object.values(await status()).every(s => s.status === 'locked'));

  const out = (await call('/api/projects/alley/deliver', { actor: human('dit') })).body;
  const xml = readFileSync(out.xml, 'utf8'), v1 = /<video>[\s\S]*?<track>([\s\S]*?)<\/track>/.exec(xml)![1];
  assert.deepEqual([...v1.matchAll(/<name>(S\d) ([\w-]+)<\/name>/g)].map(m => m[2]), ['live-happywan-1', 'live-happywan-1', 'live-happywan-1', 'live-happywan-1', 's01-happywan-r1', 'live-happywan-1', 'live-happywan-1', 's01-happywan-r1', 'live-happywan-1']);
  for (const [, url] of xml.matchAll(/<pathurl>file:\/\/localhost\/([^<]+)</g)) assert.ok(existsSync(decodeURIComponent(url).replaceAll('&amp;', '&')), url);
  assert.ok(existsSync(path.join(out.path, '04_Previs/alley_s01_previs.mp4')) && existsSync(path.join(out.path, 'manifest.csv')));
  assert.equal((xml.match(/<mediatype>audio<\/mediatype><trackindex>1<\/trackindex><\/sourcetrack>/g) ?? []).length, 2, 'sound where the clip has it');

  // Without alternates, so the test does not cut dozens of pieces.
  const perShot = (await state()).data.project.templates.find(t => t.id === 'shots')!;
  await act(human('dit'), { type: 'setTemplate', template: { ...perShot, alternates: null } });
  const again = (await call('/api/projects/alley/deliver', { actor: human('dit'), template: 'shots' })).body;
  const s5 = path.join(again.path, '01_Selects/s01', readdirSync(path.join(again.path, '01_Selects/s01')).find(f => f.includes('_S5_'))!);
  assert.equal(Number(ffprobe(s5, 'stream=nb_frames').split('\n')[0]), 51, '1.125 s plus half a second on each side');
  assert.ok((await call('/api/projects/alley/deliver', { actor: human('dit') })).body.folder.endsWith('_2'), 'never writes into an older package');
  assert.equal((await call('/api/projects/alley/events')).body.events.filter((e: { type: string }) => e.type === 'deliver').length, 3);
  close();
});

test('bad clips leave nothing behind', async () => {
  writeFileSync(path.join(ALLEY, 'inbox', 'fake.mp4'), 'not a video');
  const files = readdirSync(path.join(ALLEY, 'media', 'takes')).length, rev = (await state()).data.scene.rev;
  assert.equal((await call(`${S1}/register`, { actor: human('solo'), file: 'fake.mp4' })).status, 400);
  assert.equal((await call(`${S1}/register`, { actor: human('dp'), file: 'redo.mp4' })).status, 403);
  assert.equal((await fetch(`${BASE}/api/projects/alley/picture?name=x`, { method: 'POST', body: 'nope' })).status, 400);
  assert.equal(readdirSync(path.join(ALLEY, 'media', 'takes')).length, files);
  assert.equal((await state()).data.scene.rev, rev);
});

test('a still project delivers pictures without a timeline', async () => {
  const r = (await call('/api/projects/illustrations/deliver', { actor: human('dit') })).body;
  assert.equal(r.xml, null);
  assert.ok(existsSync(path.join(r.path, '01_Selects')));
});

test('a new project: empty folder to a scene that can be looked at', async () => {
  const id = (await call('/api/projects', { name: 'Tea House', aspect: [9, 16] })).body.id, solo = human('solo'), url = `/api/projects/${id}`;
  assert.equal(id, 'tea-house');
  assert.equal((await call('/api/projects', { id, name: 'Again' })).status, 400);
  assert.equal((await call('/api/projects', { name: '' })).status, 400);
  await call(`${url}/act`, { rev: null, actor: solo, action: { type: 'sceneAdd', scene: { name: 'Morning' }, content: { set: [{ id: 'table', shape: 'cylinder', radius: 0.5, height: 0.8, pos: [0, 0.4, 0] }], shots: [{ id: 'A', t0: 0, t1: 4, desc: 'Steam rises.' }] } } });
  const film = (await call(url)).body as FilmData & { outline: { id: string; shots: number; seconds: number; status: object }[] };
  assert.deepEqual(film.outline.map(s => [s.id, s.shots, s.seconds, s.status]), [['s01', 1, 4, { draft: 1 }]]);
  assert.match((await call(`${url}/scenes/s01/look`, {})).body.error, /open it in a browser/);
  const close = await pretendPage(BASE, id), pic = await call(`${url}/scenes/s01/look`, { at: [0, 2], view: 'top' });
  assert.ok(existsSync(pic.body.path), JSON.stringify(pic.body));
  close();
  // The next scene in the same place starts with its set.
  await call(`${url}/act?place=s01`, { rev: null, actor: solo, action: { type: 'sceneAdd', scene: { name: 'Evening' } } });
  assert.equal((await state(id, 's02')).data.scene.set[0].id, 'table');
  assert.equal((await call(`${url}/scenes/s09`)).status, 404);
});

test('two people change different things at once; the same thing only once', async () => {
  const { rev } = (await state()).data.scene, note = (shot: string, text: string) => ({ type: 'change', change: { op: 'shot.notes', shot, layer: 'camera', text } });
  assert.equal((await act(human('dp'), note('S2', 'x'), rev)).status, 200);
  assert.equal((await act(human('dp'), note('S3', 'y'), rev)).status, 200, 'S3 was not touched');
  assert.equal((await act(human('dp'), note('S2', 'z'), rev)).status, 409);
});

test('an instruction is worked on, answered, and taken back', async () => {
  const dp = human('dp'), was = (await state()).data.scene, id = (await act(dp, { type: 'instruct', shot: 'S7', t: 7.5, text: 'Closer.', box: [0.2, 0.2, 0.3, 0.4] })).body.instruction, camera = { ...was.shots[6].camera, fov: 22 };
  const done = await call(`${S1}/act`, { rev: (await state()).data.scene.rev, actor: agent('dp'), instruction: id, action: { type: 'change', change: { op: 'shot.camera', shot: 'S7', camera } } });
  assert.deepEqual(done.body.affected, ['S7']);
  let x = (await state()).data.instructions.find(i => i.id === id)!;
  assert.deepEqual([x.state, x.did.length, x.box], ['working', 1, [0.2, 0.2, 0.3, 0.4]]);
  assert.equal((await call(`${S1}/before/${id}`)).body.shots[6].camera.fov, was.shots[6].camera.fov);
  // The previs as it was then can be compared with. Words alone do not make another version.
  const early = (await call(`${S1}/versions`)).body.find((v: { id: string }) => v.id === id);
  assert.ok(early.why && early.clips.length === 1, JSON.stringify(early));
  assert.equal((await call('/api/projects/alley/undo', { actor: human('art'), instruction: id })).status, 400);
  assert.deepEqual((await call('/api/projects/alley/undo', { actor: dp, instruction: id })).body, { undone: true, kept: [] });
  const after = await state();
  x = after.data.instructions.find(i => i.id === id)!;
  assert.deepEqual([x.state, after.data.scene.shots[6].camera], ['undone', was.shots[6].camera]);
});

test('scenes moved in the film get their numbers back in film order, folders and all', async () => {
  const id = (await call('/api/projects', { name: 'Two Rooms' })).body.id, solo = human('solo'), url = `/api/projects/${id}`;
  for (const name of ['Harbour', 'Canteen']) await call(`${url}/act`, { rev: null, actor: solo, action: { type: 'sceneAdd', scene: { name }, content: { shots: [{ id: 'A01a', t0: 0, t1: 3, desc: name }], segments: [{ id: 'A01', shots: ['A01a'] }] } } });
  await call(`${url}/act`, { rev: null, actor: solo, action: { type: 'instruct', text: 'Warmer.' } });
  const rev = (await call(url)).body.project.rev;
  await call(`${url}/act`, { rev, actor: solo, action: { type: 'sceneMove', scene: 's02', after: null } });
  assert.deepEqual((await call(url)).body.project.scenes.map((s: { id: string; name: string }) => `${s.id} ${s.name}`), ['s02 Canteen', 's01 Harbour']);
  assert.equal((await call(`${url}/act?renumber=scenes`, { actor: agent('dp') })).status, 400);
  const r = await call(`${url}/act?renumber=scenes`, { actor: solo });
  assert.deepEqual(r.body.renamed, { s02: 's01', s01: 's02' });
  const film = (await call(url)).body as FilmData;
  assert.deepEqual(film.project.scenes.map(s => `${s.id} ${s.name}`), ['s01 Canteen', 's02 Harbour']);
  assert.equal((await state(id, 's01')).data.scene.shots[0].desc, 'Canteen');
  assert.equal((await state(id, 's01')).data.scene.id, 's01');
});

test('material: copies into the project, points at folders, and removing only ever takes the copy', async () => {
  const { id } = (await call('/api/projects', { name: 'Hamlet' })).body, at = `/api/projects/${id}`, solo = human('solo'), start = (action: object) => call(`${at}/act`, { rev: null, actor: solo, action: { type: 'start', ...action } });
  const drop = (name: string) => call(`${at}/material?name=${encodeURIComponent(name)}`, undefined, { method: 'POST', body: 'INT. X' });
  assert.deepEqual([(await drop('act 1.fountain')).body, (await drop('act 1.fountain')).body], [{ file: 'act 1.fountain' }, { file: 'act 1-2.fountain' }]);
  assert.equal((await drop('../../out.txt')).status, 400);
  const own = path.join(local.dir, 'own'); mkdirSync(own, { recursive: true }); writeFileSync(path.join(own, 'a.txt'), 'mine');
  assert.equal((await start({ add: [{ name: 'act 1.fountain', file: 'act 1.fountain' }, { name: '', path: own }] })).status, 200);
  assert.match((await start({ add: [{ name: 'x', path: path.join(own, 'gone') }] })).body.error, /nothing at/);
  assert.match((await start({ add: [{ name: 'x', path: 'own' }] })).body.error, /whole path/);
  assert.equal((await start({ add: [{ name: 'x', file: '../project.json' }] })).status, 400);
  const film = (await call(at)).body, [script, folder] = film.project.start.material, copy = path.join(film.folder, 'material', 'act 1.fountain');
  assert.deepEqual([script.kind, folder.kind, folder.name, folder.path, existsSync(copy)], ['script', 'folder', 'own', own, true]);
  await start({ remove: script.id }); await start({ remove: folder.id });
  assert.deepEqual([existsSync(copy), existsSync(path.join(own, 'a.txt'))], [false, true]);
});

test('a page that reads while an agent writes never brings an old version back', async () => {
  const P = '/api/projects/twin', names = Array.from({ length: 40 }, (_, i) => `person-${i}`);
  let writing = true, rev = (await call(P)).body.project.rev;
  const reader = async () => { while (writing) await Promise.all([call(P), call(`${P}/scenes/s01`)]); };
  const readers = Array.from({ length: 6 }, reader);
  try {
    for (const id of names) {
      const r = await call(`${P}/scenes/s01/act`, { rev, actor: human('solo'), action: { type: 'change', change: { op: 'asset', asset: { id, kind: 'character', name: id } } } });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      rev = r.body.filmRev;
    }
  } finally { writing = false; await Promise.all(readers); }
  const stored = JSON.parse(readFileSync(path.join(local.dir, 'twin', 'library.json'), 'utf8')).map((a: { id: string }) => a.id);
  assert.deepEqual(names.filter(n => !stored.includes(n)), []);
});

test('a long film: the log is read on from where it was, states are kept on disk and never outlive a change', async () => {
  const dir = path.join(local.dir, 'long'), cache = path.join(dir, '.cache', 'states.json'), outline = async () => (await call('/api/projects/long')).body as FilmData & { outline: { id: string; status: Record<string, number>; counting?: true }[] };
  cpSync(path.join(ALLEY, 'seed'), path.join(dir, 'seed'), { recursive: true });
  const first = await outline(), scene = '/api/projects/long/scenes/s01', count = first.outline[0].status;
  assert.ok(count.locked > 0);
  for (let i = 0; !existsSync(cache) && i < 60; i++) await new Promise(r => setTimeout(r, 100));
  assert.ok(JSON.parse(readFileSync(cache, 'utf8')).s01.states.S9, 'kept for the next start');

  // A line written by another program, half now and half later, is taken in once and whole.
  const log = path.join(dir, 'events.jsonl'), read = async () => (await call('/api/projects/long/events?from=0')).body, before = JSON.stringify(await read()), text = readFileSync(log, 'utf8'), line = JSON.stringify({ time: new Date().toISOString(), rev: 1, actor: 'x', kind: 'human', role: 'solo', type: 'testLine', target: 'é', before: null, after: null, note: '' });
  writeFileSync(log, text + line.slice(0, 40));
  assert.equal(JSON.stringify(await read()), before);
  writeFileSync(log, `${text}${line}\n`);
  assert.equal(JSON.stringify(await read()).split('testLine').length, 2);

  const rev = (await call(scene)).body.data.scene.rev;
  assert.equal((await call(`${scene}/act`, { rev, actor: human('solo'), action: { type: 'change', change: { op: 'shot.notes', shot: 'S9', layer: 'camera', text: 'Lower.' } } })).status, 200);
  assert.equal((await outline()).outline[0].status.locked, count.locked - 1, 'the count follows the change at once');
  const list = (await call('/api/projects/long/todo?role=solo')).body as { scene: string }[], waiting = (await call('/api/projects/long/todo?count=1&role=solo')).body;
  assert.deepEqual(waiting, list.reduce<Record<string, number>>((n, t) => ({ ...n, [t.scene]: (n[t.scene] ?? 0) + 1 }), {}));
  assert.ok(waiting.s01 > 0);
});

test('a deleted scene and a deleted project are put aside whole, and come back', async () => {
  const { id } = (await call('/api/projects', { name: 'Short Life' })).body, url = `/api/projects/${id}`, solo = human('solo');
  const film = async (action: object, actor = solo) => call(`${url}/act`, { rev: (await call(url)).body.project.rev, actor, action });
  for (const name of ['One', 'Two', 'Three']) await film({ type: 'sceneAdd', scene: { name }, content: { shots: [{ id: 'A01a', t0: 0, t1: 3, desc: name }], segments: [{ id: 'A01', shots: ['A01a'] }] } });
  // An edit by an agent keeps the scene as it was before. That goes along.
  const ask = (await call(`${url}/scenes/s02/act`, { rev: null, actor: solo, action: { type: 'instruct', text: 'Longer.' } })).body.instruction;
  await call(`${url}/scenes/s02/act`, { rev: 1, actor: agent('solo'), instruction: ask, action: { type: 'change', change: { op: 'shot.set', shot: 'A01a', set: { desc: 'Two, longer' } } } });
  const undo = path.join(local.dir, id, 'undo'), of2 = () => readdirSync(undo).filter(f => f.endsWith('__s02.json')).length;
  assert.ok(of2() > 0);
  assert.equal((await film({ type: 'sceneRemove', scene: 's02' }, agent('solo'))).status, 403);
  assert.equal((await film({ type: 'sceneRemove', scene: 's02' })).status, 200);
  assert.deepEqual([(await call(`${url}/scenes/s02`)).status, of2(), existsSync(path.join(local.dir, id, 'scenes', 's02'))], [404, 0, false]);
  assert.deepEqual((await call(url)).body.outline.map((s: { id: string }) => s.id), ['s01', 's03']);
  assert.equal((await film({ type: 'sceneAdd', scene: { name: 'Four' } })).body.scene, 's04');
  const [gone] = (await call(`${url}/trash`)).body;
  assert.deepEqual([gone.scene, gone.name], ['s02', 'Two']);
  assert.equal((await call(`${url}/trash`, { actor: agent('solo'), key: gone.key })).status, 403);
  assert.equal((await call(`${url}/trash`, { actor: solo, key: '../../alley' })).status, 404);
  // Somebody took the number in the meantime: it gets a free one, at its old place.
  await film({ type: 'sceneAdd', scene: { id: 's02', name: 'Other' } });
  assert.deepEqual((await call(`${url}/trash`, { actor: solo, key: gone.key })).body, { scene: 's05' });
  const now = (await call(url)).body as FilmData;
  assert.deepEqual(now.project.scenes.map(s => `${s.id} ${s.name}`), ['s01 One', 's05 Two', 's03 Three', 's04 Four', 's02 Other']);
  assert.deepEqual([(await state(id, 's05')).data.scene.shots[0].desc, (await state(id, 's05')).data.scene.id, now.instructions.find(i => i.id === ask)!.scene], ['Two, longer', 's05', 's05']);
  assert.deepEqual((await call(`${url}/undo`, { actor: solo, instruction: ask })).body, { undone: true, kept: [] });
  assert.equal((await state(id, 's05')).data.scene.shots[0].desc, 'Two');
  assert.deepEqual((await call(`${url}/trash`)).body, []);

  // The project: only a person, and only with its name.
  const del = (actor: Actor, name: string) => call(`${url}/delete`, { actor, name });
  assert.deepEqual([(await del(agent('solo'), 'Short Life')).status, (await del(human('dp'), 'Short Life')).status, (await del(solo, 'short')).status], [403, 403, 400]);
  assert.equal((await del(solo, 'Short Life')).status, 200);
  assert.deepEqual([(await call(url)).status, existsSync(path.join(local.dir, id))], [404, false]);
  assert.ok(!(await call('/api/projects')).body.some((p: { id: string }) => p.id === id));
  const trash = (await call('/api/trash')).body, mine = trash.find((t: { id: string }) => t.id === id);
  assert.deepEqual([mine.name, mine.scenes, existsSync(mine.path)], ['Short Life', 5, true]);
  // A new one with the same name starts empty, and is not overwritten by the old one.
  assert.equal((await call('/api/projects', { name: 'Short Life' })).body.id, id);
  assert.deepEqual((await call(url)).body.project.scenes, []);
  assert.match((await call('/api/trash', { actor: solo, key: mine.key })).body.error, /another project/);
  assert.equal((await del(solo, 'Short Life')).status, 200);
  assert.equal((await call('/api/trash', { actor: agent('solo'), key: mine.key })).status, 403);
  assert.deepEqual((await call('/api/trash', { actor: solo, key: mine.key })).body, { id });
  assert.equal((await call(url)).body.project.scenes.length, 5);
  assert.equal((await state(id, 's03')).data.scene.shots[0].desc, 'Three');
});
