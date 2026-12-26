// "Download": what a player shows, as one MP4. A take comes as it was made; everything else is put together here,
// and the parts that are previs are drawn by an open page first.
import { copyFile, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { ProjectData } from '../core/types.ts';
import { captionFile, piecesFor, planVideo, videoName, type Run, type SaveWhat } from '../core/edit.ts';
import { versionIn } from '../core/versions.ts';
import { aspectOf } from '../core/evaluate.ts';
import * as ff from './ffmpeg.ts';
import * as store from './store.ts';
import { mediaPath, renderVideo, type Alone } from './jobs.ts';
import { voicesFor } from './voice.ts';

export interface SaveState { job: string; name: string; state: 'waiting' | 'working' | 'done' | 'failed' | 'stopped'; /** Frames. */ done: number; total: number; error?: string; path?: string }
interface Job extends SaveState { project: string; stop: AbortController; dir: string; time: number; ready: Promise<void> }
const all = new Map<string, Job>();
let queue: Promise<unknown> = Promise.resolve();

const exists = (p: string) => stat(p).then(() => true, () => false);
const shown = ({ job, name, state, done, total, error, path }: Job): SaveState => ({ job, name, state, done, total, error, path });

/** The scenes a video is made of. */
async function scenesOf(id: string, what: SaveWhat): Promise<ProjectData[]> {
  if (what.scene) return [await store.load(id, what.scene)];
  if (!['previs', 'cut', 'picked'].includes(what.source) || what.beside) throw new Error('The whole film can be saved as "previs" or as "cut".');
  const { project } = await store.film(id);
  return (await Promise.all(project.scenes.filter(s => !s.omitted).map(s => store.load(id, s.id)))).filter(d => d.scene.shots.length);
}

/** Another version of the previs of a clip stands as a scene of its own. */
async function versionOf(id: string, what: SaveWhat, source: string, data: ProjectData): Promise<{ data: ProjectData; what: SaveWhat; alone?: Alone; previs?: string }> {
  const n = versionIn(source);
  if (n === null) return { data, what: { ...what, source } };
  if (!what.segment) throw new Error('say which clip this version is of: "segment"');
  const { scene } = await store.previsVersion(id, data.scene.id, what.segment, n);
  return { data: { ...data, scene, takes: [], board: {}, requests: [], comments: [], versions: undefined }, what: { source: 'previs', ...(what.shot ? { shot: what.shot } : {}) }, alone: { clip: what.segment, version: n }, previs: `Previs v${n}` };
}

async function build(id: string, what: SaveWhat, scenes: ProjectData[], job: Job): Promise<void> {
  const { signal } = job.stop, { fps } = scenes[0].project, show = what.show ?? {}, file = (d: ProjectData, f: string) => { const t = d.takes.find(x => x.file === f); return [t?.original, f].filter((x): x is string => !!x).map(x => mediaPath(id, x)); };
  const best = async (d: ProjectData, f: string) => { for (const p of file(d, f)) if (await exists(p)) return p; throw new Error(`The file ${f} is missing.`); };
  const out = path.join(job.dir, job.name), from = await Promise.all([what.source, ...(what.beside ? [what.beside] : [])].map(source => Promise.all(scenes.map(d => versionOf(id, what, source, d))))), known = from.flat(), sides = from.map(list => planVideo(list.map(x => ({ data: x.data, pieces: piecesFor(x.data, x.what), previs: x.previs })), fps));
  if (sides.some(p => !p.frames)) throw new Error('There is nothing to save here yet.');
  const [main] = sides;
  job.total = sides.reduce((n, p) => n + p.frames, 0);

  // One whole take without anything on it: the file as it came from the generator.
  const only = main.runs.length === 1 && sides.length === 1 ? main.runs[0] : null, take = only?.take ? scenes[0].takes.find(t => t.id === only.take) : null;
  if (take && !what.shot && !show.time && !show.shot && !show.version) { await copyFile(await best(scenes[0], take.file!), out); job.done = job.total; return; }
  if ((show.time || show.shot || show.version) && !(await ff.canWrite())) throw new Error('This ffmpeg cannot write text on a picture (it was built without "ass"). Install a full build, or save without time, numbers and version.');

  // As large as the largest take in it, at most 1920 on the long side. A previs alone is drawn at 1280.
  let long = 1280;
  for (const p of sides) for (const r of p.runs) if (r.take) { const m = await ff.probe(await best(scenes.find(d => d.scene.id === r.scene)!, r.file!)); long = Math.max(long, Math.min(1920, Math.max(m.width, m.height))); }
  const ratio = aspectOf(scenes[0]), even = (n: number) => 2 * Math.round(n / 2), size: [number, number] = ratio >= 1 ? [even(long), even(long / ratio)] : [even(long * ratio), even(long)];
  const again = sides.length > 1 || show.time || show.shot || show.version || main.runs.some(r => r.kind === 'card');
  let before = 0;
  const make = async (r: Run, name: string) => {
    signal.throwIfAborted();
    const { data, alone } = known.find(x => x.data.scene.id === r.scene)!, seconds = r.frames / fps, to = path.join(job.dir, name);
    let from: string | null = null, sound: string | null = null;
    if (r.kind === 'file') { from = await best(data, r.file!); if (r.take && (await ff.probe(from)).audio) sound = 'own'; }
    if (r.kind === 'previs') {
      from = `${to}.drawn.mp4`;
      const shots = data.scene.shots.filter(s => s.t1 > r.in + 1e-6 && s.t0 < r.in + seconds - 1e-6).map(s => s.id);
      await renderVideo(id, data, shots, r.in, r.in + seconds, show.names !== false, from, { signal, onFrame: n => { job.done = before + Math.min(n, r.frames); } }, alone);
    }
    if (!sound && !r.take && what.voices !== false && !alone) { const v = await voicesFor(id, r.scene, r.t0, r.t0 + seconds); if (v.length) { sound = `${to}.wav`; await ff.track(v, seconds, sound); } }
    await ff.run({ from, in: r.kind === 'file' ? r.in : 0, frames: r.frames, fps, size, sound, last: !again }, to, signal);
    before += r.frames; job.done = before;
    if (r.kind === 'previs') await rm(from!, { force: true });
    return name;
  };
  const files: string[][] = [];
  for (const [i, p] of sides.entries()) { files.push([]); for (const [n, r] of p.runs.entries()) files[i].push(await make(r, `${'ab'[i]}${n}.mov`)); }
  const writing = captionFile(main, show, fps, [size[0] * sides.length, size[1]]);
  if (writing) await writeFile(path.join(job.dir, 'writing.ass'), writing);
  await ff.join(job.dir, files[0], out, { beside: files[1], captions: writing ? 'writing.ass' : undefined, ear: !main.runs.some(r => r.take) && sides[1]?.runs.some(r => r.take) ? 1 : 0, signal });
}

/** Starts to put a video together. The answer comes at once; `saveState` says how far it is. */
export async function startSave(id: string, what: SaveWhat): Promise<SaveState> {
  if (!what || typeof what.source !== 'string') throw new Error('say what to save: {"scene":"s01","segment":"A01","source":"previs"}');
  const scenes = await scenesOf(id, what);
  if (!scenes.length) throw new Error('There is nothing to save here yet.');
  if (scenes[0].project.kind === 'still') throw new Error('This project is made of pictures, not of video.');
  for (const d of scenes) for (const s of [what.source, ...(what.beside ? [what.beside] : [])]) { const x = await versionOf(id, what, s, d); piecesFor(x.data, x.what); }
  await sweep(id);
  const key = randomUUID(), dir = path.join(store.projectDir(id), 'exports', '.saving', key);
  await mkdir(dir, { recursive: true });
  const job: Job = { job: key, name: `${videoName(id, what, what.scene ? scenes[0] : null)}.mp4`, state: 'waiting', done: 0, total: 0, project: id, stop: new AbortController(), dir, time: Date.now(), ready: Promise.resolve() };
  all.set(key, job);
  const ready = queue.then(async () => {
    if (job.stop.signal.aborted) return;
    job.state = 'working';
    try { await build(id, what, scenes, job); job.path = path.join(dir, job.name); job.state = 'done'; }
    catch (e) { job.state = job.stop.signal.aborted ? 'stopped' : 'failed'; if (job.state === 'failed') job.error = (e as Error).message; }
    // Only the finished file stays.
    for (const f of await readdir(dir).catch(() => [])) if (job.state !== 'done' || f !== job.name) await rm(path.join(dir, f), { force: true, recursive: true });
  });
  job.ready = ready; queue = ready;
  return shown(job);
}
const find = (id: string, job: string) => { const j = all.get(job); if (!j || j.project !== id) throw new store.NotFound('this download is over'); return j; };
export const saveState = (id: string, job: string): SaveState => shown(find(id, job));
/** Stops it, or throws the finished file away when it was fetched. */
export async function endSave(id: string, job: string): Promise<{ ok: true }> {
  const j = find(id, job);
  j.stop.abort();
  if (j.state === 'waiting') j.state = 'stopped';
  await j.ready;
  all.delete(job);
  await rm(j.dir, { recursive: true, force: true });
  return { ok: true };
}
/** Files nobody fetched within a day, and those of a server that is gone. */
async function sweep(id: string) {
  const root = path.join(store.projectDir(id), 'exports', '.saving');
  for (const f of await readdir(root).catch(() => [])) { const j = all.get(f); if (!j || (Date.now() - j.time > 24 * 3600_000 && j.state !== 'working' && j.state !== 'waiting')) { all.delete(f); await rm(path.join(root, f), { recursive: true, force: true }); } }
}
/** For agents: waits for the video and leaves it in exports/video/. */
export async function saveVideo(id: string, what: SaveWhat): Promise<{ file: string; path: string }> {
  const { job } = await startSave(id, what), j = all.get(job)!;
  await j.ready;
  try {
    if (j.state !== 'done') throw new Error(j.error ?? 'stopped');
    const to = path.join(store.projectDir(id), 'exports', 'video', j.name);
    await mkdir(path.dirname(to), { recursive: true });
    await copyFile(j.path!, to);
    return { file: `exports/video/${j.name}`, path: to };
  } finally { await endSave(id, job); }
}
