// The list of what has to be made for a film: design pictures and 3D models of people, places and things.
// Each keeps all its versions. One of them is in use, and a person settles it.
import type { Approval, Asset, Character, Instruction, ModelContent, ModelVersion, Part, PictureVersion, Prop, Scene, SetPiece, Setting, Use, Vec3 } from './types.ts';
import { anglesOf, turn } from './evaluate.ts';
import { canonical } from './fingerprint.ts';
import { solidBounds } from './visibility.ts';
import { eachWorld } from './world.ts';

/** Who does it, and when. Written by the server, never taken from whoever sends a change. */
export interface Stamp { by: string; time: string; kind: 'human' | 'agent'; note?: string }
export const NOBODY: Stamp = { by: '', time: '', kind: 'human' };

// ---------- Design pictures ----------

/** All versions of the pictures of a setting, oldest first. Pictures nobody changed yet are version 1. */
export const picturesOf = (s: Setting): PictureVersion[] => s.versions ?? (s.images.length ? [{ n: 1, time: '', by: '', why: '', text: s.text, images: s.images, ...(s.views ? { views: s.views } : {}) }] : []);
export const pictureNow = (s: Setting): PictureVersion | undefined => { const all = picturesOf(s); return all.find(v => v.n === s.version) ?? all.at(-1); };
/** Puts a version to use: what it shows is what the prompts get. */
export function usePicture(s: Setting, n: number): Setting {
  const versions = picturesOf(s), v = versions.find(x => x.n === n);
  if (!v) throw new Error(`"${s.title}" has no version ${n}. It has: ${versions.map(x => x.n).join(', ') || 'none'}`);
  const { views: _v, ...rest } = s;
  return { ...rest, text: v.text, images: v.images, ...(v.views ? { views: v.views } : {}), versions, version: n };
}
/** Adds a version. What was settled stays in use until a person takes the new one; everything else gives way to it. */
export function addPicture(s: Setting, x: Omit<PictureVersion, 'n' | 'time' | 'by' | 'kind'>, stamp: Stamp, use?: boolean): { setting: Setting; n: number } {
  const versions = picturesOf(s), n = Math.max(0, ...versions.map(v => v.n)) + 1, v: PictureVersion = { ...x, n, time: stamp.time, by: stamp.by, kind: stamp.kind }, next: Setting = { ...s, versions: [...versions, v], version: pictureNow(s)?.n ?? n };
  return { setting: (use ?? !pictureNow(s)?.settled) ? usePicture(next, n) : next, n };
}
/** `now` was written over `old` in one go. Other pictures, or other words for something that was settled, make it a new version. */
export function overwritten(old: Setting | undefined, now: Setting, stamp: Stamp): Setting {
  if (!old) return now;
  const was = pictureNow(old), other = canonical(old.images) !== canonical(now.images), words = old.text !== now.text;
  if (!old.versions && !(was && other)) return now;
  if (other || (words && was?.settled)) return now.images.length || was?.settled ? addPicture({ ...now, images: old.images, text: old.text, views: old.views, versions: picturesOf(old), version: was?.n }, { why: stamp.note ?? '', text: now.text, images: now.images, ...(now.views ? { views: now.views } : {}) }, stamp, true).setting : { ...now, versions: old.versions, version: old.version };
  return { ...now, version: old.version, versions: old.versions!.map(v => (v.n === was?.n ? { ...v, text: now.text, ...(now.views ? { views: now.views } : {}) } : v)) };
}

// ---------- 3D models ----------

