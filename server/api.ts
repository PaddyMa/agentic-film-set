// The HTTP side: /api/... for the page and for the MCP server.
import type http from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { Actor, Change, PreviewAudio, SceneContent } from '../core/types.ts';
import { neverStale, previewChange, Refused, type Action } from '../core/actions.ts';
import { layersOf, reachesScenes } from '../core/changes.ts';
import { clipParts } from '../core/breakdown.ts';
import type { SaveWhat } from '../core/edit.ts';
import * as ff from './ffmpeg.ts';
import * as jobs from './jobs.ts';
import * as save from './save.ts';
import * as material from './material.ts';
import * as store from './store.ts';
import * as voice from './voice.ts';
import { listed } from './providers.ts';

type Req = http.IncomingMessage;
type Res = http.ServerResponse;

const MAX_BODY = 32 * 1024 * 1024;
const TYPES: Record<string, string> = { '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.flac': 'audio/flac', '.glb': 'model/gltf-binary', '.mp4': 'video/mp4', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png' };

function send(res: Res, code: number, body: unknown) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(JSON.stringify(body));
}

async function bytes(req: Req): Promise<Buffer> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const c of req) { size += c.length; if (size > MAX_BODY) throw new Error('that is too large'); parts.push(c); }
  return Buffer.concat(parts);
}
async function json<T>(req: Req): Promise<T> {
  const v = JSON.parse((await bytes(req)).toString('utf8') || '{}');
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('expected a JSON object');
  return v;
}

/** Supports Range, so video can be scrubbed. */
async function sendFile(req: Req, res: Res, file: string) {
  const s = await stat(file);
  if (!s.isFile()) throw new store.NotFound('not a file');
  const type = TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
  const base = { 'content-type': type, 'accept-ranges': 'bytes', 'cache-control': 'no-cache' };
  const start = m ? Number(m[1]) : 0, end = m && m[2] ? Math.min(Number(m[2]), s.size - 1) : s.size - 1;
  if (start > end) { res.writeHead(416, { 'content-range': `bytes */${s.size}` }).end(); return; }
  res.writeHead(m ? 206 : 200, { ...base, 'content-length': end - start + 1, ...(m ? { 'content-range': `bytes ${start}-${end}/${s.size}` } : {}) });
  createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
}

// ---------- Live updates ----------

const pages = new Map<string, Set<Res>>();
const tell = (id: string, event: string, data: unknown) => { const open = pages.get(id) ?? []; for (const r of open) r.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); return pages.get(id)?.size ?? 0; };
/** Agents that wait for instructions. They hear about changes but cannot draw. */
const ears = new Map<string, Set<Res>>();
const hear = (id: string) => (ears.get(id)?.size ?? 0) > 0;
store.onChange((id, scene) => { tell(id, 'change', { scene }); for (const r of ears.get(id) ?? []) r.write(`event: change\ndata: ${JSON.stringify({ scene })}\n\n`); });
store.onCounted(id => { tell(id, 'change', { scene: '-' }); });
// Any open page can draw. One that shows the project comes first.
jobs.setAsk(job => tell(job.project, 'render', job) || [...pages.keys()].reduce((n, id) => n || tell(id, 'render', job), 0));
setInterval(() => [pages, ears].forEach(all => all.forEach(set => set.forEach(r => r.write(': still here\n\n')))), 25_000).unref();

function stream(res: Res, id: string, listener: boolean) {
  const all = listener ? ears : pages;
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' }).write(': hello\n\n');
  const set = all.get(id) ?? new Set();
  all.set(id, set.add(res));
  if (listener) tell(id, 'listening', { on: true });
  res.on('close', () => { set.delete(res); if (listener) tell(id, 'listening', { on: hear(id) }); });
}

// ---------- What each person is looking at, so "this shot" means something to their agent ----------

export interface Looking { actor: Actor; scene: string | null; /** The open clip (segment), the take in the player, and the shot chosen in it; null = all of it. */ clip: string | null; take: string | null; /** Another version of the previs than the one in use. */ version?: number; chosen: string | null; shot: string | null; t: number | null; picked: string | null; time: string }
const looking = new Map<string, Looking>();

