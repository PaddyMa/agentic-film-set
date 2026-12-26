// An agent works through the MCP server, people answer in the page. The clip is made of colour blocks.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { Actor, ProjectData } from '../../core/types.ts';
import { shotStates } from '../../core/status.ts';
import { colourClip, pretendPage, ROOT, startLocal } from '../../server/test/local.ts';

const PORT = 5194;
let local: Awaited<ReturnType<typeof startLocal>>, agent: Client, dit: Client, closePage: () => void;

async function connect(role?: string, project?: string) {
  const c = new Client({ name: 'test', version: '1' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, 'mcp/index.ts')], env: { ...process.env as Record<string, string>, FILMSET_URL: local.base, FILMSET_NAME: 'claude', ...(role ? { FILMSET_ROLE: role } : {}), ...(project ? { FILMSET_PROJECT: project } : {}) }, stderr: 'ignore' }));
  return c;
}
type Answer = { isError?: boolean; content: { type: string; text?: string }[] };
const raw = async (c: Client, name: string, args: object = {}) => (await c.callTool({ name, arguments: args as Record<string, unknown> })) as unknown as Answer;
/** Calls a tool that must work. */
const use = async (name: string, args: object = {}, c = agent) => { const r = await raw(c, name, args); assert.ok(!r.isError, `${name}: ${r.content[0].text}`); const t = r.content[0].text!; try { return JSON.parse(t); } catch { return t; } };
/** Calls a tool that must be refused. */
const refused = async (name: string, args: object, why: RegExp, c = agent) => { const r = await raw(c, name, args); assert.ok(r.isError, `${name} should be refused`); assert.match(r.content[0].text!, why); };
const get = async (url: string) => (await fetch(`${local.base}/api/projects/${url}`)).json();
const data = async (project = 'alley', scene = 's01'): Promise<ProjectData> => ({ ...(await get(project)), ...(await get(`${project}/scenes/${scene}`)).data });
const FILM = ['setting', 'look', 'asset', 'forget', 'lend'];
const person = async (role: string, action: { type: string } & Record<string, unknown>, project = 'alley') => {
  const d = await data(project), film = FILM.includes(action.type) || FILM.includes((action.change as { op?: string } | undefined)?.op ?? '');
  const r = await fetch(`${local.base}/api/projects/${project}/scenes/s01/act`, { method: 'POST', body: JSON.stringify({ rev: film ? d.project.rev : d.scene.rev, actor: { kind: 'human', name: role, role }, action }) }), out = await r.json();
  assert.ok(r.ok, out.error);
  return out;
};

before(async () => {
  local = await startLocal(PORT, ['alley']);
  colourClip(path.join(local.dir, 'alley'), 'redo.mp4');
  closePage = await pretendPage(local.base, 'alley');
  [agent, dit] = await Promise.all([connect('gensup', 'alley'), connect('dit', 'alley')]);
});
after(async () => { closePage?.(); await agent?.close(); await dit?.close(); local?.stop(); });

test('no tool can sign', async () => {
  const { tools } = await agent.listTools();
  assert.ok(tools.length >= 25);
  assert.ok(!tools.some(t => /sign/i.test(t.name)));
  for (const t of tools) assert.ok(t.description && t.description.length < 700, t.name);
});

