// The bodies, faces and hair of the fine figures, as clay. Heights are measured from the hip joint, 0.95 m above the ground, for a 1.7 m person.
// The joints sit where core/evaluate has them. Only the shoulder is drawn a little further in, so that arms leave the body as they do in life.
import * as THREE from 'three';
import type { Vec3 } from '../../core/types.ts';
import { bar, body, carve, clamp, egg, join, lines, melt, meshOf, mix, paint, skinOf, step, strand, type Field, type Skin, type Slices } from './sculpt.ts';

const { abs, min, max, sin, cos, hypot, atan2, sign, PI } = Math;
export type Off = (x: number, y: number, z: number, off?: number) => number;

/** The same numbers every time for the same seed. */
export const dice = (seed: number) => { let s = (Math.floor(abs(seed)) % 2147483646) + 1; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; };
export const seedOf = (text: string) => { let h = 7; for (const c of text) h = (h * 31 + c.codePointAt(0)!) % 1000003; return h; };

export const HEAD = 0.72, SHOULDER = 0.52, ARM = 0.3, LEAN = 0.62, SPREAD = 0.045, WRIST = 0.485, ANKLE = 0.862, SOLE = 0.9;

export interface Build { woman: boolean; wide: number; belly: number; shoulder: number; limb: number }
export const buildOf = (has: (...w: string[]) => boolean): Build => ({ woman: has('woman'), wide: has('heavy') ? 1.12 : has('slim') ? 0.92 : 1, belly: has('heavy') ? 0.05 : 0, shoulder: has('woman') ? 0.152 : has('heavy') ? 0.188 : 0.176, limb: (has('woman') ? 0.84 : 1) * (has('heavy') ? 1.12 : has('slim') ? 0.92 : 1) });

const MAN: Slices = [[0.6, 0.056, 0.058, -0.012], [0.575, 0.075, 0.064, -0.014], [0.55, 0.118, 0.074, -0.014], [0.52, 0.15, 0.088, -0.01, 2.2], [0.47, 0.164, 0.104, -0.004, 2.4], [0.4, 0.162, 0.112, 0, 2.5], [0.32, 0.153, 0.108, 0, 2.4], [0.22, 0.142, 0.1, 0.002, 2.3], [0.13, 0.137, 0.097, 0.002, 2.3], [0.05, 0.144, 0.102, 0, 2.3], [-0.04, 0.158, 0.11, -0.004, 2.3], [-0.11, 0.156, 0.108, -0.006, 2.3], [-0.16, 0.12, 0.086, -0.004, 2.2], [-0.185, 0.06, 0.05]];
const WOMAN: Slices = [[0.6, 0.045, 0.047, -0.012], [0.575, 0.06, 0.052, -0.014], [0.55, 0.098, 0.06, -0.014], [0.52, 0.128, 0.072, -0.012, 2.2], [0.47, 0.138, 0.086, -0.008, 2.3], [0.4, 0.136, 0.092, -0.006, 2.3], [0.32, 0.127, 0.088, -0.004, 2.3], [0.23, 0.113, 0.08, 0, 2.2], [0.15, 0.108, 0.077, 0.002, 2.2], [0.07, 0.124, 0.088, 0, 2.2], [-0.02, 0.152, 0.104, -0.005, 2.2], [-0.09, 0.164, 0.11, -0.008, 2.2], [-0.15, 0.13, 0.09, -0.006, 2.2], [-0.185, 0.06, 0.05]];
const UPPER: Slices = [[0.045, 0.012, 0.016], [0.034, 0.034, 0.04, -0.004], [0.01, 0.052, 0.058, -0.003], [-0.03, 0.057, 0.064], [-0.08, 0.055, 0.062], [-0.15, 0.047, 0.054, 0.002], [-0.23, 0.041, 0.045, 0.002], [-0.3, 0.039, 0.041, -0.002], [-0.35, 0.041, 0.043, 0.001], [-0.41, 0.036, 0.04, 0.002], [-0.47, 0.028, 0.033, 0.001], [-0.52, 0.024, 0.03, 0.001]];
const LEG: Slices = [[0.06, 0.05, 0.06, -0.006], [0.02, 0.08, 0.092, -0.006], [-0.06, 0.09, 0.1, -0.004], [-0.16, 0.084, 0.093, 0], [-0.28, 0.071, 0.079, 0.002], [-0.4, 0.056, 0.063, 0.003], [-0.45, 0.053, 0.06, 0.005], [-0.5, 0.049, 0.056, 0.001], [-0.58, 0.052, 0.062, -0.01], [-0.67, 0.045, 0.054, -0.01], [-0.78, 0.033, 0.04, -0.005], [-0.85, 0.031, 0.04, -0.004], [-0.88, 0.028, 0.036, -0.004]];

