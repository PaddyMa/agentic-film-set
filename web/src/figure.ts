// The people of the previs: a jointed figure with a face, hands, clothes and hair. Joints and proportions match core/evaluate,
// which tells agents where hands and heads are, so change those together.
import * as THREE from 'three';
import type { Character } from '../../core/types.ts';
import type { CharacterState } from '../../core/evaluate.ts';
import { FINE, PILLAR } from '../../core/wear.ts';
import { Bag, castAll, std } from './solids.ts';
import { person } from './person.ts';

/** `close`: whether it is big enough in the picture to need every detail. */
export type Updater = (s: CharacterState, t: number, close?: boolean) => void;
const { PI, sin, cos, sign, abs, max, min } = Math;

// ---------- Surfaces ----------

/** One slice of a body: height, half width, half depth, how far forward its middle sits, and how boxy it is (2 = an ellipse). */
type Slice = [y: number, rx: number, rz: number, z?: number, boxy?: number];
type Point = [number, number, number];
const mix = (a: number, b: number, k: number) => a + (b - a) * k;

/** The slice at a height, with soft transitions between the given ones. Slices run from top to bottom. */
function at(slices: Slice[], y: number): Slice {
  let i = 0;
  while (i < slices.length - 2 && y < slices[i + 1][0]) i++;
  const k = min(1, max(0, (slices[i][0] - y) / (slices[i][0] - slices[i + 1][0] || 1))), get = (j: number, f: number) => { const s = slices[min(slices.length - 1, max(0, j))]; return (s[f] as number | undefined) ?? (f === 4 ? 2 : 0); };
  const soft = (f: number) => { const [a, b, c, d] = [get(i - 1, f), get(i, f), get(i + 1, f), get(i + 2, f)], m = (c - a) / 2, n = (d - b) / 2, k2 = k * k, k3 = k2 * k, v = (2 * k3 - 3 * k2 + 1) * b + (k3 - 2 * k2 + k) * m + (3 * k2 - 2 * k3) * c + (k3 - k2) * n; return min(max(a, b, c, d), max(min(a, b, c, d), v)); };
  return [y, soft(1), soft(2), soft(3), soft(4)];
}
/** A point on the body: angle 0 is the front, a quarter turn is the person's `r` side. */
function on(slices: Slice[], y: number, angle: number, off = 0): Point {
  const [, rx, rz, z, boxy] = at(slices, y), p = 2 / boxy!, s = sin(angle), c = cos(angle);
  return [(rx + off) * sign(s) * abs(s) ** p, y, z! + (rz + off) * sign(c) * abs(c) ** p];
}
/** A sheet of points becomes a mesh. */
function sheet(f: (u: number, v: number) => Point, nu: number, nv: number, closed = false): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], index: number[] = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { pos.push(...f(i / nu, j / nv)); uv.push(i / nu, j / nv); }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1; index.push(a, b, c, b, c + 1, c); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(index);
  g.computeVertexNormals();
  if (closed) { const n = g.getAttribute('normal'); for (let j = 0; j <= nv; j++) { const a = j * (nu + 1), b = a + nu, v = new THREE.Vector3(n.getX(a) + n.getX(b), n.getY(a) + n.getY(b), n.getZ(a) + n.getZ(b)).normalize(); n.setXYZ(a, v.x, v.y, v.z); n.setXYZ(b, v.x, v.y, v.z); } }
  return g;
}
/** The whole body, from the first slice to the last, closed at both ends. */
const loft = (slices: Slice[], off = 0, seg = 24) => { const top = slices[0][0], low = slices.at(-1)![0], rows = slices.length * 3; return sheet((u, v) => {
  const y = mix(top, low, min(1, max(0, (v * (rows + 2) - 1) / rows))), end = v === 0 || v === 1, p = on(slices, y, -u * PI * 2, off);
  return end ? [0, y, at(slices, y)[3]!] : p;
}, seg, rows + 2, true); };
/** A piece of cloth lying on the body, between two heights and, at each height, two angles. */
const patch = (slices: Slice[], y0: number, y1: number, range: (y: number) => [number, number], off: number, nu = 12, nv = 14) => sheet((u, v) => { const y = mix(y0, y1, v), [a, b] = range(y); return on(slices, y, mix(b, a, u), off); }, nu, nv);

const ball = (x: number, y: number, z: number, seg = 16) => new THREE.SphereGeometry(1, seg, Math.round(seg * 0.75)).scale(x, y, z);
const rod = (r: number, len: number) => new THREE.CapsuleGeometry(r, len, 4, 10);
const put = (g: THREE.BufferGeometry, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1)));

// ---------- Head ----------

/** The skull, from a direction to a point. `grow` makes hair and hats of the same form. */
function skull(x: number, y: number, z: number, grow = 0): Point {
  const low = max(0, -y), jaw = 1 - 0.3 * low ** 1.6;
  let px = x * 0.079 * jaw, py = y * 0.12, pz = z * (z > 0 ? 0.093 : 0.103) * (z > 0 ? 1 - 0.1 * low ** 2 : 1 - 0.42 * low ** 1.3) + 0.012 * low * (z > 0 ? 1 : 0.4);
  if (z > 0 && !grow) for (const s of [-1, 1]) { const d = ((x - 0.4 * s) / 0.24) ** 2 + ((y - 0.1) / 0.17) ** 2; pz -= 0.009 * Math.exp(-d); const cheek = ((x - 0.52 * s) / 0.25) ** 2 + ((y + 0.22) / 0.2) ** 2; pz += 0.004 * Math.exp(-cheek); }
  const l = Math.hypot(px, py, pz) || 1;
  return [px + (px / l) * grow, py + (py / l) * grow, pz + (pz / l) * grow];
}
/** A shell over the skull: from the top down to `low(angle)`, a height from 1 to -1. */
const shell = (grow: number | ((a: number, k: number) => number), low: (angle: number) => number, nu = 40, nv = 18) => sheet((u, v) => {
  const a = -u * PI * 2, y = cos(v * Math.acos(max(-0.98, min(0.98, low(a))))), r = Math.sqrt(max(0, 1 - y * y));
  return skull(sin(a) * r, y, cos(a) * r, typeof grow === 'number' ? grow : grow(a, v));
}, nu, nv, true);
/** 0 at the front, 1 at the back. */
const back = (a: number) => (1 - cos(a)) / 2;
/** Where hair ends: over the forehead, in front of the ears, down the neck. */
const hairline = (a: number, nape: number) => { const b = back(a); return b < 0.2 ? 0.66 - 0.4 * (b / 0.2) ** 2 : b < 0.5 ? mix(0.26, -0.12, (b - 0.2) / 0.3) : mix(-0.12, nape, min(1, (b - 0.5) / 0.3)); };