test('an agent does the work, people decide', async () => {
  const start = await use('get_project');
  assert.deepEqual([start.scenes[0].shots, start.scenes[0].status], [9, { locked: 9 }]);
  assert.deepEqual(start.settings.filter((x: { text: string }) => /^UNDECIDED/.test(x.text)).map((x: { id: string }) => x.id), ['drone-design']);
  assert.equal((await use('get_scene')).segments[0].shots.length, 9);

  // The agent may ask, not decide.
  const { camera } = await use('get_shot', { shot: 'S5' }), moved = structuredClone(camera);
  moved.pos.keys[0].v[0] += 0.4;
  const change = { op: 'shot.camera', shot: 'S5', camera: moved };
  assert.deepEqual((await use('get_affected', { change })).affected, [{ shot: 'S5', layers: ['camera'] }]);
  const asked = (await use('change', { changes: [change], note: 'She is hidden behind the crates.' })).notes[0];
  assert.deepEqual(asked.askedOf, ['Cinematographer']);
  await refused('decide_request', { request: asked.request, accept: true }, /Nobody has lent/);
  await person('dp', { type: 'decide', request: asked.request, accept: true });
  await person('art', { type: 'change', change: { op: 'setting', setting: { ...(await data()).settings.find(s => s.id === 'drone-design')!, text: 'A flat rounded diamond.' } } });

  const plan = await use('get_redo_plan'), part = plan.segments[0];
  assert.deepEqual([part.t0, part.t1, part.shots, part.redo], [5, 9, ['S5', 'S6', 'S7', 'S8'], ['S5', 'S8']]);
  assert.match(await use('read_playbook'), /HappyWan/);
  const ref = await raw(agent, 'export_reference', { shots: part.shots });
  assert.deepEqual(ref.content.map(c => c.type), ['text', 'image']);
  const { t0, t1, prompt, references } = JSON.parse(ref.content[0].text!);
  assert.ok(references.every((r: { path: string }) => existsSync(r.path)));

  const ask = { shots: part.shots, redo: part.redo, t0, t1, model: 'happywan', prompt, cost: 80 };
  const g = await use('request_generation', ask);
  assert.equal(g.status, 'open');
  await refused('register_take', { file: 'redo.mp4', request: g.request }, /open, not approved/);
  await refused('decide_request', { request: g.request, accept: true }, /Nobody has lent/);
  await person('producer', { type: 'decide', request: g.request, accept: true });
  assert.equal((await use('get_request', { request: g.request })).status, 'accepted');

  const taken = await raw(agent, 'register_take', { file: 'redo.mp4', request: g.request });
  assert.deepEqual(taken.content.map(c => c.type), ['text', 'image']);
  const { take, cuts, warnings } = JSON.parse(taken.content[0].text!);
  assert.deepEqual([take, warnings], ['s01-happywan-r1', []]);

  // Checking cuts needs a loan. The loan is limited, and it still cannot sign.
  await refused('confirm_cuts', { take, cuts }, /Nobody has lent/);
  await person('gensup', { type: 'lend', role: 'gensup', permission: 'review', layers: [], within: [], maxCost: null, expires: null });
  await use('confirm_cuts', { take, cuts });
  await use('recommend_take', { shots: ['S5', 'S8'], take, note: 'Cleaner join.' });
  await person('director', { type: 'sign', shots: ['S5', 'S8'], take });
  assert.ok(Object.values(shotStates(await data())).every(s => s.status === 'locked'));

  const log = (await use('get_events', { from: start.events })).events.join('\n');
  assert.match(log, /claude \(agent, gensup\) registerTake/);
  assert.match(log, /director \(human, director\) sign/);
});

test('a lent budget passes small costs and stops at its limit', async () => {
  const cam = structuredClone((await data()).scene.shots[8].camera);
  await person('dp', { type: 'change', change: { op: 'shot.camera', shot: 'S9', camera: { ...cam, fov: cam.fov + 3 } } });
  await person('producer', { type: 'lend', role: 'gensup', permission: 'spend', layers: [], within: ['s01/S9'], maxCost: 50, expires: null });
  const plan = (await use('get_redo_plan')).segments[0], ask = { shots: plan.shots, redo: plan.redo, t0: plan.t0, t1: plan.t1, model: 'happywan', prompt: 'x' };
  assert.equal((await use('request_generation', { ...ask, cost: 60 })).status, 'open');
  await person('producer', { type: 'decide', request: (await data()).requests.at(-1)!.id, accept: false });
  assert.equal((await use('request_generation', { ...ask, cost: 40 })).status, 'accepted');
  assert.equal((await data()).project.delegations.at(-1)!.spent, 40);
});

test('delivery needs a loan from the DIT desk', async () => {
  await refused('export_edit', {}, /Nobody has lent/, dit);
  await person('dit', { type: 'lend', role: 'dit', permission: 'organize', layers: [], within: [], maxCost: null, expires: null });
  const out = await use('export_edit', {}, dit);
  assert.ok(existsSync(out.xml));
  await refused('export_edit', {}, /Nobody has lent/);
});

