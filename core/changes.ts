// One edit to one layer: who owns it, what it replaces, and the data after it.
import type { Aim, Approval, Asset, Change, Copy, Character, Figure, Key, Layer, Light, Line, Model, ModelContent, ModelVersion, Part, PoseDef, ProjectData, Prop, Scene, SceneContent, Segment, SetPiece, Setting, Shot, Use, Vec3, ViewCamera, World } from './types.ts';
import { LAYERS } from './types.ts';
import { checkScene, segmentOf, shotAt } from './evaluate.ts';
import { lerp, sample } from './track.ts';
import { canonical, sceneShot } from './fingerprint.ts';
import { clash, WEAR } from './wear.ts';
import { CLIPS, JOINTS } from './poses.ts';
import { fitSegments } from './segments.ts';
import { cutTime, insertTime } from './time.ts';
import { addPicture, asCharacter, bodyOf, contentFrom, exchange, MAIN, middleOf, modelOf, modelSize, modelVersion, NOBODY, overwritten, pictureNow, picturesOf, standing, usePicture, type Stamp } from './assets.ts';
import { eachWorld, inClip, inShot, SET, withWorld, worldOf } from './world.ts';
import { madeOwn, taken } from './share.ts';

export type Entity = Character | SetPiece | Prop | Light;
type Kind = 'characters' | 'set' | 'props' | 'lights';
const KINDS: Kind[] = ['characters', 'set', 'props', 'lights'];

const PLAIN: Scene['environment'] = { background: '#2a2e36', fog: { color: '#2a2e36', density: 0.01 }, exposure: 1 };
/** Characters of script one scene may hold. */
export const SCRIPT_LIMIT = 60000;
export const blankScene = (id = ''): Scene => ({ id, rev: 1, duration: 0, environment: PLAIN, characters: [], set: [], props: [], lights: [], shots: [], segments: [] });
export const contentOf = ({ id: _i, rev: _r, ...content }: Scene): SceneContent => content;

const find = (scene: Scene, id: string): { kind: Kind; entity: Entity; at: number } | null => {
  for (const kind of KINDS) {
    const at = scene[kind].findIndex(o => o.id === id);
    if (at >= 0) return { kind, entity: scene[kind][at], at };
  }
  return null;
};
export function findEntity(scene: Scene, id: string): { kind: Kind; entity: Entity; at: number } {
  const found = find(scene, id);
  if (!found) throw new Error(`nothing in the scene is called "${id}"`);
  return found;
}

// ---------- What a valid value looks like ----------

/** `want` says what a valid value looks like, for whoever has to correct it. */
type Check = ((v: unknown) => boolean) & { want?: string; why?: (v: any) => string | null | undefined };
/** `why` names the exact spot inside a list. */
const want = (text: string, f: (v: any) => boolean, why?: Check['why']): Check => Object.assign((v: unknown) => f(v), { want: text, why });
const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e5;
const isNum = want('a number', num);
const size = want('a number above 0', v => num(v) && v > 0);
const zero = want('a number, 0 or more', v => num(v) && v >= 0);
const nums = (n: number): Check => want(n === 3 ? '3 numbers [x, y, z]' : `${n} numbers`, v => Array.isArray(v) && v.length === n && v.every(num));
const sizes = (n: number): Check => want(n === 3 ? '3 numbers above 0 [width, height, depth]' : '2 numbers above 0 [width, depth]', v => nums(n)(v) && v.every(size));
const list = (f: Check, max = 1000): Check => v => Array.isArray(v) && v.length <= max && v.every(f);
const str = (max: number): Check => want(`text, up to ${max} characters`, v => typeof v === 'string' && !!v.trim() && v.length <= max);
const isColor = want('a colour like "#8d8f92"', v => typeof v === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v));
const MATERIALS = ['brick', 'cobble', 'wood', 'planks', 'plaster', 'concrete', 'tiles', 'grass', 'metal', 'puddle'], FINISH = ['glow', 'metal', 'gloss', 'glass', 'wood', 'planks', 'plaster', 'concrete', 'tiles', 'grass', 'cloth', 'mist'];
const finished = (v: unknown) => { const [f, c] = typeof v === 'string' ? v.split(':') : []; return FINISH.includes(f) && isColor(c); };
const material = want(`a colour like "#8d8f92", a finish with a colour like "glow:#ff8833" (${FINISH.join(', ')}), or a built-in one: ${MATERIALS.join(', ')}`, v => isColor(v) || MATERIALS.includes(v) || finished(v));
const track = (n: number): Check => want(`keyframes [{"t": seconds, "v": [${n === 1 ? 'value' : 'x, y, z'}]}], with an optional "ease": smooth, linear or step`, v => list(k => obj(k) && num(k.t) && nums(n)(k.v) && (k.ease === undefined || ['smooth', 'linear', 'step'].includes(k.ease as string)) && (k.span === undefined || nums(2)(k.span)), 5000)(v) && (v as unknown[]).length > 0);
const isId = want('an id of letters, digits, _ and -, up to 40', v => typeof v === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(v));
const isMedia: Check = v => typeof v === 'string' && /^(previs|refs)\/[\w.-]+$/.test(v);
const isLayer = want(`one of ${LAYERS.join(', ')}`, v => LAYERS.includes(v));

interface Shape { must: Record<string, Check>; may?: Record<string, Check>; start?: Record<string, unknown> }

const bad = (k: string, ok: Check, v: unknown) => { const why = ok.why?.(v); return `"${k}" is not valid${why ? `: ${why}` : ok.want ? `. Expected ${ok.want}` : ''}`; };
/** What is wrong with it, or null. Unknown fields are wrong too: they would be ignored without a word. */
function problem(item: Record<string, unknown>, { must, may = {} }: Shape): string | null {
  for (const [k, ok] of Object.entries(must)) { if (item[k] === undefined) return `"${k}" is missing${ok.want ? `: ${ok.want}` : ''}`; if (!ok(item[k])) return bad(k, ok, item[k]); }
  for (const [k, v] of Object.entries(item)) {
    if (Object.hasOwn(must, k) || v === undefined) continue;
    if (!Object.hasOwn(may, k)) return `"${k}" is not known here. It can have: ${[...Object.keys(must), ...Object.keys(may)].join(', ')}`;
    if (!may[k](v)) return bad(k, may[k], v);
  }
  return null;
}

const pairs = (min: number, text: string, first?: Check): Check => want(text, v => Array.isArray(v) && v.length >= min && v.length <= 200 && v.every(p => nums(2)(p) && (!first || first(p[0]))));
const SOLIDS: Record<string, Shape> = {
  box: { must: { size: sizes(3) }, may: { round: zero } },
  cylinder: { must: { radius: size, height: size }, may: { top: zero } },
  sphere: { must: { radius: size }, may: { stretch: sizes(3) } },
  capsule: { must: { radius: size, height: size } },
  torus: { must: { radius: size, tube: size }, may: { arc: size } },
  blob: { must: { radius: size }, may: { rough: want('from 0 to 1', v => zero(v) && v <= 1), seed: isNum } },
  lathe: { must: { profile: pairs(2, 'an outline like [[radius, height], [radius, height], ...], from the bottom to the top, radius 0 or more', zero) }, may: { arc: size } },
  extrude: { must: { outline: pairs(3, 'an outline like [[x, y], [x, y], [x, y], ...], at least 3 points'), depth: size }, may: { round: zero } },
  tube: { must: { points: want('at least 2 points [x, y, z]', v => Array.isArray(v) && v.length > 1 && v.length <= 100 && v.every(nums(3))), radius: size }, may: { end: zero } },
};
const partProblem = (v: unknown): string | null => {
  const s = obj(v) ? SOLIDS[v.shape as string] : undefined;
  return s ? problem(v as Record<string, unknown>, { must: { shape: isId, ...s.must, pos: nums(3), material }, may: { ...s.may, rot: nums(3) } }) : `"shape" has to be ${Object.keys(SOLIDS).join(', ')}`;
};
const parts = want('a list of parts like {"shape": "box", "size": [w, h, d], "pos": [x, y, z], "material": "#8d8f92"}. Shapes: box (size, round?), cylinder (radius, height, top?), sphere (radius, stretch?), capsule (radius, height), torus (radius, tube, arc?), blob (radius, rough?, seed?), lathe (profile, arc?), extrude (outline, depth, round?), tube (points, radius, end?). Up to 400', v => list(p => !partProblem(p), 400)(v) && v.length > 0,
  v => { const i = Array.isArray(v) && v.length <= 400 ? v.findIndex(p => partProblem(p)) : -1; return i < 0 ? null : `part ${i + 1} of ${v.length}: ${partProblem(v[i])}`; });
const SHAPES: Record<string, Shape> = {
  ...SOLIDS,
  group: { must: { parts } },
  model: { must: { file: want('a file like "models/chair.glb". Bring it in with add_file first', v => typeof v === 'string' && /^models\/[\w.-]+\.glb$/.test(v)), size: sizes(3) } },
  plane: { must: { size: sizes(2) } },
  disc: { must: { radius: size }, may: { stretch: size } },
};
const LIGHTS: Record<string, Shape> = {
  point: { must: { pos: nums(3), distance: zero, decay: zero }, may: { shadow: zero }, start: { distance: 12, decay: 2 } },
  spot: { must: { pos: nums(3), target: nums(3), distance: zero, angle: size, penumbra: zero, decay: zero }, start: { distance: 20, angle: 0.5, penumbra: 0.4, decay: 2 } },
  sun: { must: { pos: nums(3), target: nums(3) }, may: { shadow: zero, disc: want('degrees, above 0 and at most 60', v => size(v) && v <= 60), area: want('metres, above 0 and at most 2000', v => size(v) && v <= 2000) } },
  sky: { must: { ground: isColor } },
  beam: { must: { from: isId, to: isId, height: track(1), width: size, visible: nums(2) } },
};
const copy = want('"exact" (shape and colours are meant like this) or "place" (a stand-in: only place, size and movement count)', v => v === 'exact' || v === 'place');
const FIGURE: Record<string, Check> = {
  copy,
  rig: want('mannequin, drone, object or none', v => ['mannequin', 'drone', 'object', 'none'].includes(v)), height: want('metres, between 0.2 and 5', v => num(v) && v > 0.2 && v < 5), body: parts,
  model: want('{"file": "models/car.glb", "size": [w, h, d]}', v => obj(v) && !problem(v, SHAPES.model)),
  colors: want('{"body": "#rrggbb", ...}', v => obj(v) && Object.values(v).every(isColor)), attach: want(`a list of what they wear: ${Object.keys(WEAR).join(', ')}`, list(a => typeof a === 'string' && Object.hasOwn(WEAR, a), 20)),
};
/** Fields of a character that belong to styling. The rest is blocking. */
const STYLING = ['height', 'colors', 'attach', 'body', 'model', 'rig', 'copy'];

