// Which things a shot can see. Compares each thing's box with the camera's view.
// Nothing hides behind anything else here, so it leans towards marking a shot too many.
import type { Character, Part, Prop, Scene, SetPiece, Shot, Solid, Vec3 } from './types.ts';
import { cameraAt, evaluate, has3D, segmentOf, type SceneState } from './evaluate.ts';
import { inShot } from './world.ts';

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** Same order as three.js: turn around z, then y, then x. */
function turner([a, b, c]: Vec3): (p: Vec3) => Vec3 {
  const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cc = Math.cos(c), sc = Math.sin(c);
  return ([x, y, z]) => {
    const x1 = x * cc - y * sc, y1 = x * sc + y * cc, x2 = x1 * cb + z * sb, z2 = -x1 * sb + z * cb;
    return [x2, y1 * ca - z2 * sa, y1 * sa + z2 * ca];
  };
}

/** The box around a solid, seen from its own zero point. */
export function solidBounds(s: Solid): [Vec3, Vec3] {
  const around = (x: number, y: number, z: number): [Vec3, Vec3] => [[-x, -y, -z], [x, y, z]];
  const over = (list: number[][], pad: number[]): [Vec3, Vec3] => [0, 1].map(end => pad.map((d, i) => (end ? Math.max(...list.map(p => p[i])) + d : Math.min(...list.map(p => p[i])) - d)) as Vec3) as [Vec3, Vec3];
  switch (s.shape) {
    case 'box': return around(s.size[0] / 2, s.size[1] / 2, s.size[2] / 2);
    case 'sphere': { const k = s.stretch ?? [1, 1, 1]; return around(s.radius * k[0], s.radius * k[1], s.radius * k[2]); }
    case 'blob': { const r = s.radius * (1 + 0.35 * (s.rough ?? 0.5)); return around(r, r, r); }
    case 'torus': return around(s.radius + s.tube, s.tube, s.radius + s.tube);
    case 'lathe': { const r = Math.max(...s.profile.map(p => p[0])), y = s.profile.map(p => p[1]); return [[-r, Math.min(...y), -r], [r, Math.max(...y), r]]; }
    case 'extrude': return over(s.outline.map(p => [...p, 0]), [0, 0, s.depth / 2]);
    case 'tube': { const r = Math.max(s.radius, s.end ?? 0); return over(s.points, [r, r, r]); }
    default: { const r = s.shape === 'cylinder' ? Math.max(s.radius, s.top ?? 0) : s.radius; return around(r, s.height / 2, r); }
  }
}
const solidCorners = (s: Solid, pos: Vec3, rot: Vec3): Vec3[] => {
  const [a, b] = solidBounds(s), out: Vec3[] = [], rotate = turner(rot);
  for (const x of [a[0], b[0]]) for (const y of [a[1], b[1]]) for (const z of [a[2], b[2]]) { const p = rotate([x, y, z]); out.push([p[0] + pos[0], p[1] + pos[1], p[2] + pos[2]]); }
  return out;
};

function corners(size: Vec3, pos: Vec3, rot: Vec3, lift = 0): Vec3[] {
  const out: Vec3[] = [], rotate = turner(rot);
  for (const x of [-0.5, 0.5]) for (const y of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) {
    const p = rotate([x * size[0], y * size[1] + lift, z * size[2]]);
    out.push([p[0] + pos[0], p[1] + pos[1], p[2] + pos[2]]);
  }
  return out;
}

/** The corners of every solid of a bigger thing. How its parts sit in it is worked out once. */
const inside = new WeakMap<Part[], Vec3[]>();
const partCorners = (parts: Part[], pos: Vec3, rot: Vec3): Vec3[] => {
  let own = inside.get(parts);
  if (!own) inside.set(parts, (own = parts.flatMap(p => solidCorners(p, p.pos, p.rot ?? [0, 0, 0]))));
  const rotate = turner(rot);
  return own.map(c => { const r = rotate(c); return [r[0] + pos[0], r[1] + pos[1], r[2] + pos[2]] as Vec3; });
};

