// One edit to one layer: who owns it, what it replaces, and the data after it.
import type { Aim, Asset, Change, Character, Figure, Key, Layer, Light, Line, Part, PoseDef, ProjectData, Prop, Scene, SceneContent, Segment, SetPiece, Setting, Shot, Vec3 } from './types.ts';
import { LAYERS } from './types.ts';
import { checkScene, segmentOf, shotAt } from './evaluate.ts';
import { lerp, sample } from './track.ts';
import { canonical, sceneShot } from './fingerprint.ts';
import { WEAR } from './wear.ts';
import { CLIPS, JOINTS } from './poses.ts';
import { fitSegments } from './segments.ts';
import { cutTime, insertTime } from './time.ts';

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
const MATERIALS = ['brick', 'cobble', 'wood', 'planks', 'plaster', 'concrete', 'tiles', 'grass', 'metal', 'puddle'], FINISH = ['glow', 'metal', 'gloss', 'glass', 'wood', 'planks', 'plaster', 'concrete', 'tiles', 'grass', 'cloth'];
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
  sun: { must: { pos: nums(3), target: nums(3) }, may: { shadow: zero } },
  sky: { must: { ground: isColor } },
  beam: { must: { from: isId, to: isId, height: track(1), width: size, visible: nums(2) } },
};
const FIGURE: Record<string, Check> = {
  rig: want('mannequin, drone, object or none', v => ['mannequin', 'drone', 'object', 'none'].includes(v)), height: want('metres, between 0.2 and 5', v => num(v) && v > 0.2 && v < 5), body: parts,
  model: want('{"file": "models/car.glb", "size": [w, h, d]}', v => obj(v) && !problem(v, SHAPES.model)),
  colors: want('{"body": "#rrggbb", ...}', v => obj(v) && Object.values(v).every(isColor)), attach: want(`a list of what they wear: ${Object.keys(WEAR).join(', ')}`, list(a => typeof a === 'string' && Object.hasOwn(WEAR, a), 20)),
};
/** Fields of a character that belong to styling. The rest is blocking. */
const STYLING = ['height', 'colors', 'attach', 'body', 'model', 'rig'];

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
  return { must: { id: isId, layer: isLayer, shape: isId, pos: nums(3), material, ...own.must }, may: { ...own.may, rot: nums(3), repeat: nums(2), ...(kind === 'props' ? { fall } : {}) }, start: { layer: 'art', material: '#8d8f92' } };
}
function checkItem(kind: Kind, item: Record<string, unknown>, poses?: Scene['poses'], fill = false): Entity {
  const shape = shapeOf(kind, item, poses), full = fill ? { ...shape.start, ...item } : item, wrong = problem(full, shape);
  if (wrong) throw new Error(`${String(item.id)}: ${wrong}`);
  return full as unknown as Entity;
}

function checkCamera(c: Shot['camera']): Shot['camera'] {
  if (!num(c?.fov) || c.fov < 2 || c.fov > 140) throw new Error('field of view must be between 2 and 140 degrees');
  for (const a of [c.pos, c.look]) {
    const ok = !obj(a) ? false : 'keys' in a ? track(3)(a.keys) : 'follow' in a ? nums(3)(a.offset) : typeof a.lookAt === 'string' && (a.offset === undefined || nums(3)(a.offset));
    if (!ok) throw new Error('the camera needs "pos" and "look", each as {"keys": [{"t": 0, "v": [x, y, z]}]}, {"follow": id, "offset": [x, y, z]} or {"lookAt": "id" or "id.head"}');
  }
  return { fov: c.fov, pos: c.pos, look: c.look };
}
function checkPose(p: PoseDef): PoseDef {
  const key: Check = k => obj(k) && num(k.t) && obj(k.joints) && Object.entries(k.joints).every(([j, v]) => (JOINTS as readonly string[]).includes(j) && num(v) && Math.abs(v) <= 7);
  if (!obj(p) || !list(key, 200)(p.keys) || !p.keys.length || p.keys.some((k, i) => i > 0 && k.t <= p.keys[i - 1].t)) throw new Error(`a pose is {keys:[{t, joints}], loop?}, with keys in time order. Joints: ${JOINTS.join(', ')}`);
  return { keys: p.keys, ...(p.loop ? { loop: true } : {}) };
}
const TEXT_LIMIT = 4000;
const words = (s: unknown): string => { if (typeof s !== 'string' || s.length > TEXT_LIMIT) throw new Error('text is missing or too long'); return s.trim(); };