function shapeOf(kind: Kind, item: Record<string, unknown>, poses: Scene['poses'] = {}): Shape {
  if (kind === 'characters') {
    const isAction = (a: any): boolean => obj(a) && num(a.t0) && typeof a.clip === 'string' && (Object.hasOwn(CLIPS, a.clip) || Object.hasOwn(poses, a.clip)) && ['blend', 'from'].every(k => a[k] === undefined || num(a[k])) && (a.params === undefined || (obj(a.params) && Object.values(a.params).every(num)));
    return {
      must: { id: isId, layer: isLayer, name: str(60), rig: FIGURE.rig, path: track(3) },
      may: { ...FIGURE, rot: track(3), headTurn: track(1), tail: track(1), actions: want(`a list like {"t0": seconds, "clip": name, "blend": seconds}. Clips: ${[...Object.keys(CLIPS), ...Object.keys(poses)].join(', ')}. For any other movement make your own with the "pose" change first`, list(isAction)), held: want('a list like {"t0": seconds, "t1": seconds, "by": id of a person, "hand": "r", "l" or "both", "offset": [x, y, z]}, in time order. Instead of "hand", "on": "head", "chest" or "hips" for a hat, a badge, a bag', list(h => obj(h) && num(h.t0) && num(h.t1) && h.t1 > h.t0 && isId(h.by) && (h.on === undefined ? ['r', 'l', 'both'].includes(h.hand as string) : h.hand === undefined && ['head', 'chest', 'hips'].includes(h.on as string)) && (h.offset === undefined || nums(3)(h.offset)), 100)), yaw: isNum, visible: nums(2), scale: track(1), fade: track(1), gaze: want('a list like {"t": seconds, "at": id of a person or thing}, in time order. "at": null = looks nowhere in particular', v => list(g => obj(g) && num(g.t) && (g.at === null || isId(g.at)), 500)(v) && v.every((g: { t: number }, i: number) => !i || g.t > v[i - 1].t)), label: want('true or false', v => typeof v === 'boolean'), bob: want('{"amp": metres, "rate": number}', v => obj(v) && num(v.amp) && num(v.rate) && (v.from === undefined || num(v.from)) && (v.pauses === undefined || list(nums(2))(v.pauses))) },
      start: { layer: 'blocking', rig: 'mannequin', path: [{ t: 0, v: [0, 0, 0] }] },
    };
  }
  if (kind === 'lights') {
    const own = LIGHTS[item.type as string];
    if (!own) throw new Error(`a light has a type: ${Object.keys(LIGHTS).join(', ')}`);
    return { must: { id: isId, layer: isLayer, type: isId, color: isColor, intensity: zero, ...own.must }, may: { ...own.may, ...(item.type === 'beam' ? {} : { level: track(1) }) }, start: { layer: 'lighting', ...own.start } };
  }
  const own = SHAPES[item.shape as string];
  if (!own) throw new Error(`a thing has a shape: ${Object.keys(SHAPES).join(', ')}`);
  const fall = want('{"t0": seconds, "dur": seconds, "pos": [x, y, z], "rot": [x, y, z]}', v => obj(v) && num(v.t0) && size(v.dur) && nums(3)(v.pos) && nums(3)(v.rot));
  return { must: { id: isId, layer: isLayer, shape: isId, pos: nums(3), material, ...own.must }, may: { ...own.may, rot: nums(3), copy, repeat: nums(2), ...(kind === 'props' ? { fall } : {}) }, start: { layer: 'art', material: '#8d8f92' } };
}
function checkItem(kind: Kind, item: Record<string, unknown>, poses?: Scene['poses'], fill = false): Entity {
  const shape = shapeOf(kind, item, poses), full = fill ? { ...shape.start, ...item } : item, wrong = problem(full, shape);
  if (wrong) throw new Error(`${String(item.id)}: ${wrong}`);
  const no = Array.isArray(full.attach) && clash(full.attach);
  if (no) throw new Error(`${String(item.id)}: ${no}`);
  return full as unknown as Entity;
}

function checkCamera(c: Shot['camera']): Shot['camera'] {
  if (!num(c?.fov) || c.fov < 2 || c.fov > 140) throw new Error('field of view must be between 2 and 140 degrees');
  for (const a of [c.pos, c.look]) {
    const ok = !obj(a) ? false : 'keys' in a ? track(3)(a.keys) : 'follow' in a ? nums(3)(a.offset) : typeof a.lookAt === 'string' && (a.offset === undefined || nums(3)(a.offset));
    if (!ok) throw new Error('the camera needs "pos" and "look", each as {"keys": [{"t": 0, "v": [x, y, z]}]}, {"follow": id, "offset": [x, y, z]} or {"lookAt": "id" or "id.head"}');
  }
  const p = c.pace, share: Check = v => num(v) && v >= 0 && v <= 1;
  if (p !== undefined && p !== null && !(obj(p) && (p.start === undefined || (num(p.start) && Math.abs(p.start) <= 20)) && list(x => obj(x) && share(x.at) && num(x.speed) && x.speed >= 0 && x.speed <= 20, 24)(p.speeds) && p.speeds.length && p.speeds.every((x, i) => !i || x.at > p.speeds[i - 1].at))) throw new Error('pace is {"speeds": [{"at": 0, "speed": 1}, {"at": 1, "speed": 1.5}]}: at from 0 to 1 in order, speed 1 = as the keys say. Easier: the camera_speed tool sets it by how fast the picture moves');
  return { fov: c.fov, pos: c.pos, look: c.look, ...(p ? { pace: { ...(p.start ? { start: p.start } : {}), speeds: p.speeds } } : {}) };
}
function checkPose(p: PoseDef): PoseDef {
  const key: Check = k => obj(k) && num(k.t) && obj(k.joints) && Object.entries(k.joints).every(([j, v]) => (JOINTS as readonly string[]).includes(j) && num(v) && Math.abs(v) <= 7);
  if (!obj(p) || !list(key, 200)(p.keys) || !p.keys.length || p.keys.some((k, i) => i > 0 && k.t <= p.keys[i - 1].t)) throw new Error(`a pose is {keys:[{t, joints}], loop?}, with keys in time order. Joints: ${JOINTS.join(', ')}`);
  return { keys: p.keys, ...(p.loop ? { loop: true } : {}) };
}
const pick3 = ({ characters, set, props }: Scene) => ({ characters, set, props });
/** The things a mark is for, wherever they stand. */
function copied(scene: Scene, marks: unknown): { id: string; kind: 'characters' | 'set' | 'props'; layer: Layer; copy?: Copy }[] {
  if (!obj(marks) || !Object.keys(marks).length || !Object.values(marks).every(v => v === null || v === 'exact' || v === 'place')) throw new Error('"marks" is {"id of a person or thing": "exact", "place" or null}');
  const there = eachWorld(scene);
  return Object.keys(marks).map(id => {
    for (const w of there) for (const kind of ['characters', 'set', 'props'] as const) { const x = w[kind].find(o => o.id === id); if (x) return { id, kind, layer: x.layer, copy: x.copy }; }
    throw new Error(`there is no person or thing "${id}" in this scene`);
  });
}
const TEXT_LIMIT = 4000;
const words = (s: unknown): string => { if (typeof s !== 'string' || s.length > TEXT_LIMIT) throw new Error('text is missing or too long'); return s.trim(); };

/** Lines of dialogue: who says what, and from when. */
export function checkLines(v: unknown, where = 'lines'): Line[] {
  if (!list(l => obj(l) && typeof l.who === 'string' && l.who.length <= 60 && typeof l.text === 'string' && !!l.text.trim() && l.text.length <= 1000 && (l.t === undefined || num(l.t)) && (l.vo === undefined || typeof l.vo === 'boolean') && (l.tone === undefined || (typeof l.tone === 'string' && l.tone.length <= 60)) && Object.keys(l).every(k => ['who', 'text', 't', 'vo', 'tone'].includes(k)), 200)(v))
    throw new Error(`${where}: a list like [{"who": "mei", "text": "Tea?", "t": 12.5}]; t (scene seconds) may be left out, "tone" says how it is said`);
  return (v as Line[]).map(l => ({ who: l.who.trim(), text: l.text.trim(), ...(l.t === undefined ? {} : { t: l.t }), ...(l.vo ? { vo: true } : {}), ...(l.tone?.trim() ? { tone: l.tone.trim() } : {}) }));
}

