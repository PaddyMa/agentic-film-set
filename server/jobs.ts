// Work that takes a while: rendering previs through an open page, taking in new clips, building a delivery.
import { copyFile, mkdir, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import path from 'node:path';
import type { Actor, GenerationRequest, PictureVersion, PreviewAudio, ProjectData, Scene } from '../core/types.ts';
import { inShot } from '../core/world.ts';
import { act, type NewTake } from '../core/actions.ts';
import { matchCuts, shapeWarning } from '../core/cuts.ts';
import { filmPlan, manifestCsv } from '../core/deliver.ts';
import { timelineXml, type MediaInfo } from '../core/xmeml.ts';
import { modelVersion, pictureNow, picturesOf } from '../core/assets.ts';
import { versionsOf } from '../core/versions.ts';
import { inPicture } from '../core/visibility.ts';
import { aspectOf, cameraAt, evaluate, handAt, has3D, segmentOf, shapeOf, shotAt } from '../core/evaluate.ts';
import { canonical, hash, sceneShot } from '../core/fingerprint.ts';
import { actedOut, buildPrompt, modelsFor, shouldShow, unsaid } from '../core/prompt.ts';
import { PILLAR } from '../core/wear.ts';
import * as ff from './ffmpeg.ts';
import * as store from './store.ts';
import { safeJoin } from './paths.ts';
import { handover, pieceTimes } from '../core/handover.ts';
import { addVoices, lengthsOf, soundFor, type SoundFor } from './voice.ts';
import { TERMS } from '../core/lines.ts';
import { make, provider } from './providers.ts';

const exists = (p: string) => stat(p).then(() => true, () => false);
export const mediaPath = (id: string, file: string) => safeJoin(path.join(store.projectDir(id), 'media'), ...file.split('/'));
/** For answers: the path inside the project folder, and the full one an agent can open. */
const both = (id: string, ...rel: string[]) => ({ file: rel.join('/'), path: path.join(store.projectDir(id), ...rel) });

// ---------- Previs video, drawn by an open page ----------

/** `at` = single pictures at these times instead of a video. `view: top` looks straight down on the set. */
export interface RenderJob { id: string; project: string; scene: string; at?: number[]; view?: 'shot' | 'top'; shots: string[]; t0: number; t1: number; fps: number; frames: number; labels: boolean; /** No shot and second in the corner. */ bare?: true; /** Frames another page drew already. */ have?: number[]; /** Top view only: [x, z, radius] to show instead of the whole set. */ around?: [number, number, number]; /** Something that is not the open state of a scene: another version of its previs, or a 3D model by itself. */ alone?: Alone }
export type Alone = { clip: string; version: number } | { asset: string; model?: string; version?: number; /** In plain daylight, to judge the shape. */ plain?: true };
interface Running extends RenderJob { onFrame?: (done: number) => void; dir: string; taken: boolean; asked: number; got: Set<number>; started: number; slow: boolean; touch: () => void; finish: (e?: Error) => void }
const jobs = new Map<string, Running>();
type Ask = (job: RenderJob) => number;
let askPages: Ask = () => 0;
/** The API tells us how to reach the pages. It returns how many are open. */
export const setAsk = (f: Ask) => { askPages = f; };
export const SLOW = 'A page in the background drew this, which browsers slow down a lot. Ask the person to keep the Film Set page in front while pictures are drawn.';

const NO_PAGE = 'Pictures and previs are drawn by the web page. Ask the person to open it in a browser, then try again.';

/** For drawing that takes long: how far it is, and a way to stop it. */
export interface Watch { signal?: AbortSignal; onFrame?: (done: number) => void }

async function draw(id: string, data: ProjectData, what: Pick<RenderJob, 'shots' | 't0' | 't1' | 'labels' | 'at' | 'view' | 'around' | 'alone' | 'bare'>, finish: (dir: string, fps: number) => Promise<unknown>, watch: Watch = {}): Promise<boolean> {
  watch.signal?.throwIfAborted();
  const fps = data.project.fps, job: RenderJob = { id: randomUUID(), project: id, scene: data.scene.id.split('~')[0], ...what, fps, frames: what.at?.length ?? Math.max(1, Math.round((what.t1 - what.t0) * fps)) };
  const dir = path.join(store.projectDir(id), 'exports', '.frames', job.id);
  await mkdir(dir, { recursive: true });
  let slow = false;
  try {
    await new Promise<void>((ok, no) => {
      let timer: NodeJS.Timeout;
      const wait = (ms: number, why: string) => { clearTimeout(timer); timer = setTimeout(() => run.finish(new Error(why)), ms); };
      const run: Running = {
        ...job, onFrame: watch.onFrame, dir, taken: false, asked: Date.now(), got: new Set(), started: 0, slow: false,
        touch: () => wait(20_000, 'The page stopped drawing. Keep it open and try again.'),
        finish: e => { clearTimeout(timer); jobs.delete(job.id); slow = run.slow; e ? no(e) : ok(); },
      };
      jobs.set(job.id, run);
      watch.signal?.addEventListener('abort', () => { if (jobs.has(job.id)) run.finish(new Error('stopped')); }, { once: true });
      wait(8_000, NO_PAGE);
      if (!askPages(job)) run.finish(new Error(NO_PAGE));
    });
    await finish(dir, fps);
    return slow;
  } finally { await rm(dir, { recursive: true, force: true }); }
}
export async function renderVideo(id: string, data: ProjectData, shots: string[], t0: number, t1: number, labels: boolean, to: string, watch?: Watch, alone?: Alone): Promise<boolean> {
  await mkdir(path.dirname(to), { recursive: true });
  return draw(id, data, { shots, t0, t1, labels, ...(alone ? { alone } : {}) }, (dir, fps) => ff.framesToVideo(path.join(dir, '%05d.jpg'), fps, to), watch);
}

/** Pictures of a scene as it stands, so whoever builds it can check their own work. Nothing is kept in the project's media. */
export async function look(id: string, scene: string | null, opts: { clip?: string; version?: number; asset?: string; model?: string;  at?: number[]; shots?: string[]; view?: 'shot' | 'top'; labels?: boolean; around?: [number, number, number] }) {
  const alone: Alone | undefined = opts.asset ? { asset: opts.asset, model: opts.model, version: opts.version } : opts.version !== undefined ? { clip: opts.clip ?? '', version: opts.version } : undefined;
  if (alone && 'clip' in alone && !alone.clip) throw new Error('say which clip this version is of');
  const film = await store.load(id, scene), data = alone ? { ...film, scene: await sceneOf(id, scene, alone) } : film, { shots, duration } = data.scene;
  if (!has3D(data.scene)) throw new Error('This scene has nothing in 3D to look at yet.');
  if (!shots.length) throw new Error('Add a shot first: pictures are taken through its camera.');
  const at = opts.at?.length ? opts.at : (opts.shots ?? shots.map(s => s.id)).map(s => { const x = sceneShot(data.scene, s); return (x.t0 + x.t1) / 2; });
  if (at.length > 12) throw new Error('at most 12 pictures at once');
  if (!at.every(t => Number.isFinite(t) && t >= 0 && t <= Math.max(duration, 1))) throw new Error(`times go from 0 to ${duration} s`);
  const to = both(id, 'exports', 'look', `${opts.asset ?? scene}${opts.version ? `_v${opts.version}` : ''}_${randomUUID().slice(0, 6)}.jpg`);
  await mkdir(path.dirname(to.path), { recursive: true });
  const slow = await draw(id, data, { shots: shots.map(s => s.id), t0: 0, t1: duration, labels: opts.labels ?? true, at, view: opts.view ?? 'shot', ...(alone ? { alone } : {}), ...(opts.around ? { around: opts.around } : {}) }, dir => ff.tile(path.join(dir, '%05d.jpg'), at.length, to.path));
  // Numbers for what a picture only hints at: does the hand reach the cup?
  const people = (s: Scene) => s.characters.filter(c => c.rig === 'mannequin'), cm = (v: number[]) => v.map(n => Math.round(n * 100) / 100);
  return { ...to, pictures: at.map(t => { const shot = shotAt(data.scene, t), here = inShot(data.scene, shot.id), s = evaluate(here, t).characters; return { t: Math.round(t * 100) / 100, shot: shot.id, ...(opts.asset ? { view: shot.desc } : {}), hands: Object.fromEntries(people(here).filter(c => s[c.id].visible && !c.attach?.includes(PILLAR)).map(c => [c.id, { r: cm(handAt(c, s[c.id], 'r')), l: cm(handAt(c, s[c.id], 'l')) }])) }; }), ...(slow ? { note: SLOW } : {}) };
}

// ---------- Pictures to compare ----------

/** What to put side by side: versions of design pictures, versions of the previs of a clip, or a 3D model against the design picture of the same view. */
export interface Comparing { setting?: string; clip?: string; asset?: string; model?: string; version?: number; versions?: number[]; at?: number[]; view?: string; grid?: boolean }
const cellFor = (ratio: number, cols: number): [number, number] => { const w = Math.round(Math.min(960, 1920 / cols) / 2) * 2; return ratio >= 1 ? [w, Math.round(w / ratio / 2) * 2] : [Math.round((w * ratio) / 2) * 2, w]; };

export async function compare(id: string, scene: string | null, c: Comparing) {
  const data = await store.load(id, scene), name = `compare_${(c.setting ?? c.clip ?? c.asset ?? '').replace(/[^\w-]+/g, '-')}_${randomUUID().slice(0, 6)}.jpg`, to = both(id, 'exports', 'look', name), dir = path.join(store.projectDir(id), 'exports', '.frames', randomUUID());
  await mkdir(path.dirname(to.path), { recursive: true }); await mkdir(dir, { recursive: true });
  /** Draws single moments and keeps them for the board. */
  const shoot = async (alone: Alone, s: Scene, at: number[], key: string) => {
    const files = at.map((_t, i) => path.join(dir, `${key}-${i}.jpg`));
    await draw(id, { ...data, scene: s }, { shots: s.shots.map(x => x.id), t0: 0, t1: s.duration, labels: true, bare: true, at, view: 'shot', alone }, async from => { for (const [i, f] of files.entries()) await copyFile(path.join(from, `${String(i).padStart(5, '0')}.jpg`), f); });
    return files;
  };
  try {
    if (c.setting) {
      const s = data.settings.find(x => x.id === c.setting);
      if (!s) throw new Error(`no setting "${c.setting}". get_assets lists them`);
      const all = picturesOf(s), now = pictureNow(s)?.n, list = c.versions?.length ? c.versions.map(n => { const v = all.find(x => x.n === n); if (!v) throw new Error(`"${s.title}" has versions ${all.map(x => x.n).join(', ')}, not ${n}`); return v; }) : all.slice(-3), shown = list.filter(v => v.images.length);
      if (!shown.length) throw new Error(`"${s.title}" has no pictures yet`);
      // A row per version; the same view stands in the same column.
      const views = [...new Set(shown.flatMap(v => v.images.map((f, i) => v.views?.[f] ?? `picture ${i + 1}`)))].slice(0, 6), at = (v: PictureVersion, x: string) => v.images.find((f, i) => (v.views?.[f] ?? `picture ${i + 1}`) === x);
      const cells = views.length === 1 ? [shown.map(v => ({ v, x: views[0] }))] : shown.map(v => views.map(x => ({ v, x }))), first = await ff.probe(mediaPath(id, shown[0].images[0]));
      const rows = cells.map(r => r.flatMap(({ v, x }) => { const f = at(v, x); return f ? [{ file: mediaPath(id, f), label: `v${v.n}${v.n === now ? ' (in use)' : ''}${views.length > 1 ? ` · ${x}` : ''}` }] : []; })).filter(r => r.length);
      await ff.board(rows, to.path, dir, { cell: cellFor(first.width / first.height, Math.max(...rows.map(r => r.length))), grid: c.grid });
      return { ...to, order: rows.map(r => r.map(x => x.label)), about: shown.map(v => ({ version: v.n, ...(v.why ? { why: v.why } : {}), by: v.by })) };
    }
    if (c.asset) {
      const a = data.library.find(x => x.id === c.asset), v = modelVersion(a, c.model, c.version), alone: Alone = { asset: c.asset, model: c.model, version: v.n, plain: true }, s = await store.modelView(id, c.asset, c.model, v.n);
      const pictures = data.settings.filter(x => x.appliesTo.includes(c.asset!)).flatMap(x => x.images.map(f => ({ file: f, view: x.views?.[f] }))), pairs = s.shots.flatMap(shot => { const p = pictures.find(x => x.view === shot.desc); return p ? [{ shot, file: p.file }] : []; }), use = c.view ? pairs.filter(p => p.shot.desc === c.view) : pairs.slice(0, 4);
      if (!use.length) throw new Error(`No check camera of this model has the name of a design picture${c.view ? ` "${c.view}"` : ''}. Cameras: ${s.shots.map(x => x.desc).join(', ')}. Pictures: ${pictures.map(p => p.view ?? 'without a name').join(', ') || 'none'}. Name both the same: asset.model has "cameras", setting.views names the pictures.`);
      const drawn = await shoot(alone, s, use.map(p => p.shot.t0 + 0.5), 'model'), rows: ff.Cell[][] = [];
      let cell: [number, number] = [640, 360];
      for (const [i, p] of use.entries()) { const own = path.join(dir, `pair${i}`); await mkdir(own); const x = await ff.sameFrame(mediaPath(id, p.file), drawn[i], own); if (!i) cell = cellFor(x.size[0] / x.size[1], 3); rows.push([{ file: x.a, label: `design · ${p.shot.desc}` }, { file: x.b, label: `model v${v.n}` }, { file: x.over, label: 'both' }]); }
      await ff.board(rows, to.path, dir, { cell, grid: c.grid ?? true });
      return { ...to, order: rows.map(r => r.map(x => x.label)), model: { version: v.n, size: v.size }, reading: 'The lines are at every tenth of the picture. Measure the same things in both columns: a window that takes 87 % of the wall in the design and 70 % in the model is wrong. `inTheModel` has the numbers of the model.',
        inTheModel: use.map(p => { const st = evaluate(s, p.shot.t0 + 0.5); return { view: p.shot.desc, things: inPicture(s, st, cameraAt(p.shot, st), aspectOf(data)).filter(x => !x.around).sort((x, y) => y.area - x.area).slice(0, 12).map(x => ({ what: x.id, metres: x.metres.map(n => Math.round(n * 100) / 100), tall: `${Math.round(x.tall * 100)} %` })) }; }) };
    }
    if (c.clip && scene) {
      const all = versionsOf(data, c.clip), now = all.find(v => v.current)?.n, list = c.versions?.length ? c.versions : all.slice(-2).map(v => v.n);
      if (list.length < 2) throw new Error('this clip has only one version of its previs');
      if (list.length > 4) throw new Error('at most 4 versions at once');
      const rows: ff.Cell[][] = [], about: { version: number; seconds: number; shots: { shot: string; seconds: number; desc: string }[] }[] = [];
      for (const n of list) {
        const { scene: s } = await store.previsVersion(id, scene, c.clip, n), at = c.at?.length ? c.at.slice(0, 6).map(t => Math.min(t, s.duration - 0.01)) : s.shots.slice(0, 6).map(x => (x.t0 + x.t1) / 2), files = await shoot({ clip: c.clip, version: n }, s, at, `v${n}`);
        rows.push(files.map((file, i) => ({ file, label: `v${n}${n === now ? ' (in use)' : ''} · ${shotAt(s, at[i]).id} · ${at[i].toFixed(1)} s` })));
        about.push({ version: n, seconds: Math.round(s.duration * 100) / 100, shots: s.shots.map(x => ({ shot: x.id, seconds: Math.round((x.t1 - x.t0) * 100) / 100, desc: x.desc })) });
      }
      await ff.board(rows, to.path, dir, { cell: cellFor(aspectOf(data), Math.max(...rows.map(r => r.length))), grid: c.grid });
      return { ...to, order: rows.map(r => r.map(x => x.label)), about };
    }
    throw new Error('say what to compare: "setting" (versions of its pictures), "asset" (3D model against the design), or a clip (versions of its previs)');
  } finally { await rm(dir, { recursive: true, force: true }); }
}

export const sceneOf = async (id: string, scene: string | null, a: Alone): Promise<Scene> => ('asset' in a ? store.modelView(id, a.asset, a.model, a.version) : (await store.previsVersion(id, scene ?? '', a.clip, a.version)).scene);
const running = (job: string) => { const r = jobs.get(job); if (!r) throw new store.NotFound('this drawing job is over'); return r; };
/** How long a page in the background waits, so that a page somebody looks at can take the job first. */
const PREFER_VISIBLE = 700;
/**
 * The first page that asks gets the job, but a page somebody is looking at comes first:
 * browsers slow down drawing in background tabs to a frame a second or less.
 */
export function claim(job: string, visible = true): { mine: boolean; retry?: number } {
  const r = running(job);
  if (r.taken) return { mine: false };
  const waited = Date.now() - r.asked;
  if (!visible && waited < PREFER_VISIBLE) return { mine: false, retry: PREFER_VISIBLE - waited + 50 };
  r.taken = true; r.touch();
  if (!r.started) r.started = Date.now();
  if (!visible) r.slow = true;
  return { mine: true };
}
/** A page went to the background half way. The frames it drew are kept; another page draws the rest. */
export function release(job: string): { ok: boolean } {
  const r = running(job);
  if (!r.taken) return { ok: true };
  r.taken = false; r.asked = Date.now(); r.touch();
  if (!askPages({ ...pick(r), have: [...r.got] })) r.taken = true;
  return { ok: true };
}
const pick = (r: Running): RenderJob => ({ id: r.id, project: r.project, scene: r.scene, at: r.at, view: r.view, shots: r.shots, t0: r.t0, t1: r.t1, fps: r.fps, frames: r.frames, labels: r.labels, bare: r.bare, around: r.around, alone: r.alone });
export async function frame(job: string, n: number, jpg: Buffer): Promise<void> {
  const r = running(job);
  if (!Number.isInteger(n) || n < 0 || n >= r.frames) throw new Error('no such frame');
  if (jpg[0] !== 0xff || jpg[1] !== 0xd8) throw new Error('not a JPEG');
  await writeFile(path.join(r.dir, `${String(n).padStart(5, '0')}.jpg`), jpg);
  r.got.add(n); r.touch(); r.onFrame?.(r.got.size);
}
export function finished(job: string): void {
  const r = running(job);
  r.finish(r.got.size === r.frames ? undefined : new Error(`only ${r.got.size} of ${r.frames} frames arrived`));
}

const HANDLE = 0.5;

/** Everything needed to generate a piece: previs video, one picture per shot, prompt, reference files. */
/** `voice` = also a copy of the previs with the preview dialogue under it, to judge rhythm. The previs for the model stays silent. */
export async function exportReference(id: string, scene: string, shots: string[], opts: { handles?: number; seconds?: number; labels?: boolean; voice?: boolean; audio?: PreviewAudio; /** Exactly this stretch, as a request has it. */ span?: [number, number] } = {}) {
  const data = await store.load(id, scene), list = shots.map(s => sceneShot(data.scene, s)), all = data.scene.shots.map(s => s.id), first = all.indexOf(shots[0]);
  if (!shots.length || shots.some((s, i) => all[first + i] !== s)) throw new Error('name shots that follow each other');
  const still = data.project.kind === 'still', given = list.find(s => s.previs)?.previs ?? segmentOf(data.scene, shots[0])?.previs;
  const handles = still ? 0 : Math.min(5, Math.max(0, opts.handles ?? HANDLE)), { t0, t1 } = opts.span && !still ? { t0: opts.span[0], t1: opts.span[1] } : pieceTimes(data.scene, list[0].t0, list[list.length - 1].t1, { handles, ...(opts.seconds && !still ? { seconds: opts.seconds } : {}) });
  type Where = { file: string; path: string };
  let previs: Where | null = null, sheet: Where | null = null, frames: { first: Where; last: Where } | null = null, slow = false, withVoice: (Where & { lines: number }) | null = null;
  if (given) previs = both(id, 'media', ...given.split('/'));
  else if (has3D(data.scene)) {
    const name = `${id}_${scene}_${shots[0]}-${shots[shots.length - 1]}_${hash(canonical([{ ...data.scene, rev: 0 }, t0, t1])).slice(0, 6)}${opts.labels === false ? '_no-names' : ''}`;
    previs = both(id, 'exports', 'reference', `${name}.${still ? 'jpg' : 'mp4'}`);
    await mkdir(path.dirname(previs.path), { recursive: true });
    if (still) await draw(id, data, { shots, t0: 0, t1: 0, labels: opts.labels ?? true, at: [0] }, dir => copyFile(path.join(dir, '00000.jpg'), previs!.path));
    else {
      sheet = both(id, 'exports', 'reference', `${name}_shots.jpg`);
      slow = await renderVideo(id, data, shots, t0, t1, opts.labels ?? true, previs.path);
      await ff.sheet(previs.path, sheet.path, list.map(s => (s.t0 + s.t1) / 2 - t0));
      frames = { first: both(id, 'exports', 'reference', `${name}_first.jpg`), last: both(id, 'exports', 'reference', `${name}_last.jpg`) };
      await Promise.all([ff.still(previs.path, frames.first.path, 0, 1920), ff.still(previs.path, frames.last.path, Math.max(0, t1 - t0 - 1.5 / data.project.fps), 1920)]);
      if (opts.voice) { const w = both(id, 'exports', 'reference', `${name}_preview-voices.mp4`); withVoice = { ...w, ...(await addVoices(id, scene, previs.path, t0, t1, w.path)) }; }
    }
  }
  const audio = still ? 'none' as const : opts.audio ?? data.project.previewAudio ?? 'none';
  let sound: SoundFor | null = null;
  if (audio !== 'none') { const wav = both(id, 'exports', 'reference', `${scene}_${shots[0]}-${shots[shots.length - 1]}_dialogue_${t0.toFixed(2)}-${t1.toFixed(2)}.wav`); await mkdir(path.dirname(wav.path), { recursive: true }); sound = await soundFor(id, scene, shots, t0, t1, audio, wav.path); }
  const prompt = buildPrompt(data, shots, t0, t1, previs?.file, sound ? { use: sound.use, who: sound.who } : undefined), seconds = Math.round((t1 - t0) * 100) / 100, acted = actedOut(data, shots), odd = !still && Math.abs(seconds - Math.round(seconds)) > 0.005;
  return {
    scene, rev: data.scene.rev, shots, t0, t1, seconds, ...(odd ? { wholeSeconds: `Some platforms only take whole seconds. If yours does, export again with "seconds": ${Math.ceil(seconds)}, so that the previs is as long as the clip.` } : {}), aspect: shapeOf(data), previs, sheet, ...(frames ? { frames } : {}), ...(withVoice ? { previsWithPreviewVoices: withVoice } : {}), prompt: prompt.text, undecided: prompt.undecided, nothingWritten: unsaid(data, shots),
    ...(previs && Object.keys(acted).length ? { actedInThePrevis: { who: acted, why: 'A video model copies the movements it sees, repeated ones above all. Unless a person wants exactly these, make them stand-ins ("attach": ["pillar"]) and write the acting into the shots. Guide "scene".' } } : {}),
    ...(still ? {} : handover(data, shots, t0, t1, await lengthsOf(id, scene))),
    models: modelsFor(await store.models(), t1 - t0, prompt.text, prompt.refs.length, sound?.use),
    ...(sound ? { audio: { use: sound.use, files: sound.files, forTheRequest: { use: sound.use, files: sound.files.map(f => f.file), voices: sound.voices }, terms: TERMS } } : {}),
    references: prompt.refs.map((r, i) => ({ number: i + 1, use: r.use, ...(r.file === previs?.file ? previs : both(id, 'media', ...r.file.split('/'))) })),
    note: previs ? (slow ? SLOW : undefined) : 'This scene has no previs. The prompt and the reference pictures have to do.',
  };
}

// ---------- Taking in a clip ----------

const VIDEO = ['.mp4', '.mov', '.webm', '.mkv'], PICTURE = ['.png', '.jpg', '.jpeg', '.webp'];
const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'take';

/** Clips waiting in inbox/. */
export async function inbox(id: string): Promise<{ path: string; files: string[] }> {
  await store.film(id);
  const dir = path.join(store.projectDir(id), 'inbox');
  await mkdir(dir, { recursive: true });
  return { path: dir, files: (await readdir(dir)).filter(f => [...VIDEO, ...PICTURE].includes(path.extname(f).toLowerCase())) };
}

export interface Incoming {
  file: string; request?: string | null; model?: string; cost?: number | null; seed?: number | null; prompt?: string; note?: string;
  /** For clips without a request: the shots it shows, in order. */ shots?: string[];
  /** Where it was generated, in words. */ via?: string;
  /** The take this one repairs. */ patches?: string;
  /** The reference files it was made with, when it had no request. */ refs?: string[];
}

export async function register(id: string, scene: string, actor: Actor, inc: Incoming) {
  const data = await store.load(id, scene), dir = store.projectDir(id), inbox = path.join(dir, 'inbox');
  await mkdir(inbox, { recursive: true });
  const src = safeJoin(inbox, ...String(inc.file).replaceAll('\\', '/').replace(/^inbox\//, '').split('/'));
  if (!(await exists(src))) throw new store.NotFound(`Put the file in ${inbox} first, then give its name.`);
  if (!(await realpath(src)).startsWith((await realpath(inbox)) + path.sep)) throw new Error('path not allowed');
  const ext = path.extname(src).toLowerCase(), still = data.project.kind === 'still';
  if (!(still ? PICTURE : VIDEO).includes(ext)) throw new Error(`this project takes ${(still ? PICTURE : VIDEO).join(', ')}`);

  const request = data.requests.find((r): r is GenerationRequest => r.kind === 'generation' && r.id === inc.request) ?? null;
  const info = await ff.probe(src), all = data.scene.shots;
  // The plan the clip was made for. The scene may have moved on since.
  const shots = request ? request.plan.flatMap(p => { const s = all.find(x => x.id === p.shot); return s ? [{ ...s, t0: p.t0, t1: p.t1 }] : []; }) : (inc.shots ?? all.map(s => s.id)).map(s => sceneShot(data.scene, s));
  if (!shots.length) throw new Error('none of these shots is in the scene any more');
  const asked = request ?? { t0: shots[0].t0, t1: shots[shots.length - 1].t1 };
  const found = still
    ? { cuts: shots.slice(0, 1).map(s => ({ shot: s.id, in: 0, out: 1 })), warnings: [] }
    : matchCuts(await ff.jumps(src), shots, asked, info.duration ?? 0);
  const shape = shapeWarning(info.width, info.height, shapeOf(data));
  if (shape) found.warnings.push(shape);
  const model = inc.model?.trim() || request?.model || null, base = `${scene}-${slug(model ?? 'take')}`;
  let n = 1;
  while (data.takes.some(t => t.id === `${base}-r${n}`)) n++;
  const takeId = `${base}-r${n}`, small = `takes/${scene}/${takeId}${still ? '.jpg' : '.mp4'}`, original = `originals/${scene}/${takeId}${ext}`, thumb = `thumbs/${scene}/${takeId}.jpg`;
  const take: NewTake = {
    id: takeId, t0: asked.t0, t1: asked.t1, file: small, original, duration: info.duration, thumb, look: data.project.look, model, prompt: inc.prompt ?? request?.prompt ?? null,
    refs: request?.refs ?? (Array.isArray(inc.refs) ? inc.refs.slice(0, 40).map(r => String(r).slice(0, 200)) : []), seed: inc.seed ?? null, cost: inc.cost ?? (request ? request.cost / (request.count ?? 1) : null), cuts: found.cuts, ...(inc.note ? { note: String(inc.note).slice(0, 500) } : {}),
    ...(request?.audio ? { audio: request.audio } : {}), ...(inc.via ? { via: String(inc.via).slice(0, 80) } : {}), ...(inc.patches ? { patches: String(inc.patches) } : {}),
  };
  const action = { type: 'registerTake' as const, take, request: inc.request ?? null, warnings: found.warnings };
  act(data, actor, action, { now: '', id: () => '', models: [] }); // refuse early, before any slow work

  const made = [original, small, thumb].map(f => mediaPath(id, f));
  for (const f of made) { await mkdir(path.dirname(f), { recursive: true }); if (await exists(f)) throw new Error(`${path.basename(f)} already exists in media/`); }
  try {
    const mid = found.cuts[0] && !still ? (found.cuts[0].in + found.cuts[0].out) / 2 : null;
    await Promise.all([copyFile(src, made[0]), still ? ff.still(src, made[1], null, 1600) : ff.webCopy(src, made[1]), ff.still(src, made[2], mid, 480)]);
    const sheet = still ? null : both(id, 'exports', 'takes', `${takeId}_shots.jpg`);
    if (sheet) { await mkdir(path.dirname(sheet.path), { recursive: true }); await ff.sheet(made[1], sheet.path, found.cuts.map(c => (c.in + c.out) / 2)); }
    const result = await store.run(id, scene, null, actor, action);
    return { ...result, cuts: found.cuts, warnings: found.warnings, sheet, shouldShow: shouldShow(data, shots.map(s => s.id)) };
  } catch (e) { await Promise.all(made.map(f => rm(f, { force: true }))); throw e; }
}

/**
 * Generates an approved request with a provider of this computer (a private API, a local model, ComfyUI), and takes
 * the result in as a take. The approval is the only gate for money: without `accepted` nothing is sent.
 */
export async function generateWith(id: string, scene: string, actor: Actor, requestId: string, providerId?: string) {
  const data = await store.load(id, scene), request = data.requests.find((r): r is GenerationRequest => r.kind === 'generation' && r.id === requestId);
  if (!request) throw new store.NotFound(`There is no generation request "${requestId}".`);
  if (request.status !== 'accepted') throw new Error(`Request ${requestId} is ${request.status}. A provider is only called for an accepted request: ask for approval first.`);
  const still = data.project.kind === 'still', p = await provider(providerId, still ? 'image' : 'video');
  const ref = await exportReference(id, scene, request.shots, { ...(still ? {} : { span: [request.t0, request.t1] as [number, number] }), audio: request.audio?.use ?? 'none' });
  const file = `${request.id}-${p.id}-${Date.now().toString(36)}${still ? '.png' : '.mp4'}`, out = path.join(store.projectDir(id), 'inbox', file);
  await make(p, { kind: still ? 'image' : 'video', model: request.model, prompt: request.prompt, seconds: Math.round((request.t1 - request.t0) * 100) / 100, aspect: shapeOf(data), previs: ref.previs?.path ?? null, references: ref.references.map(r => ({ number: r.number, path: r.path, use: r.use })), ...(ref.audio ? { audio: { use: ref.audio.use, files: ref.audio.files.map(f => ({ number: f.number, who: f.who, path: f.path })) } } : {}), out });
  return register(id, scene, actor, { file, request: request.id, via: p.name });
}

// ---------- Small pictures ----------

const making = new Map<string, Promise<void>>();
/** The middle frame of one shot inside a take, made the first time somebody asks. */
export async function shotThumb(id: string, scene: string, takeId: string, shot: string): Promise<string> {
  const t = (await store.load(id, scene)).takes.find(x => x.id === takeId), cut = t?.cuts.find(c => c.shot === shot);
  if (!t?.file || !cut) throw new store.NotFound('no picture for this shot');
  if (!/\.(mp4|mov|webm)$/i.test(t.file)) return mediaPath(id, t.file);
  const to = mediaPath(id, `thumbs/${scene}/${takeId}__${shot.replace(/[^\w-]/g, '_')}.jpg`);
  if (await exists(to)) return to;
  let job = making.get(to);
  if (!job) {
    making.set(to, (job = (async () => { await mkdir(path.dirname(to), { recursive: true }); await ff.still(mediaPath(id, t.file!), to, (cut.in + cut.out) / 2, 320); })().finally(() => making.delete(to))));
  }
  await job;
  return to;
}

// ---------- Pictures for settings ----------

const freeName = async (id: string, name: string) => { const base = slug(name); let f = `refs/${base}.jpg`; for (let n = 2; await exists(mediaPath(id, f)); n++) f = `refs/${base}-${n}.jpg`; return f; };

/** Saves one frame of a take as a reference picture. */
export async function grabFrame(id: string, scene: string, takeId: string, time: number, name: string) {
  const t = (await store.load(id, scene)).takes.find(x => x.id === takeId);
  if (!t?.file) throw new store.NotFound('no such take');
  if (!Number.isFinite(time) || time < 0 || (t.duration !== null && time > t.duration)) throw new Error('that moment is not in the clip');
  const from = t.original && (await exists(mediaPath(id, t.original))) ? t.original : t.file, to = await freeName(id, name);
  await mkdir(path.dirname(mediaPath(id, to)), { recursive: true });
  await ff.still(mediaPath(id, from), mediaPath(id, to), t.duration === null ? null : Math.min(time, Math.max(0, t.duration - 0.05)), 1600);
  return { file: to };
}

export async function savePicture(id: string, name: string, body: Buffer) {
  await store.film(id);
  const to = await freeName(id, name), tmp = `${mediaPath(id, to)}.upload`;
  await mkdir(path.dirname(tmp), { recursive: true });
  await writeFile(tmp, body);
  try { await ff.probe(tmp); await ff.still(tmp, mediaPath(id, to), null, 1600); } catch { throw new Error('this file is not a picture'); } finally { await rm(tmp, { force: true }); }
  return { file: to };
}

const KINDS: Record<string, { folder: string; types: string[] }> = {
  picture: { folder: 'refs', types: PICTURE }, previs: { folder: 'previs', types: [...VIDEO, ...PICTURE] }, model: { folder: 'models', types: ['.glb'] }, voice: { folder: 'voice', types: ['.wav', '.mp3', '.m4a', '.ogg', '.flac'] },
};
/** Takes a file from inbox/ into media/, for settings, ready-made previs and 3D models. */
export async function addMedia(id: string, kind: string, name: string, title?: string) {
  await store.film(id);
  const k = KINDS[kind], inbox = path.join(store.projectDir(id), 'inbox');
  if (!k) throw new Error(`kind is one of ${Object.keys(KINDS).join(', ')}`);
  await mkdir(inbox, { recursive: true });
  const src = safeJoin(inbox, ...String(name).replaceAll('\\', '/').replace(/^inbox\//, '').split('/')), ext = path.extname(src).toLowerCase();
  if (!(await exists(src))) throw new store.NotFound(`Put the file in ${inbox} first, then give its name.`);
  if (!(await realpath(src)).startsWith((await realpath(inbox)) + path.sep)) throw new Error('path not allowed');
  if (!k.types.includes(ext)) throw new Error(`a ${kind} is a ${k.types.join(', ')} file`);
  if (kind === 'picture') return savePicture(id, title ?? path.basename(src, ext), await readFile(src));
  if (kind === 'model' && (await readFile(src)).subarray(0, 4).toString('latin1') !== 'glTF') throw new Error('this is not a .glb file');
  const base = slug(title ?? path.basename(src, ext)), to = VIDEO.includes(ext) ? '.mp4' : PICTURE.includes(ext) ? '.jpg' : ext;
  let file = `${k.folder}/${base}${to}`;
  for (let n = 2; await exists(mediaPath(id, file)); n++) file = `${k.folder}/${base}-${n}${to}`;
  await mkdir(path.dirname(mediaPath(id, file)), { recursive: true });
  if (to === '.mp4') await ff.webCopy(src, mediaPath(id, file)); else if (to === '.jpg') await ff.still(src, mediaPath(id, file), null, 1600); else await copyFile(src, mediaPath(id, file));
  return { file };
}

// ---------- Delivery for the edit ----------

const PREVIS = '(previs)/';
const stage = (d: ProjectData) => hash(canonical({ ...d.scene, rev: 0, shots: d.scene.shots.map(s => [s.id, s.t0, s.t1, s.camera]) }));

/** The whole scene as previs, up to date. Returns a file, or null with the reason. */
async function wholePrevis(id: string, data: ProjectData): Promise<{ path: string | null; warning?: string }> {
  const scene = data.scene.id, first = data.scene.shots[0], seeds = path.join(store.projectDir(id), 'seed', 'scenes', scene, 'scene.json');
  if (data.project.kind === 'still' || !first || first.previs || !has3D(data.scene)) return { path: null };
  const now = stage(data), ready = mediaPath(id, `previs/${id}-${scene}.mp4`), seed = await readFile(seeds, 'utf8').then(s => stage({ ...data, scene: JSON.parse(s) }), () => null);
  if (now === seed && (await exists(ready))) return { path: ready };
  const file = path.join(store.projectDir(id), 'exports', 'reference', `${id}_${scene}_whole_${now.slice(0, 6)}.mp4`);
  if (await exists(file)) return { path: file };
  try { await renderVideo(id, data, data.scene.shots.map(s => s.id), 0, data.scene.duration, true, file); return { path: file }; } catch (e) { return { path: null, warning: `${data.project.scenes.length > 1 ? `${scene}: ` : ''}No previs in this package. ${(e as Error).message}` }; }
}

/** Builds the package for these scenes, or for the whole film. */
export async function deliver(id: string, actor: Actor, templateId: string | null, only: string[] | null) {
  const { project } = await store.film(id), tpl = project.templates.find(t => t.id === (templateId ?? project.template)), { fps } = project;
  if (!tpl) throw new store.NotFound('no such template');
  const ids = project.scenes.filter(s => (only ? only.includes(s.id) : !s.omitted)).map(s => s.id), scenes = await Promise.all(ids.map(s => store.load(id, s)));
  if (!scenes.length) throw new Error('There is no scene to deliver.');
  act(scenes[0], actor, { type: 'deliver', template: tpl.id, folder: '' }, { now: '', id: () => '', models: [] }); // refuse early
  const originals = new Set<string>(), previs = new Map<string, string>(), warnings: string[] = [];
  for (const d of scenes) {
    for (const t of d.takes) if (t.original && (await exists(mediaPath(id, t.original)))) originals.add(t.original);
    const p = tpl.previs ? await wholePrevis(id, d) : { path: null };
    if (p.path) previs.set(d.scene.id, p.path);
    if (p.warning) warnings.push(p.warning);
  }
  const d = new Date(), date = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const plan = filmPlan(scenes, tpl, date, s => (previs.has(s) ? `${PREVIS}${s}.mp4` : null), f => originals.has(f));
  plan.warnings.push(...warnings);
  if (!plan.files.some(f => f.kind === 'select')) throw new Error('No shot has a take yet, so there is nothing to deliver.');

  const parent = path.join(store.projectDir(id), 'exports', 'delivery');
  let folder = plan.folder;
  for (let n = 2; await exists(path.join(parent, folder)); n++) folder = `${plan.folder}_${n}`;
  const root = path.join(parent, folder), media: Record<string, MediaInfo> = {};
  await mkdir(root, { recursive: true });
  try {
    const todo = [...plan.files];
    const worker = async () => {
      for (let f = todo.shift(); f; f = todo.shift()) {
        const from = f.from.startsWith(PREVIS) ? previs.get(f.from.slice(PREVIS.length, -4))! : mediaPath(id, f.from), to = safeJoin(root, ...f.to.split('/'));
        await mkdir(path.dirname(to), { recursive: true });
        if (f.piece) await ff.piece(from, to, f.piece.in, f.piece.out, fps); else await copyFile(from, to);
        const p = await ff.probe(to);
        if (p.duration !== null && p.fps !== null && Math.abs(p.fps - fps) > 0.01 && f.kind !== 'reference') plan.warnings.push(`${f.to} runs at ${p.fps} frames per second, the timeline at ${fps}. Its cuts may be a frame off.`);
        media[f.to] = { width: p.width, height: p.height, audio: p.audio, frames: Math.max(1, Math.round((p.duration ?? 1 / fps) * fps)) };
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    const xml = plan.clips.length ? `${folder}.xml` : null;
    if (xml) await writeFile(path.join(root, xml), timelineXml(project, plan, root, media));
    await writeFile(path.join(root, 'manifest.csv'), manifestCsv(scenes, plan));
    if (project.notice) await writeFile(path.join(root, 'README.txt'), `${project.name}\r\n\r\n${project.notice}\r\n`);
    await store.run(id, null, null, actor, { type: 'deliver', template: tpl.id, folder });
    delivered.add(root);
    return { folder, path: root, xml: xml && path.join(root, xml), files: plan.files.length, seconds: Math.round((plan.frames / fps) * 100) / 100, warnings: plan.warnings };
  } catch (e) { await rm(root, { recursive: true, force: true }); throw e; }
}

const delivered = new Set<string>();
/** Shows a finished package in the file manager. Only folders made since the server started. */
export function reveal(folder: string): void {
  if (!delivered.has(folder)) throw new store.NotFound('no such package');
  const cmd = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  spawn(cmd, [folder], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
}
