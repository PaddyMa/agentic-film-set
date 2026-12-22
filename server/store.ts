// Reads and writes projects/<id>/. What the whole film shares lies at the top, every scene has its own folder
// in scenes/. Every write goes through here, one at a time per project.
import { appendFile, copyFile, cp, mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Actor, Change, Done, Event, FilmData, Instruction, Layer, ModelProfile, Project, ProjectData, Scene, SceneContent, SceneData, ShotStatus } from '../core/types.ts';
import { aboutFilm, act, broughtBack, neverStale, Refused, spread, takeBack, targetOf, type Action, type Outcome, type Removed } from '../core/actions.ts';
import { blankScene, contentOf, filmWide } from '../core/changes.ts';
import { previsPrint } from '../core/fingerprint.ts';
import { DELIVERY_TEMPLATES } from '../core/deliver.ts';
import { can } from '../core/permissions.ts';
import { ROLE_PRESETS } from '../core/roles.ts';
import { shotStates, statesFrom, workedOut, type ShotState, type Worked } from '../core/status.ts';
import { todoFor, type Todo } from '../core/todo.ts';
import { partsOf, type SceneParts } from '../core/breakdown.ts';
import { reuse } from '../core/reuse.ts';
import { safeJoin } from './paths.ts';

export const ROOT = path.resolve(import.meta.dirname, '..');
const PROJECTS = path.resolve(process.env.FILMSET_PROJECTS ?? path.join(ROOT, 'projects'));

/** Data key → file name. The files with the version numbers go last: they say the write is complete. */
const FILM: [keyof FilmData, string][] = [['library', 'library.json'], ['settings', 'settings.json'], ['instructions', 'instructions.json'], ['playbook', 'playbook.md'], ['project', 'project.json']];
const SCENE: [keyof SceneData, string][] = [['takes', 'takes.json'], ['snapshots', 'snapshots.json'], ['board', 'board.json'], ['requests', 'requests.json'], ['comments', 'comments.json'], ['scene', 'scene.json']];
const LOG = 'events.jsonl', OWN = [...FILM.map(([, f]) => f), LOG, 'scenes', 'undo'];

/** Someone else wrote first. */
export class Conflict extends Error {}
export class NotFound extends Error {}

const nameOk = (id: unknown): id is string => typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,40}$/.test(id);
export function projectDir(id: string): string {
  if (!nameOk(id)) throw new NotFound('no such project');
  return safeJoin(PROJECTS, id);
}
export function sceneDir(id: string, scene: string): string {
  if (!nameOk(scene)) throw new NotFound('no such scene');
  return path.join(projectDir(id), 'scenes', scene);
}
const exists = (p: string) => stat(p).then(() => true, () => false);

/** First start: the working files of a demo are copied from seed/, so it can always be reset. */
async function ready(id: string): Promise<string> {
  const dir = projectDir(id);
  if (await exists(path.join(dir, 'project.json'))) return dir;
  const seed = path.join(dir, 'seed');
  if (!(await exists(path.join(seed, 'project.json')))) throw new NotFound(`no project "${id}"`);
  // Several requests can want a project at once. All of them wait for the same copy.
  let copy = copying.get(id);
  if (!copy) copying.set(id, (copy = (async () => { for (const f of [LOG, 'scenes', ...FILM.map(([, f]) => f)]) await cp(path.join(seed, f), path.join(dir, f), { recursive: true }); })().finally(() => copying.delete(id))));
  await copy;
  return dir;
}
const copying = new Map<string, Promise<void>>();

/** Puts the working files aside and starts again from seed/. Nothing is deleted. */
export function reset(id: string): Promise<string> {
  return queue(id, async () => {
    const dir = projectDir(id), aside = path.join(dir, `.before-reset-${new Date().toISOString().replace(/[:.]/g, '-')}`);
    if (!(await exists(path.join(dir, 'seed', 'project.json')))) throw new Error(`"${id}" has no starting state to go back to`);
    await mkdir(aside);
    for (const f of OWN) if (await exists(path.join(dir, f))) await rename(path.join(dir, f), path.join(aside, f));
    await ready(id);
    changed(id, null);
    return aside;
  });
}

// ---------- Reading ----------

/**
 * A write that was cut off half way (the power went, the server was stopped) can have left only the old file, as .bak.
 * Looked at once per file, before anything is written to it: later a .bak belongs to a save that is going on,
 * and putting it back would undo that save.
 */
const looked = new Map<string, Promise<void>>();
function recovered(file: string): Promise<void> {
  let look = looked.get(file);
  if (!look) looked.set(file, (look = (async () => { if (!(await exists(file)) && (await exists(`${file}.bak`))) await patiently(() => rename(`${file}.bak`, file)); })().catch(e => { looked.delete(file); throw e; })));
  return look;
}
/** Files are only parsed again when they changed on disk. What is the same in them stays the same object, so what was worked out from it still counts. */
const parsed = new Map<string, { stamp: string; value: unknown }>();
const stampOf = async (file: string): Promise<string> => { const s = await patiently(() => stat(file)); return `${s.mtimeMs}:${s.size}`; };
/** Snapshots are most of a scene's size and only needed while somebody works on it. A long film keeps the latest few. */
const OPEN_SCENES = 8, snapshotFiles: string[] = [];
function recent(file: string) {
  const i = snapshotFiles.indexOf(file);
  if (i >= 0) snapshotFiles.splice(i, 1);
  snapshotFiles.push(file);
  while (snapshotFiles.length > OPEN_SCENES) parsed.delete(snapshotFiles.shift()!);
}
async function read(file: string, label: string): Promise<unknown> {
  await recovered(file);
  const stamp = await stampOf(file), known = parsed.get(file);
  if (file.endsWith('snapshots.json')) recent(file);
  if (known?.stamp === stamp) return known.value;
  const raw = await patiently(() => readFile(file, 'utf8'));
  let value: unknown;
  if (file.endsWith('.md')) value = raw.replaceAll('\r\n', '\n');
  else try { value = JSON.parse(raw); } catch (e) { throw new Error(`${label} is not valid JSON: ${(e as Error).message}`); }
  value = reuse(known?.value, value);
  parsed.set(file, { stamp, value });
  return value;
}

