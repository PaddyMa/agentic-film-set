// Google and Azure voices against a stand-in on this computer: what is sent, how it is counted, and when it stops.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pretendPage, startLocal } from './local.ts';

const PORT = 5195, BASE = `http://127.0.0.1:${PORT}`, FILM = '/api/projects/alley', S1 = `${FILM}/scenes/s01`, solo = { kind: 'human', name: 'solo', role: 'solo' }, helper = { kind: 'agent', name: 'claude', role: 'solo' };
let local: Awaited<ReturnType<typeof startLocal>>, stand: Server, dir: string, close: () => void, busy = 1;
const got: { url: string; headers: Record<string, unknown>; body: string }[] = [];
const call = async (url: string, body?: unknown) => { const r = await fetch(BASE + url, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }); return { status: r.status, body: await r.json() as any }; };
/** Half a second of silence as a WAV file. */
const wav = () => { const n = 24000, b = Buffer.alloc(44 + n); b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(24000, 24); b.writeUInt32LE(48000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n, 40); for (let i = 0; i < n / 2; i++) b.writeInt16LE(Math.round(8000 * Math.sin(i / 10)), 44 + i * 2); return b; };
const change = async (c: object, scene = true) => { const d = (await call(S1)).body.data, f = (await call(FILM)).body, r = await call(scene ? `${S1}/act` : `${FILM}/act`, { rev: scene ? d.scene.rev : f.project.rev, actor: solo, action: { type: 'change', change: c } }); assert.equal(r.status, 200, JSON.stringify(r.body)); };

before(async () => {
  stand = createServer((req, res) => {
    let body = ''; req.on('data', d => (body += d)); req.on('end', () => {
      got.push({ url: req.url!, headers: req.headers, body });
      const json = (x: unknown) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(x)); };
      if (req.url === '/g/v1/voices') return json({ voices: [{ name: 'en-US-Chirp3-HD-Kore', languageCodes: ['en-US'], ssmlGender: 'FEMALE' }, { name: 'en-US-Chirp3-HD-Puck', languageCodes: ['en-US'], ssmlGender: 'MALE' }, { name: 'en-US-Standard-A', languageCodes: ['en-US'], ssmlGender: 'MALE' }] });
      if (req.url === '/g/v1/text:synthesize') return json({ audioContent: wav().toString('base64') });
      if (req.url === '/a/cognitiveservices/voices/list') return json([{ ShortName: 'zh-CN-XiaoxiaoNeural', Locale: 'zh-CN', Gender: 'Female', StyleList: ['angry', 'whispering'] }, { ShortName: 'zh-CN-Xiaoxiao:DragonHDLatestNeural', Locale: 'zh-CN', Gender: 'Female' }]);
      if (req.url === '/a/cognitiveservices/v1') { if (busy-- > 0) { res.statusCode = 429; res.setHeader('retry-after', '1'); return res.end('slow down'); } return res.end(wav()); }
      res.statusCode = 404; res.end();
    });
  });
  await new Promise<void>(ok => stand.listen(0, '127.0.0.1', ok));
  const at = `http://127.0.0.1:${(stand.address() as { port: number }).port}`;
  dir = mkdtempSync(path.join(tmpdir(), 'filmset-speech-'));
  writeFileSync(path.join(dir, 'providers.json'), JSON.stringify([
    { id: 'google', name: 'Google', kind: 'voice', type: 'google', url: `${at}/g`, keyFrom: 'TEST_G_KEY', freeCharacters: 300 },
    { id: 'azure', name: 'Azure', kind: 'voice', type: 'azure', url: `${at}/a`, keyFrom: 'TEST_A_KEY' },
    { id: 'nokey', name: 'Without a key', kind: 'voice', type: 'google', url: `${at}/g`, keyFrom: 'TEST_NO_KEY' },
  ]));
  Object.assign(process.env, { FILMSET_PROVIDERS: path.join(dir, 'providers.json'), TEST_G_KEY: 'g-key', TEST_A_KEY: 'a-key' });
  local = await startLocal(PORT, ['alley']); close = await pretendPage(BASE, 'alley');
});
after(() => { close?.(); local?.stop(); stand?.close(); });

test('voices of both services, with their languages and tones, and never a key', async () => {
  const list = (await call(`${FILM}/providers`)).body as any[], g = list.find(p => p.id === 'google'), a = list.find(p => p.id === 'azure');
  assert.deepEqual([g.voices, g.languages['en-US-Chirp3-HD-Kore'], g.about['en-US-Chirp3-HD-Puck']], [['en-US-Chirp3-HD-Kore', 'en-US-Chirp3-HD-Puck'], 'en', 'male, en-US']);
  assert.deepEqual([a.voices, a.languages, a.tones], [['zh-CN-XiaoxiaoNeural'], { 'zh-CN-XiaoxiaoNeural': 'zh' }, { 'zh-CN-XiaoxiaoNeural': ['angry', 'whispering'] }]);
  assert.deepEqual([g.lacks, a.lacks], [undefined, undefined]); assert.match(list.find(p => p.id === 'nokey').lacks, /TEST_NO_KEY/); assert.doesNotMatch(JSON.stringify(list), /g-key|a-key|127\.0\.0\.1/);
});