function newShot(data: ProjectData, given: Extract<Change, { op: 'shot.add' }>['shot']): Shot {
  const { id, desc, notes, camera, continues, cast, previs, options, option, lines } = given, kind = data.project.kind, [t0, t1] = kind === 'still' ? [0, 1] : [given.t0, given.t1];
  if (!isId(id)) throw new Error('a shot id uses letters, digits and dashes, up to 40');
  if (!num(t0) || !num(t1) || t0 < 0 || t1 - t0 < 0.1) throw new Error(`${id}: a shot must last at least 0.1 s`);
  if (notes && !Object.entries(notes).every(([l, t]) => isLayer(l) && typeof t === 'string' && t.length <= TEXT_LIMIT)) throw new Error(`${id}: notes are {layer: text}`);
  if (cast && !list(isId)(cast)) throw new Error(`${id}: cast is a list of ids`);
  if (previs && !isMedia(previs)) throw new Error(`${id}: previs is a file in media/previs`);
  if (options && !(list(o => obj(o) && isId(o.id) && str(80)(o.name) && (o.previs === undefined || isMedia(o.previs)), 20)(options) && options.some(o => o.id === option))) throw new Error(`${id}: options need id, name and camera, and "option" names the one in use`);
  return {
    id, kind, t0, t1, desc: words(desc), ...(notes ? { notes } : {}), camera: camera ? checkCamera(camera) : { fov: 40, pos: { keys: [{ t: t0, v: [0, 1.5, 5] }] }, look: { keys: [{ t: t0, v: [0, 1.2, 0] }] } },
    ...(continues ? { continues: true } : {}), ...(cast ? { cast } : {}), ...(previs ? { previs } : {}), ...(options ? { options: options.map(o => ({ ...o, camera: checkCamera(o.camera) })), option } : {}),
    ...(lines?.length ? { lines: checkLines(lines, id) } : {}),
  };
}

// ---------- Owner, value, apply ----------

/** Changes that concern every scene, not just the open one. */
export const filmWide = (c: Change): boolean => reachesScenes(c) || ['model.version', 'model.use', 'settle', 'asset.mark', 'share.own'].includes(c.op);
/** Those of them that can make a difference in a scene. A new version of a model changes nothing until somebody puts it into the scene. */
export const reachesScenes = (c: Change): boolean => ['setting', 'look', 'asset', 'forget', 'picture.version', 'picture.use', 'restore', 'share.take'].includes(c.op) || (c.op === 'settle' && !!c.setting);
/** Changes that move other things along. They are taken back by restoring the scene. */
export const structural = (c: Change): boolean => ['shot.add', 'shot.remove', 'scene', 'use', 'set.share', 'version'].includes(c.op) || (c.op === 'shot.time' && !!c.ripple);

/** The shots a change is about, as "scene/shot", or the scene, or undefined for the whole film. */
export function shotsOf(data: Pick<ProjectData, 'scene'>, c: Change): string[] | undefined {
  if (filmWide(c)) return undefined;
  return [c.op !== 'shot.add' && 'shot' in c ? `${data.scene.id}/${c.shot}` : data.scene.id];
}

/** For a change that is only for one clip: the scene as this clip sees it, with nothing else in it. */
const clipOf = (c: Change): string | undefined => ('clip' in c && c.op !== 'set.share' ? c.clip : undefined);
const inside = (data: ProjectData, clip: string): ProjectData => { const { world: _w, ...g } = segment(data.scene, clip), scene = inClip(data.scene, clip); return { ...data, scene: { ...scene, shots: scene.shots.filter(s => g.shots.includes(s.id)), segments: [g] } }; };
const outside = <T extends Change>(c: T): T => { const { clip: _c, ...rest } = c as T & { clip?: string }; return rest as T; };
/**
 * A change for the whole scene also reaches the clips that have a world of their own, wherever that has the same there as the scene had.
 * What is different in a clip stays different.
 */
function everywhereToo(data: ProjectData, next: ProjectData, c: Change, stamp: Stamp): ProjectData {
  if (!['add', 'remove', 'entity', 'environment', 'pose', 'use'].includes(c.op) || !next.scene.segments.some(g => g.world)) return next;
  let out = next.scene;
  for (const g of next.scene.segments) {
    if (!g.world || notReached(data, c, g.id)) continue;
    const there = c.op === 'environment' ? outsideOf(data.scene, inClip(data.scene, g.id), c) : c;
    out = putWorld(out, g.id, worldOf(applyChange(inside(next, g.id), there, true, stamp).scene));
  }
  // A clip that is the same as the rest now shares again.
  for (const g of out.segments) if (g.world) out = putWorld(out, g.id, g.world);
  return { ...next, scene: out };
}
/** Only the parts of the surroundings that were the same. */
const outsideOf = (shared: Scene, own: Scene, c: Extract<Change, { op: 'environment' }>): Change => ({ op: 'environment', ...(c.environment && canonical(shared.environment) === canonical(own.environment) ? { environment: c.environment } : {}), ...(c.place !== undefined && shared.place === own.place ? { place: c.place } : {}) });
/** Does a clip have something else there, so that a change for the whole scene does not reach it? */
function notReached(data: ProjectData, c: Change, clip: string): boolean {
  const own = inClip(data.scene, clip), same = (a: unknown, b: unknown) => canonical(a ?? null) === canonical(b ?? null), at = (s: Scene, id: string) => find(s, id)?.entity as Record<string, unknown> | undefined;
  switch (c.op) {
    case 'add': return !!find(own, c.item.id);
    case 'remove': return !same(at(data.scene, c.id), at(own, c.id));
    case 'entity': { const a = at(data.scene, c.id), b = at(own, c.id); return !b || !Object.keys(c.set).every(k => same(a?.[k], b[k])); }
    case 'environment': return (!!c.environment && !same(data.scene.environment, own.environment)) && (c.place === undefined || data.scene.place !== own.place);
    case 'pose': return !same(data.scene.poses?.[c.name], own.poses?.[c.name]);
    case 'use': { const as = c.as ?? (data.library.find(a => a.id === c.asset)?.kind === 'place' ? undefined : c.asset), use = (s: Scene) => s.uses?.find(u => u.as === as); return !same(use(data.scene), use(own)); }
    default: return false;
  }
}
/** The clips that keep something of their own when this change is made for the whole scene. */
export const keepTheirOwn = (data: ProjectData, c: Change): string[] => (clipOf(c) !== undefined ? [] : data.scene.segments.filter(g => g.world && notReached(data, c, g.id)).map(g => g.id));
/** Gives a clip a world. The same as the rest of the scene has = none of its own. */
function putWorld(scene: Scene, clip: string, world: World): Scene {
  if (scene.segments.length === 1) return withWorld(scene, world);
  const shared = canonical(worldOf(scene)) === canonical(world);
  return { ...scene, segments: scene.segments.map(g => { if (g.id !== clip) return g; const { world: _w, ...rest } = g; return shared ? rest : { ...rest, world }; }) };
}

const without = (o: object, keys: string[]) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
/** The layers a whole new version of a scene touches. */
export function touched(old: SceneContent, now: SceneContent): Layer[] {
  // An empty scene has nobody's work in it. Whoever does the blocking may set it up.
  if (!old.shots.length && !old.characters.length && !old.set.length && !old.props.length && !old.lights.length) return ['blocking'];
  const out = new Set<Layer>(), differ = (f: (c: SceneContent) => unknown) => canonical(f(old) ?? null) !== canonical(f(now) ?? null), style = (c: Character) => STYLING.map(k => c[k as keyof Character] ?? null);
  // A clip with a world of its own counts with that one.
  const own = [...old.segments, ...now.segments].filter(g => g.world).map(g => g.id), worlds = (x: SceneContent): World[] => [x, ...own.map(id => x.segments.find(g => g.id === id)?.world ?? x)];
  if (differ(x => [worlds(x).map(w => [w.characters.map(c => without(c, STYLING)), w.poses]), x.shots.map(s => [s.id, s.desc, s.cast])])) out.add('blocking');
  if (differ(x => worlds(x).map(w => w.characters.map(style)))) out.add('styling');
  if (differ(x => worlds(x).map(w => [w.set, w.props, w.environment, w.place, w.uses]))) out.add('art');
  if (differ(x => worlds(x).map(w => w.lights))) out.add('lighting');
  if (differ(x => [x.aspect, x.shots.map(s => [s.camera, s.previs, s.option])])) out.add('camera');
  if (differ(x => [x.shots.map(s => [s.t0, s.t1, s.continues]), x.segments.map(g => without(g, ['notes', 'world']))])) out.add('edit');
  if (differ(x => x.shots.map(s => s.lines ?? null))) out.add('sound');
  for (const l of LAYERS) if (differ(x => [x.shots.map(s => s.notes?.[l]), x.segments.map(g => g.notes?.[l])])) out.add(l);
  return [...out];
}

