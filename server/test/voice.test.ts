// Preview voices through a provider of one's own: a small program stands in for Piper, a private API or ComfyUI.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pretendPage, startLocal } from './local.ts';

const PORT = 5193, BASE = `http://127.0.0.1:${PORT}`, S1 = '/api/projects/alley/scenes/s01';
let local: Awaited<ReturnType<typeof startLocal>>;
const call = async (url: string, body?: unknown) => { const r = await fetch(BASE + url, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) }; };

before(async () => {
  // The program writes a tone as long as the text has words, a third of a second each.
  const dir = mkdtempSync(path.join(tmpdir(), 'filmset-voice-')), speak = path.join(dir, 'speak.mjs');
  writeFileSync(speak, `import { readFileSync } from 'node:fs'; import { execFileSync } from 'node:child_process';
const job = JSON.parse(readFileSync(process.argv[2], 'utf8')), s = Math.max(0.3, job.text.split(/\\s+/).length / 3);
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=330:d=' + s, process.argv[3]]);`);
  // A video provider that writes grey: it checks it was given the prompt and the previs, as a real one would need.
  const film = path.join(dir, 'film.mjs');
  writeFileSync(film, `import { readFileSync, existsSync } from 'node:fs'; import { execFileSync } from 'node:child_process';
const job = JSON.parse(readFileSync(process.argv[2], 'utf8'));
if (!job.prompt || !existsSync(job.previs)) { console.error('no prompt or previs'); process.exit(1); }
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=gray:s=640x360:r=24:d=' + job.seconds, '-pix_fmt', 'yuv420p', process.argv[3]]);`);
  writeFileSync(path.join(dir, 'providers.json'), JSON.stringify([
    { id: 'tone', name: 'Test tone', kind: 'voice', type: 'command', command: [process.execPath, speak, '{job}', '{out}'], voices: ['low', 'high'] },
    { id: 'grey', name: 'Grey on this computer', kind: 'video', type: 'command', command: [process.execPath, film, '{job}', '{out}'] },
  ]));
  process.env.FILMSET_PROVIDERS = path.join(dir, 'providers.json');
  local = await startLocal(PORT, ['alley']);
});
after(() => local?.stop());

test('preview voices: lines recorded by a provider of ones own, heard under the previs, never in the prompt as sound', async () => {
  const solo = { kind: 'human', name: 'solo', role: 'solo' }, film = (await call(S1)).body.data, shot = film.scene.shots[0];
  const providers = (await call('/api/projects/alley/providers')).body as { id: string; command?: unknown }[];
  assert.ok(providers.some(p => p.id === 'tone') && providers.every(p => p.command === undefined), 'commands and keys stay on the server');
  const r = await call(`${S1}/act`, { rev: film.scene.rev, actor: solo, action: { type: 'change', change: { op: 'shot.set', shot: shot.id, set: { lines: [{ who: 'wan', text: 'Who goes there?' }, { who: 'girl', text: 'Only me.' }] } } } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  let v = (await call(`${S1}/voice?provider=tone`)).body;
  assert.equal(v.clips.length, 2);
  assert.ok(v.clips.every((c: { file: unknown }) => c.file === null), 'nothing is recorded until someone asks');
  v = (await call(`${S1}/voice`, { actor: solo, provider: 'tone' })).body;
  assert.equal(v.made, 2, JSON.stringify(v));
  assert.ok(v.clips[0].measured && Math.abs(v.clips[0].end - v.clips[0].start - 1) < 0.1, JSON.stringify(v.clips[0]));
  assert.equal((await call(`${S1}/voice`, { actor: solo, provider: 'tone' })).body.made, 0, 'recorded once, kept');
  assert.equal((await call(`${S1}/voice`, { actor: solo, provider: 'nope' })).status, 400);
  const close = await pretendPage(BASE, 'alley');
  const ref = (await call(`${S1}/reference`, { shots: [shot.id], handles: 0, voice: true })).body;
  close();
  assert.ok(ref.previsWithPreviewVoices && existsSync(ref.previsWithPreviewVoices.path), JSON.stringify(ref).slice(0, 400));
  assert.equal(ref.previsWithPreviewVoices.lines, 2);
  const streams = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', ref.previsWithPreviewVoices.path], { encoding: 'utf8' });
  assert.match(streams, /audio/);
  assert.doesNotMatch(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', ref.previs.path], { encoding: 'utf8' }), /audio/, 'the previs for the model stays silent');
  assert.match(ref.prompt, /Who goes there\?/);
});

test('a provider of ones own generates only an accepted request, and the clip comes back as a take with its name', async () => {
  const gensup = { kind: 'agent', name: 'claude', role: 'gensup' }, producer = { kind: 'human', name: 'p', role: 'producer' };
  const d = (await call(S1)).body.data, act = async (actor: object, action: object) => call(`${S1}/act`, { rev: (await call(S1)).body.data.scene.rev, actor, action });
  const gen = (await act(gensup, { type: 'requestGeneration', shots: ['S1', 'S2'], redo: ['S1'], t0: d.scene.shots[0].t0, t1: d.scene.shots[1].t1, model: 'happywan', prompt: 'Grey.', refs: [], cost: 10 })).body;
  const close = await pretendPage(BASE, 'alley');
  try {
    const early = await call(`${S1}/generate`, { actor: gensup, request: gen.request, provider: 'grey' });
    assert.equal(early.status, 400);
    assert.match(early.body.error, /only called for an accepted request/);
    await act(producer, { type: 'decide', request: gen.request, accept: true });
    const r = await call(`${S1}/generate`, { actor: gensup, request: gen.request, provider: 'grey' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const take = (await call(S1)).body.data.takes.find((t: { id: string }) => t.id === r.body.take);
    assert.equal(take.via, 'Grey on this computer');
    assert.equal(take.request, gen.request);
  } finally { close(); }
});
