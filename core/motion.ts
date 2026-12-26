// How fast a camera move feels. Metres per second say little: past a near pillar one metre is a lot, across a desert it is nothing.
// What counts is how fast the picture moves, so that is what is measured here, and what a speed is set by.
import type { Aim, Camera, Pace, ProjectData, Scene, Shot, Track, Vec3 } from './types.ts';
import { cameraAt, evaluate, has3D, warped } from './evaluate.ts';
import { clamp01, lerp } from './track.ts';
import { boxesOf } from './visibility.ts';
import { inShot } from './world.ts';

/** One moment of a shot. `picture` = how far things move across the picture, in percent of its width per second. */
export interface Moment { at: number; picture: number; metres: number; degrees: number }
export interface Motion { shot: string; seconds: number; average: number; start: number; end: number; peak: number; metres: number; degrees: number; moments: Moment[] }
export interface SpeedPoint { /** 0 = first frame of the shot, 1 = last. */ at: number; /** Percent of the picture width per second. */ speed: number }

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
type View = ReturnType<typeof cameraAt>;
const axes = (c: View) => { const f = unit(sub(c.look, c.pos)), r = unit(cross(f, [0, 1, 0])); return { f, r, u: cross(r, f) }; };

/** `open` = the camera goes through it in this shot, so it is an arch or a room, and only its far side is something to see. */
interface Box { lo: Vec3; hi: Vec3; open: boolean }
const COLS = 9, ROWS = 5, DT = 1 / 24, FAR = 300, MOST = 4;
/** How far a line of sight goes before it meets something. From inside a hall that is one big model, it is the far wall. */
function meets(from: Vec3, d: Vec3, boxes: Box[]): number {
  let near = FAR;
  for (const { lo, hi, open } of boxes) {
    let a = -Infinity, b = Infinity;
    for (let i = 0; i < 3 && a <= b; i++) {
      if (Math.abs(d[i]) < 1e-9) { if (from[i] < lo[i] || from[i] > hi[i]) a = Infinity; continue; }
      const p = (lo[i] - from[i]) / d[i], q = (hi[i] - from[i]) / d[i];
      a = Math.max(a, Math.min(p, q)); b = Math.min(b, Math.max(p, q));
    }
    if (a > b || b <= 0) continue;
    const hit = a > 0 && !open ? a : b;
    if (hit > 0.05 && hit < near) near = hit;
  }
  return near;
}
/** Percent of the picture width per second, averaged over the picture. */
function flow(a: View, b: View, dt: number, boxes: Box[], aspect: number): number {
  const A = axes(a), B = axes(b), ty = Math.tan((a.fov * Math.PI) / 360), tx = ty * aspect, sy = Math.tan((b.fov * Math.PI) / 360), sx = sy * aspect;
  const all: number[] = [];
  for (let i = 0; i < COLS; i++) for (let j = 0; j < ROWS; j++) {
    const x = ((i + 0.5) / COLS) * 2 - 1, y = ((j + 0.5) / ROWS) * 2 - 1, d = unit([0, 1, 2].map(k => A.f[k] + A.r[k] * x * tx + A.u[k] * y * ty) as Vec3), far = meets(a.pos, d, boxes);
    const p = sub([0, 1, 2].map(k => a.pos[k] + d[k] * far) as Vec3, b.pos), z = dot(p, B.f);
    all.push(z < 0.01 ? MOST : Math.min(MOST, Math.hypot(dot(p, B.r) / (z * sx) - x, (dot(p, B.u) / (z * sy) - y) / aspect) / 2 / dt));
  }
  // One railing right in front of the lens says nothing about the rest of the picture: the middle of all readings counts.
  const mid = all.sort((p, q) => p - q).slice(Math.floor(all.length * 0.2), Math.ceil(all.length * 0.8));
  return (mid.reduce((n, x) => n + x, 0) / mid.length) * 100;
}