/** Every layer a change belongs to. Only a whole new scene can have more than one. */
/** The files these need are on the server, so a page asks there what they would do. */
export const onServer = (c: Change) => c?.op === 'use' || c?.op === 'model.version' || c?.op === 'share.take';
export function layersOf(data: ProjectData, c: Change): Layer[] {
  const one = (keys: string[], groups: [Layer, string[]][]): Layer[] => {
    if (!keys.length) throw new Error('nothing to change');
    const unknown = keys.find(k => !groups.some(([, own]) => own.includes(k))), hit = groups.filter(([, own]) => keys.some(k => own.includes(k))).map(([l]) => l);
    if (unknown) throw new Error(`"${unknown}" cannot be changed`);
    if (hit.length > 1) throw new Error(`${hit.join(' and ')} are two layers: send two changes`);
    return hit;
  };
  const clip = c && clipOf(c), ofSetting = (id?: string) => { const s = data.settings.find(x => x.id === id); if (!s) throw new Error(`there is no setting "${id}"`); return [s.layer]; }, ofAsset = (id?: string): Layer[] => { const a = data.library.find(x => x.id === id); if (!a) throw new Error(`the library has no "${id}"`); return [a.kind === 'character' ? 'styling' : 'art']; };
  if (clip !== undefined && c.op !== 'use') return layersOf(inside(data, clip), outside(c));
  switch (c?.op) {
    case 'picture.version': case 'picture.use': return ofSetting(c.setting);
    case 'model.version': case 'model.use': case 'asset.mark': return ofAsset(c.asset);
    case 'share.take': case 'share.own': { sharing(c); const people = (list: { kind: Asset['kind'] }[]): Layer[] => list.map(a => (a.kind === 'character' ? 'styling' : 'art')); return [...new Set(c.op === 'share.own' ? c.assets.flatMap(ofAsset) : people(c.content?.assets ?? []))]; }
    case 'settle': return c.setting ? ofSetting(c.setting) : ofAsset(c.asset);
    case 'restore': return c.what === 'setting' ? [((c.value ?? data.settings.find(s => s.id === c.id)) as Setting)?.layer ?? 'art'] : [((c.value ?? data.library.find(a => a.id === c.id)) as Asset)?.kind === 'character' ? 'styling' : 'art'];
    case 'shot.camera': case 'shot.option': return ['camera'];
    case 'shot.time': case 'segments': return ['edit'];
    case 'shot.add': case 'shot.remove': case 'duration': case 'pose': case 'breakdown': return ['blocking'];
    case 'shot.set': return one(Object.keys(c.set ?? {}), [['blocking', ['desc', 'cast']], ['edit', ['continues']], ['camera', ['previs']], ['sound', ['lines']]]);
    case 'segment.set': return one(Object.keys(c.set ?? {}), [['edit', ['name']], ['camera', ['previs']]]);
    case 'shot.notes': case 'segment.notes': if (!LAYERS.includes(c.layer)) throw new Error(`no layer "${c.layer}"`); return [c.layer];
    case 'look': return ['look'];
    case 'environment': return ['art'];
    case 'copy': return [...new Set(copied(data.scene, c.marks).map(x => (x.kind === 'characters' ? 'styling' as const : x.layer)))];
    case 'asset': return [c.asset?.kind === 'character' ? 'styling' : 'art'];
    case 'forget': {
      const a = c.what === 'asset' ? data.library.find(x => x.id === c.id) : undefined, s = c.what === 'setting' ? data.settings.find(x => x.id === c.id) : undefined;
      if (!a && !s) throw new Error(`there is no ${c.what} "${c.id}"`);
      return [s ? s.layer : a!.kind === 'character' ? 'styling' : 'art'];
    }
    case 'setting': {
      const old = data.settings.find(s => s.id === c.setting?.id);
      if (old && old.layer !== c.setting.layer) throw new Error('a setting cannot move to another layer');
      if (!['art', 'styling', 'look', 'sound'].includes(c.setting?.layer)) throw new Error('settings belong to art, styling, sound or look');
      return [c.setting.layer];
    }
    case 'add': { const own = c.item?.layer as Layer | undefined; return [own && LAYERS.includes(own) ? own : c.kind === 'characters' ? 'blocking' : c.kind === 'lights' ? 'lighting' : 'art']; }
    case 'remove': return [findEntity(data.scene, c.id).entity.layer];
    case 'entity': {
      const { kind, entity } = findEntity(data.scene, c.id), keys = Object.keys(c.set ?? {});
      if (!keys.length) throw new Error('nothing to change');
      if (kind !== 'characters') return [entity.layer];
      const look = keys.filter(k => STYLING.includes(k));
      if (look.length && look.length < keys.length) throw new Error('blocking and styling are two layers: send two changes');
      return [look.length ? 'styling' : entity.layer];
    }
    case 'scene': { const now = touched(contentOf(data.scene), contentOf(applyChange(data, c).scene)); return now.length ? now : ['blocking']; }
    case 'use': case 'set.share': { const now = touched(contentOf(data.scene), contentOf(applyChange(data, c).scene)); return now.length ? now : ['art']; }
    default: throw new Error(`there is no change called "${(c as { op?: string } | undefined)?.op}"`);
  }
}
export const layerOf = (data: ProjectData, c: Change): Layer => layersOf(data, c)[0];

const segment = (scene: Scene, id: string): Segment => { const g = scene.segments.find(x => x.id === id); if (!g) throw new Error(`no segment "${id}"`); return g; };
const pickSet = <T extends object, K extends keyof T>(o: T, keys: K[]): Pick<T, K> => Object.fromEntries(keys.filter(k => o[k] !== undefined).map(k => [k, o[k]])) as Pick<T, K>;
const pick = (o: object, keys: string[]) => Object.fromEntries(keys.map(k => [k, (o as Record<string, unknown>)[k] ?? null]));

function sharing(c: Extract<Change, { op: 'share.take' | 'share.own' }>) {
  if (!list(isId)(c.assets) || !c.assets.length) throw new Error('say which people, places and things: "assets": ["mei", "tea-house"]');
  if (c.op === 'share.take' && typeof c.from !== 'string') throw new Error('say from which project: "from": "tea-house"');
}
const shared = (data: ProjectData, c: Extract<Change, { op: 'share.take' | 'share.own' }>, stamp: Stamp) => (c.op === 'share.take' ? taken(data, c, stamp) : madeOwn(data, c.assets));

/** The value a change replaces, in the same shape. */
export function valueBefore(data: ProjectData, c: Change): unknown {
  const { scene } = data, clip = clipOf(c);
  if (clip !== undefined && c.op !== 'use') return valueBefore(inside(data, clip), outside(c));
  switch (c.op) {
    case 'picture.version': case 'picture.use': return data.settings.find(s => s.id === c.setting) ?? null;
    case 'model.version': case 'model.use': case 'asset.mark': return data.library.find(a => a.id === c.asset) ?? null;
    case 'share.take': case 'share.own': { const { assets, settings } = c.op === 'share.take' ? c.content ?? { assets: [], settings: [] } : madeOwn(data, c.assets), of = <T extends { id: string }>(ids: { id: string }[], list: T[]) => Object.fromEntries(ids.map(x => [x.id, list.find(o => o.id === x.id) ?? null])); return { assets: of(assets, data.library), settings: of(settings, data.settings) }; }
    case 'settle': return (c.setting ? data.settings.find(s => s.id === c.setting) : data.library.find(a => a.id === c.asset)) ?? null;
    case 'restore': return c.what === 'several' ? { assets: Object.fromEntries(Object.keys(c.value.assets).map(id => [id, data.library.find(x => x.id === id) ?? null])), settings: Object.fromEntries(Object.keys(c.value.settings).map(id => [id, data.settings.find(x => x.id === id) ?? null])) } : (c.what === 'asset' ? data.library : data.settings).find(x => x.id === c.id) ?? null;
    case 'shot.camera': return sceneShot(scene, c.shot).camera;
    case 'shot.notes': return sceneShot(scene, c.shot).notes?.[c.layer] ?? '';
    case 'shot.time': { const s = sceneShot(scene, c.shot); return { t0: s.t0, t1: s.t1 }; }
    case 'shot.option': return sceneShot(scene, c.shot).option ?? null;
    case 'shot.set': return pick(sceneShot(scene, c.shot), Object.keys(c.set));
    case 'segment.notes': return segment(scene, c.segment).notes?.[c.layer] ?? '';
    case 'segment.set': return pick(segment(scene, c.segment), Object.keys(c.set));
    case 'segments': return scene.segments;
    case 'look': return data.project.look;
    case 'setting': return data.settings.find(s => s.id === c.setting.id) ?? null;
    case 'asset': return data.library.find(a => a.id === c.asset.id) ?? null;
    case 'forget': return (c.what === 'asset' ? data.library : data.settings).find(x => x.id === c.id) ?? null;
    case 'entity': return pick(findEntity(scene, c.id).entity, Object.keys(c.set));
    case 'copy': return Object.fromEntries(copied(scene, c.marks).map(x => [x.id, x.copy ?? null]));
    case 'add': return find(scene, c.item.id)?.entity ?? null;
    case 'remove': { const e = find(scene, c.id); return e ? { kind: e.kind, item: e.entity, at: e.at } : null; }
    case 'pose': return scene.poses?.[c.name] ?? null;
    case 'environment': return { environment: scene.environment, place: scene.place ?? null };
    case 'duration': return scene.duration;
    case 'breakdown': return pick(scene.breakdown ?? {}, Object.keys(c.set ?? {}));
    case 'shot.add': case 'shot.remove': case 'scene': case 'use': case 'set.share': return { shots: scene.shots.map(s => s.id) };
  }
}

/** The change that would put `before` back, or null when only the whole scene can be put back. */
export function undoOf(c: Change, before: unknown): Change | null {
  if (structural(c)) return null;
  const clip = clipOf(c), here = clip === undefined ? {} : { clip }, back = (what: 'setting' | 'asset', id: string): Change => ({ op: 'restore', what, id, value: before as Setting | Asset | null });
  switch (c.op) {
    case 'picture.version': case 'picture.use': return back('setting', c.setting);
    case 'model.version': case 'model.use': case 'asset.mark': return back('asset', c.asset);
    case 'settle': return c.setting ? back('setting', c.setting) : back('asset', c.asset!);
    case 'share.take': case 'share.own': return { op: 'restore', what: 'several', id: c.op === 'share.take' ? c.from : c.assets[0], value: before as Extract<Change, { what: 'several' }>['value'] };
    case 'shot.camera': return { ...c, camera: before as Shot['camera'] };
    case 'shot.notes': case 'segment.notes': return { ...c, text: before as string };
    case 'shot.time': return { ...c, ...(before as { t0: number; t1: number }) };
    case 'shot.option': return before ? { ...c, option: before as string } : null;
    case 'shot.set': case 'segment.set': case 'entity': case 'breakdown': return { ...c, set: before } as Change;
    case 'segments': return { ...c, segments: before as Segment[] };
    case 'copy': return { ...c, marks: before as typeof c.marks };
    case 'look': return before ? { ...c, look: before as string } : null;
    case 'setting': return back('setting', c.setting.id);
    case 'asset': return back('asset', c.asset.id);
    case 'forget': return back(c.what, c.id);
    case 'add': return before ? null : { op: 'remove', id: c.item.id, ...here };
    case 'remove': return { op: 'add', ...here, ...(before as { kind: Kind; item: Entity; at: number }) } as unknown as Change;
    case 'pose': return { ...c, pose: before as PoseDef | null };
    case 'environment': return { op: 'environment', ...here, ...(before as { environment: Scene['environment']; place: string | null }) };
    case 'duration': return { ...c, duration: before as number };
    default: return null;
  }
}

/** Sets fields; null clears one. */
const merge = <T extends object>(o: T, set: Record<string, unknown>): T => Object.fromEntries(Object.entries({ ...o, ...set }).filter(([, v]) => v !== null && v !== undefined)) as T;