// ---------- Routes ----------

interface Body { rev: number | null; actor: Actor; action: Action; change: Change; instruction?: string }

/** /api/projects/<id>/scenes/<scene>/... */
async function inScene(req: Req, res: Res, url: URL, id: string, scene: string, what: string | undefined, extra: string | undefined): Promise<unknown> {
  const get = req.method === 'GET', post = req.method === 'POST';
  if (get && !what) {
    const [data, log] = await Promise.all([store.load(id, scene), store.events(id, 0, scene)]);
    const originals = (await Promise.all(data.takes.map(async t => (t.original && (await stat(jobs.mediaPath(id, t.original)).catch(() => null)) ? t.original : null)))).filter(Boolean);
    const { scene: s, takes, board, requests, comments, snapshots, versions } = data;
    return { data: { scene: s, takes, board, requests, comments, snapshots, ...(versions ? { versions } : {}) }, filmRev: data.project.rev, events: log.events.slice(-300), originals };
  }
  if (get && what === 'breakdown') { const [data, { states }] = await Promise.all([store.load(id, scene), store.sceneStates(id, scene)]); return { script: data.scene.breakdown?.script ?? '', clips: clipParts(data, states) }; }
  if (get && what === 'versions') return store.previsVersions(id, scene);
  if (get && what === 'previs') return store.previsVersion(id, scene, extra ?? '', Number(url.searchParams.get('version')));
  if (get && what === 'models') return store.changedHere(id, scene);
  if (get && what === 'before') return store.sceneBefore(id, extra ?? '', scene);
  if (get && what === 'voice') return voice.sceneVoices(id, scene, null, { provider: url.searchParams.get('provider') ?? undefined });
  if (get && what === 'thumb') { await sendFile(req, res, await jobs.shotThumb(id, scene, url.searchParams.get('take') ?? '', url.searchParams.get('shot') ?? '')); return; }
  if (post) switch (what) {
    case 'act': return acting(req, id, scene);
    case 'preview': {
      const data = await store.load(id, scene), a = await store.filled(id, data, { type: 'change', change: (await json<Body>(req)).change }), { change } = a as Extract<Action, { type: 'change' }>, { layer, affected } = previewChange(data, change);
      return { layer, layers: layersOf(data, change), affected, ...(reachesScenes(change) ? { film: await store.reach(id, change) } : {}) };
    }
    case 'look': return jobs.look(id, scene, await json(req));
    case 'compare': return jobs.compare(id, scene, await json(req));
    case 'reference': { const b = await json<{ shots: string[]; handles?: number; seconds?: number; labels?: boolean; voice?: boolean; audio?: PreviewAudio }>(req); return jobs.exportReference(id, scene, b.shots, b); }
    case 'voice': { const b = await json<{ actor: Actor; provider?: string }>(req); return voice.sceneVoices(id, scene, b.actor, { make: true, provider: b.provider }); }
    case 'register': { const b = await json<{ actor: Actor } & jobs.Incoming>(req); return jobs.register(id, scene, b.actor, b); }
    case 'generate': { const b = await json<{ actor: Actor; request: string; provider?: string }>(req); return jobs.generateWith(id, scene, b.actor, b.request, b.provider); }
    case 'frame': { const b = await json<{ take: string; time: number; name: string }>(req); return jobs.grabFrame(id, scene, b.take, b.time, String(b.name)); }
  }
  throw new store.NotFound('not found');
}

async function acting(req: Req, id: string, scene: string | null): Promise<unknown> {
  const b = await json<Body>(req);
  if (b.rev !== null && !Number.isInteger(b.rev)) throw new Error('say which version (rev) you were looking at');
  if (['registerTake', 'deliver'].includes(b.action?.type)) throw new Error('use the register and deliver addresses for this');
  // Without a version nobody can tell whether the change overwrites something newer.
  if (b.rev === null && !neverStale(b.action)) throw new Error('say which version (rev) you were looking at');
  if (b.action.type === 'start') b.action.add = await material.check(id, b.action.add ?? []);
  const r = await store.run(id, scene, b.rev, b.actor, b.action, b.instruction ?? null);
  if (b.action.type === 'start' && typeof r.removed === 'string') await material.remove(id, r.removed);
  return r;
}

