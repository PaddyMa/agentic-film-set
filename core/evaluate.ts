// Works out where everything is at time t. No browser, no three.js: the 3D view,
// the affected-shots check and the web demo all read the same numbers.
import type { Aim, Character, Hold, Pace, PoseDef, ProjectData, Prop, Scene, Segment, Shot, Vec3 } from './types.ts';
import { clamp01, lerp, lerpAll, sample, smooth } from './track.ts';
import { poseAt, type Pose } from './poses.ts';
import { eachWorld } from './world.ts';

export interface CharacterState { pos: Vec3; rot: Vec3; pose: Pose; head: Vec3; tail: number; visible: boolean; scale: number; fade: number; /** Hands that hold something. */ grip?: { r?: boolean; l?: boolean } }
export interface PropState { pos: Vec3; rot: Vec3 }
export interface BeamState { from: Vec3; to: Vec3 }
export interface SceneState {
  t: number;
  characters: Record<string, CharacterState>;
  props: Record<string, PropState>;
  /** Only the beams that are on. */
  beams: Record<string, BeamState>;
  /** How bright each light is that changes, 1 = its full intensity. */
  levels: Record<string, number>;
}

const HEAD_ON_SPINE = 0.62;
const within = (range: [number, number] | undefined, t: number) => !range || (t >= range[0] && t < range[1]);

const bobClock = (pauses: [number, number][] = [], t: number) => pauses.reduce((n, [at, d]) => n - (t < at ? 0 : d < 0 ? d : Math.min(t - at, d)), t);

function characterAt(c: Character, t: number, poses?: Record<string, PoseDef>): CharacterState {
  const pos = sample(c.path, t) as Vec3;
  if (c.bob) pos[1] += Math.sin((bobClock(c.bob.pauses, t) - (c.bob.from ?? 0)) * c.bob.rate) * c.bob.amp;
  const rot: Vec3 = c.rot ? (sample(c.rot, t) as Vec3) : [0, c.yaw ?? 0, 0];
  const pose = poseAt(c.actions, t, poses);
  if (c.headTurn) pose.headY = sample(c.headTurn, t)[0];
  let head: Vec3 = [...pos];
  if (c.rig === 'mannequin') {
    const s = (c.height ?? 1.7) / 1.7, lean = pose.spineX + pose.hipsX, y = pose.hipsY + HEAD_ON_SPINE * Math.cos(lean), z = HEAD_ON_SPINE * Math.sin(lean);
    head = [pos[0] + s * z * Math.sin(rot[1]), pos[1] + s * y, pos[2] + s * z * Math.cos(rot[1])];
  }
  const scale = c.scale ? Math.max(0, sample(c.scale, t)[0]) : 1, fade = c.fade ? clamp01(sample(c.fade, t)[0]) : 1;
  return { pos, rot, pose, head, tail: c.tail ? sample(c.tail, t)[0] : 0, visible: within(c.visible, t) && scale > 0 && fade > 0, scale, fade };
}

/** Turns around x, then y, then z, the way three.js nests them. */
export function turn([x, y, z]: Vec3, [a, b, c]: Vec3): Vec3 {
  [x, y] = [x * Math.cos(c) - y * Math.sin(c), x * Math.sin(c) + y * Math.cos(c)];
  [x, z] = [x * Math.cos(b) + z * Math.sin(b), z * Math.cos(b) - x * Math.sin(b)];
  return [x, y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)];
}
const plus = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

/** Where the end of an arm is. Same proportions as the figure the page draws. */
export function handAt(c: Pick<Character, 'height'>, s: CharacterState, hand: 'r' | 'l'): Vec3 {
  const p = s.pose, side = hand === 'r' ? 1 : -1;
  let v = turn([0, -0.26, 0], [p[`${hand}ElX`], 0, 0]);
  v = plus(turn(plus(v, [0, -0.3, 0]), [p[`${hand}ShX`], 0, p[`${hand}ShZ`]]), [0.2 * side, 0.52, 0]);
  v = plus(turn(turn(v, [p.spineX, 0, 0]), [p.hipsX, 0, 0]), [0, p.hipsY, 0]);
  const k = (c.height ?? 1.7) / 1.7;
  return plus(turn([v[0] * k, v[1] * k, v[2] * k], s.rot), s.pos);
}