function characterBox(c: Character, state: SceneState): Vec3[] {
  const s = state.characters[c.id];
  if (c.rig === 'drone') return corners([2.06, 0.3, 1.16], s.pos, s.rot);
  if (c.rig === 'object') return (c.model ? corners(c.model.size, s.pos, s.rot, c.model.size[1] / 2) : partCorners(c.body ?? [], s.pos, s.rot)).map(p => p.map((v, i) => s.pos[i] + (v - s.pos[i]) * s.scale) as Vec3);
  const h = c.height ?? 1.7;
  if (Math.abs(s.pose.hipsX) > 0.8) return corners([0.8, 0.6, h * 1.9], s.pos, s.rot, 0.3);
  return corners([0.7, h * 1.08, c.attach?.includes('tail') ? 1.6 : 0.8], s.pos, s.rot, h * 0.54);
}

function pieceBox(p: SetPiece | Prop, pos: Vec3, rot: Vec3): Vec3[] {
  if (p.shape === 'group') return partCorners(p.parts, pos, rot);
  if (p.shape === 'model') return corners(p.size, pos, rot, p.size[1] / 2);
  if (p.shape === 'plane') return corners([p.size[0], 0, p.size[1]], pos, [0, 0, 0]);
  if (p.shape === 'disc') return corners([p.radius * 2 * (p.stretch ?? 1), 0, p.radius * 2], pos, [0, 0, 0]);
  return solidCorners(p, pos, rot);
}

/** What stands still has the same box in every shot. */
const standing = new WeakMap<SetPiece | Prop, Vec3[]>();
function stillBox(p: SetPiece | Prop): Vec3[] {
  let box = standing.get(p);
  if (!box) standing.set(p, (box = pieceBox(p, p.pos, p.rot ?? [0, 0, 0])));
  return box;
}

/** The box of everything that stands in the scene at a moment, along the axes of the room. */
export function boxesOf(scene: Scene, state: SceneState): [Vec3, Vec3][] {
  const around = (c: Vec3[]): [Vec3, Vec3] => { const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity]; for (const p of c) for (let i = 0; i < 3; i++) { if (p[i] < lo[i]) lo[i] = p[i]; if (p[i] > hi[i]) hi[i] = p[i]; } return [lo, hi]; };
  // A bigger thing counts part by part: eight corners each.
  const apart = (c: Vec3[]) => Array.from({ length: Math.ceil(c.length / 8) }, (_, i) => c.slice(i * 8, i * 8 + 8));
  return [...scene.characters.filter(c => state.characters[c.id].visible && c.rig !== 'none').map(c => characterBox(c, state)), ...scene.set.map(stillBox), ...scene.props.map(p => (p.fall ? pieceBox(p, state.props[p.id].pos, state.props[p.id].rot) : stillBox(p)))].flatMap(apart).map(around);
}