/** Lines of dialogue: who says what, and from when. */
export function checkLines(v: unknown, where = 'lines'): Line[] {
  if (!list(l => obj(l) && typeof l.who === 'string' && l.who.length <= 60 && typeof l.text === 'string' && !!l.text.trim() && l.text.length <= 1000 && (l.t === undefined || num(l.t)) && Object.keys(l).every(k => ['who', 'text', 't'].includes(k)), 200)(v))
    throw new Error(`${where}: a list like [{"who": "mei", "text": "Tea?", "t": 12.5}]; t (scene seconds) may be left out`);
  return (v as Line[]).map(l => ({ who: l.who.trim(), text: l.text.trim(), ...(l.t === undefined ? {} : { t: l.t }) }));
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
export const filmWide = (c: Change): boolean => ['setting', 'look', 'asset', 'forget'].includes(c.op);
/** Changes that move other things along. They are taken back by restoring the scene. */
export const structural = (c: Change): boolean => ['shot.add', 'shot.remove', 'scene'].includes(c.op) || (c.op === 'shot.time' && !!c.ripple);

/** The shots a change is about, as "scene/shot", or the scene, or undefined for the whole film. */
export function shotsOf(data: Pick<ProjectData, 'scene'>, c: Change): string[] | undefined {
  if (filmWide(c)) return undefined;
  return [c.op !== 'shot.add' && 'shot' in c ? `${data.scene.id}/${c.shot}` : data.scene.id];
}

const without = (o: object, keys: string[]) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
/** The layers a whole new version of a scene touches. */
function touched(old: SceneContent, now: SceneContent): Layer[] {
  // An empty scene has nobody's work in it. Whoever does the blocking may set it up.
  if (!old.shots.length && !old.characters.length && !old.set.length && !old.props.length && !old.lights.length) return ['blocking'];
  const out = new Set<Layer>(), differ = (f: (c: SceneContent) => unknown) => canonical(f(old) ?? null) !== canonical(f(now) ?? null), style = (c: Character) => STYLING.map(k => c[k as keyof Character] ?? null);
  if (differ(x => [x.characters.map(c => without(c, STYLING)), x.poses, x.shots.map(s => [s.id, s.desc, s.cast])])) out.add('blocking');
  if (differ(x => x.characters.map(style))) out.add('styling');
  if (differ(x => [x.set, x.props, x.environment, x.place])) out.add('art');
  if (differ(x => x.lights)) out.add('lighting');
  if (differ(x => [x.aspect, x.shots.map(s => [s.camera, s.previs, s.option])])) out.add('camera');
  if (differ(x => [x.shots.map(s => [s.t0, s.t1, s.continues]), x.segments.map(g => without(g, ['notes']))])) out.add('edit');
  if (differ(x => x.shots.map(s => s.lines ?? null))) out.add('sound');
  for (const l of LAYERS) if (differ(x => [x.shots.map(s => s.notes?.[l]), x.segments.map(g => g.notes?.[l])])) out.add(l);
  return [...out];
}

/** Every layer a change belongs to. Only a whole new scene can have more than one. */
export function layersOf(data: ProjectData, c: Change): Layer[] {
  const one = (keys: string[], groups: [Layer, string[]][]): Layer[] => {
    if (!keys.length) throw new Error('nothing to change');
    const unknown = keys.find(k => !groups.some(([, own]) => own.includes(k))), hit = groups.filter(([, own]) => keys.some(k => own.includes(k))).map(([l]) => l);
    if (unknown) throw new Error(`"${unknown}" cannot be changed`);
    if (hit.length > 1) throw new Error(`${hit.join(' and ')} are two layers: send two changes`);
    return hit;
  };
  switch (c?.op) {
    case 'shot.camera': case 'shot.option': return ['camera'];
    case 'shot.time': case 'segments': return ['edit'];
    case 'shot.add': case 'shot.remove': case 'duration': case 'pose': case 'breakdown': return ['blocking'];
    case 'shot.set': return one(Object.keys(c.set ?? {}), [['blocking', ['desc', 'cast']], ['edit', ['continues']], ['camera', ['previs']], ['sound', ['lines']]]);
    case 'segment.set': return one(Object.keys(c.set ?? {}), [['edit', ['name']], ['camera', ['previs']]]);
    case 'shot.notes': case 'segment.notes': if (!LAYERS.includes(c.layer)) throw new Error(`no layer "${c.layer}"`); return [c.layer];
    case 'look': return ['look'];
    case 'environment': return ['art'];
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
    default: throw new Error(`there is no change called "${(c as { op?: string } | undefined)?.op}"`);
  }
}
export const layerOf = (data: ProjectData, c: Change): Layer => layersOf(data, c)[0];

const segment = (scene: Scene, id: string): Segment => { const g = scene.segments.find(x => x.id === id); if (!g) throw new Error(`no segment "${id}"`); return g; };
const pick = (o: object, keys: string[]) => Object.fromEntries(keys.map(k => [k, (o as Record<string, unknown>)[k] ?? null]));

/** The value a change replaces, in the same shape. */
export function valueBefore(data: ProjectData, c: Change): unknown {
  const { scene } = data;
  switch (c.op) {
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
    case 'add': return find(scene, c.item.id)?.entity ?? null;
    case 'remove': { const e = find(scene, c.id); return e ? { kind: e.kind, item: e.entity, at: e.at } : null; }
    case 'pose': return scene.poses?.[c.name] ?? null;
    case 'environment': return { environment: scene.environment, place: scene.place ?? null };
    case 'duration': return scene.duration;
    case 'breakdown': return pick(scene.breakdown ?? {}, Object.keys(c.set ?? {}));
    case 'shot.add': case 'shot.remove': case 'scene': return { shots: scene.shots.map(s => s.id) };
  }
}

/** The change that would put `before` back, or null when only the whole scene can be put back. */
export function undoOf(c: Change, before: unknown): Change | null {
  if (structural(c)) return null;
  switch (c.op) {
    case 'shot.camera': return { ...c, camera: before as Shot['camera'] };
    case 'shot.notes': case 'segment.notes': return { ...c, text: before as string };
    case 'shot.time': return { ...c, ...(before as { t0: number; t1: number }) };
    case 'shot.option': return before ? { ...c, option: before as string } : null;
    case 'shot.set': case 'segment.set': case 'entity': case 'breakdown': return { ...c, set: before } as Change;
    case 'segments': return { ...c, segments: before as Segment[] };
    case 'look': return before ? { ...c, look: before as string } : null;
    case 'setting': return before ? { ...c, setting: { views: {}, ...before as Setting } } : { op: 'forget', what: 'setting', id: c.setting.id };
    case 'asset': return before ? { ...c, asset: before as Asset } : { op: 'forget', what: 'asset', id: c.asset.id };
    case 'forget': return c.what === 'asset' ? { op: 'asset', asset: before as Asset } : { op: 'setting', setting: before as Setting };
    case 'add': return before ? null : { op: 'remove', id: c.item.id };
    case 'remove': return { op: 'add', ...(before as { kind: Kind; item: Entity; at: number }) } as unknown as Change;
    case 'pose': return { ...c, pose: before as PoseDef | null };
    case 'environment': return { op: 'environment', ...(before as { environment: Scene['environment']; place: string | null }) };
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

/** Checks and applies a change without looking at who asks. Throws when it makes no sense. */
/** `building` = part of a whole scene: people and things may point at others that come later. The scene is checked when it is complete. */
export function applyChange(data: ProjectData, c: Change, building = false): ProjectData {
  const { scene } = data;
  const withScene = (patch: Partial<Scene>): ProjectData => ({ ...data, scene: { ...scene, ...patch } });
  const withShot = (id: string, f: (s: Shot) => Shot): ProjectData => { sceneShot(scene, id); return withScene({ shots: scene.shots.map(s => (s.id === id ? f(s) : s)) }); };
  let next: ProjectData;
  switch (c?.op) {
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
      next = withScene({ segments: c.segments.map(({ id, name, shots, previs }) => { const kept = notes(id, shots); return { id, ...(name ? { name } : {}), shots, ...(kept ? { notes: kept } : {}), ...(previs ? { previs } : {}) }; }) });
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
      const clean: Setting = { id, layer, appliesTo, ...(scenes?.length ? { scenes } : {}), title: title.trim(), text: text?.trim() || null, images, ...(Object.keys(shows).length ? { views: shows } : {}), ...(look ? { look } : {}) };
      const settings = old ? data.settings.map(s => (s === old ? clean : s)) : [...data.settings, clean];
      // The first look of a film is the one in use.
      return { ...data, settings, ...(layer === 'look' && !data.project.look ? { project: { ...data.project, look: id } } : {}) };
    }
    case 'asset': {
      const { id, kind, name, type, figure, voice } = c.asset, old = data.library.find(a => a.id === id);
      if (voice !== undefined && !(obj(voice) && typeof voice.voice === 'string' && voice.voice.length <= 120 && (voice.provider === undefined || isId(voice.provider)) && (voice.rate === undefined || (num(voice.rate) && voice.rate >= 0.5 && voice.rate <= 2)))) throw new Error('voice is {"voice": a name from get_voices, "provider": "windows", "rate": 1}');
      if (!isId(id) || !['character', 'place', 'prop'].includes(kind) || !str(60)(name)) throw new Error('an asset needs an id, a kind (character, place or prop) and a name');
      // A dog that was written down as a thing may start to walk. A place stays a place.
      if (old && old.kind !== kind && (old.kind === 'place' || kind === 'place')) throw new Error(`"${id}" is already a ${old.kind}`);
      if (type !== undefined && (!str(30)(type) || kind === 'place')) throw new Error('type is what kind of thing it is, like "animal" or "vehicle", in at most 30 characters. A place has none');
      const wrong = figure && problem(figure, { must: {}, may: FIGURE });
      if (wrong) throw new Error(`figure: ${wrong}`);
      const clean: Asset = { id, kind, ...(type ? { type: type.trim() } : {}), name: name.trim(), ...(figure ? { figure } : {}), ...(voice ? { voice } : {}) }, library = old ? data.library.map(a => (a === old ? clean : a)) : [...data.library, clean];
      const characters = kind === 'character' ? scene.characters.map(x => (x.id === id ? { ...follow(x, old?.figure, figure), ...(old && x.name === old.name ? { name: clean.name } : {}) } : x)) : scene.characters;
      next = { ...data, library, ...(canonical(characters) === canonical(scene.characters) ? {} : { scene: { ...scene, characters } }) };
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
    case 'pose': {
      if (!/^[A-Za-z][\w-]{0,30}$/.test(c.name)) throw new Error('a pose needs a short name');
      if (!c.pose && !Object.hasOwn(CLIPS, c.name) && scene.characters.some(x => x.actions?.some(a => a.clip === c.name))) throw new Error(`somebody still uses the pose "${c.name}"`);
      const poses = merge(scene.poses ?? {}, { [c.name]: c.pose && checkPose(c.pose) });
      next = withScene({ poses: Object.keys(poses).length ? poses : undefined });
      break;
    }
    case 'environment': {
      const e = c.environment;
      if (e && !(isColor(e.background) && obj(e.fog) && isColor(e.fog.color) && zero(e.fog.density) && e.fog.density <= 1 && size(e.exposure) && e.exposure <= 10)) throw new Error('an environment is {background:"#rrggbb", fog:{color, density}, exposure}');
      if (c.place && !data.library.some(a => a.id === c.place && a.kind === 'place')) throw new Error(`the library has no place "${c.place}"`);
      next = withScene({ ...(e ? { environment: { background: e.background, fog: { color: e.fog.color, density: e.fog.density }, exposure: e.exposure } } : {}), ...(c.place === undefined ? {} : { place: c.place ?? undefined }) });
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
      const strange = Object.keys(x).find(k => ![...KINDS, 'shots', 'segments', 'poses', 'environment', 'place', 'aspect', 'duration', 'breakdown'].includes(k as Kind));
      if (strange) throw new Error(`a scene has no "${strange}"`);
      let d: ProjectData = { ...data, scene: { ...blankScene(scene.id), rev: scene.rev, ...(x.aspect ? { aspect: x.aspect } : {}), ...(scene.breakdown ? { breakdown: scene.breakdown } : {}) } };
      const step = (change: Change) => { d = applyChange(d, change, true); };
      if (x.environment || x.place) step({ op: 'environment', environment: x.environment, place: x.place });
      for (const [name, pose] of Object.entries(x.poses ?? {})) step({ op: 'pose', name, pose });
      for (const kind of KINDS) for (const item of (x[kind] ?? []) as Entity[]) step({ op: 'add', kind, item: item as unknown as { id: string } & Record<string, unknown> });
      for (const shot of x.shots ?? []) step({ op: 'shot.add', shot });
      if (x.segments?.length) step({ op: 'segments', segments: x.segments });
      for (const g of x.segments ?? []) for (const [layer, text] of Object.entries(g.notes ?? {})) step({ op: 'segment.notes', segment: g.id, layer: layer as Layer, text });
      if (x.breakdown) step({ op: 'breakdown', set: x.breakdown });
      if (x.duration && x.duration > d.scene.duration) step({ op: 'duration', duration: x.duration });
      next = d;
      break;
    }
    default: throw new Error(`there is no change called "${(c as { op?: string } | undefined)?.op}"`);
  }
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