/** The rotation, as three.js angles, that takes the axes to where `f` takes them. */
export function anglesOf(f: (v: Vec3) => Vec3): Vec3 {
  const x = f([1, 0, 0]), y = f([0, 1, 0]), z = f([0, 0, 1]);
  return Math.abs(z[0]) < 0.9999999 ? [Math.atan2(-z[1], z[2]), Math.asin(z[0]), Math.atan2(-y[0], x[0])] : [Math.atan2(y[2], y[1]), Math.sign(z[0]) * Math.PI / 2, 0];
}
/** Where a spot on the body is, and how something fixed there turns with it. Same proportions as the figure the page draws. */
function spotOn(by: Character, s: CharacterState, on: NonNullable<Hold['on']>, offset: Vec3, own: Vec3): { pos: Vec3; rot: Vec3 } {
  const k = (by.height ?? 1.7) / 1.7, p = s.pose, neck: Vec3 = [p.headX, p.headY, 0], spine: Vec3 = [p.spineX, 0, 0], hips: Vec3 = [p.hipsX, 0, 0];
  let v: Vec3 = [offset[0] / k, offset[1] / k, offset[2] / k];
  if (on === 'head') v = plus(turn(plus(v, [0, 0.1, 0]), neck), [0, HEAD_ON_SPINE, 0]);
  if (on === 'chest') v = plus(v, [0, 0.38, 0]);
  if (on !== 'hips') v = turn(v, spine);
  v = plus(turn(v, hips), [0, p.hipsY, 0]);
  const rot = anglesOf(a => { a = turn(a, own); if (on === 'head') a = turn(a, neck); if (on !== 'hips') a = turn(a, spine); return turn(turn(a, hips), s.rot); });
  return { pos: plus(turn([v[0] * k, v[1] * k, v[2] * k], s.rot), s.pos), rot };
}

const GAZE = 0.4, SIDE = 1.35, UP = 0.7;
/** Turns heads towards what people look at. A neck only goes so far: beyond that the body has to turn. */
function look(scene: Scene, states: Record<string, CharacterState>, props: Record<string, PropState>, t: number): void {
  for (const c of scene.characters) {
    const i = c.gaze?.findLastIndex(g => t >= g.t) ?? -1;
    if (i < 0 || c.rig !== 'mannequin') continue;
    const s = states[c.id], eye: Vec3 = [s.head[0], s.head[1] + 0.1, s.head[2]];
    const towards = (at: string | null | undefined): [number, number] => {
      const who = at ? states[at] : undefined, to = who ? (scene.characters.find(x => x.id === at)!.rig === 'mannequin' ? plus(who.head, [0, 0.1, 0]) : who.pos) : at ? props[at]?.pos ?? scene.set.find(p => p.id === at)?.pos : undefined;
      if (!to) return [s.pose.headX, s.pose.headY];
      const [dx, dy, dz] = [to[0] - eye[0], to[1] - eye[1], to[2] - eye[2]], yaw = Math.atan2(dx, dz) - s.rot[1], side = Math.atan2(Math.sin(yaw), Math.cos(yaw));
      return [Math.max(-UP, Math.min(UP, -Math.atan2(dy, Math.hypot(dx, dz)) - s.pose.spineX - s.pose.hipsX)), Math.max(-SIDE, Math.min(SIDE, side))];
    };
    const k = smooth((t - c.gaze![i].t) / GAZE), now = towards(c.gaze![i].at), before = towards(i ? c.gaze![i - 1].at : null);
    s.pose = { ...s.pose, headX: lerp(before[0], now[0], k), headY: lerp(before[1], now[1], k) };
  }
}

/** Puts what is being held into the hands, and what is worn onto the body. */
function hold(people: Character[], states: Record<string, CharacterState>, t: number): void {
  for (const c of people) {
    const h = c.held?.find(h => t >= h.t0 && t < h.t1), by = h && people.find(p => p.id === h.by);
    if (!h || !by) continue;
    if (h.on) {
      const own = states[c.id], at = spotOn(by, states[by.id], h.on, h.offset ?? [0, 0, 0], own.rot);
      states[c.id] = { ...own, ...at, head: at.pos, visible: own.visible && states[by.id].visible };
      continue;
    }
    const hand = h.hand as 'r' | 'l', s = states[by.id], [a, b] = h.hand === 'both' ? [handAt(by, s, 'r'), handAt(by, s, 'l')] : [handAt(by, s, hand), handAt(by, s, hand)];
    const mid: Vec3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], own = states[c.id], pos = plus(mid, turn(h.offset ?? [0, 0, 0], [0, s.rot[1], 0]));
    s.grip = { ...s.grip, ...(h.hand === 'both' ? { r: true, l: true } : { [hand]: true }) };
    states[c.id] = { ...own, pos, head: pos, rot: [own.rot[0], own.rot[1] + s.rot[1], own.rot[2]] };
  }
}