export const MAIN = 'main';
export const modelOf = (a: Asset | undefined, model = MAIN) => a?.models?.find(m => m.id === model);
export function modelVersion(a: Asset | undefined, model = MAIN, n?: number): ModelVersion {
  const m = modelOf(a, model), v = m?.versions.find(x => x.n === (n ?? m.current));
  if (!a) throw new Error('the library has nothing with that id');
  if (!m) throw new Error(`"${a.name}" has no model${model === MAIN ? '' : ` "${model}"`} yet${a.models?.length ? `. It has: ${a.models.map(x => x.id).join(', ')}` : ''}`);
  if (!v) throw new Error(`that model of "${a.name}" has no version ${n}. It has: ${m.versions.map(x => x.n).join(', ')}`);
  return v;
}
/** Everything about a set that can be kept as a model: what falls, follows or belongs to one scene's action stays behind. */
export function contentFrom(scene: Scene): ModelContent {
  return { environment: scene.environment, set: scene.set, props: scene.props.map(({ fall: _f, ...p }) => p as Prop), lights: scene.lights.filter(l => l.type !== 'beam').map(({ level: _l, ...l }) => l as typeof scene.lights[number]) };
}
const MOST = 1e4;
/** How big it is, by the boxes of its pieces. Ground and sky do not count. */
export const modelSize = (c: ModelContent): Vec3 | null => { const b = boundsOf(c); return b && b[1].map((v, i) => Math.round((v - b[0][i]) * 100) / 100) as Vec3; };
/** The middle of its foot. */
export const middleOf = (c: ModelContent): Vec3 | null => { const b = boundsOf(c); return b && [(b[0][0] + b[1][0]) / 2, b[0][1], (b[0][2] + b[1][2]) / 2]; };
function boundsOf(c: ModelContent): [Vec3, Vec3] | null {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const take = (p: Vec3) => p.forEach((v, i) => { lo[i] = Math.min(lo[i], v); hi[i] = Math.max(hi[i], v); });
  const corners = ([a, b]: [Vec3, Vec3], place: (v: Vec3) => Vec3) => { for (const x of [a[0], b[0]]) for (const y of [a[1], b[1]]) for (const z of [a[2], b[2]]) take(place([x, y, z])); };
  for (const p of [...c.set, ...c.props]) {
    if (p.shape === 'plane' || p.shape === 'disc') continue;
    const at = (v: Vec3): Vec3 => plus(turn(v, p.rot ?? [0, 0, 0]), p.pos);
    if (p.shape === 'group') for (const x of p.parts) corners(solidBounds(x), v => at(plus(turn(v, x.rot ?? [0, 0, 0]), x.pos)));
    else if (p.shape === 'model') corners([[-p.size[0] / 2, 0, -p.size[2] / 2], [p.size[0] / 2, p.size[1], p.size[2] / 2]], at);
    else corners(solidBounds(p), at);
  }
  return lo.every((v, i) => Number.isFinite(v) && hi[i] - v < MOST) ? [lo as Vec3, hi as Vec3] : null;
}
const plus = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const tidy = (v: Vec3): Vec3 => v.map(n => Math.round(n * 1e5) / 1e5 || 0) as Vec3;

/** The pieces of a model where they stand in a scene. A place stands at its own coordinates; a thing can be put anywhere and turned. */
export function standing(c: ModelContent, use: Pick<Use, 'as' | 'pos' | 'rot'>): ModelContent {
  if (!use.as) return c;
  const at = use.pos ?? [0, 0, 0], own: Vec3 = [0, use.rot ?? 0, 0], id = (x: string) => `${use.as}-${x}`.slice(0, 40), go = (v: Vec3) => tidy(plus(turn(v, own), at));
  const piece = <T extends SetPiece>(p: T): T => {
    const flat = p.shape === 'plane' || p.shape === 'disc', rot = p.rot ?? (flat ? [-Math.PI / 2, 0, 0] as Vec3 : [0, 0, 0] as Vec3), turned = use.rot ? tidy(anglesOf(v => turn(turn(v, rot), own))) : p.rot;
    return { ...p, id: id(p.id), pos: go(p.pos), ...(turned ? { rot: turned } : {}) };
  };
  // Its light and air belong to the place it was built in.
  return { set: c.set.map(piece), props: c.props.map(piece), lights: c.lights.filter(l => l.type === 'point' || l.type === 'spot').map(l => ({ ...l, id: id(l.id), ...('pos' in l ? { pos: go(l.pos) } : {}), ...('target' in l ? { target: go(l.target) } : {}) } as typeof l)) };
}
/** A model as the body of something that moves on its own. */
export function bodyOf(c: ModelContent): Part[] {
  return [...c.set, ...c.props].flatMap((p): Part[] => {
    const { id: _i, layer: _l, repeat: _r, pos, rot = [0, 0, 0] as Vec3, material, ...shape } = p as SetPiece & { fall?: unknown };
    if (shape.shape === 'group') return shape.parts.map(x => ({ ...x, pos: tidy(plus(turn(x.pos, rot), pos)), rot: tidy(anglesOf(v => turn(turn(v, x.rot ?? [0, 0, 0]), rot))) }));
    if (shape.shape === 'plane') return [{ shape: 'box', size: [shape.size[0], 0.01, shape.size[1]], pos, material }];
    if (shape.shape === 'disc') return [{ shape: 'cylinder', radius: shape.radius, height: 0.01, pos, material }];
    if (shape.shape === 'model') throw new Error('a model made of .glb files cannot move as one body yet. Put the file into the "model" of a character with rig "object" instead');
    const { fall: _f, ...solid } = shape as typeof shape & { fall?: unknown };
    return [{ ...solid, pos, ...(p.rot ? { rot } : {}), material } as Part];
  });
}