test('mistakes come back as readable answers', async () => {
  await refused('get_shot', { shot: 'S99' }, /S99/);
  await refused('get_project', { project: '../x' }, /no such project/);
  await refused('change', { changes: [{ op: 'shot.notes', shot: 'S1', layer: 'camera', text: 'x' }, { op: 'entity', id: 'crate-1', set: { position: [0, 0, 0] } }] }, /Change 2 of 2.*"position" is not known here. It can have: .*pos.*The 1 before it is done/s);
  const lost = new Client({ name: 'test', version: '1' });
  await lost.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, 'mcp/index.ts')], env: { ...process.env as Record<string, string>, FILMSET_URL: 'http://127.0.0.1:9', FILMSET_PROJECT: 'alley' }, stderr: 'ignore' }));
  await refused('get_project', {}, /not running.*npm start/, lost);
  await lost.close();
});

test('from an empty folder to a scene, an instruction from the page, and back', async () => {
  // No role and no project in the settings: the agent works for whoever is at the page.
  const any = await connect(), u = (name: string, args: object = {}) => use(name, args, any);
  assert.match(await u('guide', { topic: 'scene' }), /Metres, seconds, radians/);
  // A person brings a script; the agent reads it, proposes, and builds after they agree.
  const { id: hamlet } = await u('create_project', { name: 'Hamlet' }), film = (action: object) => fetch(`${local.base}/api/projects/${hamlet}/act`, { method: 'POST', body: JSON.stringify({ rev: null, actor: { kind: 'human', name: 'Solo', role: 'solo' }, action }) }).then(r => r.json());
  await fetch(`${local.base}/api/projects/${hamlet}/material?name=hamlet.txt`, { method: 'POST', body: 'Who is there?' });
  await film({ type: 'start', add: [{ name: 'hamlet.txt', file: 'hamlet.txt' }], wishes: 'Cold.', begin: 'Read it.' });
  const given = await u('get_instructions', { project: hamlet });
  assert.equal(readFileSync(given.start.material[0].path, 'utf8'), 'Who is there?');
  assert.deepEqual([given.start.wishes, given.instructions[0].text], ['Cold.', 'Read it.']);
  const { plan } = await u('propose_scenes', { project: hamlet, instruction: given.instructions[0].id, scenes: [{ name: 'Midnight', synopsis: 'Two guards.', seconds: 40, clips: 2, people: ['Francisco'], place: 'Platform', script: 'Who is there?' }], people: [{ name: 'Francisco', looks: [{ name: 'Cloak', scenes: [1] }] }], places: ['Platform'], missing: ['A picture of the Ghost'] });
  await film({ type: 'instruct', text: 'Older.', planned: 'Francisco' });
  await film({ type: 'agree', plan, build: 'first', text: 'Build it.' });
  const after = await u('get_instructions', { project: hamlet });
  assert.deepEqual([after.start.sceneList, after.start.material.length, after.instructions.at(-1).text], ['agreed', 1, 'Build it.']);
  const whole = await u('get_project', { project: hamlet }), one = await u('get_scene', { project: hamlet });
  assert.deepEqual([whole.scenes[0].name, whole.scenes[0].peopleAndThings, whole.scenes[0].place, whole.scenes[0].scriptText, whole.looksToDecide], ['Midnight', ['francisco'], 'platform', true, []]);
  assert.equal(one.breakdown.script, 'Who is there?');
  assert.equal(after.instructions.find((x: { aboutPlan?: string }) => x.aboutPlan).aboutPlan, 'Francisco');
  const parts = await fetch(`${local.base}/api/projects/${hamlet}/scenes/s01/breakdown`).then(r => r.json());
  assert.deepEqual(parts, { script: 'Who is there?', clips: [] });

  const { id } = await u('create_project', { name: 'Tea House', aspect: [9, 16] });
  await refused('get_scene', { project: id }, /no scene yet.*sceneAdd/, any);
  await u('edit_film', { project: id, edit: { type: 'sceneAdd', scene: { name: 'Morning' } } });
  const built = await u('change', { project: id, scene: 's01', changes: [
    { op: 'asset', asset: { id: 'mei', kind: 'character', name: 'Mei', figure: { rig: 'mannequin' } } },
    { op: 'add', kind: 'set', item: { id: 'floor', shape: 'plane', size: [8, 8], pos: [0, 0, 0] } },
    { op: 'add', kind: 'characters', item: { id: 'mei', path: [{ t: 0, v: [0, 0, 0] }] } },
    { op: 'shot.add', shot: { id: 'A', t0: 0, t1: 4, desc: 'She waits.' } },
  ] });
  assert.deepEqual([built.applied, built.others], [4, undefined]);

  // The person opens it, and writes while a listener is running.
  const page = await pretendPage(local.base, id), at = { actor: { kind: 'human', name: 'Ann', role: 'director' }, scene: 's01', shot: 'A', t: 1.5, picked: 'mei' };
  await fetch(`${local.base}/api/projects/${id}/looking`, { method: 'POST', body: JSON.stringify(at) });
  assert.deepEqual([(await u('get_looking')).project, (await u('get_project')).you.role], [id, 'Director']);
  const listener = spawn(process.execPath, [path.join(ROOT, 'scripts/listen.ts'), id], { env: { ...process.env, FILMSET_URL: local.base } });
  const heard = new Promise<string>(ok => listener.stdout.on('data', d => ok(String(d))));
  await new Promise(ok => setTimeout(ok, 600));
  await person('director', { type: 'instruct', shot: 'A', t: 1.5, text: 'Let her sit.', picked: 'mei' }, id);
  const line = await heard;
  assert.match(line, /INSTRUCTION \w+ from director on tea-house \/ s01 \/ A \/ 1.5 s: Let her sit\./);
  listener.kill();

  const [job] = (await u('get_instructions')).instructions;
  assert.deepEqual([job.text, job.picked, job.state], ['Let her sit.', 'mei', 'waiting']);
  await u('answer_instruction', { instruction: job.id, state: 'working' });
  await u('change', { instruction: job.id, changes: [{ op: 'entity', id: 'mei', set: { actions: [{ t0: 0, clip: 'sit' }] } }] });
  const seen = await raw(any, 'look', { at: [1.5] });
  assert.deepEqual(seen.content.map(c => c.type), ['text', 'image']);
  await u('answer_instruction', { instruction: job.id, state: 'done', text: 'She sits now.' });
  let x = (await data(id)).instructions[0];
  assert.deepEqual([x.state, x.replies[0].text, x.did.map(d => d.target)], ['done', 'She sits now.', ['mei']]);
  assert.deepEqual((await u('get_instructions')).instructions, []);

  await fetch(`${local.base}/api/projects/${id}/undo`, { method: 'POST', body: JSON.stringify({ actor: { kind: 'human', name: 'director', role: 'director' }, instruction: job.id }) });
  const back = await data(id);
  x = back.instructions[0];
  assert.deepEqual([x.state, back.scene.characters[0].actions], ['undone', undefined]);
  page(); await any.close();
});