// ---------- The figure ----------

const TORSO: Slice[] = [[0.6, 0.052, 0.055, -0.012], [0.58, 0.064, 0.06, -0.012], [0.562, 0.118, 0.07, -0.012, 2], [0.54, 0.172, 0.078, -0.01, 2.1], [0.505, 0.196, 0.092, -0.006, 2.3], [0.45, 0.19, 0.108, 0, 2.5], [0.39, 0.177, 0.12, 0.006, 2.5], [0.29, 0.16, 0.114, 0.004, 2.4], [0.18, 0.146, 0.106, 0.002, 2.3], [0.08, 0.15, 0.11, 0, 2.3], [-0.03, 0.163, 0.118, -0.004, 2.3], [-0.07, 0.15, 0.108, -0.004, 2.3]];
const PELVIS: Slice[] = [[0.06, 0.15, 0.108, 0, 2.3], [-0.02, 0.164, 0.118, -0.005, 2.4], [-0.09, 0.168, 0.12, -0.008, 2.5], [-0.15, 0.13, 0.1, -0.004, 2.3], [-0.17, 0.07, 0.06]];
const widen = (s: Slice[], x: (y: number) => number, z: (y: number) => number, front = (_y: number) => 0): Slice[] => s.map(([y, rx, rz, dz = 0, b]) => [y, rx * x(y), rz * z(y), dz + front(y), b]);

const shade = (c: string, k: number) => { const v = new THREE.Color(c); return `#${(k < 1 ? v.multiplyScalar(k) : v.lerp(new THREE.Color('#ffffff'), k - 1)).getHexString()}`; };
const blend = (a: string, b: string, k: number) => `#${new THREE.Color(a).lerp(new THREE.Color(b), k).getHexString()}`;

/** Hats, glasses and glowing eyes. They fit the simple and the fine figures: both heads have the same size. */
export function headwear({ face, has, col, bodyC, skinC }: { face: THREE.Group; has: (...w: string[]) => boolean; col: Record<string, string>; bodyC: string; skinC: string }, given?: (o: THREE.Object3D, m: THREE.Material, g: THREE.BufferGeometry) => void, look?: (color: string, rough?: number, two?: boolean) => THREE.MeshStandardMaterial): void {
  if (!has('cap', 'beanie', 'helmet', 'peaked-cap', 'fedora', 'chef-hat', 'hood', 'eyes', 'glasses', 'sunglasses')) return;
  const bag = new Bag(), looks = new Map<string, THREE.MeshStandardMaterial>(), add = given ?? ((_o: THREE.Object3D, m: THREE.Material, g: THREE.BufferGeometry) => bag.add(g, m)), mat = look ?? ((color: string, rough = 0.88, two = false) => { const k = `${color} ${rough} ${two}`; if (!looks.has(k)) looks.set(k, std(color, rough, two ? { side: THREE.DoubleSide } : {})); return looks.get(k)!; });
  const hatC = col.hat ?? shade(bodyC, 0.9), hat = mat(hatC, 0.85, true), band = mat(col.band ?? shade(hatC, 0.5), 0.7, true);
  const ring = (y: number, grow: number, h: number, m: THREE.Material, tilt = 0) => add(face, m, put(sheet((u, v) => { const a = -u * PI * 2; return [sin(a) * (0.083 + grow), y + v * h, cos(a) * (0.101 + grow) - 0.004]; }, 40, 2, true), 0, 0, 0, tilt));
  const brim = (a0: number, a1: number, out: (k: number) => number, y: number, drop: (a: number) => number, m: THREE.Material, tilt = 0) => { for (const d of [0, 0.004]) add(face, m, put(sheet((u, v) => { const a = mix(a1, a0, u), w = out(u) * v; return [sin(a) * (0.086 + w), y + d + drop(a) * v, cos(a) * (0.104 + w) - 0.004]; }, 36, 5), 0, 0, 0, tilt)); };
  const crown = (prof: [number, number][], m: THREE.Material, squash = 1.2, tilt = 0, dent = 0) => add(face, m, put(sheet((u, v) => { const a = -u * PI * 2, k = v * (prof.length - 1), i = min(prof.length - 2, Math.floor(k)), q = k - i, e = q * q * (3 - 2 * q), w = mix(prof[i][0], prof[i + 1][0], q), y = mix(prof[i][1], prof[i + 1][1], e); return [sin(a) * w, y - dent * max(0, 1 - (sin(a) * w / 0.035) ** 2) * v ** 6, cos(a) * w * squash - 0.004]; }, 40, 24, true), 0, 0, 0, tilt));
  if (has('cap')) { add(face, hat, shell(0.018, a => 0.26 - 0.12 * back(a), 40, 14)); brim(-1.05, 1.05, u => 0.075 * sin(u * PI) ** 0.5, 0.032, a => -0.014 - 0.012 * abs(a), hat); }
  if (has('beanie')) { add(face, hat, shell((a, v) => 0.017 + 0.0015 * sin(a * 36), a => 0.24 - 0.3 * back(a), 120, 16)); ring(0.014, 0.016, 0.036, band, -0.14); }
  if (has('helmet')) { add(face, hat, shell(a => 0.03 + 0.006 * back(a), a => 0.2 - 0.3 * back(a), 40, 16)); brim(-PI, PI, () => 0.022, 0.012, a => -0.02 * back(a) - 0.004, hat, -0.12); }
  if (has('peaked-cap')) {
    ring(0.052, 0.006, 0.04, band, -0.1); crown([[0.09, 0.09], [0.128, 0.112], [0.134, 0.128], [0.12, 0.142], [0.06, 0.146], [0, 0.144]], hat, 1.14, -0.06);
    brim(-1.15, 1.15, u => 0.062 * sin(u * PI) ** 0.45, 0.056, a => -0.012 - 0.014 * abs(a), mat('#17130f', 0.2, true), 0); add(face, mat('#d9b04a', 0.3), put(ball(0.012, 0.015, 0.006, 10), 0, 0.09, 0.118)); add(face, mat('#d9b04a', 0.35), put(sheet((u, v) => { const a = mix(1.1, -1.1, u); return [sin(a) * 0.0925, 0.052 + v * 0.008, cos(a) * 0.111 - 0.004]; }, 20, 1), 0, 0.002, 0, -0.06));
  }
  if (has('fedora')) { crown([[0.092, 0.05], [0.094, 0.07], [0.09, 0.12], [0.078, 0.158], [0.05, 0.17], [0, 0.168]], hat, 1.22, -0.06, 0.026); ring(0.052, 0.01, 0.028, band, -0.06); brim(-PI, PI, () => 0.072, 0.05, a => 0.016 * abs(sin(a)) - 0.012 * cos(a), hat, -0.06); }
  if (has('chef-hat')) { ring(0.05, 0.004, 0.085, hat, -0.06); add(face, hat, sheet((u, v) => { const a = -u * PI * 2, k = sin(v * PI * 0.94), w = 0.088 + 0.046 * k * (v < 0.9 ? 1 : (1 - v) * 10), f = 1 + 0.05 * k * cos(a * 11); return v === 1 ? [0, 0.258, -0.014] : [sin(a) * w * f * (v > 0.75 ? 1 - ((v - 0.75) / 0.25) ** 2 : 1), 0.13 + 0.125 * sin(v * PI / 2), cos(a) * w * 1.12 * f * (v > 0.75 ? 1 - ((v - 0.75) / 0.25) ** 2 : 1) - 0.014]; }, 66, 16, true)); }
  if (has('hood')) { const cloth = mat(col.hat ?? bodyC, 0.95, true); add(face, cloth, sheet((u, v) => { const a = mix(0.62, PI * 2 - 0.62, u), th = mix(0.02, 2.5, v), q = sin(th), open = 1 - 0.0 * v; return [sin(a) * q * 0.128 * open, cos(th) * 0.158 + 0.006, cos(a) * q * 0.136 - 0.02 - 0.03 * back(a) * max(0, cos(th) + 0.2)]; }, 40, 22)); add(face, cloth, sheet((u, v) => { const a = -u * PI * 2, k = v * PI * 2, x = sin(a) * 0.1, y = cos(a) * 0.13 - 0.005, w = 0.012; return [x + sin(a) * w * cos(k), y + cos(a) * w * cos(k), 0.075 + 0.02 * cos(a) + w * sin(k)]; }, 40, 8, true)); }
  if (has('eyes')) for (const s of [-1, 1]) add(face, std(col.eyes ?? '#ffb030', 1, { emissive: '#ffa020', emissiveIntensity: 6 }), put(ball(0.017, 0.0145, 0.012, 14), 0.034 * s, 0.006, 0.0855, 0, 0.2 * s, 0.12 * s));
  if (has('glasses', 'sunglasses')) { const dark = has('sunglasses'), frame = mat(dark ? '#8a7440' : '#151515', 0.35), lens = dark ? std('#141414', 0.12, { metalness: 0.3 }) : std('#dfe8ee', 0.05, { transparent: true, opacity: 0.16, depthWrite: false });
    for (const s of [-1, 1]) { const w = dark ? [0.024, 0.0195] : [0.02, 0.0165]; add(face, frame, put(new THREE.TorusGeometry(1, dark ? 0.07 : 0.16, 8, 28).scale(w[0], w[1], 0.018), 0.032 * s, dark ? 0.007 : 0.01, 0.1, 0, 0.16 * s)); add(face, lens, put(ball(w[0], w[1], 0.003, 20), 0.032 * s, dark ? 0.007 : 0.01, 0.1, 0, 0.16 * s)); add(face, frame, put(rod(0.0022, 0.1), 0.069 * s, 0.018, 0.045, PI / 2, 0.22 * s)); }
    add(face, frame, put(rod(0.0024, 0.014), 0, 0.016, 0.1035, 0, 0, PI / 2)); }
  if (!given) bag.into(face);
}