type Pieces = Pick<Scene, 'set' | 'props' | 'lights'>;
/** What a piece does in one scene, like falling over or flickering, is never part of the model: `[the piece, what it does]`. */
function apart<T extends { id: string }>(x: T): [T, Partial<T>] {
  const { fall, level, ...rest } = x as T & { fall?: unknown; level?: unknown };
  return [rest as unknown as T, { ...(fall ? { fall } : {}), ...(level ? { level } : {}) } as Partial<T>];
}
/**
 * Exchanges one version of a model for another. What the scene changed for itself stays as it is, and is named in `kept`.
 * `was` = the version that stands there now, null = nothing of it yet.
 */
export function exchange(scene: Scene, was: ModelContent | null, now: ModelContent): { scene: Scene; kept: string[] } {
  const kept: string[] = [], out: Partial<Pieces> = {};
  for (const kind of ['set', 'props', 'lights'] as const) {
    type Item = { id: string };
    const old = new Map((was?.[kind] as Item[] | undefined ?? []).map(x => [x.id, x])), fresh = new Map((now[kind] as Item[]).map(x => [x.id, x])), rows: Item[] = [];
    for (const x of scene[kind] as Item[]) {
      const before = old.get(x.id), next = fresh.get(x.id), [piece, action] = apart(x), own = canonical(piece);
      if (!before) { if (next) { if (canonical(next) !== own) kept.push(x.id); fresh.delete(x.id); } rows.push(x); continue; }
      fresh.delete(x.id);
      if (canonical(before) !== own) { kept.push(x.id); rows.push(x); } else if (next) rows.push(canonical(next) === own ? x : { ...next, ...action });
    }
    // Taken out in the scene on purpose: it does not come back with the next version.
    for (const [id] of old) if (fresh.has(id)) { fresh.delete(id); kept.push(id); }
    out[kind] = [...rows, ...fresh.values()] as never;
  }
  const same = !was?.environment || canonical(was.environment) === canonical(scene.environment);
  return { scene: { ...scene, ...out, ...(now.environment && same ? { environment: now.environment } : {}) }, kept };
}
export interface Newer { asset: string; name: string; model: string; as?: string; have: number; now: number; /** Clips with a world of their own; missing = the scene. */ clip?: string }
/** Models in a scene of which there is another version in use in the library by now. It only says so. A person decides. */
export function newerModels(scene: Scene, library: Asset[]): Newer[] {
  const check = (uses: Use[] | undefined, clip?: string): Newer[] => (uses ?? []).flatMap(u => {
    const a = library.find(x => x.id === u.asset), m = modelOf(a, u.model);
    return a && m && m.current !== u.version ? [{ asset: a.id, name: a.name, model: u.model, ...(u.as ? { as: u.as } : {}), have: u.version, now: m.current, ...(clip ? { clip } : {}) }] : [];
  });
  return [...check(scene.uses), ...scene.segments.flatMap(g => (g.world ? check(g.world.uses, g.id) : []))];
}
/** Which versions of the models stand somewhere in a scene. */
export const usedIn = (scene: Scene): Use[] => eachWorld(scene).flatMap(s => s.uses ?? []);