/** The place of an existing scene, to start another one in the same place. */
async function placeOf(id: string, scene: string): Promise<Partial<SceneContent>> {
  const { set, props, lights, environment, place } = (await store.load(id, scene)).scene;
  // Things that fell or follow somebody belong to that scene's action.
  return { set, props: props.map(({ fall: _f, ...p }) => p as typeof props[number]), lights: lights.filter(l => l.type !== 'beam'), environment, ...(place ? { place } : {}) };
}

async function route(req: Req, res: Res, url: URL): Promise<unknown> {
  const [, , area, id, what, extra, more, last] = url.pathname.split('/').map(decodeURIComponent), get = req.method === 'GET', post = req.method === 'POST';
  if (area === 'jobs' && post) {
    if (what === 'claim') return jobs.claim(id, (await json<{ visible?: boolean }>(req)).visible !== false);
    if (what === 'release') return jobs.release(id);
    if (what === 'frame') { await jobs.frame(id, Number(extra), await bytes(req)); return { ok: true }; }
    if (what === 'done') { jobs.finished(id); return { ok: true }; }
  }
  if (area === 'media' && get) { await sendFile(req, res, jobs.mediaPath(id, url.pathname.split('/').slice(4).map(decodeURIComponent).join('/'))); return; }
  // Who is at the page right now, in any project. Agents use it when nobody told them where to work.
  if (area === 'looking' && get) return [...looking].map(([k, v]) => ({ project: k.split('/')[0], ...v })).sort((x, y) => (x.time < y.time ? 1 : -1))[0] ?? null;
  // Deleted projects, and bringing one back.
  if (area === 'trash') { if (get) return store.deletedProjects(); if (post) { const b = await json<{ actor: Actor; key: string }>(req); return store.restore(b.key, b.actor); } }
  if (area !== 'projects') throw new store.NotFound('not found');
  if (!id) return post ? store.create(await json<store.NewProject>(req)) : store.list();
  if (what === 'scenes' && extra) return inScene(req, res, url, id, extra, more, last);
  if (get && !what) {
    const [film, outline, log, models, ffmpeg] = await Promise.all([store.film(id), store.outline(id), store.events(id), store.models(), ff.available()]);
    // Finished conversations stay in the file. The page needs the open ones and the latest.
    const open = film.instructions.filter(i => !['kept', 'undone'].includes(i.state)), closed = film.instructions.filter(i => ['kept', 'undone'].includes(i.state)).slice(-100);
    return { ...film, instructions: film.instructions.filter(i => open.includes(i) || closed.includes(i)), outline, next: log.next, models, ffmpeg, listening: hear(id), root: store.ROOT, folder: store.projectDir(id) };
  }
  if (get) switch (what) {
    case 'trash': await store.film(id); return store.deletedScenes(id);
    case 'shared': return extra ? store.shareable(id, extra) : store.sharing(id);
    case 'inbox': return jobs.inbox(id);
    case 'model': return store.modelView(id, extra ?? '', url.searchParams.get('model') ?? undefined, url.searchParams.has('version') ? Number(url.searchParams.get('version')) : undefined);
    case 'save': {
      const s = save.saveState(id, extra ?? '');
      if (more !== 'file') return s;
      if (!s.path) throw new store.NotFound('it is not finished yet');
      res.setHeader('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(s.name)}`);
      await sendFile(req, res, s.path); return;
    }
    case 'providers': await store.film(id); return listed();
    case 'events': return store.events(id, Math.max(0, Number(url.searchParams.get('from')) || 0), url.searchParams.get('scene') ?? undefined);
    case 'stream': await store.film(id); stream(res, id, url.searchParams.get('as') === 'listener'); return;
    case 'todo': return (url.searchParams.get('count') ? store.waiting : store.todo)(id, { kind: url.searchParams.get('kind') === 'agent' ? 'agent' : 'human', name: url.searchParams.get('name') ?? '', role: url.searchParams.get('role') ?? '' });
    case 'looking': { const role = url.searchParams.get('role'), all = [...looking].filter(([k]) => k.startsWith(`${id}/`)).map(([, v]) => v).sort((a, b) => (a.time < b.time ? 1 : -1)); return all.find(v => v.actor.role === role) ?? null; }
  }
  if (post) switch (what) {
    case 'act': {
      const copy = url.searchParams.get('place');
      if (url.searchParams.get('renumber') === 'scenes') return store.renumberScenes(id, (await json<Body>(req)).actor);
      if (!copy) return acting(req, id, null);
      const b = await json<Body>(req);
      if (b.action?.type !== 'sceneAdd') throw new Error('a place can only be copied into a new scene');
      return store.run(id, null, null, b.actor, { ...b.action, content: { ...(await placeOf(id, copy)), ...b.action.content } }, b.instruction ?? null);
    }
    case 'trash': { const b = await json<{ actor: Actor; key: string }>(req); return store.restoreScene(id, b.actor, b.key); }
    case 'delete': {
      const b = await json<{ actor: Actor; name: string }>(req), r = await store.remove(id, b.actor, b.name);
      // Nobody is there any more, so agents are not sent there.
      for (const k of looking.keys()) if (k.startsWith(`${id}/`)) looking.delete(k);
      return r;
    }
    case 'undo': { const b = await json<{ actor: Actor; instruction: string }>(req); return store.undo(id, b.actor, b.instruction); }
    case 'looking': { const b = await json<Looking>(req); looking.set(`${id}/${b.actor.role}`, { actor: b.actor, scene: b.scene ?? null, clip: b.clip ?? null, take: b.take ?? null, chosen: b.chosen ?? null, shot: b.shot ?? null, t: b.t ?? null, ...(b.version ? { version: b.version } : {}), picked: b.picked ?? null, time: new Date().toISOString() }); return { ok: true }; }
    case 'look': return jobs.look(id, null, await json(req));
    case 'compare': return jobs.compare(id, null, await json(req));
    case 'deliver': { const b = await json<{ actor: Actor; template?: string; scenes?: string[] }>(req); return jobs.deliver(id, b.actor, b.template ?? null, b.scenes ?? null); }
    case 'save': {
      if (extra) return save.endSave(id, extra);
      const b = await json<SaveWhat & { wait?: boolean }>(req);
      return b.wait ? save.saveVideo(id, b) : save.startSave(id, b);
    }
    case 'reveal': jobs.reveal((await json<{ path: string }>(req)).path); return { ok: true };
    case 'material': return material.save(id, url.searchParams.get('name') ?? '', req);
    case 'folder': await store.film(id); return { path: await material.chooseFolder(url.searchParams.get('title') ?? '') };
    case 'picture': return jobs.savePicture(id, url.searchParams.get('name') ?? 'picture', await bytes(req));
    case 'voice': { const b = await json<{ actor: Actor; provider?: string; voice?: string; text?: string; rate?: number; tone?: string; who?: string }>(req); return voice.tryVoice(id, b.actor, b); }
    case 'media': { const b = await json<{ kind: string; file: string; title?: string }>(req); return jobs.addMedia(id, b.kind, b.file, b.title); }
  }
  throw new store.NotFound('not found');
}

export async function api(req: Req, res: Res, url: URL): Promise<void> {
  try {
    const out = await route(req, res, url);
    if (out !== undefined && !res.headersSent) send(res, 200, out);
  } catch (e) {
    if (res.headersSent) { res.destroy(); return; }
    const err = e as NodeJS.ErrnoException, code = err instanceof store.Conflict ? 409 : err instanceof Refused ? 403 : err instanceof store.NotFound || err.code === 'ENOENT' ? 404 : 400;
    send(res, code, { error: err.code === 'ENOENT' ? 'not found' : err.message });
  }
}