function propAt(p: Prop, t: number): PropState {
  const rot = p.rot ?? [0, 0, 0];
  if (!p.fall) return { pos: [...p.pos], rot: [...rot] };
  const k = clamp01((t - p.fall.t0) / p.fall.dur), out = 1 - (1 - k) * (1 - k); // slides out, drops in
  return {
    pos: [lerp(p.pos[0], p.fall.pos[0], out), lerp(p.pos[1], p.fall.pos[1], k * k), lerp(p.pos[2], p.fall.pos[2], out)],
    rot: lerpAll(rot, p.fall.rot, out) as Vec3,
  };
}

export function evaluate(scene: Scene, t: number): SceneState {
  const characters = Object.fromEntries(scene.characters.map(c => [c.id, characterAt(c, t, scene.poses)]));
  const props = Object.fromEntries(scene.props.map(p => [p.id, propAt(p, t)]));
  look(scene, characters, props, t);
  hold(scene.characters, characters, t);
  const beams: Record<string, BeamState> = {};
  for (const l of scene.lights) {
    if (l.type !== 'beam' || t < l.visible[0] || t > l.visible[1]) continue;
    const a = characters[l.from], b = characters[l.to];
    if (a.visible) beams[l.id] = { from: [a.pos[0], a.pos[1] - 0.08, a.pos[2]], to: [b.pos[0], sample(l.height, t)[0], b.pos[2]] };
  }
  const levels = Object.fromEntries(scene.lights.flatMap(l => (l.level ? [[l.id, Math.max(0, sample(l.level, t)[0])]] : [])));
  return { t, characters, props, beams, levels };
}

/** How far along its way a camera is when `at` of the shot is over, both from 0 to 1. */
export function warped({ start = 0, speeds }: Pace, at: number): number {
  let along = start, x = 0, v = speeds[0]?.speed ?? 1;
  for (const p of [...speeds, { at: 1, speed: speeds.at(-1)?.speed ?? 1 }]) {
    if (p.at <= x) { v = p.speed; continue; }
    const to = Math.min(at, p.at), w = v + (p.speed - v) * ((to - x) / (p.at - x));
    if (to > x) along += ((v + w) / 2) * (to - x);
    if (at <= p.at) return along;
    x = p.at; v = p.speed;
  }
  return along + v * Math.max(0, at - 1);
}

function aimAt(aim: Aim, state: SceneState, t = state.t): Vec3 {
  if ('keys' in aim) return sample(aim.keys, t) as Vec3;
  if ('lookAt' in aim) {
    const [id, part] = aim.lookAt.split('.'), c = state.characters[id], base = part === 'head' ? c.head : c.pos;
    return base.map((v, i) => v + (aim.offset?.[i] ?? 0)) as Vec3;
  }
  const p = state.characters[aim.follow].pos, axes = aim.axes ?? 'xyz';
  return aim.offset.map((v, i) => (axes.includes('xyz'[i]) ? p[i] + v : v)) as Vec3;
}

export function cameraAt(shot: Shot, state: SceneState): { pos: Vec3; look: Vec3; fov: number } {
  const { pace } = shot.camera, T = shot.t1 - shot.t0, x = (state.t - shot.t0) / T, t = pace && T > 0 ? shot.t0 + T * (x < 0 ? (pace.start ?? 0) + x * (pace.speeds[0]?.speed ?? 1) : warped(pace, x)) : state.t;
  return { pos: aimAt(shot.camera.pos, state, t), look: aimAt(shot.camera.look, state, t), fov: shot.camera.fov };
}

/** The shot playing at time t. In a gap it is the one before; the last shot also owns the final instant. */
export function shotAt(scene: Scene, t: number): Shot {
  return scene.shots.findLast(s => t >= s.t0) ?? scene.shots[0];
}