export interface Anatomy { trunk: Off; arm: (s: number) => Off; leg: (s: number) => Off; foot: (s: number, bare: boolean) => Off; /** How far down the arm or leg a point is, and how far out. */ armAt: (s: number, x: number, y: number) => number; armOut: (s: number, x: number, y: number) => number; legAt: (s: number, x: number, y: number) => number; build: Build }
export function anatomy(b: Build): Anatomy {
  const scaled = (t: Slices, x: number, z: number, soft: (y: number) => number = () => 0): Slices => t.map(([y, rx, rz, dz = 0, p]) => [y, rx * x + soft(y) * 0.5, rz * z + soft(y) * 0.6, dz + soft(y) * 0.5, p]);
  const core = body(scaled(b.woman ? WOMAN : MAN, b.wide, b.wide, y => b.belly * Math.exp(-(((y - 0.1) / 0.13) ** 2)))), up = body(scaled(UPPER, b.limb, b.limb)), down = body(scaled(LEG, b.woman ? 0.95 * b.wide : b.wide, b.woman ? 0.95 * b.wide : b.wide)), neck = b.woman ? 0.0455 : 0.055 * Math.sqrt(b.wide);
  const trunk: Off = (x, y, z, off = 0) => {
    let d = core(x, y, z, off); const u = abs(x);
    if (y > 0.2 && y < 0.6) d = b.woman ? melt(d, egg(u - 0.064, y - 0.37, z - 0.06, 0.06 + off, 0.058 + off, 0.056 + off), 0.05) : melt(d, egg(u - 0.07, y - 0.4, z - 0.068, 0.078 + off, 0.06 + off, 0.045 + off), 0.05);
    if (y < 0.1) d = melt(d, egg(u - 0.074, y + 0.09, z + 0.05, 0.08 + off, 0.085 + off, 0.07 + off), 0.05);
    if (y > 0.4) { d = melt(d, bar(u, y, z, [0.03, 0.6, -0.022], [b.shoulder - 0.02, 0.53, -0.012], 0.024 + off, 0.03 + off), 0.05); d = melt(d, bar(x, y, z, [0, 0.52, -0.022], [0, 0.69, 0.002], neck + 0.004 + off, neck + off), 0.035); }
    return d;
  };
  const ac = cos(LEAN), aq = sin(LEAN), lc = cos(SPREAD), lq = sin(SPREAD);
  const armOut = (s: number, x: number, y: number) => (x - s * b.shoulder) * ac + (y - SHOULDER) * s * aq, armAt = (s: number, x: number, y: number) => (x - s * b.shoulder) * s * aq - (y - SHOULDER) * ac;
  const legOut = (s: number, x: number, y: number) => (x - s * 0.092) * lc + (y + 0.05) * s * lq, legAt = (s: number, x: number, y: number) => (x - s * 0.092) * s * lq - (y + 0.05) * lc;
  return {
    build: b, trunk,
    armAt, armOut, legAt,
    arm: s => (x, y, z, off = 0) => up(armOut(s, x, y), -armAt(s, x, y), z, off),
    leg: s => (x, y, z, off = 0) => down(legOut(s, x, y), -legAt(s, x, y), z, off),
    foot: (s, bare) => (x, y, z, off = 0) => {
      const v = -legAt(s, x, y), u = legOut(s, x, y) * s, k = b.woman ? 0.92 : 1; // u: towards the outer side
      let d = egg(u, v + 0.868, z + 0.03, 0.03 * k + off, 0.036 + off, 0.036 + off);
      d = melt(d, bar(u, v, z, [0, -0.85, 0.005], [0.002, -0.884, 0.1], 0.031 * k + off, 0.02 + off), 0.03);
      d = melt(d, egg(u - 0.002, v + 0.885, z - 0.105, 0.043 * k + off, 0.019 + off, 0.045 + off), 0.03);
      if (bare) for (let i = 0; i < 5; i++) d = melt(d, bar(u, v, z, [-0.03 + i * 0.0155, -0.886, 0.13 - i * i * 0.0022], [-0.031 + i * 0.0165, -0.8895, (i ? 0.168 : 0.176) - i * i * 0.0026], (i ? 0.0095 : 0.013) * k + off, (i ? 0.0085 : 0.012) * k + off), 0.006);
      else d = melt(d, egg(u + 0.003, v + 0.888, z - 0.145, 0.036 * k + off, 0.017 + off, 0.04 + off), 0.03);
      d = melt(d, bar(u, v, z, [0, -0.78, -0.004], [0, -0.86, 0], 0.031 * k + off, 0.032 * k + off), 0.03);
      return max(d, -SOLE - v);
    },
  };
}