/** People in the scene follow the library until the scene gives them a value of its own. */
function follow(c: Character, old: Figure = {}, now: Figure = {}): Character {
  const set: Record<string, unknown> = {};
  for (const k of STYLING as (keyof Figure)[]) if (now[k] !== undefined && canonical(c[k] ?? null) === canonical(old[k] ?? null)) set[k] = now[k];
  return { ...c, ...set };
}

const isCamera = want('a list of places to look from, like {"name": "Towards the throne", "pos": [x, y, z], "look": [x, y, z], "fov": 40}. Use the names of the views of the design pictures, so the two can be compared', v => list(x => obj(x) && str(60)(x.name) && nums(3)(x.pos) && nums(3)(x.look) && num(x.fov) && x.fov >= 2 && x.fov <= 140, 24)(v));
/** What every version tells about itself. */
function aboutVersion(v: { why: string; madeFrom?: string; refs?: string[]; cost?: number; task?: string }) {
  if (!obj(v) || !str(500)(v.why)) throw new Error('say why there is a new version, in one sentence: "why"');
  if (v.madeFrom !== undefined && !str(500)(v.madeFrom)) throw new Error('madeFrom says in a few words what it was made from');
  if (v.refs !== undefined && !(list(isMedia, 50)(v.refs))) throw new Error('refs are the pictures it was made from, files in media/refs');
  if (v.cost !== undefined && !(num(v.cost) && v.cost >= 0)) throw new Error('cost is a number, 0 or more');
  if (v.task !== undefined && !str(200)(v.task)) throw new Error('task is the number of the job at the service');
  return { why: v.why.trim(), ...(v.madeFrom ? { madeFrom: v.madeFrom.trim() } : {}), ...(v.refs?.length ? { refs: v.refs } : {}), ...(v.cost === undefined ? {} : { cost: v.cost }), ...(v.task ? { task: v.task.trim() } : {}) };
}
const theSetting = (data: ProjectData, id?: string): Setting => { const s = data.settings.find(x => x.id === id); if (!s) throw new Error(`there is no setting "${id}"`); return s; };
const theAsset = (data: ProjectData, id?: string): Asset => { const a = data.library.find(x => x.id === id); if (!a) throw new Error(`the library has no "${id}"`); return a; };
const withModel = (a: Asset, m: Model): Asset => ({ ...a, models: a.models?.some(x => x.id === m.id) ? a.models.map(x => (x.id === m.id ? m : x)) : [...(a.models ?? []), m] });

/** What a model is made of, checked piece by piece like a scene. `base` = the scene or version it starts from. */
export function modelFrom(data: ProjectData, base: Partial<ModelContent>, changes: Change[] = [], only?: string[]): ModelContent {
  const pieces = (x: Partial<ModelContent>) => ({ ...(x.environment ? { environment: x.environment } : {}), set: x.set ?? [], props: x.props ?? [], lights: x.lights ?? [] });
  let d = applyChange({ ...data, scene: blankScene('model') }, { op: 'scene', content: pieces(base) }, true);
  for (const [i, c] of changes.entries()) {
    if (!['add', 'remove', 'entity', 'environment'].includes(c?.op) || (c.op === 'add' && c.kind === 'characters')) throw new Error(`change ${i + 1}: a model has only set, props, lights and environment. Use add, remove, entity and environment`);
    try { d = applyChange(d, outside(c), true); } catch (e) { throw new Error(`change ${i + 1}: ${(e as Error).message}`); }
  }
  let out = contentFrom(d.scene);
  if (only) {
    const has = [...out.set, ...out.props, ...out.lights].map(x => x.id), none = only.find(x => !has.includes(x));
    if (none) throw new Error(`"${none}" is not there. It has: ${has.slice(0, 60).join(', ')}`);
    const keep = <T extends { id: string }>(l: T[]) => l.filter(x => only.includes(x.id));
    out = { set: keep(out.set), props: keep(out.props), lights: keep(out.lights) };
    // A single thing stands on the origin, so it can be put anywhere.
    const at = middleOf(out);
    if (at) { const move = <T extends object>(x: T): T => ({ ...x, ...('pos' in x ? { pos: (x.pos as Vec3).map((v, i) => round3(v - at[i])) } : {}), ...('target' in x ? { target: (x.target as Vec3).map((v, i) => round3(v - at[i])) } : {}) }); out = { set: out.set.map(move), props: out.props.map(move), lights: out.lights.map(move) }; }
  }
  if (!out.set.length && !out.props.length) throw new Error('there is nothing in this model yet');
  return out;
}

/** Which models stand in a scene that is sent as a whole. */
function checkUses(data: ProjectData, uses: unknown): { uses?: Use[] } {
  if (uses === undefined || (Array.isArray(uses) && !uses.length)) return {};
  if (!list(u => obj(u) && isId(u.asset) && isId(u.model) && num(u.version) && (u.as === undefined || isId(u.as)) && (u.pos === undefined || nums(3)(u.pos)) && (u.rot === undefined || num(u.rot)))(uses)) throw new Error('uses is the list get_scene gives: leave it as it is, and put models in with the change "use"');
  return { uses: (uses as Use[]).filter(u => data.library.some(a => a.id === u.asset)) };
}
/** Puts a model into a scene, exchanges its version, or takes a thing out. */
function useModel(data: ProjectData, c: Extract<Change, { op: 'use' }>): Scene {
  const { scene } = data, asset = theAsset(data, c.asset);
  if (asset.kind === 'character') throw new Error(`"${asset.name}" is a person. People come into a scene with "add"`);
  const place = asset.kind === 'place', as = place ? undefined : c.as ?? asset.id, uses = scene.uses ?? [], old = uses.find(u => u.as === as), rest = uses.filter(u => u !== old);
  if (as !== undefined && !isId(as)) throw new Error('"as" is a short name for the thing in this scene');
  if (old && !c.was) throw new Error('the version that stands there now is missing');
  const keep = (list: Use[]) => (list.length ? list : undefined);
  if (c.remove) {
    if (!old) throw new Error(`${as ? `"${as}"` : 'A model of this place'} is not in the scene. It has: ${uses.map(u => u.as ?? u.asset).join(', ') || 'none from the library'}`);
    if (old.moves) return { ...scene, characters: scene.characters.filter(x => x.id !== as), uses: keep(rest) };
    const gone = standing(c.was!, old), ids = new Set([...gone.set, ...gone.props, ...gone.lights].map(x => x.id)), stay = <T extends { id: string }>(l: T[]) => l.filter(x => !ids.has(x.id));
    return { ...scene, set: stay(scene.set), props: stay(scene.props), lights: stay(scene.lights), uses: keep(rest) };
  }
  const model = c.model ?? (old?.asset === c.asset ? old.model : MAIN), v = modelVersion(asset, model, c.version);
  if (!c.content) throw new Error('the content of the model is missing');
  if (c.pos !== undefined && !nums(3)(c.pos)) throw new Error('pos is where it stands: [x, y, z]');
  if (c.rot !== undefined && !num(c.rot)) throw new Error('rot is how far it is turned around itself, in radians');
  if (place && (c.pos || c.rot || c.moves || c.as)) throw new Error('a place stands where it was built. as, pos, rot and moves are for things');
  if (!place && c.replace) throw new Error('replace is for places: a thing only adds to the scene');
  if (old && !place && old.asset !== c.asset) throw new Error(`"${as}" is ${old.asset} here. Choose another name with "as"`);
  const use: Use = { asset: asset.id, model, version: v.n, ...(as ? { as, pos: c.pos ?? old?.pos ?? [0, 0, 0], ...((c.rot ?? old?.rot) ? { rot: c.rot ?? old?.rot } : {}) } : {}), ...(!place && (c.moves ?? old?.moves) ? { moves: true } : {}) };
  if (old && !place && !!old.moves !== !!use.moves) throw new Error('take it out first ("remove": true), then put it in the other way');
  if (use.moves) {
    const body = bodyOf(c.content);
    if (!old) { if (find(scene, as!)) throw new Error(`"${as}" is already in the scene. Choose another name with "as"`); return { ...scene, characters: [...scene.characters, asCharacter(asset, as!, c.content, use)], uses: [...rest, use] }; }
    const was = canonical(bodyOf(c.was!));
    return { ...scene, characters: scene.characters.map(x => (x.id === as && canonical(x.body ?? null) === was ? { ...x, body } : x)), uses: [...rest, use] };
  }
  const base: Scene = place && c.replace ? { ...scene, set: [], props: [], lights: scene.lights.filter(l => l.type === 'beam') } : scene, before = old && !c.replace ? standing(c.was!, old) : null, now = standing(c.content, use);
  if (!old && as && [...now.set, ...now.props, ...now.lights].some(x => find(scene, x.id))) throw new Error(`something here is called "${as}-…" already. Choose another name with "as"`);
  const next = exchange(base, before, c.replace ? { ...now, environment: now.environment ?? scene.environment } : now).scene;
  return { ...next, ...(place ? { place: asset.id } : {}), ...(c.replace && now.environment ? { environment: now.environment } : {}), uses: [...rest, use] };
}
/** What a scene changed for itself on a model that stands in it. `was` = the version it uses. */
export function ownChanges(scene: Scene, use: Use, was: ModelContent): string[] { return use.moves ? [] : exchange(scene, standing(was, use), standing(was, use)).kept; }