/** Width divided by height of the picture. */
/** The shape of the picture as two numbers, like [9, 16]. A scene may differ from its film. */
export const shapeOf = ({ project, scene }: Pick<ProjectData, 'project' | 'scene'>): [number, number] => scene.aspect ?? project.aspect;
export const aspectOf = ({ project, scene }: Pick<ProjectData, 'project' | 'scene'>): number => { const [w, h] = shapeOf({ project, scene }); return w / h; };

/** Is there anything to draw, or is this scene only words and pictures? */
const built = (w: Pick<Scene, 'set' | 'props' | 'characters'>) => w.set.length + w.props.length > 0 || w.characters.some(c => c.rig !== 'none');
export const has3D = (scene: Scene): boolean => built(scene) || scene.segments.some(g => g.world && built(g.world));

export const segmentOf = (scene: Scene, shot: string): Segment | undefined => scene.segments.find(g => g.shots.includes(shot));

/** Returns every problem found, so a hand-edited file can be fixed in one go. */
export function checkScene(scene: Scene): string[] {
  // Every clip is checked with the world it sees, and the division of the scene as a whole.
  return scene.segments.some(g => g.world) ? [...eachWorld(scene).flatMap(s => checkOne(s)), ...checkOne({ ...scene, characters: [], set: [], props: [], lights: [], shots: scene.shots.map(s => ({ ...s, camera: { ...s.camera, pos: { keys: [] }, look: { keys: [] } } })) })] : checkOne(scene);
}
function checkOne(scene: Scene): string[] {
  const out: string[] = [];
  const all = [...scene.characters, ...scene.set, ...scene.props, ...scene.lights, ...scene.shots].map(o => o.id);
  for (const id of new Set(all.filter((id, i) => all.indexOf(id) !== i))) out.push(`duplicate id "${id}"`);
  const people = new Set(scene.characters.map(c => c.id));
  const need = (id: string, where: string) => { if (!people.has(id)) out.push(`${where}: no character "${id}"`); };
  const ordered = (keys: { t: number }[], where: string) => { for (let i = 1; i < keys.length; i++) if (keys[i].t <= keys[i - 1].t) out.push(`${where}: keys are not in time order at ${keys[i].t}`); };
  for (const c of scene.characters) { ordered(c.path, c.id); if (c.rot) ordered(c.rot, `${c.id}.rot`); }
  for (const c of scene.characters) for (const h of c.held ?? []) {
    const by = scene.characters.find(p => p.id === h.by);
    if (!by) out.push(`${c.id}: held by "${h.by}", who is not in the scene`); else if (by.rig !== 'mannequin') out.push(`${c.id}: "${h.by}" has no hands`);
    if (c.rig === 'mannequin') out.push(`${c.id}: only things can be held, not people`);
  }
  const things = new Set([...people, ...scene.props.map(p => p.id), ...scene.set.map(p => p.id)]);
  for (const c of scene.characters) {
    for (const g of c.gaze ?? []) if (g.at && !things.has(g.at)) out.push(`${c.id}: looks at "${g.at}", which is not in the scene`);
    if (c.gaze && c.rig !== 'mannequin') out.push(`${c.id}: only people have a gaze`);
    if ((c.scale || c.fade) && c.rig !== 'object') out.push(`${c.id}: "scale" and "fade" are for things (rig "object")`);
  }
  for (const l of scene.lights) if (l.type === 'beam') { need(l.from, l.id); need(l.to, l.id); }
  const order = scene.shots.map(s => s.id), held = scene.segments.flatMap(g => g.shots);
  if (held.join('\n') !== order.join('\n')) out.push('segments: every shot belongs to exactly one segment, in story order');
  if (new Set(scene.segments.map(g => g.id)).size !== scene.segments.length) out.push('segments: two have the same id');
  scene.shots.forEach((s, i) => {
    if (s.kind === 'video' && s.t1 <= s.t0) out.push(`${s.id}: ends before it starts`);
    if (i && s.kind === 'video' && s.t0 < scene.shots[i - 1].t1 - 1e-6) out.push(`${s.id}: overlaps ${scene.shots[i - 1].id}`);
    for (const a of [s.camera.pos, s.camera.look]) {
      if ('follow' in a) need(a.follow, s.id);
      else if ('lookAt' in a) need(a.lookAt.split('.')[0], s.id);
      else ordered(a.keys, `${s.id}.camera`);
    }
  });
  return out;
}