// ---------- Hands ----------

/** A hand that hangs down from `y`, thumb in front. The palm looks at the body. */
export function hand(s: number, size: number, grip: boolean, cell: number): Skin {
  const F = [0.03, 0.0105, -0.0095, -0.0285], L = [0.036, 0.041, 0.038, 0.029], bones: [Vec3, Vec3, number, number][] = [];
  F.forEach((z, i) => {
    let p: Vec3 = [0.001, -0.088 + abs(i - 1.2) * 0.003, z], a = grip ? 0.5 : 0.12;
    for (let j = 0; j < 3; j++) { const len = L[i] * [1, 0.68, 0.52][j], q: Vec3 = [p[0] - sin(a) * len, p[1] - cos(a) * len, p[2] - (i - 1.3) * (grip ? 0 : 0.0016)]; bones.push([p, q, 0.0092 - j * 0.0009, 0.0086 - j * 0.0011]); p = q; a += grip ? [1.25, 1.1, 0][j] : [0.24, 0.2, 0][j]; }
  });
  const t: Vec3[] = grip ? [[-0.004, -0.022, 0.026], [-0.016, -0.05, 0.05], [-0.038, -0.074, 0.044], [-0.05, -0.088, 0.03]] : [[-0.003, -0.022, 0.026], [-0.01, -0.05, 0.052], [-0.015, -0.08, 0.063], [-0.02, -0.103, 0.064]];
  const f: Field = (x, y, z) => {
    x = (x * s) / size; y /= size; z /= size;
    let d = egg(x, y + 0.05, z - 0.001, 0.0155, 0.052, 0.042);
    d = melt(d, bar(x, y, z, [0, 0.03, 0], [0, -0.02, 0.001], 0.022, 0.022), 0.022);
    d = melt(d, egg(x + 0.007, y + 0.04, z - 0.022, 0.015, 0.03, 0.017), 0.015);
    for (const [a, b, r, q] of bones) d = melt(d, bar(x, y, z, a, b, r, q), 0.007);
    for (let i = 0; i < 3; i++) d = melt(d, bar(x, y, z, t[i], t[i + 1], 0.0125 - i * 0.0012, 0.0115 - i * 0.0014), 0.01);
    return d * size * 0.9;
  };
  return meshOf(f, [-0.09, -0.21, -0.06], [0.09, 0.02, 0.09], cell);
}

// ---------- Head ----------

export interface Face { jaw: number; chin: number; nose: number; wide: number; brow: number; cheek: number; lips: number; woman: boolean; old: number }
export const faceOf = (seed: number, woman: boolean, old: boolean): Face => { const r = dice(seed + 5), v = (a: number) => (r() + r() - 1) * a; return { jaw: 1 + v(0.1), chin: 1 + v(0.12), nose: 1 + v(0.16), wide: 1 + v(0.05), brow: 1 + v(0.2), cheek: 1 + v(0.3), lips: 1 + v(0.2), woman, old: old ? 1 : 0 }; };
export const EYE: Vec3 = [0.0312, 0.0085, 0.0655];