/** Checks and applies a change without looking at who asks. Throws when it makes no sense. */
/** `building` = part of a whole scene: people and things may point at others that come later. The scene is checked when it is complete. */
/** `stamp` = who does it and when, for what keeps its own history. */
export function applyChange(data: ProjectData, c: Change, building = false, stamp: Stamp = NOBODY): ProjectData {
  const { scene } = data, clip = c && clipOf(c);
  const withScene = (patch: Partial<Scene>): ProjectData => ({ ...data, scene: { ...scene, ...patch } });
  const withShot = (id: string, f: (s: Shot) => Shot): ProjectData => { sceneShot(scene, id); return withScene({ shots: scene.shots.map(s => (s.id === id ? f(s) : s)) }); };
  /** Whoever stands in a scene follows the library, in every clip. */
  const withAsset = (now: Asset | null, old: Asset | undefined): ProjectData => {
    const id = (now ?? old)!.id, library = !now ? data.library.filter(a => a !== old) : old ? data.library.map(a => (a === old ? now : a)) : [...data.library, now];
    const move = (list: Character[]) => (now?.kind === 'character' ? list.map(x => (x.id === id ? { ...follow(x, old?.figure, now.figure), ...(old && x.name === old.name ? { name: now.name } : {}) } : x)) : list), same = (list: Character[]) => { const next = move(list); return canonical(next) === canonical(list) ? list : next; };
    const characters = same(scene.characters), segments = scene.segments.some(g => g.world) ? scene.segments.map(g => { const own = g.world && same(g.world.characters); return own && own !== g.world!.characters ? { ...g, world: { ...g.world!, characters: own } } : g; }) : scene.segments;
    return { ...data, library, ...(characters === scene.characters && segments.every((g, i) => g === scene.segments[i]) ? {} : { scene: { ...scene, characters, segments } }) };
  };
  const withSetting = (now: Setting): ProjectData => ({ ...data, settings: data.settings.some(s => s.id === now.id) ? data.settings.map(s => (s.id === now.id ? now : s)) : [...data.settings, now] });
  let next: ProjectData;
  if (clip !== undefined && c.op !== 'use') {
    const part = applyChange(inside(data, clip), outside(c), true, stamp);
    next = { ...data, scene: putWorld(scene, clip, worldOf(part.scene)) };
  } else switch (c?.op) {
    case 'use': {
      if (clip === undefined) { next = { ...data, scene: useModel(data, c) }; break; }
      next = { ...data, scene: putWorld(scene, clip, worldOf(useModel(inside(data, clip), c))) };
      break;
    }
    case 'set.share': {
      segment(scene, c.clip);
      const from = inClip(scene, c.clip), set = Object.fromEntries(SET.map(k => [k, from[k]])) as Partial<World>, clean = (w: World): World => Object.fromEntries(Object.entries({ ...w, ...set }).filter(([, v]) => v !== undefined)) as unknown as World;
      const shared = clean(worldOf(scene));
      let all: Scene = withWorld(scene, shared);
      for (const g of scene.segments) if (g.world) all = putWorld(all, g.id, clean(g.world));
      next = { ...data, scene: all };
      break;
    }
    case 'picture.version': {
      const s = theSetting(data, c.setting), v = c.version, about = aboutVersion(v), { images, views, prompt } = v, text = v.text === undefined ? s.text : v.text;
      if (!Array.isArray(images) || !images.length || !images.every(f => typeof f === 'string' && /^refs\/[\w.-]+$/.test(f))) throw new Error('a version of the pictures has at least one picture, from media/refs');
      if (text !== null && (typeof text !== 'string' || text.length > TEXT_LIMIT)) throw new Error('text is too long');
      if (views !== undefined && !(obj(views) && Object.entries(views).every(([f, x]) => images.includes(f) && typeof x === 'string' && x.length <= 60))) throw new Error('views says what each of these pictures shows, in at most 60 characters: {"refs/hall-1.jpg": "Towards the windows"}');
      if (prompt !== undefined && (typeof prompt !== 'string' || prompt.length > 30000)) throw new Error('the prompt is too long');
      const shows = Object.fromEntries(Object.entries(views ?? {}).filter(([, x]) => x.trim()));
      return withSetting(addPicture(s, { ...about, text: text?.trim() || null, images, ...(Object.keys(shows).length ? { views: shows } : {}), ...(prompt?.trim() ? { prompt: prompt.trim() } : {}) }, stamp, c.use).setting);
    }
    case 'picture.use': return withSetting(usePicture(theSetting(data, c.setting), c.version));
    case 'model.version': {
      const a = theAsset(data, c.asset), id = c.model ?? MAIN, old = modelOf(a, id), about = aboutVersion(c.version), cameras: ViewCamera[] = c.version.cameras ?? old?.versions.find(v => v.n === old.current)?.cameras ?? [];
      if (a.kind === 'character') throw new Error(`"${a.name}" is a person. How people stand in the previs is set with "figure" of the asset`);
      if (!isId(id) || (c.name !== undefined && !str(60)(c.name))) throw new Error('a model needs a short id, like "main" or "after-the-fight", and may have a name');
      if (!isCamera(cameras)) throw new Error(`cameras: ${isCamera.want}`);
      if (!c.content || !c.file) throw new Error('say what the model is made from: "from": {"scene": "s02"}, {"version": 1} or {"content": {"set": [...]}}, with "changes" if you like');
      const n = Math.max(0, ...(old?.versions.map(v => v.n) ?? [])) + 1, v: ModelVersion = { n, time: stamp.time, by: stamp.by, kind: stamp.kind, ...about, file: c.file, pieces: c.content.set.length + c.content.props.length, size: modelSize(c.content), cameras: cameras.map(({ name, pos, look, fov }) => ({ name: name.trim(), pos, look, fov })) };
      const now = old?.versions.find(x => x.n === old.current), take = c.use ?? !now?.settled;
      return withAsset(withModel(a, { id, ...(c.name ?? old?.name ? { name: (c.name ?? old!.name!).trim() } : {}), current: take || !old ? n : old.current, versions: [...(old?.versions ?? []), v] }), a);
    }
    case 'model.use': {
      const a = theAsset(data, c.asset), id = c.model ?? MAIN;
      return withAsset(withModel(a, { ...modelOf(a, id) ?? (modelVersion(a, id), modelOf(a, id)!), current: modelVersion(a, id, c.version).n }), a);
    }
    case 'settle': {
      const x = c.approval, words = typeof x?.words === 'string' ? x.words.trim() : '', source = typeof x?.source === 'string' ? x.source.trim() : '';
      if (words.length > 1000 || source.length > 200) throw new Error('the words or their source are too long');
      const settled: Approval | undefined = x ? { by: stamp.kind === 'agent' ? x.who?.trim() || '' : stamp.by, time: stamp.time, words, source: source || 'page', ...(stamp.kind === 'agent' ? { via: stamp.by } : {}) } : undefined;
      const mark = <T extends { n: number; settled?: Approval }>(list: T[], n: number): T[] => list.map(v => { if (v.n !== n) return v; const { settled: _s, ...rest } = v; return (settled ? { ...rest, settled } : rest) as T; });
      if (c.setting) {
        const s = theSetting(data, c.setting), n = c.version ?? pictureNow(s)?.n;
        if (n === undefined) throw new Error(`"${s.title}" has no pictures to settle yet`);
        return withSetting({ ...usePicture(s, n), versions: mark(picturesOf(s), n) });
      }
      const a = theAsset(data, c.asset), id = c.model ?? MAIN, v = modelVersion(a, id, c.version), m = modelOf(a, id)!;
      return withAsset(withModel(a, { ...m, current: v.n, versions: mark(m.versions, v.n) }), a);
    }
    case 'asset.mark': {
      const a = theAsset(data, c.asset), { first, parked, ...rest } = a, on = (v: boolean | undefined, was?: true) => (v === undefined ? was : v || undefined);
      if (c.first === undefined && c.parked === undefined) throw new Error('say "first": true to have it made before the others, or "parked": true to keep it for later');
      return withAsset({ ...rest, ...(on(c.first, first) ? { first: true as const } : {}), ...(on(c.parked, parked) ? { parked: true as const } : {}) }, a);
    }
    case 'share.take': case 'share.own': {
      sharing(c);
      const { assets, settings } = shared(data, c, stamp);
      return [...assets, ...settings].reduce((d, x) => applyChange(d, { op: 'restore', what: 'kind' in x ? 'asset' : 'setting', id: x.id, value: x }, true), data);
    }
    case 'restore': {
      if (c.what === 'several') return (['asset', 'setting'] as const).flatMap(what => Object.entries(c.value[`${what}s`]).map(([id, value]) => ({ op: 'restore' as const, what, id, value }))).reduce((d, x) => (x.value || (x.what === 'asset' ? d.library : d.settings).some(o => o.id === x.id) ? applyChange(d, x, true) : d), data);
      if (c.what === 'asset') return withAsset(c.value as Asset | null, data.library.find(a => a.id === c.id));
      if (c.value) return withSetting(c.value as Setting);
      return { ...data, settings: data.settings.filter(s => s.id !== c.id), ...(c.id === data.project.look ? { project: { ...data.project, look: '' } } : {}) };
    }
    case 'shot.camera': { const camera = checkCamera(c.camera); next = withShot(c.shot, s => ({ ...s, camera })); break; }
    case 'shot.notes': {
      const text = words(c.text);
      next = withShot(c.shot, s => { const notes = { ...s.notes, [c.layer]: text }; if (!text) delete notes[c.layer]; return { ...s, notes }; });
      break;
    }
    case 'shot.time': {
      const old = sceneShot(scene, c.shot);
      if (!num(c.t0) || !num(c.t1) || c.t0 < 0 || c.t1 - c.t0 < 0.1) throw new Error('a shot must last at least 0.1 s');
      let base = scene;
      if (c.ripple && c.t1 > old.t1) base = insertTime(scene, old.t1, c.t1 - old.t1);
      if (c.ripple && c.t1 < old.t1) base = cutTime(scene, c.t1, old.t1);
      next = { ...data, scene: { ...base, duration: Math.max(base.duration, c.t1), shots: base.shots.map(s => (s.id === c.shot ? { ...s, t0: c.t0, t1: c.t1 } : s)) } };
      break;
    }
    case 'shot.option':
      next = withShot(c.shot, s => {
        const o = s.options?.find(x => x.id === c.option);
        if (!o) throw new Error(`no option "${c.option}"`);
        return { ...s, option: o.id, previs: o.previs, camera: o.camera };
      });
      break;
    case 'shot.set': {
      const { desc, cast, previs, continues, lines } = c.set;
      if (desc !== undefined && !words(desc)) throw new Error('say what happens in the shot');
      const set = lines ? { ...c.set, lines: checkLines(lines) } : c.set;
      if (cast && !list(isId)(cast)) throw new Error('cast is a list of ids');
      if (previs && !isMedia(previs)) throw new Error('previs is a file in media/previs');
      next = withShot(c.shot, s => merge(s, { ...set, ...(continues === undefined ? {} : { continues: continues || null }) }));
      break;
    }
    case 'shot.add': {
      const shot = newShot(data, c.shot), video = shot.kind === 'video';
      const base = c.push && video && scene.shots.some(s => s.t1 > shot.t0 + 1e-6) ? insertTime(scene, shot.t0, shot.t1 - shot.t0) : scene;
      // Stills have no time, so a new one goes to the end and is made on its own.
      const shots = video ? [...base.shots, shot].sort((a, b) => a.t0 - b.t0) : [...base.shots, shot];
      next = { ...data, scene: { ...base, duration: Math.max(base.duration, shot.t1), shots, segments: fitSegments(base.segments, shots, !video) } };
      break;
    }
    case 'shot.remove': {
      const old = sceneShot(scene, c.shot), left = { ...scene, shots: scene.shots.filter(s => s !== old) }, base = c.close && old.kind === 'video' ? cutTime(left, old.t0, old.t1) : left;
      next = { ...data, scene: { ...base, segments: fitSegments(base.segments, base.shots) } };
      break;
    }
    case 'segments': {
      if (!Array.isArray(c.segments) || !c.segments.every(g => isId(g?.id) && list(isId)(g.shots) && g.shots.length > 0 && (g.name === undefined || str(80)(g.name)) && (g.previs === undefined || isMedia(g.previs)))) throw new Error('segments are [{id, shots:[ids], name?, previs?}]');
      // Directions belong to their layers, not to the division: they stay with the shots they were written for.
      const notes = (id: string, shots: string[]) => (scene.segments.find(x => x.id === id) ?? segmentOf(scene, shots[0]))?.notes;
      const own = (id: string, shots: string[]) => (scene.segments.find(x => x.id === id) ?? segmentOf(scene, shots[0]))?.world;
      next = withScene({ segments: c.segments.map(({ id, name, shots, previs }) => { const kept = notes(id, shots), world = own(id, shots); return { id, ...(name ? { name } : {}), shots, ...(kept ? { notes: kept } : {}), ...(previs ? { previs } : {}), ...(world ? { world } : {}) }; }) });
      break;
    }
    case 'segment.notes': {
      const g = segment(scene, c.segment), notes = merge(g.notes ?? {}, { [c.layer]: words(c.text) || null });
      next = withScene({ segments: scene.segments.map(x => (x === g ? merge(g, { notes: Object.keys(notes).length ? notes : null }) : x)) });
      break;
    }
    case 'segment.set': {
      const g = segment(scene, c.segment), { name, previs } = c.set;
      if (name && !str(80)(name)) throw new Error('the name is too long');
      if (previs && !isMedia(previs)) throw new Error('previs is a file in media/previs');
      next = withScene({ segments: scene.segments.map(x => (x === g ? merge(g, c.set) : x)) });
      break;
    }
    case 'look':
      if (!data.settings.some(s => s.layer === 'look' && s.id === c.look)) throw new Error(`no look "${c.look}"`);
      return { ...data, project: { ...data.project, look: c.look } };
    case 'setting': {
      const { id, layer, appliesTo = [], scenes, title, text = null, images = [], views, look } = c.setting;
      if (!/^[a-z0-9-]{1,40}$/.test(id)) throw new Error('a setting id uses small letters, digits and dashes');
      if (typeof title !== 'string' || !title.trim() || title.length > 80) throw new Error('a setting needs a short title');
      if (text !== null && (typeof text !== 'string' || text.length > TEXT_LIMIT)) throw new Error('text is too long');
      if (!Array.isArray(images) || !images.every(f => /^refs\/[\w.-]+$/.test(f))) throw new Error('images must be files in media/refs');
      if (!list(isId)(appliesTo) || (scenes && !list(isId)(scenes))) throw new Error('appliesTo and scenes are lists of ids');
      for (const s of scenes ?? []) if (!data.project.scenes.some(x => x.id === s)) throw new Error(`no scene "${s}"`);
      const old = data.settings.find(s => s.id === id);
      if (views !== undefined && !(obj(views) && Object.values(views).every(v => typeof v === 'string' && v.length <= 60))) throw new Error('views says what each picture shows, in at most 60 characters: {"refs/hall-1.jpg": "Towards the windows"}');
      const stray = Object.keys(views ?? {}).find(f => !images.includes(f));
      if (stray) throw new Error(`views names "${stray}", which is not in images. This setting has: ${images.join(', ') || 'no pictures'}`);
      // Whoever sends a setting without them has not looked at them. They stay.
      const shows = Object.fromEntries(Object.entries(views ?? old?.views ?? {}).filter(([f, v]) => images.includes(f) && v.trim()).map(([f, v]) => [f, v.trim()]));
      for (const e of appliesTo) if (!old?.appliesTo.includes(e) && !data.library.some(a => a.id === e) && !find(scene, e)) throw new Error(`"${e}" is neither in the library nor in this scene`);
      const clean: Setting = { id, layer, appliesTo, ...(scenes?.length ? { scenes } : {}), title: title.trim(), text: text?.trim() || null, images, ...(Object.keys(shows).length ? { views: shows } : {}), ...(look ? { look } : {}), ...(old?.linked ? { linked: old.linked } : {}) };
      const { settings } = withSetting(overwritten(old, clean, stamp));
      // The first look of a film is the one in use.
      return { ...data, settings, ...(layer === 'look' && !data.project.look ? { project: { ...data.project, look: id } } : {}) };
    }
    case 'asset': {
      const { id, kind, name, type, figure, voice } = c.asset, old = data.library.find(a => a.id === id);
      if (voice !== undefined && !(obj(voice) && typeof voice.voice === 'string' && voice.voice.length <= 120 && (voice.provider === undefined || isId(voice.provider)) && (voice.rate === undefined || (num(voice.rate) && voice.rate >= 0.5 && voice.rate <= 2)) && (voice.sample === undefined || (typeof voice.sample === 'string' && /^voice\/[\w.-]+\.(wav|mp3|m4a|ogg|flac)$/.test(voice.sample))))) throw new Error('voice is {"voice": a name from get_voices, "provider": "windows", "rate": 1}');
      if (!isId(id) || !['character', 'place', 'prop'].includes(kind) || !str(60)(name)) throw new Error('an asset needs an id, a kind (character, place or prop) and a name');
      // A dog that was written down as a thing may start to walk. A place stays a place.
      if (old && old.kind !== kind && (old.kind === 'place' || kind === 'place')) throw new Error(`"${id}" is already a ${old.kind}`);
      if (type !== undefined && (!str(30)(type) || kind === 'place')) throw new Error('type is what kind of thing it is, like "animal" or "vehicle", in at most 30 characters. A place has none');
      const wrong = figure && problem(figure, { must: {}, may: FIGURE });
      if (wrong) throw new Error(`figure: ${wrong}`);
      const clean: Asset = { id, kind, ...(type ? { type: type.trim() } : {}), name: name.trim(), ...(figure ? { figure } : {}), ...(voice ? { voice } : {}), ...(old ? pickSet(old, ['models', 'parked', 'first', 'linked']) : {}) };
      next = withAsset(clean, old);
      break;
    }
    case 'forget':
      if (c.what === 'asset') return { ...data, library: data.library.filter(a => a.id !== c.id) };
      if (c.id === data.project.look && data.settings.some(s => s.layer === 'look' && s.id !== c.id)) throw new Error('this look is in use: choose another one first');
      return { ...data, settings: data.settings.filter(s => s.id !== c.id), ...(c.id === data.project.look ? { project: { ...data.project, look: '' } } : {}) };
    case 'add': {
      if (!KINDS.includes(c.kind) || !obj(c.item)) throw new Error(`kind is one of ${KINDS.join(', ')}`);
      if (find(scene, c.item.id)) throw new Error(`"${c.item.id}" is already in the scene`);
      const known = c.kind === 'characters' ? data.library.find(a => a.id === c.item.id && a.kind === 'character') : undefined;
      const item = checkItem(c.kind, known ? { name: known.name, ...known.figure, ...c.item } : c.item, scene.poses, true), rows = [...scene[c.kind]] as Entity[];
      rows.splice(c.at ?? rows.length, 0, item);
      next = withScene({ [c.kind]: rows });
      break;
    }
    case 'remove': {
      const { kind } = findEntity(scene, c.id);
      next = withScene({ [kind]: (scene[kind] as Entity[]).filter(o => o.id !== c.id) });
      break;
    }
    case 'entity': {
      const { kind, entity } = findEntity(scene, c.id);
      for (const k of Object.keys(c.set)) if (['id', 'layer', 'shape', 'type'].includes(k)) throw new Error(`"${k}" cannot be changed`);
      const item = checkItem(kind, merge(entity, c.set) as unknown as Record<string, unknown>, scene.poses);
      next = withScene({ [kind]: (scene[kind] as Entity[]).map(o => (o === entity ? item : o)) });
      break;
    }
    case 'copy': {
      copied(scene, c.marks);
      const put = <T extends { id: string; copy?: Copy }>(list: T[]): T[] => (list.some(x => Object.hasOwn(c.marks, x.id)) ? list.map(x => { if (!Object.hasOwn(c.marks, x.id)) return x; const { copy: _c, ...rest } = x; return { ...rest, ...(c.marks[x.id] ? { copy: c.marks[x.id]! } : {}) } as T; }) : list), all = <W extends Pick<Scene, 'characters' | 'set' | 'props'>>(w: W): W => ({ ...w, characters: put(w.characters), set: put(w.set), props: put(w.props) });
      // The same thing in a clip with a set of its own is meant too.
      next = withScene({ ...all(pick3(scene)), segments: scene.segments.map(g => (g.world ? { ...g, world: all(g.world) } : g)) });
      break;
    }
    case 'pose': {
      if (!/^[A-Za-z][\w-]{0,30}$/.test(c.name)) throw new Error('a pose needs a short name');
      if (!c.pose && !Object.hasOwn(CLIPS, c.name) && scene.characters.some(x => x.actions?.some(a => a.clip === c.name))) throw new Error(`somebody still uses the pose "${c.name}"`);
      const poses = merge(scene.poses ?? {}, { [c.name]: c.pose && checkPose(c.pose) });
      next = withScene({ poses: Object.keys(poses).length ? poses : undefined });
      break;
    }
    case 'environment': {
      const e = c.environment;
      if (e && !(isColor(e.background) && obj(e.fog) && isColor(e.fog.color) && zero(e.fog.density) && e.fog.density <= 1 && size(e.exposure) && e.exposure <= 10)) throw new Error('an environment is {background:"#rrggbb", fog:{color, density}, exposure}, and may have sky:{top, horizon}');
      if (e?.sky && !(obj(e.sky) && isColor(e.sky.top) && (e.sky.horizon === undefined || isColor(e.sky.horizon)))) throw new Error('a sky is {top:"#rrggbb", horizon:"#rrggbb"}; without horizon it takes the colour of the fog');
      if (c.place && !data.library.some(a => a.id === c.place && a.kind === 'place')) throw new Error(`the library has no place "${c.place}"`);
      next = withScene({ ...(e ? { environment: { background: e.background, fog: { color: e.fog.color, density: e.fog.density }, exposure: e.exposure, ...(e.sky ? { sky: { top: e.sky.top, ...(e.sky.horizon ? { horizon: e.sky.horizon } : {}) } } : {}) } } : {}), ...(c.place === undefined ? {} : { place: c.place ?? undefined }) });
      break;
    }
    case 'duration': {
      const end = Math.max(0, ...scene.shots.map(s => s.t1));
      if (!num(c.duration) || c.duration < end - 1e-6 || c.duration > 3600) throw new Error(`the scene lasts at least until its last shot ends (${end} s), and at most an hour`);
      next = withScene({ duration: c.duration });
      break;
    }
    case 'breakdown': {
      const set = c.set ?? {}, strange = Object.keys(set).find(k => !['script', 'people', 'things', 'seconds', 'clips'].includes(k)), library = (ids: unknown, kinds: string[], what: string) => {
        if (ids === undefined || ids === null) return;
        if (!list(isId)(ids)) throw new Error(`${what} is a list of ids from the library`);
        for (const id of ids as string[]) if (!data.library.some(a => a.id === id && kinds.includes(a.kind))) throw new Error(`the library has no ${what === 'people' ? 'person' : 'thing'} "${id}". Add it first: {"op":"asset","asset":{"id":"${id}","kind":"${kinds[0]}","name":"..."}}`);
      };
      if (strange || !Object.keys(set).length) throw new Error(strange ? `a breakdown has no "${strange}". It can have script, people, things, seconds and clips. The place is set with "environment"` : 'nothing to change');
      if (set.script && !str(SCRIPT_LIMIT)(set.script)) throw new Error(`the script of one scene has at most ${SCRIPT_LIMIT} characters`);
      library(set.people, ['character'], 'people'); library(set.things, ['prop', 'character'], 'things');
      if (set.seconds && !(num(set.seconds) && set.seconds > 0)) throw new Error('seconds is your estimate, a number above 0');
      if (set.clips && !(Number.isInteger(set.clips) && set.clips > 0)) throw new Error('clips is your estimate, a whole number above 0');
      const breakdown = merge(scene.breakdown ?? {}, { ...set, ...(set.script === '' ? { script: null } : {}) });
      next = withScene({ breakdown: Object.keys(breakdown).length ? breakdown : undefined });
      break;
    }
    case 'scene': {
      const x = c.content;
      if (!obj(x)) throw new Error('the content of the scene is missing');
      for (const k of [...KINDS, 'shots'] as const) if (x[k] !== undefined && !list(obj, 2000)(x[k])) throw new Error(`"${k}" must be a list`);
      // Built up piece by piece, so everything passes the same checks as single changes.
      if (x.aspect && !(nums(2)(x.aspect) && x.aspect.every(size))) throw new Error('aspect is two numbers, like [16, 9]');
      const strange = Object.keys(x).find(k => ![...KINDS, 'shots', 'segments', 'poses', 'environment', 'place', 'aspect', 'duration', 'breakdown', 'uses'].includes(k as Kind));
      if (strange) throw new Error(`a scene has no "${strange}"`);
      let d: ProjectData = { ...data, scene: { ...blankScene(scene.id), rev: scene.rev, ...(x.aspect ? { aspect: x.aspect } : {}), ...(scene.breakdown ? { breakdown: scene.breakdown } : {}) } };
      const step = (change: Change) => { d = applyChange(d, change, true); };
      if (x.environment || x.place) step({ op: 'environment', environment: x.environment, place: x.place });
      for (const [name, pose] of Object.entries(x.poses ?? {})) step({ op: 'pose', name, pose });
      for (const kind of KINDS) for (const item of (x[kind] ?? []) as Entity[]) step({ op: 'add', kind, item: item as unknown as { id: string } & Record<string, unknown> });
      for (const shot of x.shots ?? []) step({ op: 'shot.add', shot });
      if (x.segments?.length) step({ op: 'segments', segments: x.segments });
      for (const g of x.segments ?? []) for (const [layer, text] of Object.entries(g.notes ?? {})) step({ op: 'segment.notes', segment: g.id, layer: layer as Layer, text });
      for (const g of x.segments ?? []) if (g.world) { const { uses, ...own } = g.world, w = applyChange({ ...data, scene: blankScene(scene.id) }, { op: 'scene', content: own }, true); d = { ...d, scene: { ...d.scene, segments: d.scene.segments.map(y => (y.id === g.id ? { ...y, world: { ...worldOf(w.scene), ...(checkUses(data, uses)) } } : y)) } }; }
      d = { ...d, scene: { ...d.scene, ...checkUses(data, x.uses) } };
      if (x.breakdown) step({ op: 'breakdown', set: x.breakdown });
      if (x.duration && x.duration > d.scene.duration) step({ op: 'duration', duration: x.duration });
      next = d;
      break;
    }
    default: throw new Error(`there is no change called "${(c as { op?: string } | undefined)?.op}"`);
  }
  if (clip === undefined) next = everywhereToo(data, next, c, stamp);
  const problems = building ? [] : checkScene(next.scene);
  if (problems.length) throw new Error(problems.join('; '));
  return next;
}