/** One pillar from the ground to the neck, and a head that shows where it faces. Sitting or kneeling makes it lower, lying lays it down. */
function pillar(c: Character): { root: THREE.Group; update: Updater } {
  const color = c.colors?.body ?? '#8d8f92', m = std(color, 0.9), root = new THREE.Group(), post = new THREE.Group(), head = new THREE.Group(), up = new THREE.Vector3(0, 1, 0), foot = new THREE.Vector3(), neck = new THREE.Vector3();
  root.scale.setScalar((c.height ?? 1.7) / 1.7);
  post.add(new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.19, 1, 28).translate(0, 0.5, 0), m));
  head.add(new THREE.Mesh(ball(0.095, 0.125, 0.115).translate(0, 0.1, 0), m), new THREE.Mesh(ball(0.026, 0.034, 0.05, 12).translate(0, 0.09, 0.125), std(shade(color, 0.55), 0.9)));
  root.add(post, head);
  return {
    root,
    update(s) {
      const p = s.pose, lean = p.hipsX + p.spineX, lying = abs(p.hipsX) > 0.6;
      neck.set(0, p.hipsY + 0.6 * cos(lean), 0.6 * sin(lean));
      if (lying) foot.set(0, p.hipsY - 0.9 * cos(p.hipsX), -0.9 * sin(p.hipsX)); else foot.set(0, 0, 0);
      post.position.copy(foot);
      const way = neck.clone().sub(foot), long = way.length();
      post.scale.set(1, long, 1); post.quaternion.setFromUnitVectors(up, way.normalize());
      head.position.set(0, p.hipsY + 0.62 * cos(lean), 0.62 * sin(lean));
      head.rotation.set(lean + p.headX, p.headY, 0);
    },
  };
}