const still = (scene: Scene) => scene.characters.length === 0;
function readings(scene: Scene, shot: Shot, aspect: number, times: number[]): Moment[] {
  const own = inShot(scene, shot.id), T = shot.t1 - shot.t0, step = Math.min(DT, T / 4);
  const way = spread(33).map(x => cameraAt(shot, evaluate(own, shot.t0 + x * T)).pos), room = 0.4, passed = ([lo, hi]: [Vec3, Vec3]) => way.some(p => p.every((v, i) => v > lo[i] - room && v < hi[i] + room));
  let boxes: Box[] | null = null;
  return times.map(at => {
    // Measured inside the shot, also at its two ends.
    const t = Math.min(shot.t0 + at * T, shot.t1 - step), one = evaluate(own, t), two = evaluate(own, t + step), a = cameraAt(shot, one), b = cameraAt(shot, two);
    if (!boxes || !still(own)) boxes = boxesOf(own, one).map(b => ({ lo: b[0], hi: b[1], open: passed(b) }));
    const fa = unit(sub(a.look, a.pos)), fb = unit(sub(b.look, b.pos));
    return { at, picture: flow(a, b, step, boxes, aspect), metres: Math.hypot(...sub(b.pos, a.pos)) / step, degrees: (Math.acos(Math.min(1, dot(fa, fb))) * 180) / Math.PI / step };
  });
}
const spread = (n: number) => Array.from({ length: n }, (_, i) => i / (n - 1)), one = (n: number) => Math.round(n * 10) / 10, two = (n: number) => Math.round(n * 100) / 100;

/** Null when there is nothing in 3D to measure. */
export function motionOf(scene: Scene, shot: Shot, aspect: number, count = 17): Motion | null {
  if (!has3D(inShot(scene, shot.id)) || shot.kind === 'still') return null;
  const m = readings(scene, shot, aspect, spread(count)), mean = (f: (x: Moment) => number) => m.reduce((n, x, i) => n + f(x) * (i && i < m.length - 1 ? 1 : 0.5), 0) / (m.length - 1);
  return { shot: shot.id, seconds: two(shot.t1 - shot.t0), average: one(mean(x => x.picture)), start: one(m[0].picture), end: one(m.at(-1)!.picture), peak: one(Math.max(...m.map(x => x.picture))), metres: two(mean(x => x.metres)), degrees: one(mean(x => x.degrees)), moments: m.map(x => ({ at: two(x.at), picture: one(x.picture), metres: two(x.metres), degrees: one(x.degrees) })) };
}

const curve = (points: SpeedPoint[], at: number) => { const i = points.findIndex(p => p.at >= at); if (i < 0) return points.at(-1)!.speed; if (i === 0) return points[0].speed; const a = points[i - 1], b = points[i]; return lerp(a.speed, b.speed, (at - a.at) / (b.at - a.at || 1)); };
/** Same way, even pace between its keys: the speed is then set by `pace` alone. */
const evenly = (a: Aim): Aim => ('keys' in a ? { keys: a.keys.map(({ span: _s, ease, ...k }) => ({ ...k, ease: ease === 'step' ? 'step' as const : 'linear' as const })) } : a);
/** Goes on in a straight line past its last key, or before its first. */
const longer = (a: Aim, t0: number, t1: number, by: number): Aim => {
  if (!('keys' in a) || a.keys.length < 2) return a;
  const k: Track = a.keys, go = (p: Track[number], q: Track[number], t: number) => ({ t, v: p.v.map((v, i) => q.v[i] + ((q.v[i] - v) / (q.t - p.t)) * (t - q.t)), ease: 'linear' as const });
  return { keys: by > 0 ? [...k, go(k.at(-2)!, k.at(-1)!, t1 + by)] : [{ ...go(k[1], k[0], t0 + by), ease: undefined } as Track[number], ...k] };
};

export interface Paced { camera: Camera; /** The camera reached the end of its way after this many seconds and stands still from there. */ runsOut?: number; /** How much of the way it covers, 0–1. */ covers: number }
/**
 * The same way through the set at another speed. `hold` says which end of the way stays where it is:
 * a push that has to arrive somewhere holds its end. `extend` lets it go on in a straight line when the way is too short.
 */