/** A head around its own middle, face towards +z: 0.15 wide, 0.24 high. */
export function headField(f: Face): Field {
  const w = f.woman ? 0.95 : 1, jaw = f.jaw * (f.woman ? 0.8 : 1), soft = f.woman ? 0.9 : 1, chinY = -0.099 - (f.chin - 1) * 0.05 + (f.woman ? 0.004 : 0), brow = (f.woman ? 0.0095 : 0.0135) * f.brow, lip = (f.woman ? 1.18 : 0.95) * f.lips, tip = 0.1035 + (f.nose - 1) * 0.03;
  return (x, y, z) => {
    const s = x; x = abs(x) / (w * f.wide);
    let d = egg(x, y - 0.03, z + 0.012, 0.0745, 0.088, 0.094);
    d = melt(d, egg(x, y + 0.016, z - 0.021, f.woman ? 0.0605 : 0.0635, 0.076, 0.063), 0.03); d = melt(d, egg(x - (f.woman ? 0.029 : 0.034), y + 0.043, z - 0.04, f.woman ? 0.021 : 0.024, 0.03, 0.026), 0.035);
    d = melt(d, bar(x, y, z, [0.049 * jaw + (f.woman ? 0.006 : 0), -0.046, 0.004], [0.013 * jaw, chinY + 0.005, 0.062], 0.0185, 0.0145), 0.035);
    d = melt(d, egg(x, y - chinY - 0.002, z - 0.067, 0.017 * jaw, 0.0145, 0.0155), 0.022);
    d = melt(d, egg(x, y + 0.055, z - 0.045, 0.04, 0.04, 0.04), 0.03);
    d = melt(d, egg(x - 0.044, y + 0.018, z - 0.053, 0.0215, 0.0165 * f.cheek, 0.0205), 0.036);
    d = melt(d, bar(x, y, z, [0.047, 0.031, 0.059], [0.006, 0.0295, 0.0805], brow * 0.85, brow), 0.022);
    d = carve(d, egg(x - EYE[0], y - 0.0085, z - 0.0925, 0.0205, 0.0115, 0.0135), 0.016);
    // Nose
    d = melt(d, bar(x, y, z, [0, 0.022, 0.0795], [0, -0.024, tip - 0.0025], 0.0064 * soft, 0.0078 * soft), 0.013);
    d = melt(d, egg(x, y + 0.0275, z - tip + 0.003, 0.0094 * soft, 0.0085 * soft, 0.0098), 0.008);
    d = melt(d, egg(x - 0.0104 * soft, y + 0.0305, z - 0.0925, 0.0058 * soft, 0.0064, 0.0088), 0.007);
    d = carve(d, egg(x - 0.006, y + 0.0385, z - 0.0955, 0.0032, 0.004, 0.0052), 0.004);
    // Mouth
    d = melt(d, egg(x, y + 0.061, z - 0.069, 0.029, 0.021, 0.021), 0.018);
    d = melt(d, bar(x, y, z, [0.0045, -0.0535, 0.0905], [0.0225, -0.0592, 0.0805], 0.005 * lip, 0.0022), 0.006);
    d = melt(d, bar(x, y, z, [0, -0.066, 0.0888], [0.0175, -0.0628, 0.0815], 0.0062 * lip, 0.0026), 0.007);
    d = carve(d, bar(x, y, z, [0, -0.0595, 0.0962], [0.0235, -0.0605, 0.0825], 0.0016), 0.004);
    if (f.old) { d = carve(d, bar(x, y, z, [0.0185, -0.032, 0.094], [0.031, -0.058, 0.082], 0.0012), 0.012); d = carve(d, bar(x, y, z, [0.012, -0.0085, 0.089], [0.032, -0.0135, 0.0825], 0.0004), 0.007); d = melt(d, egg(x - 0.036, y + 0.074, z - 0.042, 0.018, 0.02, 0.022), 0.02); }
    // Ears
    if (x > 0.05) { let e = egg(x - 0.0785, y - 0.002 - (z + 0.012) * 0.1, z + 0.012 + (y - 0.002) * 0.25, 0.0085, 0.0315, 0.0185); e = carve(e, egg(x - 0.0865, y - 0.006, z + 0.008, 0.006, 0.02, 0.0105), 0.006); d = melt(d, e, 0.009); }
    return (s === 0 ? d : d) * 0.94;
  };
}
/** Pushes a point onto the surface of a field, `off` metres above it. */
export function onto(f: Field, p: Vec3, off = 0, times = 5): Vec3 {
  let [x, y, z] = p; const e = 0.0008;
  for (let i = 0; i < times; i++) { const d = f(x, y, z) - off, a = f(x + e, y, z) - f(x - e, y, z), b = f(x, y + e, z) - f(x, y - e, z), c = f(x, y, z + e) - f(x, y, z - e), l = hypot(a, b, c) || 1; x -= (a / l) * d; y -= (b / l) * d; z -= (c / l) * d; }
  return [x, y, z];
}
export const normalAt = (f: Field, [x, y, z]: Vec3): Vec3 => { const e = 0.0015, a = f(x + e, y, z) - f(x - e, y, z), b = f(x, y + e, z) - f(x, y - e, z), c = f(x, y, z + e) - f(x, y, z - e), l = hypot(a, b, c) || 1; return [a / l, b / l, c / l]; };