test('a line goes out with its voice and tone, and its characters are counted', async () => {
  const wan = (await call(FILM)).body.library.find((x: any) => x.id === 'wan') ?? { id: 'wan', kind: 'character', name: 'Wan' }, shot = (await call(S1)).body.data.scene.shots[0].id;
  await change({ op: 'asset', asset: { ...wan, voice: { provider: 'azure', voice: 'zh-CN-XiaoxiaoNeural' } } }, false);
  await change({ op: 'shot.set', shot, set: { lines: [{ who: 'wan', text: '谁 <在那>？', tone: 'Angry' }, { who: 'crow', text: 'Me.' }] } });
  const v = (await call(`${S1}/voice`, { actor: helper })).body;
  assert.equal(v.made, 2, JSON.stringify(v));
  const [slow, a] = got.filter(x => x.url === '/a/cognitiveservices/v1'), g = got.find(x => x.url === '/g/v1/text:synthesize')!;
  assert.ok(slow && a, 'it waited and asked again'); assert.equal(a.headers['ocp-apim-subscription-key'], 'a-key');
  assert.match(a.body, /<voice name="zh-CN-XiaoxiaoNeural"><mstts:express-as style="angry">谁 &lt;在那&gt;？<\/mstts:express-as><\/voice>/);
  assert.equal(g.headers['x-goog-api-key'], 'g-key'); assert.deepEqual(JSON.parse(g.body).voice, { languageCode: 'en-US', name: 'en-US-Chirp3-HD-Puck' });
  const list = (await call(`${FILM}/providers`)).body as any[], used = (id: string) => list.find(p => p.id === id).usage.used;
  assert.equal(used('google'), 3); assert.equal(used('azure'), '<mstts:express-as style="angry"> &lt;&gt;？</mstts:express-as>'.length + 6, 'markup counts, and a Chinese character twice');
  assert.ok(existsSync(path.join(dir, 'voice-usage.json')) && !readFileSync(path.join(dir, 'voice-usage.json'), 'utf8').includes('key'));
});

test('a sample to choose a voice by, kept so that it is only paid for once', async () => {
  const before = got.length, ask = async () => (await call(`${FILM}/voice`, { actor: helper, provider: 'azure', voice: 'zh-CN-XiaoxiaoNeural' })).body, a = await ask(), b = await ask();
  assert.ok(existsSync(a.path), JSON.stringify(a)); assert.equal(a.file, b.file); assert.equal(got.length, before + 1); assert.match(a.text, /天快黑了/);
  assert.match((await call(`${FILM}/voice`, { actor: helper, who: 'wan' })).body.voice, /Xiaoxiao/);
});

test('past the free amount nobody but a person who may spend goes on', async () => {
  const shot = (await call(S1)).body.data.scene.shots[1].id;
  await change({ op: 'shot.set', shot, set: { lines: [{ who: 'crow', text: 'word '.repeat(70) }] } });
  const no = await call(`${S1}/voice`, { actor: helper });
  assert.ok(no.status >= 400); assert.match(no.body.error, /3 of 300 free characters/);
  assert.equal((await call(S1 + '/voice')).body.paid, true, 'the page says so on the button');
  assert.equal((await call(`${S1}/voice`, { actor: solo })).body.made, 1);
});

test('preview voices go to a video model only when a person decided it', async () => {
  const shots = [(await call(S1)).body.data.scene.shots[0].id], before = (await call(`${S1}/reference`, { shots, handles: 0 })).body;
  assert.equal(before.audio, undefined); assert.doesNotMatch(before.prompt, /Sound files/);
  const lip = (await call(`${S1}/reference`, { shots, handles: 0, audio: 'lipsync' })).body;
  assert.ok(existsSync(lip.audio.files[0].path), JSON.stringify(lip).slice(0, 300)); assert.match(lip.prompt, /exactly these moments/); assert.match(lip.audio.terms, /terms of the speech provider/);
  assert.match(lip.audio.forTheRequest.voices.join(), /azure, zh-CN-XiaoxiaoNeural/);
  const act = async (actor: object, action: object, scene = true) => call(scene ? `${S1}/act` : `${FILM}/act`, { rev: scene ? (await call(S1)).body.data.scene.rev : (await call(FILM)).body.project.rev, actor, action });
  assert.match((await act(helper, { type: 'film', set: { previewAudio: 'lipsync' } }, false)).body.error, /for a person to decide/);
  assert.equal((await act(solo, { type: 'film', set: { previewAudio: 'lipsync' } }, false)).status, 200);
  assert.equal((await call(`${S1}/reference`, { shots, handles: 0 })).body.audio.use, 'lipsync', 'what the person set is what is exported');
});