export function mannequin(c: Character, later?: (p: Promise<unknown>) => void): { root: THREE.Group; update: Updater } {
  if (c.attach?.includes(PILLAR)) return pillar(c);
  if (c.attach?.some(a => Object.hasOwn(FINE, a))) return person(c, later);
  const col = c.colors ?? {}, has = (...w: string[]) => w.some(a => c.attach?.includes(a)), real = !!(col.face || col.head);
  // Old files colour the head with the hair when the face has a colour of its own.
  const skinC = col.face ?? col.head ?? col.body ?? '#999999', hairC = col.hair ?? (col.face && col.head && col.head !== col.face ? col.head : '#3a2c22'), bodyC = col.body ?? '#999999';
  const looks = new Map<string, THREE.MeshStandardMaterial>(), mat = (color: string, rough = 0.88, two = false) => { const k = `${color} ${rough} ${two}`; if (!looks.has(k)) looks.set(k, std(color, rough, two ? { side: THREE.DoubleSide } : {})); return looks.get(k)!; };
  const dress = has('gown', 'skirt', 'long-skirt'), outer = has('jacket', 'coat', 'puffer'), topC = col.torso ?? bodyC, sleeveC = col.arm ?? topC, legC = col.legs ?? (dress ? (real ? shade(skinC, 0.92) : bodyC) : real ? shade(bodyC, 0.72) : bodyC), shirtC = has('collar', 'puffer') ? shade(topC, 0.8) : col.shirt ?? shade(topC, outer ? 1.7 : 1), shoeC = col.shoes ?? (real ? '#2b2420' : shade(bodyC, 0.7));
  const skin = mat(skinC, 0.62), top = mat(topC, has('puffer') ? 0.35 : 0.9), sleeve = mat(sleeveC, has('puffer') ? 0.35 : 0.9), leg = mat(legC, 0.92), hair = mat(hairC, 0.7, true);

  const root = new THREE.Group();
  root.scale.setScalar((c.height ?? 1.7) / 1.7);
  const joint = (parent: THREE.Object3D, x: number, y: number) => { const g = new THREE.Group(); g.position.set(x, y, 0); parent.add(g); return g; };
  const hips = joint(root, 0, 0.95), spine = joint(hips, 0, 0), head = joint(spine, 0, 0.62), bags = new Map<THREE.Object3D, Bag>();
  const add = (o: THREE.Object3D, m: THREE.Material, g: THREE.BufferGeometry) => { if (!bags.has(o)) bags.set(o, new Bag()); bags.get(o)!.add(g, m); };

  // ---- Body
  const wide = has('heavy') ? (y: number) => 1.12 + 0.12 * Math.exp(-(((y - 0.12) / 0.16) ** 2)) : has('slim') ? (y: number) => (y > 0.44 ? 0.95 : y > 0 ? 0.86 : 0.96) : () => 1, deep = has('heavy') ? (y: number) => 1.12 + 0.3 * Math.exp(-(((y - 0.12) / 0.16) ** 2)) : has('slim') ? () => 0.9 : () => 1;
  const torso = widen(TORSO, wide, deep), pelvis = widen(PELVIS, wide, deep), thick = has('puffer') ? 0.024 : has('coat') ? 0.016 : has('jacket') ? 0.011 : 0;
  add(hips, dress ? mat(bodyC) : leg, loft(pelvis));
  const waist = outer ? 0.05 : col.legs && !dress ? 0 : -1, upTo = (y: number) => [...torso.slice(1).filter(s => s[0] > y + 0.01), at(torso, y)], from = (y: number) => [at(torso, y), ...torso.filter(s => s[0] < y - 0.01)];
  add(spine, outer ? mat(shirtC) : top, loft(waist < -0.5 ? torso.slice(1) : upTo(waist)));
  if (waist > -0.5) add(spine, leg, loft(from(waist)));
  add(spine, skin, loft([[0.7, 0.05, 0.052, 0.006], [0.62, 0.049, 0.052, -0.004], [0.54, 0.056, 0.058, -0.012]]));
  // Collar and the opening of a shirt.
  if (real && !outer && !has('collar', 'scarf', 'cloak', 'hood')) add(spine, mat(shade(topC, 0.86), 0.9, true), sheet((u, v) => { const a = -u * PI * 2, f = 1 - back(a), lift = 0.022 + 0.022 * (1 - f); return [sin(a) * mix(0.066, 0.058, v), 0.572 + v * lift - 0.028 * f ** 4, -0.012 + cos(a) * mix(0.066, 0.06, v)]; }, 28, 3, true));
  if (has('collar')) add(spine, mat(shade(topC, 0.94), 0.9, true), sheet((u, v) => { const a = -u * PI * 2, w = 0.07 + 0.008 * v; return [sin(a) * w, 0.55 + v * 0.085, -0.008 + cos(a) * w]; }, 28, 4, true));
  if (real && !dress && !outer && col.legs) add(hips, mat('#2a211b', 0.5), loft([[0.024, 0.156, 0.113, 0, 2.3], [-0.008, 0.166, 0.121, -0.004, 2.3]].map(([y, a, b, z, k]) => [y, a * wide(0), b * deep(0), z, k] as Slice), 0.004));
  if (has('belt')) add(spine, mat(col.band ?? '#3a2a1c', 0.45), patch(torso, 0.085, 0.045, () => [-PI, PI], thick + 0.006, 40, 2));

  // ---- Jackets: a second skin that is open in front.
  if (outer) {
    const hem = has('coat') ? 0.03 : has('puffer') ? -0.1 : -0.13, cut: Slice[] = [...torso.slice(1, -2), [0, 0.166 * wide(0), 0.124 * deep(0), -0.002, 2.3], [-0.13, 0.178 * wide(0), 0.134 * deep(0), -0.004, 2.4]];
    // How far it stands open, in radians from the middle.
    const shut = has('collar') || has('puffer'), open = (y: number) => (shut ? 0 : y > 0.24 ? mix(0, 0.6, ((y - 0.24) / 0.33) ** 0.9) : y > 0.02 ? 0 : (0.02 - y) * 1.5);
    if (has('puffer')) for (let i = 0; i < 8; i++) { const y0 = 0.58 - i * 0.085, y1 = y0 - 0.085; add(spine, top, sheet((u, v) => { const y = mix(y0, y1, v), a = open(y); return on(cut, max(hem, y), mix(-a, a - PI * 2, u), thick * (0.55 + 0.45 * sin(v * PI))); }, 36, 6)); }
    else {
      add(spine, mat(topC, 0.9, true), sheet((u, v) => { const y = mix(0.584, hem, v), a = open(y); return on(cut, y, mix(-a, a - PI * 2, u), thick + (y < 0.04 ? 0.006 * sin(u * PI * 14) * (0.04 - y) * 6 : 0)); }, 44, 26));
      if (!shut) for (const s of [-1, 1]) {
        add(spine, mat(shade(topC, 0.84), 0.85, true), sheet((u, v) => { const y = mix(0.575, 0.25, v), a = open(y), w = v < 0.38 ? mix(0.26, 0.42, v / 0.38) : mix(0.34, 0.02, (v - 0.38) / 0.62); return on(cut, y, s * (s > 0 ? mix(a, a + w, u) : mix(a + w, a, u)), thick + 0.007); }, 6, 18));
        if (has('coat') || s > 0) for (let i = 0; i < 2; i++) add(spine, mat(shade(topC, 0.4), 0.4), put(ball(0.009, 0.009, 0.005, 8), ...on(cut, 0.19 - i * 0.1, (has('coat') ? 0.36 : 0.07) * s, thick + 0.004)));
      }
      if (!shut) add(spine, mat(shade(topC, 0.5), 0.9), patch(cut, 0.24, 0.02, () => [-0.012, 0.004], thick + 0.002, 2, 8));
      else add(spine, mat(shade(topC, 0.45), 0.5), patch(cut, 0.56, hem, () => [-0.03, 0.03], thick + 0.002, 2, 20));
      for (const s of [-1, 1]) add(spine, mat(shade(topC, 0.86), 0.9, true), patch(cut, 0.02, -0.004, () => (s > 0 ? [0.55, 1.15] : [-1.15, -0.55]), thick + 0.006, 6, 2));
    }
    if (has('puffer')) { add(spine, top, put(new THREE.TorusGeometry(0.072, 0.026, 10, 28).rotateX(PI / 2), 0, 0.588, -0.008)); add(spine, mat('#1a1a1a', 0.4), patch(cut, 0.56, hem, () => [-0.035, 0.035], thick + 0.003, 2, 20)); }
    else if (!has('collar')) add(spine, mat(shade(topC, 0.84), 0.85, true), sheet((u, v) => { const a = mix(-0.75, -(PI * 2 - 0.75), u), w = mix(0.064, 0.082, v); return [sin(a) * w, 0.61 - v * 0.05, -0.012 + cos(a) * w]; }, 24, 4));
  }
  if (has('tie')) { const face = thick * 0.2 + 0.005; if (!outer) add(spine, mat(shirtC), patch(torso, 0.565, 0.24, y => { const w = mix(0.06, 0.55, max(0, (y - 0.24) / 0.33)); return [-w, w]; }, 0.003)); add(spine, mat(col.tie ?? '#6b1f2a', 0.6, true), patch(torso, 0.55, 0.14, y => { const w = y > 0.525 ? 0.13 : mix(0.2, 0.09, min(1, max(0, (y - 0.17) / 0.36))) * (y < 0.17 ? (y - 0.14) / 0.03 : 1); return [-w, w]; }, face, 4, 24)); }
  if (has('apron')) add(spine, mat(col.apron ?? '#eeebe4', 0.95, true), patch(torso, 0.45, -0.06, y => { const w = y > 0.2 ? 0.75 : mix(1.5, 0.75, max(0, y - 0.05) / 0.15); return [-w, w]; }, thick + 0.012, 18, 18));
  if (has('scarf')) { const m = mat(col.scarf ?? '#8a3b32', 1); for (const [y, r] of [[0.59, 0.07], [0.612, 0.064]]) add(spine, m, put(new THREE.TorusGeometry(r, 0.02, 10, 28).rotateX(PI / 2), 0, y, -0.006, 0.12)); add(spine, m, put(new THREE.BoxGeometry(0.06, 0.26, 0.016, 2, 6, 1), 0.045, 0.45, 0.125 + thick, -0.06, 0, 0.08)); }
  if (has('cloak')) add(spine, mat(bodyC, 0.95, true), sheet((u, v) => { const a = mix(-0.25, -(PI * 2 - 0.25), u), y = mix(0.6, -0.62, v), r = v < 0.16 ? mix(0.075, 0.21, sin((v / 0.16) * PI / 2)) : mix(0.21, 0.36, (v - 0.16) / 0.84), fold = 1 + 0.07 * v * cos(a * 9 + 1); return [sin(a) * r * 1.08 * fold, y, cos(a) * r * 0.9 * fold - 0.01]; }, 72, 24));
  if (has('bag')) { const m = mat(col.bag ?? '#a8905c', 0.9), strap = mat(col.band ?? shade(col.bag ?? '#a8905c', 0.6), 0.8, true); const over = (u: number, w: number, s: number): Point => { const a = u * PI, y = mix(-0.09, 0.56, sin(a * 0.5 + 0.0001)), x = mix(-0.2, 0.09, u); const p = on(torso, min(0.565, y), 0, 0.02 + thick); return [x + w, y, s * (s > 0 ? p[2] * (1 - 0.35 * abs(x / 0.2) ** 2) : abs(p[2]) * (1 - 0.35 * abs(x / 0.2) ** 2) + 0.004)]; }; for (const s of [-1, 1]) add(spine, strap, sheet((u, v) => over(u, (v - 0.5) * 0.034, s), 20, 1)); add(spine, m, put(new THREE.BoxGeometry(0.075, 0.23, 0.3, 2, 2, 2), -0.225 - thick, -0.12, 0.01)); add(spine, mat(shade(col.bag ?? '#a8905c', 0.85), 0.9), put(new THREE.BoxGeometry(0.085, 0.12, 0.31), -0.228 - thick, -0.06, 0.01)); }
  if (has('backpack')) { const m = mat(col.bag ?? '#4a5a48', 0.9); add(spine, m, loft([[0.5, 0.07, 0.03, -0.17, 3], [0.47, 0.13, 0.065, -0.18, 3.4], [0.2, 0.15, 0.085, -0.19, 3.6], [0.06, 0.14, 0.075, -0.185, 3.4], [0.03, 0.09, 0.05, -0.18, 3]])); for (const s of [-1, 1]) add(spine, mat(shade(col.bag ?? '#4a5a48', 0.6), 0.9, true), patch(torso, 0.545, 0.16, () => (s > 0 ? [0.72, 0.95] : [-0.95, -0.72]), thick + 0.012, 3, 14)); }

  // ---- Arms and legs
  const limb = (s: number) => {
    const shoulder = joint(spine, 0.2 * s, 0.52), elbow = joint(shoulder, 0, -0.3), hip = joint(hips, 0.092 * s, -0.05), knee = joint(hip, 0, -0.45), puff = thick * 0.55;
    const upper: Slice[] = [[0.026, 0.006, 0.008, -0.004], [0.022, 0.02, 0.026, -0.004], [0.008, 0.037, 0.044, -0.003], [-0.018, 0.05, 0.056, -0.002], [-0.055, 0.055, 0.061], [-0.12, 0.052, 0.056], [-0.24, 0.044, 0.047], [-0.32, 0.041, 0.044], [-0.335, 0.025, 0.03]], fore: Slice[] = [[0.03, 0.028, 0.032], [0.01, 0.043, 0.046], [-0.07, 0.043, 0.047], [-0.17, 0.034, 0.038], [-0.205, 0.032, 0.036], [-0.208, 0.02, 0.022]];
    if (has('puffer')) { for (let i = 0; i < 4; i++) add(shoulder, sleeve, put(ball(0.052 + 0.013 * min(1, i), 0.054, 0.062 + 0.008 * min(1, i)), 0, -0.022 - i * 0.082)); for (let i = 0; i < 3; i++) add(elbow, sleeve, put(ball(0.062 - i * 0.004, 0.048, 0.066 - i * 0.004), 0, -0.02 - i * 0.07)); }
    else { add(shoulder, sleeve, loft(upper, puff, 20)); add(elbow, sleeve, loft(fore, puff, 20)); if (real) add(elbow, mat(shade(sleeveC, 0.88), 0.9), loft([[-0.178, 0.0345, 0.0385], [-0.206, 0.0335, 0.0375], [-0.209, 0.022, 0.025]], puff + 0.003, 18)); }
    // A hand hangs with the thumb in front, so it points up when the arm is bent.
    const hand = real ? skin : sleeve, hold = -0.26;
    if (!has(s > 0 ? 'no-hand-r' : 'no-hand-l')) {
      add(elbow, hand, loft([[-0.19, 0.022, 0.026], [-0.218, 0.019, 0.027], [-0.24, 0.0165, 0.036], [-0.275, 0.0155, 0.041, 0.002, 2.6], [-0.292, 0.012, 0.037, 0.001, 2.6], [-0.298, 0.006, 0.02]], 0, 16));
      for (let i = 0; i < 4; i++) { const z = 0.029 - i * 0.0185, len = [0.026, 0.031, 0.029, 0.021][i]; add(elbow, hand, put(rod(0.0088, len), -s * 0.003, hold - 0.05, z, 0, 0, -s * 0.2)); add(elbow, hand, put(rod(0.0078, len * 0.85), -s * 0.0135, hold - 0.05 - len - 0.007, z, 0, 0, -s * 0.55)); }
      add(elbow, hand, put(rod(0.0105, 0.03), -s * 0.006, hold - 0.004, 0.043, -0.6, 0, -s * 0.15)); add(elbow, hand, put(rod(0.009, 0.02), -s * 0.011, hold - 0.034, 0.057, -0.25, 0, -s * 0.3));
    }

    const bare = dress && !col.legs, w = bare ? 0.82 : 1, thigh: Slice[] = [[0.05, 0.05, 0.06, -0.006], [0.02, 0.082, 0.096, -0.006], [-0.1, 0.086, 0.094, -0.002], [-0.28, 0.07 * w, 0.077 * w, 0.002], [-0.42, 0.059 * w, 0.065 * w, 0.004], [-0.47, 0.055 * w, 0.06 * w, 0.004], [-0.485, 0.03, 0.035]];
    const shin: Slice[] = bare ? [[0.03, 0.03, 0.035, 0.004], [0, 0.045, 0.05, 0.004], [-0.12, 0.046, 0.053, -0.01], [-0.28, 0.034, 0.038, -0.006], [-0.4, 0.028, 0.034, -0.004], [-0.43, 0.02, 0.024]] : [[0.03, 0.035, 0.04, 0.004], [0, 0.056, 0.061, 0.004], [-0.13, 0.055, 0.063, -0.006], [-0.3, 0.05, 0.058, -0.004], [-0.415, 0.05, 0.062, 0], [-0.42, 0.03, 0.04]];
    add(hip, leg, loft(thigh, 0, 22)); add(knee, leg, loft(shin, 0, 20));
    if (has('boots')) add(knee, mat(shoeC, 0.45), loft([[-0.1, 0.058, 0.066, -0.006], [-0.12, 0.06, 0.068, -0.006], [-0.3, 0.052, 0.06, -0.004], [-0.42, 0.052, 0.064], [-0.445, 0.046, 0.06]], 0.005, 20));
    // The shoe is a body lying on its back, flat below.
    const shoe = loft([[0.175, 0.02, 0.014, 0, 2.3], [0.165, 0.036, 0.022, 0, 2.4], [0.12, 0.047, 0.029, 0.002, 2.6], [0.05, 0.043, 0.041, 0.01, 2.5], [-0.01, 0.037, 0.05, 0.018, 2.5], [-0.05, 0.036, 0.046, 0.014, 2.5], [-0.07, 0.022, 0.03, 0.01, 2.3]], 0, 20).applyMatrix4(new THREE.Matrix4().makeBasis(new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0)));
    const sp = shoe.getAttribute('position'); for (let i = 0; i < sp.count; i++) sp.setY(i, max(-0.024, sp.getY(i))); shoe.computeVertexNormals();
    add(knee, mat(shoeC, 0.5), put(shoe, 0, -0.444, 0.012));
    add(knee, mat(real ? shade(shoeC, 0.55) : shoeC, 0.8), put(new THREE.BoxGeometry(0.082, 0.012, 0.215), 0, -0.466, 0.058));
    return { shoulder, elbow, hip, knee };
  };
  const l = limb(-1), r = limb(1);

  // ---- Head. Its middle is 0.1 above the joint.
  const face = new THREE.Group(); face.position.y = 0.1; head.add(face);
  const put3 = (p: Point, out = 0): Point => [p[0], p[1], p[2] + out];
  if (!has('eyes')) add(face, skin, shell(0, () => -0.98, 44, 30)); else add(face, mat(shade(col.head ?? bodyC, 0.8), 0.9), shell(0, () => -0.98, 30, 20));
  add(face, skin, ball(0.03, 0.02, 0.03, 10).translate(0, -0.105, 0.012));
  if (!has('eyes')) {
    add(face, skin, put(new THREE.CapsuleGeometry(0.0085, 0.034, 4, 10).scale(1, 1, 1.1), 0, 0.002, 0.0965, -0.36)); add(face, skin, put(ball(0.0135, 0.0105, 0.0135, 12), 0, -0.02, 0.105)); for (const s of [-1, 1]) add(face, skin, put(ball(0.0075, 0.0065, 0.009, 8), 0.0105 * s, -0.0225, 0.099));
    for (const s of [-1, 1]) { add(face, skin, put(ball(0.0085, 0.029, 0.0175, 12), 0.08 * s, -0.004, -0.008, 0.12, 0.35 * s, 0)); }
  }
  if (has('face')) {
    const brow = mat(shade(hairC, 0.85), 0.9), lid = mat(shade(skinC, 0.9), 0.65), lips = mat(blend(skinC, '#a0453f', 0.42), 0.55);
    for (const s of [-1, 1]) {
      add(face, mat('#f3efe9', 0.35), put(ball(0.0155, 0.0095, 0.009, 14), 0.031 * s, 0.012, 0.0785, 0, 0.22 * s));
      add(face, mat('#33241a', 0.25), put(ball(0.0072, 0.0078, 0.004, 12), 0.0305 * s, 0.012, 0.0862, 0, 0.12 * s));
      add(face, lid, put(ball(0.0175, 0.0058, 0.0105, 12), 0.031 * s, 0.0205, 0.0785, 0, 0.22 * s, 0.05 * s));
      add(face, brow, put(rod(0.0042, 0.026).scale(1, 1, 0.7), 0.0325 * s, 0.0375, 0.0855, 0, 0.25 * s, PI / 2 + 0.07 * s));
    }
    add(face, lips, put(rod(0.0042, 0.034), 0, -0.0525, 0.0915, 0, 0, PI / 2)); add(face, lips, put(rod(0.0048, 0.023), 0, -0.0585, 0.0905, 0, 0, PI / 2));
  }
  if (has('beard')) add(face, hair, sheet((u, v) => { const a = mix(1.75, -1.75, u), y = mix(-0.28 - 0.1 * abs(sin(a)) * 0, -0.96, v), q = Math.sqrt(1 - y * y); const p = skull(sin(a) * q, a > -0.45 && a < 0.45 && v < 0.35 ? mix(-0.55, y, v / 0.35) : y, cos(a) * q, 0.011); return p; }, 24, 10));
  if (has('moustache', 'beard')) for (const s of [-1, 1]) { const k = has('beard') ? 0.7 : 1; add(face, hair, put(rod(0.0075 * k, 0.026).scale(1, 1, 0.8), 0.016 * s, -0.0415, 0.0965, 0, 0.3 * s, PI / 2 + 0.28 * s)); if (!has('beard')) add(face, hair, put(new THREE.ConeGeometry(0.006, 0.026, 8), 0.0385 * s, -0.0385, 0.088, 0, 0, -0.75 * s)); }

  // ---- Hair
  const hatted = has('cap', 'peaked-cap', 'fedora', 'beanie', 'chef-hat', 'helmet', 'hood'), tuft = (a: number, v: number) => (hatted ? 0.006 : 0.013 + 0.004 * sin(a * 7 + v * 5) + 0.003 * sin(a * 13 - v * 9));
  const long = has('long-hair', 'bob', 'bun', 'ponytail', 'braid'), haired = has('hair') || (long && !has('eyes')) || (!!col.face && !!col.head && col.head !== col.face) || (!!col.hair && !c.attach?.includes('eyes'));
  if (haired) {
    add(face, hair, shell((a, v) => tuft(a, v) * min(1, 3.2 * (1 - v) + 0.35), a => hairline(a, has('bob', 'long-hair') ? -0.75 : -0.62), 56, 18));
    if (has('bob', 'long-hair')) { const end = has('bob') ? -0.13 : -0.3; add(face, hair, sheet((u, v) => { const a = mix(1.15, PI * 2 - 1.15, u), y = mix(0.03, end, v), w = has('bob') ? 0.095 : mix(0.093, 0.118, v); return [sin(a) * w * (1 + 0.03 * sin(u * 40)), y, cos(a) * w * (1 + 0.03 * sin(u * 40)) - 0.012 - (has('bob') ? 0 : 0.03 * v)]; }, 60, 10)); }
    if (has('bun')) add(face, hair, put(ball(0.043, 0.04, 0.036), 0, 0.045, -0.128));
    if (has('ponytail')) { add(face, mat('#1c1a1a', 0.6), put(new THREE.TorusGeometry(0.015, 0.006, 8, 16), 0, -0.052, -0.112, 0.5)); add(face, hair, sheet((u, v) => { const a = -u * PI * 2, k = v * 0.3, q = 0.013 + 0.022 * sin(min(1, v * 1.25) * PI * 0.8); return [sin(a) * q * 1.15, -0.05 - k, -0.118 - 0.035 * sin(v * PI * 0.8) + cos(a) * q]; }, 16, 14, true)); }
  }
  if (has('braid')) for (let i = 0; i < 9; i++) add(face, hair, put(ball(0.03 - i * 0.0014, 0.027, 0.026 - i * 0.001, 12), 0.007 * (i % 2 ? 1 : -1), -0.062 - i * 0.036, -0.108 - 0.012 * sin(i * 0.6), 0, 0, 0.35 * (i % 2 ? 1 : -1)));

  // ---- On the head
  headwear({ face, has, col, bodyC, skinC }, add, mat);

  for (const [o, bag] of bags) bag.into(o);

  // ---- Skirts and the lower half of a coat follow the legs, sitting or walking.
  const sheets: ((p: CharacterState['pose']) => void)[] = [];
  const cloth = (m: THREE.Material, start: number, end: number, flare: number, [a0, a1]: [number, number], grow: number, folds: number) => {
    const whole = a0 - a1 > 6.28;
    const nu = 48, nv = 16, g = sheet(() => [0, 0, 0], nu, nv, whole), mesh = new THREE.Mesh(g, m), pos = g.getAttribute('position') as THREE.BufferAttribute;
    mesh.frustumCulled = false; hips.add(mesh);
    sheets.push(p => {
      const legs = [[p.lHipX, p.lKnX, -0.092], [p.rHipX, p.rKnX, 0.092]].map(([h, k, x]) => (s: number, real = false): Point => { const up = min(s, 0.45), low = max(0, s - 0.45), b = real ? h + k : min(h + k * 0.92, max(h, 0.7)); return [x, -0.05 - cos(h) * up - cos(b) * low, -sin(h) * up - sin(b) * low]; });
      for (let j = 0; j <= nv; j++) {
        const v = j / nv, s = mix(start, end, v), a = legs[0](max(0, s)), b = legs[1](max(0, s)), e = 0.02, a2 = legs[0](max(0, s) + e), b2 = legs[1](max(0, s) + e), mid = [(a[1] + b[1]) / 2 + (s < 0 ? -s : 0), (a[2] + b[2]) / 2], dy = (a2[1] + b2[1]) / 2 - (a[1] + b[1]) / 2, dz = (a2[2] + b2[2]) / 2 - (a[2] + b[2]) / 2, len = Math.hypot(dy, dz) || 1, n = [dz / len, -dy / len];
        // At the waist it lies on the body; further down it is as wide and deep as both legs need.
        const w = min(1, v * 4), rx = mix((j ? 0.17 : 0.149) * wide(0), 0.158 + 0.02 * wide(0) + flare * v ** 1.4, w) + grow, rz = mix((j ? 0.128 : 0.107) * deep(0), 0.128 + flare * v * 0.8 + max(0.5 * Math.hypot(a[1] - b[1], a[2] - b[2]), ...legs.map(l => min(1, max(0, s - 0.1) / 0.2) * max(0, abs(l(min(0.95, s * 1.9), true)[2] - mid[1]) * 1.25 - 0.03))), w) + grow, turn = min(1, max(0, s / 0.14));
        const ny = n[0] * turn, nz = mix(1, n[1], turn);
        for (let i = 0; i <= nu; i++) { const t = mix(a0, a1, i / nu), f = 1 + folds * v * cos(t * 10), c = sign(cos(t)) * abs(cos(t)) ** 0.75 * rz * f; pos.setXYZ(j * (nu + 1) + i, sign(sin(t)) * abs(sin(t)) ** 0.75 * rx * f, mid[0] + c * ny, mid[1] + c * nz); }
      }
      pos.needsUpdate = true; g.computeVertexNormals();
      if (whole) { const q = g.getAttribute('normal'); for (let j = 0; j <= nv; j++) { const i = j * (nu + 1); q.setXYZ(i + nu, q.getX(i), q.getY(i), q.getZ(i)); } }
    });
  };
  const ROUND: [number, number] = [0, -PI * 2];
  if (dress) { const m = mat(bodyC, 0.92, true); if (has('gown')) cloth(m, -0.1, 0.68, 0.11, ROUND, 0.004, 0.05); if (has('skirt')) cloth(m, -0.1, 0.47, 0.05, ROUND, 0.004, 0.03); if (has('long-skirt')) cloth(m, -0.1, 0.84, 0.13, ROUND, 0.004, 0.06); }
  if (has('coat')) cloth(mat(topC, 0.9, true), -0.12, 0.5, 0.05, [0, -PI * 2 + 0.06], 0.016, 0.025);
  if (has('apron')) cloth(mat(col.apron ?? '#eeebe4', 0.95, true), -0.08, 0.36, 0, [1.25, -1.25], 0.02 + thick, 0.02);
  castAll(root);
  // Under a long skirt a foot swings back only as far as the cloth goes.
  const under = has('gown', 'long-skirt'), bend = (hip: number, knee: number) => (under ? min(knee, max(0, 0.55 - hip)) : knee);
  const tail = has('tail') ? furTail(hips, col.tail) : null;

  return {
    root,
    update(s, t) {
      const p = s.pose;
      hips.position.y = p.hipsY; hips.rotation.x = p.hipsX;
      spine.rotation.x = p.spineX;
      head.rotation.set(p.headX, p.headY, 0);
      r.shoulder.rotation.set(p.rShX, 0, p.rShZ); r.elbow.rotation.x = p.rElX; r.hip.rotation.x = p.rHipX; r.knee.rotation.x = bend(p.rHipX, p.rKnX);
      l.shoulder.rotation.set(p.lShX, 0, p.lShZ); l.elbow.rotation.x = p.lElX; l.hip.rotation.x = p.lHipX; l.knee.rotation.x = bend(p.lHipX, p.lKnX);
      for (const f of sheets) f(p);
      tail?.(t, s.tail);
    },
  };
}