export async function film(id: string): Promise<FilmData> {
  const dir = await ready(id);
  return Object.fromEntries(await Promise.all(FILM.map(async ([key, f]) => [key, await read(path.join(dir, f), `${id}/${f}`)]))) as unknown as FilmData;
}

const NO_SCENE: SceneData = { scene: blankScene(), takes: [], board: {}, requests: [], comments: [], snapshots: {} };
/** One scene with everything the film shares. Without a scene: the film alone, around an empty one. */
export async function load(id: string, scene: string | null): Promise<ProjectData> {
  const shared = await film(id);
  if (scene === null) return { ...shared, ...NO_SCENE };
  if (!shared.project.scenes.some(s => s.id === scene)) throw new NotFound(`no scene "${scene}"`);
  const dir = sceneDir(id, scene);
  return { ...shared, ...(Object.fromEntries(await Promise.all(SCENE.map(async ([key, f]) => [key, await read(path.join(dir, f), `${id}/scenes/${scene}/${f}`)]))) as unknown as SceneData) };
}

const logs = new Map<string, { size: number; list: Event[] }>();
const reading = new Map<string, Promise<unknown>>();
/** The log only grows, and after years it is long: only what was added since last time is read. */
async function newLines(id: string, file: string) {
  const { size } = await stat(file), log = logs.get(id);
  if (log?.size === size) return;
  const from = log && size > log.size ? log.size : 0, handle = await open(file, 'r');
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(size - from), 0, size - from, from), text = buffer.subarray(0, bytesRead);
    // A line that is still being written waits for the next time.
    const end = text.lastIndexOf(10) + 1, list = text.subarray(0, end).toString('utf8').split('\n').filter(l => l.trim()).map(l => JSON.parse(l) as Event);
    logs.set(id, { size: from + end, list: from ? log!.list.concat(list) : list });
  } finally { await handle.close(); }
}
/** `next` counts every line of the log, so it can be passed back to get only what is new. */
export async function events(id: string, from = 0, scene?: string): Promise<{ next: number; events: Event[] }> {
  const file = path.join(await ready(id), LOG);
  // One reader at a time, so no line is taken in twice.
  const before = reading.get(id) ?? Promise.resolve(), turn = before.then(() => newLines(id, file));
  reading.set(id, turn.catch(() => {}));
  await turn;
  const log = logs.get(id)!;
  const list = log.list.slice(from);
  return { next: log.list.length, events: scene === undefined ? list : list.filter(e => !e.scene || e.scene === scene) };
}

export async function list(): Promise<{ id: string; name: string; kind: string; scenes: number }[]> {
  const out = [];
  for (const d of await readdir(PROJECTS, { withFileTypes: true })) {
    if (!d.isDirectory() || !nameOk(d.name)) continue;
    try { const { project } = await film(d.name); out.push({ id: d.name, name: project.name, kind: project.kind, scenes: project.scenes.length }); } catch (e) { if (!(e instanceof NotFound)) throw e; }
  }
  return out;
}

export const models = async (): Promise<ModelProfile[]> => (await read(path.join(ROOT, 'models.json'), 'models.json')) as ModelProfile[];

// ---------- The film at a glance ----------

/** The code that decides whether a shot is up to date. When it changes, everything kept on disk counts for nothing. */
const RULES = (async () => { const h = createHash('sha1'); for (const f of ['evaluate', 'fingerprint', 'poses', 'status', 'track', 'types', 'visibility']) h.update(await readFile(path.join(ROOT, 'core', `${f}.ts`))); return h.digest('hex').slice(0, 12); })();
type Kept = Record<string, { key: string; states: Worked }>;
const kept = new Map<string, Promise<Kept>>(), writing = new Map<string, NodeJS.Timeout>();
const keptFile = (id: string) => path.join(projectDir(id), '.cache', 'states.json');
/** Working out the states of a long film takes many seconds, so they are kept next to it. The file can be deleted at any time. */
function keptOf(id: string): Promise<Kept> {
  let k = kept.get(id);
  if (!k) kept.set(id, (k = readFile(keptFile(id), 'utf8').then(t => JSON.parse(t) as Kept).then(v => (v && typeof v === 'object' ? v : {}), () => ({}))));
  return k;
}
function keepLater(id: string) {
  if (writing.has(id)) return;
  writing.set(id, setTimeout(async () => {
    writing.delete(id);
    const file = keptFile(id);
    // Not being able to keep them costs time, nothing else. A project that is gone is not made again.
    try { await mkdir(path.dirname(file)).catch(() => {}); await writeFile(`${file}.tmp`, JSON.stringify(await keptOf(id))); await rename(`${file}.tmp`, file); } catch { /* next time */ }
  }, 1500).unref());
}

/** Everything the states of a scene depend on, as one short text. */
async function keyOf(id: string, scene: string, { project }: FilmData): Promise<string> {
  const dir = sceneDir(id, scene), files = [...SCENE.filter(([k]) => k !== 'comments').map(([, f]) => path.join(dir, f)), path.join(projectDir(id), 'settings.json')];
  return [await RULES, project.look, project.aspect.join(':'), ...(await Promise.all(files.map(stampOf)))].join(' ');
}
const working = new Map<string, Promise<Record<string, ShotState>>>();
/** The state of every shot in a scene, worked out again only when something it depends on changed. `data` comes without snapshots. */
export async function sceneStates(id: string, scene: string): Promise<{ data: ProjectData; states: Record<string, ShotState> }> {
  const known = await sceneIfKnown(id, scene);
  if (known.states) return { data: known.data, states: known.states };
  const at = `${id}/${scene} ${known.key}`;
  let job = working.get(at);
  if (!job) working.set(at, (job = (async () => {
    const states = shotStates(await load(id, scene));
    // Somebody may have changed it in the meantime. Then this is only good for now.
    if ((await keyOf(id, scene, await film(id))) === known.key) { (await keptOf(id))[scene] = { key: known.key, states: workedOut(states) }; keepLater(id); }
    return states;
  })().finally(() => working.delete(at))));
  return { data: known.data, states: await job };
}
/** The same without working anything out: `states` is null when nobody did yet. */
async function sceneIfKnown(id: string, scene: string): Promise<{ data: ProjectData; states: Record<string, ShotState> | null; key: string }> {
  const shared = await film(id), dir = sceneDir(id, scene), key = await keyOf(id, scene, shared);
  const own = Object.fromEntries(await Promise.all(SCENE.filter(([k]) => k !== 'snapshots').map(async ([k, f]) => [k, await read(path.join(dir, f), `${id}/scenes/${scene}/${f}`)]))) as unknown as SceneData;
  const data: ProjectData = { ...shared, ...own, snapshots: {} }, old = (await keptOf(id))[scene];
  return { data, key, states: old?.key === key && data.scene.shots.every(s => old.states[s.id]) ? statesFrom(data, old.states) : null };
}