/** What can be seen at a moment, with its size in the room and in the picture. `around` = the camera stands inside its box, like a room or the ground. */
export interface InPicture { id: string; kind: 'characters' | 'set' | 'props'; metres: Vec3; away: number; /** Shares of the picture, 0 to 1. */ tall: number; across: [number, number]; area: number; around: boolean; copy?: 'exact' | 'place' }
export function inPicture(scene: Scene, state: SceneState, cam: { pos: Vec3; look: Vec3; fov: number }, aspect: number): InPicture[] {
  const f = unit(sub(cam.look, cam.pos)), rt = unit(cross(f, [0, 1, 0])), up = cross(rt, f), ty = Math.tan((cam.fov * Math.PI) / 360), tx = ty * aspect, hold = (n: number) => Math.max(0, Math.min(1, n));
  const rows: [string, InPicture['kind'], Vec3[], 'exact' | 'place' | undefined][] = [
    ...scene.characters.filter(c => state.characters[c.id].visible && c.rig !== 'none').map(c => [c.id, 'characters', characterBox(c, state), c.copy] as [string, 'characters', Vec3[], typeof c.copy]),
    ...scene.set.map(p => [p.id, 'set', stillBox(p), p.copy] as [string, 'set', Vec3[], typeof p.copy]),
    ...scene.props.map(p => [p.id, 'props', p.fall ? pieceBox(p, state.props[p.id].pos, state.props[p.id].rot) : stillBox(p), p.copy] as [string, 'props', Vec3[], typeof p.copy]),
  ];
  return rows.flatMap(([id, kind, box, copy]) => {
    if (!box.length || !inView(box, cam, aspect)) return [];
    const lo = [0, 1, 2].map(i => Math.min(...box.map(p => p[i]))) as Vec3, hi = [0, 1, 2].map(i => Math.max(...box.map(p => p[i]))) as Vec3, mid = lo.map((v, i) => (v + hi[i]) / 2) as Vec3;
    const seen = box.map(p => { const d = sub(p, cam.pos), z = Math.max(0.05, dot(d, f)); return [hold(0.5 + dot(d, rt) / (z * tx) / 2), hold(0.5 - dot(d, up) / (z * ty) / 2)]; }), xs = seen.map(p => p[0]), ys = seen.map(p => p[1]);
    const across: [number, number] = [Math.min(...xs), Math.max(...xs)], tall = Math.max(...ys) - Math.min(...ys);
    return tall < 0.005 || across[1] - across[0] < 0.002 ? [] : [{ id, kind, metres: hi.map((v, i) => v - lo[i]) as Vec3, away: Math.hypot(...sub(mid, cam.pos)), tall, across, area: tall * (across[1] - across[0]), around: cam.pos.every((v, i) => v > lo[i] - 0.5 && v < hi[i] + 0.5), ...(copy ? { copy } : {}) }];
  });
}

/** Outside only when every corner is beyond the same side of the view. */
function inView(box: Vec3[], cam: { pos: Vec3; look: Vec3; fov: number }, aspect: number): boolean {
  const f = unit(sub(cam.look, cam.pos)), r = unit(cross(f, [0, 1, 0])), u = cross(r, f);
  const ty = Math.tan((cam.fov * Math.PI) / 360), tx = ty * aspect;
  const pts = box.map(p => { const d = sub(p, cam.pos); return [dot(d, r), dot(d, u), dot(d, f)]; });
  return !(
    pts.every(p => p[2] < 0.05) ||
    pts.every(p => p[0] > p[2] * tx) || pts.every(p => p[0] < -p[2] * tx) ||
    pts.every(p => p[1] > p[2] * ty) || pts.every(p => p[1] < -p[2] * ty)
  );
}

/** Ids of the characters, set pieces and props a shot sees. Checks both ends and five moments between. */
export function visibleIn(all: Scene, shot: Shot, aspect: number): Set<string> {
  const scene = inShot(all, shot.id);
  const seen = new Set<string>();
  // No 3D to look through: the shot says who is in it, or everything named in the scene counts.
  if (!has3D(scene) || shot.previs || segmentOf(scene, shot.id)?.previs) if (shot.cast) return new Set(shot.cast); else return new Set([...scene.characters, ...scene.set, ...scene.props].map(o => o.id));
  for (let i = 0; i < 7; i++) {
    const t = shot.t0 + ((shot.t1 - shot.t0) * i) / 6 - (i === 6 ? 1e-6 : 0), state = evaluate(scene, t), cam = cameraAt(shot, state);
    for (const c of scene.characters) if (!seen.has(c.id) && state.characters[c.id].visible && c.rig !== 'none' && inView(characterBox(c, state), cam, aspect)) seen.add(c.id);
    for (const p of scene.set) if (!seen.has(p.id) && inView(stillBox(p), cam, aspect)) seen.add(p.id);
    for (const p of scene.props) if (!seen.has(p.id)) { const s = state.props[p.id]; if (inView(p.fall ? pieceBox(p, s.pos, s.rot) : stillBox(p), cam, aspect)) seen.add(p.id); }
  }
  return seen;
}