export function withSpeed(scene: Scene, shot: Shot, aspect: number, points: SpeedPoint[], opts: { hold?: 'start' | 'end'; extend?: boolean } = {}): Paced {
  if (!('keys' in shot.camera.pos) && !('keys' in shot.camera.look)) throw new Error('this camera follows somebody, so its speed is theirs. Give it keys of its own first');
  if (!points.length || points.some((p, i) => !(p.at >= 0 && p.at <= 1 && p.speed >= 0 && p.speed <= 400) || (i && p.at <= points[i - 1].at))) throw new Error('speeds are points in order, like [{"at": 0, "speed": 4}, {"at": 1, "speed": 12}]: at from 0 to 1, speed in percent of the picture width per second');
  const T = shot.t1 - shot.t0, end = opts.hold === 'end', { pace: _p, ...rest } = shot.camera, even = { ...rest, pos: evenly(rest.pos), look: evenly(rest.look) }, N = 96;
  // How far the picture moves along the way, measured at an even pace.
  const wayOf = (camera: Camera, a = 0, b = 1) => { const m = readings(scene, { ...shot, t0: shot.t0 + a * T, t1: shot.t0 + b * T, camera }, aspect, spread(N + 1)).map(x => x.picture), s = [0]; for (let i = 1; i <= N; i++) s.push(s[i - 1] + ((m[i - 1] + m[i]) / 2) * ((T * (b - a)) / N)); return { m, s }; };
  let camera: Camera = even, way = wayOf(camera);
  const need = spread(N + 1).slice(1).reduce((n, at, i) => n + ((curve(points, i / N) + curve(points, at)) / 2) * (T / N), 0);
  if (way.s[N] < 0.05) throw new Error('this camera does not move, so there is no speed to set. Give its position or its aim a second key');
  const whole = way.s[N];
  let from = 0, to = 1;
  if (opts.extend && need > way.s[N]) {
    // The keys go on past the time of the shot, and the pace reaches for them. Without the pace the shot is as it was.
    const by = Math.min(9, (need / way.s[N]) * 1.6 - 1);
    camera = { ...even, pos: longer(even.pos, shot.t0, shot.t1, by * T * (end ? -1 : 1)), look: longer(even.look, shot.t0, shot.t1, by * T * (end ? -1 : 1)) };
    from = end ? -by : 0; to = end ? 1 : 1 + by; way = wayOf(camera, from, to);
  }
  const L = way.s[N], covers = Math.min(1, need / whole), where = (s: number) => { const x = Math.max(0, Math.min(L, s)); let i = way.s.findIndex(v => v >= x - 1e-9); if (i < 1) i = 1; const a = way.s[i - 1], b = way.s[i]; return (i - 1 + (b > a ? (x - a) / (b - a) : 0)) / N; };
  const along = (s: number) => from + (to - from) * where(s), start = end ? along(Math.max(0, L - need)) : 0;
  // The pace at a few points: what is wanted there, against what the way gives there by itself.
  const ats = [...new Set([0, 0.25, 0.5, 0.75, 1, ...points.map(p => p.at)])].sort((a, b) => a - b), done = (at: number) => { let n = 0; const steps = Math.max(1, Math.round(at * N)); for (let i = 0; i < steps; i++) n += ((curve(points, (i / steps) * at) + curve(points, ((i + 1) / steps) * at)) / 2) * ((at * T) / steps); return at ? n : 0; };
  const begun = end ? Math.max(0, L - need) : 0, native = (u: number) => { const x = clamp01(u) * N, i = Math.min(N - 1, Math.floor(x)); return Math.max(0.05, lerp(way.m[i], way.m[i + 1], x - i)); };
  let pace: Pace = { ...(Math.abs(start) > 0.001 ? { start: Math.round(start * 1000) / 1000 } : {}), speeds: ats.map(at => ({ at, speed: Math.round(Math.min(20, curve(points, at) / native(where(begun + done(at)))) * 1000) / 1000 })) };
  // Straight lines between the points miss a little. What is left over is taken out once.
  const reached = warped({ ...pace }, 1), wanted = along(begun + need);
  if (reached - start > 0.001 && wanted - start > 0.001) { const k = (wanted - start) / (reached - start); if (Math.abs(k - 1) < 0.5) pace = { ...pace, speeds: pace.speeds.map(p => ({ ...p, speed: Math.round(p.speed * k * 1000) / 1000 })) }; }
  const short = need > L * 1.02 && !opts.extend;
  let out: number | undefined;
  if (short) { let n = 0; for (let i = 0; i < N && out === undefined; i++) { n += curve(points, (i + 0.5) / N) * (T / N); if (n >= L) out = two(((i + 1) / N) * T); } }
  return { camera: { ...camera, pace }, covers: two(covers), ...(out !== undefined ? { runsOut: out } : {}) };
}
/** The curve of another shot, as points: a shot with these feels like it. */
export const likeShot = (m: Motion, factor = 1): SpeedPoint[] => [0, 0.25, 0.5, 0.75, 1].map(at => { const k = at * (m.moments.length - 1), i = Math.min(m.moments.length - 2, Math.floor(k)); return { at, speed: one(lerp(m.moments[i].picture, m.moments[i + 1].picture, k - i) * factor) }; });
export const motionIn = (data: Pick<ProjectData, 'scene'>, aspect: number, shots?: string[]): Motion[] => data.scene.shots.filter(s => !shots || shots.includes(s.id)).flatMap(s => motionOf(data.scene, s, aspect) ?? []);