/** How long a page waits for the outline. What is not worked out by then follows. */
const PATIENCE = 1200;
const counting = new Set<string>();
const counted = new Set<(id: string) => void>();
/** Tells when the states of a film that were still being worked out are there. */
export const onCounted = (f: (id: string) => void) => { counted.add(f); return () => counted.delete(f); };
async function countRest(id: string) {
  if (counting.has(id)) return;
  counting.add(id);
  try {
    let told = Date.now();
    for (const s of (await film(id)).project.scenes) {
      await sceneStates(id, s.id);
      await new Promise(r => setImmediate(r));
      if (Date.now() - told > 4000) { told = Date.now(); counted.forEach(f => f(id)); }
    }
  } catch { /* the project was changed or removed; the next look starts again */ } finally { counting.delete(id); counted.forEach(f => f(id)); }
}

export interface SceneLine { /** The state of its shots is still being worked out. */ counting?: true; id: string; name: string; synopsis?: string; omitted?: boolean; seconds: number; segments: number; shots: number; takes?: number; status: Partial<Record<ShotStatus, number>>; cost: number; cast: string[]; thumb: string | null; parts: SceneParts }

export async function outline(id: string): Promise<SceneLine[]> {
  const { project } = await film(id), out: SceneLine[] = [], since = Date.now();
  let late = false;
  for (const s of project.scenes) {
    let { data, states } = await sceneIfKnown(id, s.id);
    if (!states && !counting.has(id) && Date.now() - since < PATIENCE) ({ data, states } = await sceneStates(id, s.id));
    if (!states) late = true;
    const status: SceneLine['status'] = {};
    for (const x of Object.values(states ?? {})) status[x.status] = (status[x.status] ?? 0) + 1;
    const seconds = data.scene.shots.reduce((n, x) => n + (x.kind === 'video' ? x.t1 - x.t0 : 0), 0), first = data.scene.shots.map(x => states?.[x.id].take ?? states?.[x.id].candidate).find(t => t?.thumb) ?? data.takes.findLast(t => t.thumb && !t.void);
    out.push({ ...s, seconds, segments: data.scene.segments.length, shots: data.scene.shots.length, takes: data.takes.length, status, cost: data.takes.reduce((n, t) => n + (t.cost ?? 0), 0), cast: data.scene.characters.map(c => c.id), thumb: first?.thumb ?? null, parts: partsOf(data.scene, data.library), ...(states ? {} : { counting: true as const }) });
    // Let other requests through between scenes of a long film.
    await new Promise(r => setImmediate(r));
  }
  if (late) void countRest(id);
  return out;
}

export type FilmTodo = Todo & { scene: string };
/** What waits for this person, in every scene. */
export async function todo(id: string, actor: Actor): Promise<FilmTodo[]> {
  const out: FilmTodo[] = [];
  for (const s of (await film(id)).project.scenes) {
    if (s.omitted) continue;
    const { data, states } = await sceneStates(id, s.id);
    out.push(...todoFor(data, actor, states).map(t => ({ ...t, scene: s.id })));
    await new Promise(r => setImmediate(r));
  }
  return out;
}
/** Only how many wait in each scene. */
export const waiting = async (id: string, actor: Actor): Promise<Record<string, number>> => (await todo(id, actor)).reduce<Record<string, number>>((n, t) => { n[t.scene] = (n[t.scene] ?? 0) + 1; return n; }, {});

export interface Reach { scene: string; layers: Layer[]; shots: string[]; segments: string[]; seconds: number }
/** What a film-wide change would send back for a redo, scene by scene. The change is tried, not made. */
export async function reach(id: string, change: Change): Promise<Reach[]> {
  const out: Reach[] = [], when = new Date().toISOString(), nobody: Actor = { kind: 'human', name: '-', role: '-' };
  for (const s of (await film(id)).project.scenes) {
    if (s.omitted) continue;
    const data = await load(id, s.id), { data: next, hit } = spread(data, change, nobody, '', when);
    if (!hit.length) continue;
    const states = shotStates(next), segments = data.scene.segments.filter(g => g.shots.some(x => hit.includes(x)));
    out.push({ scene: s.id, shots: hit, segments: segments.map(g => g.id), layers: [...new Set(hit.flatMap(x => states[x].changed))], seconds: data.scene.shots.filter(x => hit.includes(x.id)).reduce((n, x) => n + (x.kind === 'video' ? x.t1 - x.t0 : 0), 0) });
  }
  return out;
}

// ---------- Writing ----------

/** One line per item, so a change to one shot is one changed line or two in Git. */
const print = (file: string, v: unknown): string => (file.endsWith('.md') ? (v as string) : `${file === 'snapshots.json' ? JSON.stringify(v) : pretty(v)}\n`);
export function pretty(v: unknown, depth = 0): string {
  const flat = JSON.stringify(v);
  if (flat === undefined || flat.length <= 150 || v === null || typeof v !== 'object') return flat;
  const pad = '  '.repeat(depth + 1), end = '  '.repeat(depth);
  if (Array.isArray(v)) return `[\n${v.map(x => pad + pretty(x, depth + 1)).join(',\n')}\n${end}]`;
  return `{\n${Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => `${pad}${JSON.stringify(k)}: ${pretty(x, depth + 1)}`).join(',\n')}\n${end}}`;
}