test('a film with many scenes is told in short, and find gives the whole entries', async () => {
  const solo: Actor = { kind: 'human', name: 'Solo', role: 'solo' }, post = async (url: string, body: object) => (await fetch(`${local.base}/api/projects${url}`, { method: 'POST', body: JSON.stringify(body) })).json();
  const { id } = await post('', { name: 'Many Scenes', kind: 'video', aspect: [16, 9], fps: 24 });
  for (let i = 1; i <= 34; i++) { const rev = (await get(id)).project.rev, r = await post(`/${id}/act`, { rev, actor: solo, action: { type: 'sceneAdd', scene: { name: `${i % 2 ? 'Harbour' : 'Corridor'} ${i}`, synopsis: 'Somebody waits.' } } }); assert.ok(r.scene, JSON.stringify(r)); }
  const all = await use('get_project', { project: id });
  assert.equal(all.scenes.length, 34);
  assert.equal(all.scenes[0], 's01 Harbour 1: 0 shots, 0 s');
  assert.ok(all.inShort);
  const some = await use('get_project', { project: id, find: 'harbour 1' });
  assert.equal(some.found, '8 of 34 scenes');
  assert.equal(some.scenes[0].synopsis, 'Somebody waits.');
});

test('versions: an agent keeps, compares and puts to use, and settles only with somebody\'s words', async () => {
  const any = await connect('solo', 'alley'), run = (name: string, args: object = {}) => use(name, args, any), clip = (await run('get_scene', { scene: 's01' })).segments[0].id as string;
  const started = await run('previs_version', { do: 'start', scene: 's01', clips: [clip], why: 'Seen from above' });
  assert.deepEqual(started.versions, [{ clip, version: 2 }]);
  const cam = (await data()).scene.shots[0].camera;
  await run('change', { scene: 's01', changes: [{ op: 'shot.camera', shot: 'S1', camera: { ...cam, fov: 70 } }] });
  const list = (await run('previs_version', { scene: 's01' })).clips[clip];
  assert.deepEqual(list.map((v: { version: number; inUse?: boolean; why: string }) => [v.version, !!v.inUse, v.why]), [[1, false, 'the first one'], [2, true, 'Seen from above']]);
  const seen = await raw(any, 'look', { scene: 's01', clip, version: 1, shots: ['S1'] });
  assert.ok(!seen.isError, seen.content[0].text);
  await run('previs_version', { do: 'use', scene: 's01', clip, version: 1 });
  assert.equal((await data()).scene.shots[0].camera.fov, cam.fov);
  await refused('previs_version', { do: 'import', scene: 's01', clip, why: 'x' }, /say where it comes from/, any);
  // The place gets a model out of the scene; the scene is told of a newer one and does not take it by itself.
  const lamp = (await data()).scene.set[0].id;
  await run('change', { scene: 's01', changes: [{ op: 'model.version', asset: 'alley', from: { scene: 's01' }, version: { why: 'From the previs' } }, { op: 'use', asset: 'alley' }, { op: 'model.version', asset: 'alley', from: { version: 1, changes: [{ op: 'remove', id: lamp }] }, version: { why: 'Without the first piece' } }] });
  const scene = await run('get_scene', { scene: 's01' });
  assert.deepEqual([scene.newerModels[0].have, scene.newerModels[0].now], [1, 2]);
  const alley = (await run('get_assets', { asset: 'alley' })).assets[0];
  assert.equal(alley.parts.find((p: { kind: string }) => p.kind === 'model').versionList.length, 2);
  assert.ok((await run('get_assets', { state: 'look' })).assets.some((a: { id: string }) => a.id === 'alley'));
  const no = await raw(any, 'change', { scene: 's01', changes: [{ op: 'settle', asset: 'alley', approval: {} }] });
  assert.match(no.content[0].text!, /exact words/);
  await run('change', { scene: 's01', changes: [{ op: 'settle', asset: 'alley', approval: { who: 'Mei', words: 'Good, keep it', source: 'chat' } }] });
  assert.equal((await data()).library.find(a => a.id === 'alley')!.models![0].versions[1].settled!.words, 'Good, keep it');
  await any.close();
});