const grid = (f: (u: number, v: number) => Vec3, nu: number, nv: number): Skin => {
  const g = new THREE.BufferGeometry(), pos: number[] = [], index: number[] = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) pos.push(...f(i / nu, j / nv));
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i; index.push(a, a + 1, a + nu + 1, a + 1, a + nu + 2, a + nu + 1); }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(index); g.computeVertexNormals();
  return skinOf(g);
};
const moved = (s: Skin, [x, y, z]: Vec3): Skin => { for (let i = 0; i < s.pos.length; i += 3) { s.pos[i] += x; s.pos[i + 1] += y; s.pos[i + 2] += z; } return s; };

export interface HeadParts { skin: Skin; white: Skin; iris: Skin; dark: Skin; brows: Skin }
/** The face with lips, lids, lashes and brows. Around the middle of the head. */
export function headParts(f: Face, cell: number, far: boolean): HeadParts {
  const field = headField(f), skin = meshOf(field, [-0.1, -0.135, -0.12], [0.1, 0.135, 0.125], far ? cell : 0.002, far ? undefined : [lines(-0.1, 0.1, cell, -0.034, 0.034, 0.002), lines(-0.135, 0.135, cell, -0.076, 0.016, 0.002), lines(-0.12, 0.125, cell, 0.066, 0.125, 0.0023)]);
  const lipC: Vec3 = f.woman ? [0.86, 0.5, 0.48] : [0.86, 0.62, 0.58];
  paint(skin, (x, y, z) => {
    const u = abs(x), line = -0.0597 - u * 0.03, edge = 0.0255, k = z > 0.07 ? step(edge, edge - 0.006, u) * step(0.0112, 0.0078, y > line ? (y - line) * (1.05 + u * 26) : (line - y) * (0.86 + u * 22)) : 0, mouth = z > 0.07 ? step(0.0021, 0.0004, abs(y - line + 0.0002)) * step(0.0255, 0.021, u) * 0.6 : 0;
    const flush = z > 0.03 ? 0.09 * Math.exp(-(((u - 0.042) / 0.018) ** 2) - ((y + 0.022) / 0.018) ** 2) + 0.05 * Math.exp(-((u / 0.012) ** 2) - ((y + 0.028) / 0.014) ** 2) : 0, deep = 0.1 * Math.exp(-(((u - EYE[0]) / 0.02) ** 2) - ((y - 0.012) / 0.012) ** 2) * (z > 0.04 ? 1 : 0);
    return [0, 1, 2].map(i => mix(1 - flush * [0.1, 1, 0.9][i] - deep * [0.7, 1, 0.9][i], lipC[i], k) * (1 - mouth)) as Vec3;
  });
  const whites: Skin[] = [], irises: Skin[] = [], darks: Skin[] = [], brows: Skin[] = [], R = 0.0136;
  for (const s of [-1, 1]) {
    const at: Vec3 = [EYE[0] * s * (f.woman ? 0.95 : 1) * f.wide, EYE[1], EYE[2]], tall = f.woman ? 1.1 : 0.94;
    whites.push(moved(skinOf(new THREE.SphereGeometry(R, far ? 8 : 20, far ? 6 : 14)), at));
    const disc = (r: number, out: number) => skinOf(new THREE.SphereGeometry(R + out, 18, 6, 0, PI * 2, 0, Math.asin(r / R)).rotateX(PI / 2));
    irises.push(moved(disc(0.0066, 0.0003), at)); darks.push(moved(disc(0.0026, 0.0006), at));
    if (far) continue;
    // Lids: parts of a slightly bigger ball, from the edge of the opening into the socket. `w` runs from the inner to the outer corner.
    const rim = (w: number, up: boolean) => { const c = Math.sqrt(max(0, 1 - (2 * w - 1) ** 2)); return up ? mix(0.0, 0.42 * tall, c ** 0.85) + 0.05 * w : -mix(0.0, 0.36, c ** 0.95) + 0.05 * w; }, lid = (r: number, w: number, a: number): Vec3 => { const t = mix(-1.0, 1.12, w) * s; return [sin(t) * cos(a) * r, sin(a) * r, cos(t) * cos(a) * r]; };
    for (const up of [true, false]) skin.color!.push(...addSkin(skin, moved(grid((u, v) => { const w = s > 0 === up ? u : 1 - u, a = rim(w, up); return lid(R + 0.0011 + 0.0009 * sin(min(1, v * 3) * PI * 0.5), w, mix(a, up ? 1.25 : -0.95, v)); }, 16, 6), at), up ? [0.9, 0.82, 0.8] : [0.95, 0.88, 0.86]));
    darks.push(moved(grid((u, v) => { const w = s > 0 ? u : 1 - u; return lid(R + 0.0014 + 0.0024 * v * (0.4 + w * 0.6) * (f.woman ? 1.5 : 0.6), w, rim(w, true) + mix(-0.05, 0.1, v)); }, 14, 1), at));
    const drop = ([x, y]: number[]): Vec3 => { let z = 0.125; for (let i = 0; i < 24; i++) z -= (field(x, y, z) - 0.0008) * 0.9; return [x, y, z]; }, line = (k: number): Vec3 => drop([mix(0.0125, 0.0515, k) * s, 0.0295 + (f.woman ? 0.0065 : 0.0035) * sin(k * PI * 0.72) - 0.0035 * k * k]);
    brows.push(strand(Array.from({ length: 9 }, (_, i) => line(i / 8)), k => (f.woman ? 0.0026 : 0.0042) * (0.55 + 0.75 * sin(min(1, 0.22 + k * 0.85) * PI)), 0.45, 6, p => normalAt(field, p)));
  }
  return { skin, white: join(whites), iris: join(irises), dark: join(darks), brows: brows.length ? join(brows) : { pos: [], nor: [], index: [] } };
}
function addSkin(to: Skin, s: Skin, color: Vec3): number[] { const base = to.pos.length / 3; for (const v of s.pos) to.pos.push(v); for (const v of s.nor) to.nor.push(v); for (const v of s.index) to.index.push(v + base); return Array.from({ length: s.pos.length }, (_, i) => color[i % 3]); }