/** Virus scanners, sync folders and search indexers hold files open for a moment. On Windows that refuses a rename: wait and try again. */
const BUSY = ['EPERM', 'EBUSY', 'EACCES'];
export async function patiently<T>(job: () => Promise<T>, tries = 12): Promise<T> {
  for (let n = 1; ; n++) {
    try { return await job(); } catch (e) {
      if (n >= tries || !BUSY.includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
      await new Promise(r => setTimeout(r, Math.min(400, 15 * 2 ** n)));
    }
  }
}

type Out = { file: string; body: string };
/** The files of one folder that differ between `old` and `now`. */
const outs = <T extends object>(dir: string, files: [keyof T, string][], old: T | null, now: T): Out[] =>
  files.filter(([k]) => !old || old[k] !== now[k]).map(([k, f]) => ({ file: path.join(dir, f), body: print(f, now[k]) }));
const save = <T extends object>(dir: string, files: [keyof T, string][], old: T | null, now: T) => saveAll(outs(dir, files, old, now));

/**
 * Writes several files so that either all of them change or none does.
 * New contents go to .tmp files first; the old files are kept as .bak until every new one is in place.
 * A file is replaced in one step and never missing, because pages read all the time.
 */
async function saveAll(todo: Out[]) {
  if (!todo.length) return;
  try { for (const t of todo) await patiently(() => writeFile(`${t.file}.tmp`, t.body)); } catch (e) {
    await Promise.all(todo.map(t => rm(`${t.file}.tmp`, { force: true }).catch(() => {})));
    throw new Error(`Nothing was saved: ${(e as Error).message}`);
  }
  const moved: { file: string; had: boolean }[] = [];
  try {
    for (const t of todo) {
      const had = await exists(t.file);
      if (had) await patiently(() => copyFile(t.file, `${t.file}.bak`));
      moved.push({ file: t.file, had });
      await patiently(() => rename(`${t.file}.tmp`, t.file));
    }
  } catch (e) {
    // Put back what was there, so the folder is as it was before.
    for (const m of moved.reverse()) {
      await patiently(() => (m.had ? rename(`${m.file}.bak`, m.file) : rm(m.file, { force: true }))).catch(() => {});
    }
    await Promise.all(todo.map(t => rm(`${t.file}.tmp`, { force: true }).catch(() => {})));
    throw new Error(`Nothing was saved, because another program kept a file busy: ${(e as Error).message}. Close it, or wait a moment, and send the same thing again.`);
  }
  await Promise.all(moved.filter(m => m.had).map(m => rm(`${m.file}.bak`, { force: true }).catch(() => {})));
}

const queues = new Map<string, Promise<unknown>>();
function queue<T>(id: string, job: () => Promise<T>): Promise<T> {
  const run = (queues.get(id) ?? Promise.resolve()).then(job, job);
  queues.set(id, run.catch(() => {}));
  return run;
}

type Listener = (id: string, scene: string | null) => void;
const listeners = new Set<Listener>();
export const onChange = (f: Listener) => { listeners.add(f); return () => listeners.delete(f); };
const changed = (id: string, scene: string | null) => listeners.forEach(f => f(id, scene));

const touchesFilm = (a: ProjectData, b: ProjectData) => FILM.some(([k]) => k !== 'project' && a[k] !== b[k]) || JSON.stringify({ ...a.project, rev: 0 }) !== JSON.stringify({ ...b.project, rev: 0 });
const touchesScene = (a: ProjectData, b: ProjectData) => SCENE.some(([k]) => a[k] !== b[k]);

/** Writes what differs, with new version numbers. Returns the data as stored. */
async function store(id: string, old: ProjectData, next: ProjectData): Promise<ProjectData> {
  const inScene = !!old.scene.id && touchesScene(old, next), inFilm = touchesFilm(old, next);
  const now: ProjectData = { ...next, project: inFilm ? { ...next.project, rev: old.project.rev + 1 } : old.project, scene: inScene ? { ...next.scene, rev: old.scene.rev + 1 } : old.scene };
  // The scene's files and the film's go out as one set: a change and the note on its instruction belong together.
  await saveAll([...(inScene ? outs<SceneData>(sceneDir(id, old.scene.id), SCENE, old, now) : []), ...(inFilm ? outs<FilmData>(projectDir(id), FILM, old, now) : [])]);
  return now;
}

async function writeLog(id: string, list: Event[]) { if (list.length) await patiently(() => appendFile(path.join(projectDir(id), LOG), list.map(e => JSON.stringify(e) + '\n').join(''))); }

/** Has somebody touched the same thing since the version this person was looking at? */
async function sameThing(id: string, data: ProjectData, rev: number, change: Change): Promise<boolean> {
  const { events: all } = await events(id), film = filmWide(change), target = targetOf(change), shot = 'shot' in change && typeof change.shot === 'string' ? change.shot : null;
  const since = all.filter(e => (film ? !e.scene : e.scene === data.scene.id) && (e.rev ?? 0) > rev && ['change', 'accept', 'undo'].includes(e.type));
  const moves = (op?: string) => !!op && ['shot.add', 'shot.remove', 'scene'].includes(op);
  // Without a trace of every version in between there is no telling, so it counts as touched.
  return moves(change.op) || !since.length && !film || since.some(e => { const c = e.after as Partial<Change> | null; return e.type === 'undo' || moves(c?.op) || e.target === target || (!!shot && c?.op === 'shot.time' && (c as { shot?: string }).shot === shot); });
}

const undoFile = (id: string, instruction: string, scene: string) => path.join(projectDir(id), 'undo', `${instruction}__${scene}.json`);
/** The scene as it was before an instruction was worked on. */
export async function sceneBefore(id: string, instruction: string, scene: string): Promise<SceneContent | null> {
  if (!/^[\w-]{1,40}$/.test(instruction) || !nameOk(scene)) throw new NotFound('no such instruction');
  const file = undoFile(id, instruction, scene);
  return (await exists(file)) ? (JSON.parse(await readFile(file, 'utf8')) as SceneContent) : null;
}

export interface PrevisVersion { id: string; /** When it was replaced. */ time: string; /** What was asked for then. */ why: string | null; /** The clips that looked different then. */ clips: string[] }
const KEEP = 12, PAUSE = 30 * 60_000, lastEdit = new Map<string, { instruction: string | null; at: number }>(), prints = new Map<string, Record<string, string | null>>();
const versionFiles = async (id: string, scene: string) => (await readdir(path.join(projectDir(id), 'undo')).catch(() => [] as string[])).filter(f => f.endsWith(`__${scene}.json`));
/** Without an instruction there is no "before" to keep. Then the scene is kept whenever somebody starts to change it again after a pause. */
async function keepVersion(id: string, before: ProjectData, instruction: string | null) {
  const key = `${id}/${before.scene.id}`, last = lastEdit.get(key), at = Date.now();
  lastEdit.set(key, { instruction, at });
  if (instruction || (last && !last.instruction && at - last.at < PAUSE)) return;
  const file = undoFile(id, `at-${at}`, before.scene.id);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(contentOf(before.scene)));
  const old = (await versionFiles(id, before.scene.id)).filter(f => f.startsWith('at-')).sort().slice(0, -KEEP);
  for (const f of old) await rm(path.join(projectDir(id), 'undo', f), { force: true });
}
/** Earlier states of the previs of a scene, newest first. A clip is only named where it looked different from the next newer one. */
export async function previsVersions(id: string, scene: string): Promise<PrevisVersion[]> {
  const data = await load(id, scene), dir = path.join(projectDir(id), 'undo'), clips = data.scene.segments;
  const all = (await Promise.all((await versionFiles(id, scene)).map(async f => {
    const name = f.slice(0, -`__${scene}.json`.length), at = /^at-(\d+)$/.exec(name), changed = (await stat(path.join(dir, f))).mtimeMs, time = at ? Number(at[1]) : changed, x = data.instructions.find(i => i.id === name);
    const key = [id, f, changed, JSON.stringify(clips.map(g => g.shots))].join(' ');
    if (!prints.has(key)) { const was = JSON.parse(await readFile(path.join(dir, f), 'utf8')) as SceneContent; prints.set(key, Object.fromEntries(clips.map(g => [g.id, previsPrint(was, g.shots, data.project)]))); }
    return { id: name, time, why: x?.text.slice(0, 200) ?? null, print: prints.get(key)! };
  }))).sort((a, b) => b.time - a.time);
  const now = `${id} ${scene} ${data.scene.rev}`;
  if (all.length && !prints.has(now)) prints.set(now, Object.fromEntries(clips.map(g => [g.id, previsPrint(data.scene, g.shots, data.project)])));
  const next = { ...prints.get(now) };
  return all.flatMap(({ print, time, ...v }) => {
    const other = clips.filter(g => print[g.id] && print[g.id] !== next[g.id]).map(g => g.id);
    for (const g of other) next[g] = print[g];
    return other.length ? [{ ...v, time: new Date(time).toISOString(), clips: other }] : [];
  });
}