/** A model as a scene of its own, seen through its check cameras. */
export function modelScene(id: string, c: ModelContent, cameras: ModelVersion['cameras'] = [], size: Vec3 | null = modelSize(c)): Scene {
  const far = Math.max(2, ...(size ?? [6, 3, 6])), all = cameras.length ? cameras : [{ name: 'overview', pos: [far * 0.8, far * 0.6, far * 0.9] as Vec3, look: [0, (size?.[1] ?? 2) / 3, 0] as Vec3, fov: 45 }];
  return {
    id, rev: 0, duration: all.length, environment: c.environment ?? { background: '#3a3f47', fog: { color: '#3a3f47', density: 0 }, exposure: 1 }, characters: [], set: c.set, props: c.props,
    lights: c.lights.length ? c.lights : plainLights(far),
    shots: all.map((v, i) => ({ id: `v${i + 1}`, kind: 'video' as const, t0: i, t1: i + 1, desc: v.name, camera: { fov: v.fov, pos: { keys: [{ t: 0, v: v.pos }] }, look: { keys: [{ t: 0, v: v.look }] } } })), segments: [{ id: 'views', shots: all.map((_v, i) => `v${i + 1}`) }],
  };
}
const plainLights = (far: number): Scene['lights'] => [{ id: 'model-sky', layer: 'lighting', type: 'sky', color: '#ffffff', ground: '#6a6a6a', intensity: 1.2 }, { id: 'model-sun', layer: 'lighting', type: 'sun', color: '#ffffff', intensity: 2, pos: [far, far * 2, far], target: [0, 0, 0], shadow: 1, area: far * 1.5 }];
/** The same model in plain daylight without fog: the shape of a hall lit for the night cannot be judged in its own light. */
export const inPlainLight = (s: Scene, size: Vec3 | null): Scene => ({ ...s, environment: { background: '#3a3f47', fog: { color: '#3a3f47', density: 0 }, exposure: 1 }, lights: plainLights(Math.max(2, ...(size ?? [6, 3, 6]))) });
/** Everything a character standing in for a thing gets from its model. */
export const asCharacter = (a: Asset, as: string, c: ModelContent, use: Pick<Use, 'pos' | 'rot'>): Character => ({ id: as, name: a.name, layer: 'blocking', rig: 'object', body: bodyOf(c), ...(use.rot ? { yaw: use.rot } : {}), path: [{ t: 0, v: use.pos ?? [0, 0, 0] }] });

// ---------- How far everything is ----------

/** todo = nothing there; working = somebody is on it; look = waits for a person's eye; parked = kept for later; settled; redo = a person wants it different. */
export type WorkState = 'redo' | 'working' | 'look' | 'todo' | 'parked' | 'settled';
export const WORK: WorkState[] = ['redo', 'working', 'look', 'todo', 'parked', 'settled'];
export interface Work { state: WorkState; first?: true; /** Each look and each model, with the version in use. */ parts: { kind: 'pictures' | 'model'; id: string; name: string; scenes?: string[]; state: WorkState; version: number | null; versions: number; settled?: Approval; /** A newer version waits beside the one in use. */ newer?: number }[] }
const OPEN = ['waiting', 'working', 'asking'];
/** Works out how far a person, place or thing is. Only "parked" and "settled" are said by somebody; the rest follows. */
export function workOf(a: Asset, settings: Setting[], instructions: Instruction[]): Work {
  const notes = instructions.filter(x => x.asset === a.id && OPEN.includes(x.state)), busy = notes.some(x => x.state === 'working' || x.state === 'asking');
  const stateOf = (now: { settled?: Approval; n: number } | undefined, last: number): WorkState => (busy ? 'working' : !now ? 'todo' : notes.length ? 'redo' : now.settled && last <= now.n ? 'settled' : 'look');
  const parts: Work['parts'] = settings.filter(s => ['art', 'styling'].includes(s.layer) && s.appliesTo.includes(a.id)).map(s => {
    const all = picturesOf(s), now = pictureNow(s), last = all.at(-1)?.n ?? 0;
    return { kind: 'pictures' as const, id: s.id, name: s.title, ...(s.scenes?.length ? { scenes: s.scenes } : {}), state: stateOf(now, last), version: now?.n ?? null, versions: all.length, ...(now?.settled ? { settled: now.settled } : {}), ...(now && last > now.n ? { newer: last } : {}) };
  });
  for (const m of a.models ?? []) {
    const now = m.versions.find(v => v.n === m.current), last = m.versions.at(-1)?.n ?? 0;
    parts.push({ kind: 'model', id: m.id, name: m.name ?? m.id, state: stateOf(now, last), version: now?.n ?? null, versions: m.versions.length, ...(now?.settled ? { settled: now.settled } : {}), ...(now && last > now.n ? { newer: last } : {}) });
  }
  const worst = WORK.find(w => parts.some(p => p.state === w)) ?? (busy ? 'working' : 'todo');
  return { state: a.parked ? 'parked' : worst, ...(a.first ? { first: true as const } : {}), parts };
}