// ---------- Dragging in the 3D view ----------

export type Handle = { what: 'entity'; id: string } | { what: 'camera' | 'look'; shot: string };
const add = (a: number[], d: Vec3) => a.map((v, i) => round3(v + d[i])) as Vec3;
const round3 = (n: number) => Math.round(n * 1000) / 1000;
const shift = (keys: Key[], d: Vec3): Key[] => keys.map(k => ({ ...k, v: add(k.v, d) }));

/**
 * Turns "moved by d at time t" into a change.
 * A camera moves as a whole. A person who stands still in this shot moves for the shot, from its first frame on.
 * A person on the move gets a key at this moment, and the path bends through it.
 */
export function dragChange(data: ProjectData, h: Handle, d: Vec3, t: number): Change | null {
  if (h.what !== 'entity') {
    const shot = sceneShot(data.scene, h.shot), k = h.what === 'camera' ? 'pos' : 'look', aim = shot.camera[k];
    const moved: Aim = 'keys' in aim ? { keys: shift(aim.keys, d) } : { ...aim, offset: add(aim.offset ?? [0, 0, 0], d) };
    return { op: 'shot.camera', shot: h.shot, camera: { ...shot.camera, [k]: moved } };
  }
  // A clip with a set or people of its own: what differs there is moved only there.
  const at0 = shotAt(data.scene, t), own = inShot(data.scene, at0.id), clip = own === data.scene ? undefined : data.scene.segments.find(g => g.shots.includes(at0.id))?.id, there = clip && find(data.scene, h.id), here0 = clip && find(own, h.id);
  if (clip && here0 && (!there || canonical(there.entity) !== canonical(here0.entity))) { const c = dragChange({ ...data, scene: own }, h, d, t); return c && ({ ...c, clip } as Change); }
  const { kind, entity } = findEntity(data.scene, h.id);
  if (kind === 'characters') {
    const { id, path } = entity as Character, shot = shotAt(data.scene, t), here = sample(path, t);
    const put = (keys: Key[], key: Key) => [...keys.filter(k => Math.abs(k.t - key.t) >= 0.02), key].sort((a, b) => a.t - b.t);
    const still = [0, 0.25, 0.5, 0.75, 1].every(k => sample(path, lerp(shot.t0, shot.t1, k)).every((v, i) => Math.abs(v - here[i]) < 1e-3));
    if (still) return { op: 'entity', id, set: { path: put(path, { t: shot.t0, v: add(here, d), ...(shot.t0 > path[0].t ? { ease: 'step' as const } : {}) }) } };
    const at = round3(t), into = path.find(k => k.t >= at), linear = into?.ease === 'linear';
    // On an even run the shot's first frame can be pinned, so the shot before keeps its path.
    const pinned = linear && shot.t0 > path[0].t && shot.t0 < at && !path.some(k => k.t >= shot.t0 && k.t < at) ? put(path, { t: shot.t0, v: sample(path, shot.t0).map(round3), ease: 'linear' }) : path;
    return { op: 'entity', id, set: { path: put(pinned, { t: at, v: add(here, d), ...(into?.ease ? { ease: into.ease } : {}) }) } };
  }
  if (!('pos' in entity)) return null;
  const p = entity as Prop;
  if (kind === 'props' && p.fall && t >= p.fall.t0 + p.fall.dur / 2) return { op: 'entity', id: p.id, set: { fall: { ...p.fall, pos: add(p.fall.pos, d) } } };
  return { op: 'entity', id: entity.id, set: { pos: add(entity.pos as Vec3, d) } };
}