/** Files a change points at. The rules only see names; whether the file is there, only the server can tell. */
function filesOf(c: Change): string[] {
  const out: string[] = [];
  if (c.op === 'setting') out.push(...(c.setting?.images ?? []));
  if ((c.op === 'shot.set' || c.op === 'segment.set') && typeof c.set?.previs === 'string') out.push(c.set.previs);
  if (c.op === 'shot.add' && typeof c.shot?.previs === 'string') out.push(c.shot.previs);
  const model = (x: unknown) => { if (x && typeof x === 'object') { const m = (x as { model?: { file?: unknown }; file?: unknown; shape?: unknown }); if (typeof m.model?.file === 'string') out.push(m.model.file); if (m.shape === 'model' && typeof m.file === 'string') out.push(m.file); } };
  if (c.op === 'add') model(c.item);
  if (c.op === 'entity') model(c.set);
  if (c.op === 'asset') model(c.asset?.figure);
  return out.filter(f => typeof f === 'string');
}
async function checkFiles(id: string, c: Change) {
  for (const f of filesOf(c)) {
    let there = false;
    try { there = await exists(safeJoin(path.join(projectDir(id), 'media'), ...f.split('/'))); } catch { /* a path outside media/ */ }
    if (!there) throw new Error(`There is no file "${f}" in this project's media. Put it in projects/${id}/inbox/, bring it in with add_file, and use the name add_file returns.`);
  }
}

export interface Ran { result: Outcome['result'] & { rev: number; filmRev: number } }
const context = async (instruction?: string | null) => ({ now: new Date().toISOString(), id: () => randomUUID().slice(0, 8), models: await models(), instruction });

/**
 * Runs one action. `rev` is the version the caller was looking at: of the scene, or of the film for actions about the film.
 * Two people may change different things at once. If somebody changed the same thing since, nothing happens.
 * `rev: null` is for steps that do not depend on what a page was showing.
 */
export function run(id: string, scene: string | null, rev: number | null, actor: Actor, action: Action, instruction?: string | null): Promise<Ran['result']> {
  return queue(id, async () => {
    const data = await load(id, scene), change = action.type === 'change' ? action.change : null;
    const now = aboutFilm(action) || (change && filmWide(change)) ? data.project.rev : data.scene.rev;
    if (rev !== null && rev !== now && !neverStale(action) && !(change && !(await sameThing(id, data, rev, change))))
      throw new Conflict(`Someone else changed this first (now version ${now}, you had ${rev}). Look again and retry.`);
    if (change) await checkFiles(id, change);
    if (action.type === 'decide' && action.change) await checkFiles(id, action.change);
    const about = action.type === 'film' && action.set?.aspect ? { made: await anyTake(data.project.scenes.map(s => sceneDir(id, s.id))) } : action.type === 'sceneAdd' ? { putAside: (await deletedScenes(id)).map(x => x.scene) } : {};
    const ctx = { ...(await context(instruction)), ...about }, o = act(data, actor, action, ctx);
    let next = o.data;
    if (data.scene.id && next.scene !== data.scene && action.type !== 'renumber') await keepVersion(id, data, instruction ?? null);
    if (o.did && instruction) next = await note(id, data, next, instruction, o.did);
    for (const made of o.created ?? []) if (await exists(path.join(sceneDir(id, made.id), 'scene.json'))) throw new Error(`the folder of scene "${made.id}" already exists`);
    for (const made of o.created ?? []) {
      const dir = sceneDir(id, made.id);
      await mkdir(dir, { recursive: true });
      await save<SceneData>(dir, SCENE, null, { ...NO_SCENE, scene: made });
    }
    const back = o.removed ? await sceneAside(id, o.removed, actor, ctx.now) : null;
    const stored = await store(id, data, next).catch(async e => { await back?.(); throw e; });
    // What everyone shares reaches the other scenes too.
    const film = change && filmWide(change) && o.result.applied ? { change, by: actor, note: action.type === 'change' ? action.note ?? '' : '', wording: action.type === 'change' && action.wording === true } : action.type === 'decide' && action.accept ? decided(data, action, instruction) : null;
    const elsewhere = film ? await everywhere(id, data, stored, film.change, film.by, film.note, ctx.now, film.wording) : [];
    await writeLog(id, o.events.map(e => ({ ...e, rev: e.scene && !(change && filmWide(change)) ? stored.scene.rev : stored.project.rev })));
    changed(id, elsewhere.length || !stored.scene.id ? null : stored.scene.id);
    return { ...o.result, ...(elsewhere.length ? { elsewhere } : {}), rev: stored.scene.rev, filmRev: stored.project.rev };
  });
}