function furTail(parent: THREE.Object3D, color = '#999999') {
  // One tuft: a soft core with a ring of hairs that lie back over the next one.
  const bag = new Bag(), m = std(color, 1, { emissive: '#30343c', side: THREE.DoubleSide }), one = new THREE.Group();
  bag.add(ball(0.9, 0.9, 0.9, 12), m);
  for (let i = 0; i < 22; i++) { const a = i * 2.4, r = 0.62 + 0.2 * (i % 3) / 2; bag.add(put(new THREE.ConeGeometry(0.2, 1.5, 5).translate(0, 0.6, 0), cos(a) * r, -0.1, sin(a) * r, sin(a) * 0.34, 0, -cos(a) * 0.34), m); }
  bag.into(one);
  const fur = (one.children[0] as THREE.Mesh).geometry, tufts = Array.from({ length: 40 }, (_, i) => { const b = new THREE.Mesh(fur, m); b.userData.turn = i * 0.7; return b; }), up = new THREE.Vector3(0, 1, 0);
  for (const b of tufts) { b.castShadow = true; parent.add(b); }
  return (t: number, bristle: number) => {
    const sway = sin(t * 7) * 0.25, V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    const curve = new THREE.CatmullRomCurve3([V(0, -0.05, -0.1), V(0.05 + sway * 0.3, -0.25, -0.45), V(0.3 + sway, -0.05, -0.85), V(0.55 + sway, 0.35, -1), V(0.7 + sway * 1.2, 0.75, -0.85)]);
    // Fur: cones that point down the tail and overlap.
    tufts.forEach((b, i) => {
      const k = i / 39;
      b.position.copy(curve.getPoint(k)); b.quaternion.setFromUnitVectors(up, curve.getTangent(k)); b.rotateY(b.userData.turn);
      const w = (0.07 + 0.075 * sin(PI * min(1, k * 1.25)) - 0.035 * k) * (0.8 + 0.3 * bristle);
      b.scale.set(w, w * 1.15, w);
    });
  };
}