test('what belongs to the whole film needs no scene', async () => {
  const p = (await use('create_project', { name: 'Many scenes', aspect: [16, 9] })) as { id?: string; project?: string }, id = (p.id ?? p.project)!;
  const place = { op: 'asset', asset: { id: 'quay', kind: 'place', name: 'The quay' } }, look = { op: 'setting', setting: { id: 'quay-look', layer: 'art', appliesTo: ['quay'], title: 'Quay', text: 'Wet stone.', images: [] } };
  const solo = await connect('solo', id), dp = await connect('dp', id);
  try {
    const none = await use('change', { project: id, changes: [place] }, solo) as { applied: number; scene?: string };
    assert.deepEqual([none.applied, none.scene], [1, undefined], 'also before there is a scene');
    await refused('change', { project: id, changes: [look] }, /a request is kept with a scene/, dp);
    for (const name of ['One', 'Two']) await use('edit_film', { project: id, edit: { type: 'sceneAdd', scene: { name } } }, solo);
    assert.equal((await use('change', { project: id, changes: [look, { op: 'asset.mark', asset: 'quay', first: true }] }, solo) as { applied: number }).applied, 2);
    assert.equal((await use('change', { project: id, changes: [{ ...look, setting: { ...look.setting, text: 'Dry stone.' } }] }, dp) as { requests: number }).requests, 1, 'a request finds its place by itself');
    await refused('change', { project: id, changes: [look, { op: 'duration', duration: 5 }] }, /Say which scene: /, solo);
  } finally { await solo.close(); await dp.close(); }
});