/** The film-wide change that was just accepted, if it was one. */
function decided(data: ProjectData, a: Extract<Action, { type: 'decide' }>, _i?: string | null) {
  const r = data.requests.find(x => x.id === a.request);
  return r?.kind === 'change' && filmWide(r.change) ? { change: a.change ?? r.change, by: r.by, note: r.note, wording: false } : null;
}

/** Marks the shots of all other scenes that a film-wide change reaches. */
async function everywhere(id: string, before: ProjectData, after: ProjectData, change: Change, by: Actor, note: string, now: string, wording = false): Promise<{ scene: string; shots: string[] }[]> {
  const out: { scene: string; shots: string[] }[] = [];
  for (const s of after.project.scenes) {
    if (s.id === before.scene.id) continue;
    const other = await load(id, s.id), was: ProjectData = { ...other, project: before.project, library: before.library, settings: before.settings };
    const r = spread(was, change, by, note, now, wording), next: ProjectData = { ...other, scene: r.data.scene, board: r.data.board };
    if (touchesScene(other, next)) await store(id, other, next);
    if (r.hit.length) out.push({ scene: s.id, shots: r.hit });
  }
  return out;
}

/** Writes what was done next to the instruction, and keeps the scene as it was before the first step. */
async function note(id: string, before: ProjectData, next: ProjectData, instruction: string, did: Done): Promise<ProjectData> {
  const file = undoFile(id, instruction, before.scene.id);
  if (before.scene.id && !(await exists(file))) { await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, JSON.stringify(contentOf(before.scene))); }
  return { ...next, instructions: next.instructions.map((x): Instruction => (x.id === instruction ? { ...x, state: x.state === 'waiting' ? 'working' : x.state, did: [...x.did, did] } : x)) };
}

/**
 * Gives the scenes numbers in film order again: s01, s02… after scenes were moved. Folders, instructions,
 * loans and settings follow. The log keeps the numbers things had when they happened.
 */
export function renumberScenes(id: string, actor: Actor): Promise<{ renamed: Record<string, string> }> {
  return queue(id, async () => {
    const shared = await film(id), { project } = shared;
    if (!can(project, actor, 'edit', { layer: 'blocking' }).ok) throw new Error('Numbering the scenes belongs to whoever may change the blocking.');
    const map: Record<string, string> = {};
    project.scenes.forEach((s, i) => { const n = `s${String(i + 1).padStart(2, '0')}`; if (s.id !== n) map[s.id] = n; });
    if (!Object.keys(map).length) return { renamed: {} };
    const dir = path.join(projectDir(id), 'scenes'), aside = (s: string) => path.join(dir, `.renumber-${s}`), moved: string[] = [];
    try {
      for (const s of Object.keys(map)) { await patiently(() => rename(path.join(dir, s), aside(s))); moved.push(s); }
      for (const [from, to] of Object.entries(map)) await patiently(() => rename(aside(from), path.join(dir, to)));
    } catch (e) {
      for (const s of moved.reverse()) { await rename(path.join(dir, map[s]), aside(s)).catch(() => {}); await rename(aside(s), path.join(dir, s)).catch(() => {}); }
      throw new Error(`The scenes were not renumbered, a folder was busy: ${(e as Error).message}`);
    }
    const s = (x: string) => map[x] ?? x;
    for (const to of Object.values(map)) {
      const file = path.join(dir, to, 'scene.json'), scene = JSON.parse(await readFile(file, 'utf8')) as Scene;
      await saveAll([{ file, body: print('scene.json', { ...scene, id: to }) }]);
    }
    const undoDir = path.join(projectDir(id), 'undo');
    if (await exists(undoDir)) for (const f of await readdir(undoDir)) { const m = /^(.+)__([a-z0-9-]+)\.json$/.exec(f); if (m && map[m[2]]) await patiently(() => rename(path.join(undoDir, f), path.join(undoDir, `${m[1]}__${map[m[2]]}.json`))).catch(() => {}); }
    const next: FilmData = {
      ...shared,
      project: { ...project, rev: project.rev + 1, scenes: project.scenes.map(x => ({ ...x, id: s(x.id) })), delegations: project.delegations.map(d => ({ ...d, within: d.within.map(w => { const [a, b] = w.split('/'); return b ? `${s(a)}/${b}` : s(a); }) })) },
      instructions: shared.instructions.map(x => ({ ...x, scene: x.scene && s(x.scene), did: x.did.map(d => ({ ...d, scene: d.scene && s(d.scene) })) })),
      settings: shared.settings.map(x => (x.scenes ? { ...x, scenes: x.scenes.map(s) } : x)),
    };
    await save<FilmData>(projectDir(id), FILM, shared, next);
    kept.set(id, Promise.resolve({}));
    await writeLog(id, [{ time: new Date().toISOString(), rev: next.project.rev, actor: actor.name, kind: actor.kind, role: actor.role, type: 'renumberScenes', target: id, before: Object.keys(map), after: Object.values(map), note: '' }]);
    changed(id, null);
    return { renamed: map };
  });
}