// ---------- Hair ----------

const back = (a: number) => (1 - cos(a)) / 2;
/** How far down hair grows, by the angle from the front, in metres from the middle of the head. */
export const hairline = (a: number, low = -0.075) => { const b = back(a); return b < 0.16 ? 0.079 - 0.03 * (b / 0.16) ** 2 : b < 0.42 ? mix(0.049, -0.012, step(0.16, 0.42, b)) : mix(-0.012, low, step(0.42, 0.72, b)); };
const flowNoise = (r: () => number) => { const a = Array.from({ length: 5 }, () => [r() * 6, 20 + r() * 40, 20 + r() * 40, 20 + r() * 40]); return (x: number, y: number, z: number) => a.reduce((n, [p, u, v, w]) => n + sin(p + x * u + y * v + z * w), 0) / 5; };

export type Cut = 'short' | 'curly' | 'cropped' | 'long' | 'bob' | 'back' | 'none';
const tint = (s: Skin, k: number): Skin => { s.color = s.pos.map(() => k); return s; };
/** Hair as a cap and strands over it. `solid` = everything long hair falls on, around the middle of the head. */
export function hair(f: Face, cut: Cut, seed: number, far: boolean, solid: Field): Skin {
  if (cut === 'none') return { pos: [], nor: [], index: [] };
  const head = headField(f), r = dice(seed + 11), wild = flowNoise(r), out: Skin[] = [], low = cut === 'long' || cut === 'bob' ? -0.1 : -0.08;
  const lift = { short: 0.009, curly: 0.012, cropped: 0.0062, long: 0.011, bob: 0.011, back: 0.006 }[cut], ridge = (x: number, y: number, z: number) => { const w = atan2(x - (f.woman ? 0.006 : -0.022), y + 0.03 + (cut === 'back' ? (z + 0.02) * 0.4 : 0)); return cut === 'back' ? 0.0014 * sin(w * 46) : cut === 'short' ? 0.0052 * Math.sqrt(abs(sin(w * 7.5 + z * 15 + wild(x * 0.35, y * 0.35, z * 0.35) * 2.4))) - 0.003 + 0.0012 * sin(w * 34 + z * 30 + wild(x * 0.5, y * 0.5, z * 0.5) * 3) : 0.0012 * sin(w * 40); }, full = (x: number, y: number, z: number) => (cut === 'short' ? 0.7 + 1.5 * step(0.04, 0.115, y) + 0.9 * step(0.02, 0.075, z) * step(0.05, 0.085, y) : 1);
  // The cap ends in a soft edge: it gets thinner towards the hairline.
  const cap: Field = (x, y, z) => { const a = atan2(x, z + 0.012), over = y - hairline(a, low), t = lift * full(x, y, z) * step(-0.001, cut === 'short' ? 0.012 : 0.022, over + ridge(x, y, z) * 1.5) - 0.004; return max(head(x, y, z) - t - ridge(x, y, z) * step(0, 0.02, over), -over - 0.002) * 0.9; };
  out.push(tint(meshOf(cap, [-0.105, -0.13, -0.135], [0.105, 0.15, 0.115], far ? 0.009 : 0.0042), cut === 'cropped' || cut === 'back' || cut === 'short' ? 1 : 0.72));
  if (cut === 'cropped' || cut === 'back' || cut === 'short') return join(out);
  const part = f.woman || cut === 'long' ? 0.006 : -0.024, n = far ? 26 : { curly: 230, long: 150, bob: 120 }[cut];
  for (let i = 0; i < n; i++) {
    // Roots spread evenly over the scalp.
    const g = (i + 0.5) / n, a = i * 2.39996 + r() * 0.3, el = Math.acos(1 - g * (cut === 'curly' ? 1.18 : 0.82)), q: Vec3 = [sin(el) * sin(a) * 0.08, cos(el) * 0.115 + 0.012, sin(el) * cos(a) * 0.1 - 0.012], root = onto(head, q, 0.003), over = root[1] - hairline(atan2(root[0], root[2] + 0.012), low);
    if (over < 0.002) continue;
    const side = root[0] > part ? 1 : -1, pts: Vec3[] = [root], long = cut === 'long' ? 0.42 + r() * 0.1 : cut === 'bob' ? 0.2 + r() * 0.03 : 0.03 + r() * 0.02, m = far ? 7 : cut === 'long' ? 22 : cut === 'bob' ? 13 : 7, ds = long / (m - 1), ph = r() * 6.28, amp = 0.35 + r() * 0.3, up = (cut === 'long' || cut === 'bob' ? 0.012 : 0.007) + r() * 0.009;
    let p = root, dir: Vec3 = [0, 0, 0];
    for (let j = 1; j < m; j++) {
      const k = j / (m - 1), low0 = step(0.06, -0.06, p[1]); let v: Vec3;
      if (cut === 'long' || cut === 'bob') { // The parting ends at the crown: at the back hair falls straight over the neck.
        const near = step(0.075, 0.02, abs(p[0])) * (1 - low0) * (1 - step(-0.02, -0.07, p[2])); v = [side * (1.1 * near + 0.1 * (1 - near)) + sin(ph * 0.35 + j * 1.05) * amp * low0 * 1.15, -0.35 - low0 * 1.2 - (1 - near) * 0.8, (p[2] > 0.03 ? -0.75 : -0.25) * (1 - low0) + cos(ph * 0.5 + j * 0.9) * amp * low0 * 0.8]; }
      else { const w = wild(p[0], p[1], p[2]); v = [p[0] * 6 + sin(ph + j * 1.9) * 0.9, 0.15 - k * 1.2 + w, p[2] * 4 + cos(ph + j * 1.9) * 0.9]; }
      const l = hypot(...v) || 1; dir = [mix(dir[0], v[0] / l, 0.6), mix(dir[1], v[1] / l, 0.6), mix(dir[2], v[2] / l, 0.6)];
      const d = hypot(...dir) || 1; p = [p[0] + (dir[0] / d) * ds, p[1] + (dir[1] / d) * ds, p[2] + (dir[2] / d) * ds];
      const want = up * (cut === 'curly' ? sin(min(1, k * 1.15 + 0.15) * PI) * 1.1 + 0.002 : 1), at = solid(...p);
      // On the head hair lies close. Further down it only must not sink in.
      if (at < want || (p[1] > -0.03 && at < 0.05)) p = onto(solid, p, mix(at, want, at < want ? 1 : 0.7), 2);
      // Nothing falls over the face.
      if ((cut === 'long' || cut === 'bob') && p[2] > 0.03 && p[1] < 0.05 && p[1] > -0.12 && abs(p[0]) < 0.068) p = [sign(p[0] || side) * 0.068, p[1], p[2]];
      pts.push(p);
    }
    if (pts.length < 3) continue;
    const thick = cut === 'long' || cut === 'bob' ? 0.0105 + r() * 0.0055 : 0.0062 + r() * 0.003, tone = 0.82 + r() * 0.36;
    out.push(tint(strand(pts, k => thick * (0.45 + 0.55 * min(1, k * 5)) * Math.sqrt(max(0.0001, 1 - k ** 3.2)) + 0.0004, cut === 'long' || cut === 'bob' ? 0.42 : 0.5, far ? 4 : 6, q => normalAt(solid, q)), tone));
  }
  return join(out);
}
/** A knot at the back, a plait, or a tail. */
export function tied(kind: 'bun' | 'braid' | 'ponytail'): Skin {
  const out: Skin[] = [];
  if (kind === 'bun') for (let i = 0; i < 4; i++) out.push(strand(Array.from({ length: 26 }, (_, j) => { const a = (j / 25) * PI * 2.1 + i * 1.6, q = 0.026 - i * 0.0035 + 0.004 * sin(j * 0.7 + i); return [cos(a) * q, 0.012 + sin(a) * q, -0.118 - 0.006 * i - 0.006 * sin(a * 2 + i)] as Vec3; }), k => 0.0125 * Math.sqrt(sin(clamp(k, 0.02, 0.98) * PI)) + 0.003, 0.9, 7));
  if (kind === 'braid') for (let i = 0; i < 3; i++) out.push(strand(Array.from({ length: 46 }, (_, j) => { const k = j / 45, a = k * 26 + (i * PI * 2) / 3, w = 0.016 * (1 - 0.4 * k); return [cos(a) * w, -0.035 - k * 0.42, -0.108 - 0.016 * sin(k * 3) + sin(a * 2) * w * 0.45] as Vec3; }), k => 0.0135 * (1 - 0.45 * k) * (k > 0.96 ? 0.6 : 1), 0.75, 7));
  if (kind === 'ponytail') for (let i = 0; i < 14; i++) { const a = i * 2.4, q = 0.012 * Math.sqrt(i / 14) * 1.4; out.push(strand(Array.from({ length: 12 }, (_, j) => { const k = j / 11; return [cos(a) * q * (1 + k), 0.005 - k * 0.27, -0.112 - 0.035 * sin(k * 2.4) + sin(a) * q] as Vec3; }), k => 0.0095 * Math.sqrt(1 - k ** 3) + 0.001, 0.6, 6)); }
  return join(out);
}
export type Beard = 'full' | 'short' | 'goatee' | 'moustache';
export function beard(f: Face, kind: Beard, seed: number, far: boolean): Skin {
  const head = headField(f), r = dice(seed + 23), wild = flowNoise(r), thick = kind === 'full' ? 0.014 : kind === 'short' ? 0.0038 : 0.0052;
  const field: Field = (x, y, z) => {
    const u = abs(x), jaw = min(1, max(0, (-0.03 - y) / 0.03));
    // Cheeks up to a line from the ear to the corner of the mouth, the lips stay free.
    let line = y - mix(-0.046, 0.004, step(0.026, 0.07, u)); const lips = 0.0128 - hypot(u * 0.52, y + 0.0615), lash = max(abs(y + 0.0455 + u * u * 6) - 0.0052, u - 0.027);
    let region = kind === 'moustache' ? lash : kind === 'goatee' ? min(max(max(line, lips), u - 0.026), lash) : min(max(line, lips), lash);
    region = max(region, -0.016 - z); line = thick * step(0.004, -0.012, region) * (kind === 'full' ? 0.5 + jaw : 1);
    return max(head(x, y, z) - line - 0.0009 * sin(x * 420 + wild(x, y, z) * 4) * step(0.002, -0.006, region), region) * 0.85;
  };
  return meshOf(field, [-0.095, -0.15, -0.025], [0.095, -0.005, 0.125], far ? 0.008 : 0.0032);
}