/** Takes back everything an agent did for an instruction, as far as nobody has built on it since. */
export function undo(id: string, actor: Actor, instruction: string): Promise<{ undone: boolean; kept: string[] }> {
  return queue(id, async () => {
    const shared = await film(id), x = shared.instructions.find(i => i.id === instruction);
    if (!x) throw new NotFound('no such instruction');
    if (actor.kind !== 'human' || (actor.role !== x.by.role && !can(shared.project, actor, 'manage').ok)) throw new Error('Only the person who gave this instruction can take it back.');
    if (!x.did.length || x.state === 'undone') throw new Error('There is nothing to take back.');
    const kept: string[] = [], scenes = [...new Set(x.did.map(d => d.scene))], now = new Date().toISOString();
    for (const s of scenes) {
      const data = await load(id, s || null), did = x.did.filter(d => d.scene === s), asked = did.flatMap(d => d.request ?? []);
      const r = takeBack(data, did, s ? await sceneBefore(id, instruction, s) : null);
      kept.push(...r.kept);
      const requests = data.requests.map(q => (asked.includes(q.id) && q.status === 'open' ? { ...q, status: 'declined' as const, decidedBy: actor.name, decidedAt: now, answer: 'Withdrawn.' } : q));
      const stored = await store(id, data, { ...r.data, requests: asked.length ? requests : data.requests });
      for (const d of did) if (d.change && filmWide(d.change) && !r.kept.includes(d.target)) await everywhere(id, data, stored, d.change, actor, '', now);
      await writeLog(id, [{ time: now, ...(s ? { scene: s } : {}), instruction, rev: s ? stored.scene.rev : stored.project.rev, actor: actor.name, kind: actor.kind, role: actor.role, type: 'undo', target: s || id, before: null, after: null, note: x.text.slice(0, 300) }]);
    }
    const data = await load(id, null), all = kept.length > 0 && kept.length >= x.did.filter(d => !d.request).length;
    if (!all) await store(id, data, { ...data, instructions: data.instructions.map(i => (i.id === instruction ? { ...i, state: 'undone' as const } : i)) });
    changed(id, null);
    return { undone: !all, kept };
  });
}

// ---------- Deleting, and bringing back ----------

/**
 * Nothing is erased. A deleted scene lies in .trash/ of its project, a deleted project in .trash/ next to the projects.
 * Whoever needs the space empties those folders.
 */
const TRASH = '.trash', stampNow = (now: string) => now.replace(/[:.]/g, '-');
const keyOk = (key: unknown): key is string => typeof key === 'string' && /^[a-z0-9][a-z0-9-]{0,40}__[0-9TZ-]{10,40}$/.test(key);
const anyTake = async (dirs: string[]) => { for (const d of dirs) if (((await read(path.join(d, 'takes.json'), 'takes.json')) as unknown[]).length) return true; return false; };
const move = (from: string, to: string) => patiently(() => rename(from, to)).catch(e => { throw BUSY.includes((e as NodeJS.ErrnoException).code ?? '') ? new Error('Another program or a playing clip has a file in that folder open. Close it and try again. Nothing was changed.') : e; });
/** What was remembered about files that are no longer there. */
function forget(dir: string) {
  for (const m of [parsed, looked, logs] as Map<string, unknown>[]) for (const k of m.keys()) if (k === dir || k.startsWith(dir + path.sep)) m.delete(k);
}
type SceneNote = Removed & { by: string; time: string };
export interface DeletedScene { key: string; scene: string; name: string; time: string; by: string }

/** Moves a scene's folder and its earlier previs into the trash of the project. Returns the way back. */
async function sceneAside(id: string, x: Removed, actor: Actor, now: string): Promise<() => Promise<void>> {
  const scene = x.scene.id, to = path.join(projectDir(id), TRASH, `${scene}__${stampNow(now)}`), undos = path.join(projectDir(id), 'undo'), from = sceneDir(id, scene), moved: [string, string][] = [];
  const back = async () => { for (const [a, b] of moved.reverse()) await rename(b, a).catch(() => {}); };
  await mkdir(path.join(to, 'undo'), { recursive: true });
  await writeFile(path.join(to, 'about.json'), JSON.stringify({ ...x, by: actor.name, time: now } satisfies SceneNote, null, 1));
  try {
    for (const [a, b] of [[from, path.join(to, 'scene')], ...(await versionFiles(id, scene)).map(f => [path.join(undos, f), path.join(to, 'undo', f)])]) { await move(a, b); moved.push([a, b]); }
  } catch (e) { await back(); throw e; }
  forget(from);
  return back;
}
/** The deleted scenes of a project, latest first. */
export async function deletedScenes(id: string): Promise<DeletedScene[]> {
  const dir = path.join(projectDir(id), TRASH), out: DeletedScene[] = [];
  for (const key of await readdir(dir).catch(() => [] as string[])) {
    if (!keyOk(key) || !(await exists(path.join(dir, key, 'scene', 'scene.json')))) continue;
    const x = await readFile(path.join(dir, key, 'about.json'), 'utf8').then(t => JSON.parse(t) as SceneNote).catch(() => null);
    if (x) out.push({ key, scene: x.scene.id, name: x.scene.name, time: x.time, by: x.by });
  }
  return out.sort((a, b) => (a.time < b.time ? 1 : -1));
}
const mayManage = (project: Project, actor: Actor, what: string) => { if (actor?.kind !== 'human' || !can(project, actor, 'manage').ok) throw new Refused(`Only a person who manages the project can ${what}.`); };

export function restoreScene(id: string, actor: Actor, key: string): Promise<{ scene: string }> {
  return queue(id, async () => {
    const shared = await film(id), dir = path.join(projectDir(id), TRASH, String(key));
    mayManage(shared.project, actor, 'bring back a scene');
    if (!keyOk(key) || !(await exists(path.join(dir, 'scene', 'scene.json')))) throw new NotFound('This scene is not among the deleted ones any more.');
    const x = JSON.parse(await readFile(path.join(dir, 'about.json'), 'utf8')) as SceneNote, old = x.scene.id, taken = async (s: string) => shared.project.scenes.some(y => y.id === s) || (await exists(sceneDir(id, s)));
    let to = old;
    for (let n = shared.project.scenes.length + 1; await taken(to); n++) to = `s${String(n).padStart(2, '0')}`;
    const undos = path.join(projectDir(id), 'undo'), moved: [string, string][] = [];
    try {
      await mkdir(undos, { recursive: true });
      const olds = await readdir(path.join(dir, 'undo')).catch(() => [] as string[]);
      for (const [a, b] of [[path.join(dir, 'scene'), sceneDir(id, to)], ...olds.map(f => [path.join(dir, 'undo', f), path.join(undos, `${f.slice(0, f.lastIndexOf('__'))}__${to}.json`)])]) { await move(a, b); moved.push([a, b]); }
      if (to !== old) { const file = path.join(sceneDir(id, to), 'scene.json'); await saveAll([{ file, body: print('scene.json', { ...(JSON.parse(await readFile(file, 'utf8')) as Scene), id: to }) }]); }
      const next = broughtBack(shared, x, to);
      await save<FilmData>(projectDir(id), FILM, shared, { ...next, project: { ...next.project, rev: shared.project.rev + 1 } });
    } catch (e) { for (const [a, b] of moved.reverse()) await rename(b, a).catch(() => {}); forget(sceneDir(id, to)); throw e; }
    // Only the note is left in there.
    await rm(dir, { recursive: true, force: true }).catch(() => {});
    await writeLog(id, [{ time: new Date().toISOString(), rev: shared.project.rev + 1, actor: actor.name, kind: actor.kind, role: actor.role, type: 'sceneRestore', target: to, before: null, after: { name: x.scene.name }, note: '' }]);
    changed(id, null);
    return { scene: to };
  });
}

/** Deletes a project: its folder goes into the trash next to the projects. `name` = its name, typed by the person. */
export function remove(id: string, actor: Actor, name: string): Promise<{ key: string; path: string }> {
  return queue(id, async () => {
    const { project } = await film(id), now = new Date().toISOString(), key = `${id}__${stampNow(now)}`, to = path.join(PROJECTS, TRASH, key);
    mayManage(project, actor, 'delete it');
    if (typeof name !== 'string' || name.trim() !== project.name) throw new Error(`Type the name of the project to delete it: ${project.name}`);
    clearTimeout(writing.get(id)); writing.delete(id);
    await mkdir(path.dirname(to), { recursive: true });
    await move(projectDir(id), to);
    await writeFile(path.join(to, '.deleted.json'), JSON.stringify({ by: actor.name, time: now })).catch(() => {});
    forget(projectDir(id)); kept.delete(id); lastEdit.clear(); prints.clear();
    changed(id, null);
    return { key, path: to };
  });
}
export interface DeletedProject { key: string; id: string; name: string; scenes: number; time: string; path: string }
/** The deleted projects, latest first. */
export async function deletedProjects(): Promise<DeletedProject[]> {
  const dir = path.join(PROJECTS, TRASH), out: DeletedProject[] = [];
  for (const key of await readdir(dir).catch(() => [] as string[])) {
    const at = path.join(dir, key), json = async (f: string) => JSON.parse(await readFile(path.join(at, f), 'utf8'));
    if (keyOk(key)) await Promise.all([json('project.json'), json('.deleted.json').catch(() => ({}))]).then(([p, d]: [Project, { time?: string }]) => out.push({ key, id: key.split('__')[0], name: p.name, scenes: p.scenes.length, time: d.time ?? '', path: at }), () => {});
  }
  return out.sort((a, b) => (a.key.split('__')[1] < b.key.split('__')[1] ? 1 : -1));
}
export function restore(key: string, actor: Actor): Promise<{ id: string }> {
  const [id] = String(key).split('__');
  return queue(id, async () => {
    const from = path.join(PROJECTS, TRASH, String(key));
    if (!keyOk(key) || !(await exists(path.join(from, 'project.json')))) throw new NotFound('This project is not among the deleted ones any more.');
    mayManage(JSON.parse(await readFile(path.join(from, 'project.json'), 'utf8')) as Project, actor, 'bring it back');
    if (await exists(projectDir(id))) throw new Error(`There is another project in the folder "${id}" now. Rename or delete that one first.`);
    await move(from, projectDir(id));
    await rm(path.join(projectDir(id), '.deleted.json'), { force: true }).catch(() => {});
    changed(id, null);
    return { id };
  });
}

// ---------- New projects ----------

export interface NewProject { id?: string; name: string; kind?: Project['kind']; aspect?: [number, number]; fps?: number }
export async function create(p: NewProject): Promise<{ id: string; path: string }> {
  const name = typeof p.name === 'string' ? p.name.trim() : '', base = p.id ?? (name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'film');
  if (!name || name.length > 80) throw new Error('a project needs a name');
  if (!nameOk(base)) throw new Error('a project id uses small letters, digits and dashes');
  let id = base;
  for (let n = 2; await exists(projectDir(id)); n++) { if (p.id) throw new Error(`there is already a project "${id}"`); id = `${base}-${n}`; }
  const { kind = 'video', aspect = [16, 9], fps = 24 } = p;
  if (!['video', 'still'].includes(kind)) throw new Error('kind is "video" or "still"');
  if (!Array.isArray(aspect) || aspect.length !== 2 || !aspect.every(n => Number.isFinite(n) && n > 0 && n < 100)) throw new Error('the aspect is two numbers, like [16, 9]');
  if (![24, 25, 30, 48, 50, 60].includes(fps)) throw new Error('the frame rate is not one the editing programs know');
  const project: Project = { id, name, kind, aspect, fps, rev: 1, scenes: [], roles: ROLE_PRESETS, delegations: [], look: '', currency: 'credits', templates: DELIVERY_TEMPLATES, template: 'whole' };
  const dir = projectDir(id);
  await mkdir(path.join(dir, 'scenes'), { recursive: true });
  for (const d of ['media/refs', 'media/previs', 'media/models', 'inbox']) await mkdir(path.join(dir, d), { recursive: true });
  await writeFile(path.join(dir, LOG), JSON.stringify({ time: new Date().toISOString(), actor: 'Film Set', kind: 'system', role: '', type: 'import', target: id, before: null, after: null, note: 'Project created.' } satisfies Event) + '\n');
  await save<FilmData>(dir, FILM, null, { project, library: [], settings: [], instructions: [], playbook: `# Playbook: ${name}\n\nWhat we learned while generating. Agents read this before they write a prompt.\n` });
  return { id, path: dir };
}
