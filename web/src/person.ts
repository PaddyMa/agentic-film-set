// The fine figures: one body that bends, a face, hands with fingers, clothes with folds. Same joints as figure.ts, so everything in core/evaluate holds.
import * as THREE from 'three';
import type { Character, Vec3 } from '../../core/types.ts';
import type { CharacterState } from '../../core/evaluate.ts';
import { castAll, std } from './solids.ts';
import { headwear, type Updater } from './figure.ts';
import { anatomy, ANKLE, ARM, beard, buildOf, dice, faceOf, hair, hand, HEAD, headField, headParts, LEAN, normalAt, onto, seedOf, SHOULDER, SOLE, SPREAD, tied, WRIST, type Anatomy, type Cut } from './anatomy.ts';
import { bar, carve, clamp, egg, join, melt, meshOf, mix, ribbon, skinOf, step, strand, type Field, type Skin } from './sculpt.ts';

const { abs, min, max, sin, cos, sign, hypot, atan2, PI } = Math;
/** The larger of the two, with a round edge. */
const most = (a: number, b: number, k: number) => -melt(-a, -b, k);
type Pose = CharacterState['pose'];
type Has = (...w: string[]) => boolean;

// ---------- Joints ----------

const HIPS = 0, WAIST = 1, SPINE = 2, NECK = 3, SKULL = 4, side = (s: number) => (s > 0 ? 5 : 14), BONES = 23;
// Each side: half shoulder, upper arm, half elbow, forearm, half hip, thigh, half knee, shin, foot. The half joints turn half as far and keep a bend round.
const T = (x: number, y: number, z = 0) => new THREE.Matrix4().makeTranslation(x, y, z), RX = (a: number) => new THREE.Matrix4().makeRotationX(a), RZ = (a: number) => new THREE.Matrix4().makeRotationZ(a), E = (x: number, y: number, z: number) => new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(x, y, z));

function restOf(a: Anatomy): THREE.Matrix4[] {
  const m = Array.from({ length: BONES }, () => new THREE.Matrix4());
  m[NECK] = T(0, 0.6); m[SKULL] = T(0, 0.62);
  for (const s of [1, -1]) {
    const o = side(s), sh = T(s * a.build.shoulder, SHOULDER).multiply(RZ(s * LEAN)), hip = T(s * 0.092, -0.05).multiply(RZ(s * SPREAD));
    m[o] = sh; m[o + 1] = sh.clone(); m[o + 2] = sh.clone().multiply(T(0, -ARM)); m[o + 3] = m[o + 2].clone();
    m[o + 4] = hip; m[o + 5] = hip.clone(); m[o + 6] = hip.clone().multiply(T(0, -0.45)); m[o + 7] = m[o + 6].clone(); m[o + 8] = hip.clone().multiply(T(0, -ANKLE));
  }
  return m;
}
const Q = new THREE.Quaternion(), ID = new THREE.Quaternion(), ONE = new THREE.Vector3(1, 1, 1);
/** Where every joint is in a pose, measured from the feet. */
function posed(a: Anatomy, p: Pose, under: boolean, out: THREE.Matrix4[]) {
  const hips = T(0, p.hipsY).multiply(RX(p.hipsX)), spine = hips.clone().multiply(RX(p.spineX)), half = (q: THREE.Quaternion, k = 0.5) => new THREE.Matrix4().makeRotationFromQuaternion(ID.clone().slerp(q, k));
  out[HIPS].copy(hips); out[WAIST].copy(hips).multiply(RX(p.spineX / 2)); out[SPINE].copy(spine);
  const nod = new THREE.Quaternion().setFromEuler(new THREE.Euler(p.headX, p.headY, 0));
  out[NECK].copy(spine).multiply(T(0, 0.6)).multiply(half(nod, 0.45)); out[SKULL].copy(spine).multiply(T(0, 0.62)).multiply(new THREE.Matrix4().makeRotationFromQuaternion(nod));
  for (const s of [1, -1]) {
    const o = side(s), k = s > 0 ? 'r' : 'l', shX = p[`${k}ShX`], shZ = p[`${k}ShZ`], elX = p[`${k}ElX`], hiX = p[`${k}HipX`], kn = under ? min(p[`${k}KnX`], max(0, 0.55 - hiX)) : p[`${k}KnX`];
    // The elbow and the hand are exactly where core/evaluate says. The upper arm leans towards them from the drawn shoulder.
    const R = new THREE.Quaternion().setFromEuler(new THREE.Euler(shX, 0, shZ)), from = new THREE.Vector3(s * a.build.shoulder, SHOULDER, 0), elbow = new THREE.Vector3(0, -ARM, 0).applyQuaternion(R).add(new THREE.Vector3(s * 0.2, 0.52, 0)), d = elbow.clone().sub(from).normalize(), q = Q.setFromUnitVectors(new THREE.Vector3(0, -1, 0).applyQuaternion(R), d).clone().multiply(R);
    const F = R.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), elX)), at = (v: THREE.Vector3, r: THREE.Quaternion) => spine.clone().multiply(new THREE.Matrix4().compose(v, r, ONE));
    const rest = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, s * 0.35));
    out[o].copy(at(from, rest.slerp(q, 0.55))); out[o + 1].copy(at(from, q)); out[o + 2].copy(at(elbow, q.clone().slerp(F, 0.5))); out[o + 3].copy(at(elbow, F));
    const hip = hips.clone().multiply(T(s * 0.092, -0.05)), thigh = hip.clone().multiply(RX(hiX)), knee = thigh.clone().multiply(T(0, -0.45));
    out[o + 4].copy(hip).multiply(RX(hiX / 2)); out[o + 5].copy(thigh); out[o + 6].copy(knee).multiply(RX(kn / 2)); out[o + 7].copy(knee).multiply(RX(kn));
    // The sole looks for the ground.
    const tilt = p.hipsX + hiX + kn, flat = clamp(-tilt, -0.45, 0.4) * (abs(p.hipsX) > 0.8 ? 0.4 : 1);
    out[o + 8].copy(out[o + 7]).multiply(T(0, -ANKLE + 0.45)).multiply(RX(flat));
  }
}

type Weights = [bone: number, weight: number][];
const across = (t: number, c: number, h: number, a: number, m: number, b: number): Weights => { const u = clamp((t - c) / h, -1, 1); return u < 0 ? [[a, -u], [m, 1 + u]] : [[m, 1 - u], [b, u]]; };
/** Which joints a point of the body or of tight clothes follows. */
const weigher = (a: Anatomy) => (x: number, y: number, z: number): Weights => {
  const parts: [number, () => Weights][] = [[a.trunk(x, y, z), () => (y < 0.35 ? across(y, 0.06, 0.11, HIPS, WAIST, SPINE) : across(y, 0.605, 0.035, SPINE, NECK, SKULL))]], s = x < 0 ? -1 : 1, o = side(s);
  if (y < 0.62 && abs(x) > 0.05) { const v = a.armAt(s, x, y); if (v > -0.08) parts.push([a.arm(s)(x, y, z), () => (v < 0.16 ? across(v, 0.0, 0.08, SPINE, o, o + 1) : across(v, ARM, 0.05, o + 1, o + 2, o + 3))]); }
  if (y < 0.05) for (const q of abs(x) < 0.03 ? [1, -1] : [s]) { const v = a.legAt(q, x, y), i = side(q); parts.push([v > 0.8 ? 0 : a.leg(q)(x, y, z), () => (v < 0.24 ? across(v, 0.02, 0.11, HIPS, i + 4, i + 5) : v < 0.7 ? across(v, 0.45, 0.065, i + 5, i + 6, i + 7) : [[i + 7, 1 - step(0.835, 0.88, v)], [i + 8, step(0.835, 0.88, v)]])]); }
  const low = min(...parts.map(q => q[0])), out = new Map<number, number>();
  for (const [d, w] of parts) { const k = Math.exp(-(d - low) / 0.013); if (k > 0.01) for (const [b, n] of w()) out.set(b, (out.get(b) ?? 0) + n * k); }
  return [...out];
};

// ---------- What is built once and shared by everybody who wears the same ----------

type Role = 'skin' | 'top' | 'sleeve' | 'under' | 'legs' | 'shoes' | 'sole' | 'hair' | 'brows' | 'white' | 'iris' | 'dark' | 'trim' | 'band' | 'sash' | 'shawl' | 'hat' | 'armor' | 'jewel' | 'gloves' | 'visor' | 'glassy';
type Piece = { role: Role; skin: Skin; on?: number | ((x: number, y: number, z: number) => Weights); at?: Vec3; only?: string };
/** One kind of cloth or skin, ready to be put on. */
export interface Sewn { role: Role; only?: string; pos: Float32Array; nor: Float32Array; index: Uint32Array; bone: Uint8Array; weight: Float32Array; color?: Float32Array }
/** What a tailor has to know: which half, what is worn, which colours were chosen (not which colour), and who it is. */
export interface Order { part: 'body' | 'head'; attach: string[]; chosen: string[]; seed: number }
export function sew({ part, attach, chosen, seed }: Order): Sewn[] {
  const has: Has = (...w) => w.some(q => attach.includes(q)), a = anatomy(buildOf(has)), weigh = weigher(a), col = Object.fromEntries(chosen.map(k => [k, '#888888'])), groups = new Map<string, Piece[]>();
  for (const p of part === 'body' ? dress(has, a, seed, col) : headOf(has, a, seed, col)) if (p.skin.pos.length) { const g = `${p.role}|${p.only ?? ''}`; groups.set(g, [...(groups.get(g) ?? []), p]); }
  return [...groups.values()].map(ps => joined(ps, weigh));
}
function joined(pieces: Piece[], weigh: (x: number, y: number, z: number) => Weights): Sewn {
  const n = pieces.reduce((m, p) => m + p.skin.pos.length, 0), pos = new Float32Array(n), nor = new Float32Array(n), index = new Uint32Array(pieces.reduce((m, p) => m + p.skin.index.length, 0)), bone = new Uint8Array((n / 3) * 4), weight = new Float32Array((n / 3) * 4), color = pieces.some(p => p.skin.color) ? new Float32Array(n).fill(1) : undefined; let v = 0, f = 0;
  for (const { skin: s, on, at = [0, 0, 0] } of pieces) {
    nor.set(s.nor, v * 3); if (s.color) color!.set(s.color, v * 3);
    for (const i of s.index) index[f++] = i + v;
    for (let i = 0; i < s.pos.length; i += 3, v++) {
      const x = s.pos[i] + at[0], y = s.pos[i + 1] + at[1], z = s.pos[i + 2] + at[2]; pos[v * 3] = x; pos[v * 3 + 1] = y; pos[v * 3 + 2] = z;
      const w = (typeof on === 'number' ? [[on, 1]] as Weights : (on ?? weigh)(x, y, z)).sort((p, q) => q[1] - p[1]).slice(0, 4), sum = w.reduce((m, q) => m + q[1], 0) || 1;
      w.forEach((q, k) => { bone[v * 4 + k] = q[0]; weight[v * 4 + k] = q[1] / sum; });
    }
  }
  return { role: pieces[0].role, only: pieces[0].only, pos, nor, index, bone, weight, color };
}

type Lot = { geometry: THREE.BufferGeometry; role: Role; only?: string };
const toLot = (l: Sewn): Lot => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(l.pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(l.nor, 3)); g.setIndex(new THREE.BufferAttribute(l.index, 1)); g.setAttribute('skinIndex', new THREE.BufferAttribute(l.bone, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(l.weight, 4)); if (l.color) g.setAttribute('color', new THREE.BufferAttribute(l.color, 3)); return { geometry: g, role: l.role, only: l.only }; };
const made = new Map<string, Lot[]>(), underway = new Map<string, Promise<Lot[]>>(), waiting = new Map<number, { ok: (l: Sewn[]) => void; no: (e: Error) => void }>();
let shop: Worker[] | null = null, count = 0;
/** The same clothes on the same body are made once: at hand already, or on the way. */
function wear(key: string, order: Order): Lot[] | Promise<Lot[]> {
  const have = made.get(key) ?? underway.get(key); if (have) return have;
  const keep = (l: Sewn[]) => { const lots = l.map(toLot); if (made.size > 240) made.delete(made.keys().next().value!); made.set(key, lots); underway.delete(key); return lots; };
  if (typeof Worker === 'undefined') return keep(sew(order));
  shop ??= Array.from({ length: max(1, min(6, (navigator.hardwareConcurrency ?? 4) - 2)) }, () => { const w = new Worker(new URL('./tailor.ts', import.meta.url), { type: 'module' }); w.onmessage = (e: MessageEvent<{ id: number; lots?: Sewn[]; error?: string }>) => { const q = waiting.get(e.data.id); waiting.delete(e.data.id); if (e.data.lots) q?.ok(e.data.lots); else q?.no(new Error(e.data.error)); }; w.onerror = e => { for (const q of waiting.values()) q.no(new Error(e.message || 'the worker could not start')); waiting.clear(); }; return w; });
  // If the workers fail, the page makes it itself.
  const id = count++, p = new Promise<Sewn[]>((ok, no) => { waiting.set(id, { ok, no }); shop![id % shop!.length].postMessage({ id, key, order }); }).catch(e => { console.warn('A figure was made without a worker:', e); return sew(order); }).then(keep);
  underway.set(key, p); return p;
}

/** Everything that bends with the body. */
function dress(has: Has, a: Anatomy, seed: number, col: Record<string, string>): Piece[] {
  const far = has('crowd'), C = far ? 0.019 : 0.0112, F = far ? 0.013 : 0.0062, out: Piece[] = [], { trunk } = a, r = dice(seed), R = Array.from({ length: 8 }, () => r() * 6.28);
  const gown = has('gown', 'skirt', 'long-skirt', 'robe'), coat = has('coat'), tunic = has('jacket') || coat, open = tunic && has('open'), armored = has('armor'), bareArms = has('sleeveless'), rolled = has('rolled-sleeves'), barefoot = has('barefoot') || has('sandals'), boots = has('boots') || armored;
  const add = (role: Role, f: Field, lo: Vec3, hi: Vec3, cell = C, on?: Piece['on']) => out.push({ role, skin: meshOf((x, y, z) => f(x, y, z) * 0.88, lo, hi, cell), on });
  // Borders are bands laid on what is below them. A cast finds the surface from outside.
  const cast = (f: Field, from: Vec3, to: Vec3): Vec3 => { let [x, y, z] = from; const l = hypot(...to), d = to.map(v => v / l); for (let i = 0; i < 40; i++) { const q = f(x, y, z); if (q < 0.0004) break; const k = max(0.0008, q * 0.8); x += d[0] * k; y += d[1] * k; z += d[2] * k; } return [x, y, z]; };
  const lay = (role: Role, f: Field, line: (k: number) => Vec3, across: (k: number) => Vec3, n: number, thick: number, on?: Piece['on'], o?: Parameters<typeof ribbon>[5]) => out.push({ role, skin: ribbon(f, line, across, far ? Math.ceil(n / 3) : n, thick, o), on });
  const around = (role: Role, f: Field, y: (w: number) => number, h: number, thick: number, on?: Piece['on'], m = 2) => lay(role, f, k => { const w = k * PI * 2; return cast(f, [sin(w) * 0.42, y(w), cos(w) * 0.42], [-sin(w), 0, -cos(w)]); }, () => [0, h, 0], 90, thick, on, { closed: true, m });
  const onArm = (s: number, u: number, v: number, z: number): Vec3 => [s * a.build.shoulder + u * cos(LEAN) + v * s * sin(LEAN), SHOULDER + u * s * sin(LEAN) - v * cos(LEAN), z];
  const cuff = (role: Role, f: Field, v: number, h: number, thick: number) => { for (const s of [1, -1]) lay(role, f, k => { const w = k * PI * 2, c = onArm(s, 0, v, 0), p = onArm(s, sin(w) * 0.12, v, cos(w) * 0.12); return cast(f, p, [c[0] - p[0], c[1] - p[1], -p[2]]); }, () => [s * sin(LEAN) * h, -cos(LEAN) * h, 0], 36, thick, undefined, { closed: true }); };
  const neckR = (a.build.woman ? 0.062 : 0.073) + (has('collar') ? 0 : 0.006), collarRing = (role: Role, f: Field, r1: number, h: number, thick: number, on?: Piece['on']) => lay(role, f, k => { const w = k * PI * 2; return cast(f, [sin(w) * r1, 0.72, cos(w) * r1 - 0.014], [0, -1, 0]); }, k => [sin(k * PI * 2) * h, 0, cos(k * PI * 2) * h], 60, thick, on, { closed: true });
  /** Cloth creases: at the bend of the arm, at the waist, across the chest. */
  const creases = (x: number, y: number, z: number, v: number) => far ? 0 : (has('breastplate') || armored ? 0 : 0.0021) * sin(y * 46 + x * 21 + R[0]) * sin(x * 33 - z * 27 + R[1]) + (v > 0.12 && v < 0.5 ? 0.0021 * sin(v * 88 + z * 46 * (x < 0 ? -1 : 1) + R[2]) * (0.6 + 0.4 * sin(z * 60 + v * 31 + R[3])) * Math.exp(-(((v - 0.31) / 0.05) ** 2)) + 0.0011 * sin(v * 112 + z * 30 + R[3]) * step(0.41, 0.47, v) : 0);
  const ARMS: [Vec3, Vec3] = [[-0.62, 0, -0.16], [0.62, 0.66, 0.2]], BODY: [Vec3, Vec3] = [[-0.62, -0.3, -0.2], [0.62, 0.7, 0.22]];
  /** Chest and sleeves, `off` metres above the skin, sleeves to `long`. */
  const shirt = (off: number, loose: number, long: number, sleeves = true): Field => (x, y, z) => {
    let d = abs(x) < 0.34 ? trunk(x, y, z, off) : 1, v = -1;
    if (sleeves) { const s = x < 0 ? -1 : 1; v = a.armAt(s, x, y); if (abs(x) > 0.04 && y < 0.64) d = melt(d, max(a.arm(s)(x, y, z, off + loose * step(0.02, 0.2, v) * (1 - 0.35 * step(0.36, 0.48, v))), v - long), 0.035); }
    return d - creases(x, y, z, v);
  };
  /** The hole for the neck. */
  const neckline = (x: number, y: number, z: number) => { const d = max(min(neckR + (has('collar') ? 0 : 0.009) - hypot(x, z + 0.014), y - 0.5), y - 0.614); return has('low-neck') ? max(d, -egg(x, y - 0.555, z - 0.1, 0.085, 0.1, 0.09)) : d; };

  // ---- Skin: neck, hands, and whatever is bare.
  add(has('visor') ? 'gloves' : 'skin', (x, y, z) => { let d = max(trunk(x, y, z), (bareArms || has('low-neck') ? 0.36 : 0.47) - y, abs(x) - (bareArms || has('low-neck') ? 0.17 : 0.115)); if (bareArms || rolled) { const s = x < 0 ? -1 : 1, v = a.armAt(s, x, y); const arm = max(a.arm(s)(x, y, z), v - 0.5, (rolled ? 0.2 : -0.2) - v); d = bareArms ? max(melt(trunk(x, y, z), arm, 0.035), 0.3 - y - 0.4 * max(0, abs(x) - 0.15) * 4) : min(d, arm); } return max(d, y - 0.67); }, bareArms || rolled ? [-0.62, 0.05, -0.16] : [-0.18, 0.34, -0.16], bareArms || rolled ? [0.62, 0.7, 0.16] : [0.18, 0.7, 0.16], far ? C : 0.0085);
  const glove = has('gloves') || armored ? 'gloves' : 'skin';
  for (const s of [1, -1]) if (!has(s > 0 ? 'no-hand-r' : 'no-hand-l')) for (const grip of [false, true]) {
    const skin = hand(s, (a.build.woman ? 0.9 : 1.02), grip, far ? 0.0095 : 0.0044), m = T(s * a.build.shoulder, SHOULDER).multiply(RZ(s * LEAN)).multiply(T(0, -WRIST)), v = new THREE.Vector3(), n = new THREE.Vector3();
    for (let i = 0; i < skin.pos.length; i += 3) { v.set(skin.pos[i], skin.pos[i + 1], skin.pos[i + 2]).applyMatrix4(m); n.set(skin.nor[i], skin.nor[i + 1], skin.nor[i + 2]).transformDirection(m); skin.pos[i] = v.x; skin.pos[i + 1] = v.y; skin.pos[i + 2] = v.z; skin.nor[i] = n.x; skin.nor[i + 1] = n.y; skin.nor[i + 2] = n.z; }
    out.push({ role: glove, skin, on: side(s) + 3, only: `${s > 0 ? 'r' : 'l'}-${grip ? 'closed' : 'open'}` });
  }

  // ---- Legs, shoes
  const legLong = boots ? 0.6 : has('short-trousers') ? 0.62 : 0.845, bareLegs = gown && !col.legs;
  const legs = (off: number, loose: number, from: number, long: number): Field => (x, y, z) => { let d = 1; for (const s of abs(x) < 0.06 ? [1, -1] : [x < 0 ? -1 : 1]) { const v = a.legAt(s, x, y); d = min(d, max(a.leg(s)(x, y, z, off + loose * step(0.1, 0.35, v) * (1 + 0.6 * step(0.5, 0.85, v))), v - long)); } if (y > -0.25) d = melt(d, max(trunk(x, y, z, off), y - from), 0.03); const v = -y - 0.05; return d - (far ? 0 : 0.0032 * sin(v * 95 + x * 20 + R[4]) * (Math.exp(-(((v - 0.46) / 0.06) ** 2)) + 0.7 * step(0.66, 0.82, v) + 0.6 * Math.exp(-(((v - 0.03) / 0.05) ** 2)))); };
  const LEGS: [Vec3, Vec3] = [[-0.26, -0.96, -0.2], [0.26, 0.1, 0.2]];
  if (bareLegs) add('skin', (x, y, z) => max(legs(0, 0, 0, 0.88)(x, y, z), y + (has('skirt') ? 0.3 : 0.5)), LEGS[0], LEGS[1], C); else add('legs', legs(armored ? 0.004 : 0.008, armored || boots ? 0.002 : 0.011, 0.055, legLong), LEGS[0], LEGS[1]);
  for (const s of [1, -1]) {
    const foot = a.foot(s, barefoot), lo: Vec3 = [s > 0 ? 0.03 : -0.24, -0.97, -0.13], hi: Vec3 = [s > 0 ? 0.24 : -0.03, -0.3, 0.24], along = (x: number, y: number) => a.legAt(s, x, y);
    if (barefoot || bareLegs) add('skin', (x, y, z) => max(foot(x, y, z), 0.78 - along(x, y)), lo, hi, far ? 0.014 : 0.0056);
    if (has('short-trousers') && !bareLegs) add('skin', (x, y, z) => { const v = along(x, y); return max(a.leg(s)(x, y, z), 0.55 - v, v - 0.84); }, lo, hi, C);
    if (!barefoot) {
      const top = boots ? 0.5 : 0.815;
      add('shoes', (x, y, z) => { const v = along(x, y); let d = foot(x, y, z, 0.007); if (boots) d = melt(d, max(a.leg(s)(x, y, z, 0.011 + 0.006 * step(0.62, 0.52, v)), v - 0.87), 0.02); return max(d, top - v, v - SOLE + 0.011) - (far || !boots ? 0 : 0.0016 * sin(v * 90 + R[5]) * step(0.7, 0.8, v)); }, lo, hi, far ? 0.014 : 0.0072);
      add('sole', (x, y, z) => { const v = along(x, y), heel = step(0.045, 0.03, z); return max(foot(x, y + 0.004, z, 0.0095), SOLE - 0.013 - 0.012 * heel - v); }, [lo[0], -0.97, lo[2]], [hi[0], -0.88, hi[2]], far ? 0.014 : 0.0062);
    }
    if (has('sandals')) { add('shoes', (x, y, z) => max(foot(x, y + 0.004, z, 0.007), SOLE - 0.01 - along(x, y)), [lo[0], -0.97, lo[2]], [hi[0], -0.88, hi[2]], F); add('shoes', (x, y, z) => { const v = along(x, y); return max(foot(x, y, z, 0.0035), min(abs(z - 0.095 + (v - 0.88) * 0.5) - 0.008, abs(z - 0.035 - (v - 0.86) * 0.9) - 0.007, abs(v - 0.825) - 0.007)); }, lo, [hi[0], -0.7, hi[2]], F); }
  }

  // ---- Chest and sleeves
  const sleeveEnd = bareArms ? 0 : rolled ? 0.265 : has('short-sleeves') ? 0.17 : 0.482, loose = has('loose') ? 0.016 : tunic || armored ? 0.002 : gown ? 0.004 : 0.008, base = armored ? 0.005 : 0.0065, waist = gown ? -0.03 : tunic ? -0.02 : has('tunic') ? -0.24 : -0.015;
  // Under a jacket only the part that shows is made: a hidden sleeve would come through when the arm moves.
  const gap = (y: number) => (open ? 0.03 + 0.055 * step(0.25, 0.55, y) + 0.05 * step(0.1, -0.13, y) : has('collar') ? 0 : y > 0.24 ? 0.115 * ((y - 0.24) / 0.33) ** 0.85 : 0), hidden = (x: number, y: number, z: number) => min(max(abs(x) - gap(y) - 0.045, -0.02 - z), 0.5 - y);
  const blouse = shirt(base, loose, sleeveEnd, !bareArms), split = !!col.arm && !bareArms;
  const torso: Field = (x, y, z) => { let d = max(blouse(x, y, z), neckline(x, y, z), waist - y); if (has('tunic') && y < 0) d = max(d, waist - y); if (tunic) d = max(d, hidden(x, y, z)); if (bareArms) { const s = x < 0 ? -1 : 1; d = carve(d, a.arm(s)(x, y, z, 0.012) + max(0, -a.armAt(s, x, y) - 0.03) * 0.5, 0.01); } return d; }, isArm = (x: number, y: number) => 0.028 - a.armAt(x < 0 ? -1 : 1, x, y);
  const topRole: Role = tunic ? 'under' : 'top';
  if (!has('collar') && !has('low-neck') && (!col.trim || tunic || armored)) collarRing(topRole, blouse, neckR + 0.0165, 0.0175, 0.0034);
  if (split && !tunic) { add('top', (x, y, z) => max(torso(x, y, z), -isArm(x, y)), ...BODY); add('sleeve', (x, y, z) => max(torso(x, y, z) - 0.0008, isArm(x, y)), ...ARMS); } else add(topRole, torso, ...BODY);
  if (rolled) for (const s of [1, -1]) add(split ? 'sleeve' : topRole, (x, y, z) => { const v = a.armAt(s, x, y); return max(a.arm(s)(x, y, z, 0.021 + 0.0025 * sin((v - 0.235) * 200)), abs(v - 0.255) - 0.024); }, s > 0 ? [0.1, 0.1, -0.12] : [-0.5, 0.1, -0.12], s > 0 ? [0.5, 0.5, 0.12] : [-0.1, 0.5, 0.12], F);

  // ---- Jackets and coats
  const hem = coat ? -0.05 : -0.135, JO = coat ? 0.019 : 0.0165;
  const cut0 = shirt(JO, 0.007, 0.462), cut: Field = (x, y, z) => cut0(x, y, z) - (coat || abs(x) > 0.24 ? 0 : 0.012 * step(0.02, -0.13, y)), jacket: Field = (x, y, z) => { let d = max(cut(x, y, z), hem - y, neckline(x, y, z)); if (z > 0) { const w = gap(y); if (w > 0) d = max(d, (w - abs(x)) * 0.9); } return d; };
  if (tunic) {
    if (split) { add('top', (x, y, z) => max(jacket(x, y, z), -isArm(x, y)), ...BODY); add('sleeve', (x, y, z) => max(jacket(x, y, z) - 0.001, isArm(x, y)), ...ARMS); } else add('top', jacket, ...BODY, far ? C : 0.0098);
    if (!has('collar')) for (const s of [1, -1]) { // Lapels, or a border when it stands open.
      const top = 0.55, wide = (y: number) => (open && has('epaulettes') ? 0.008 : mix(0.004, 0.024, step(0.25, 0.43, y)) * step(0.62, 0.52, y) + 0.004), from = open ? hem : 0.25;
      lay(open && col.trim ? 'trim' : 'top', cut, k => { const y = mix(top, from, k); return cast(cut, [s * (gap(y) + wide(y)), y, 0.34], [0, 0, -1]); }, k => [wide(mix(top, from, k)), 0, 0], 40, 0.0035);
    }
    if (!open) lay('top', cut, k => { const y = mix(has('collar') ? 0.555 : 0.26, hem, k); return cast(cut, [0.012, y, 0.34], [0, 0, -1]); }, () => [0.013, 0, 0], 40, 0.0026);
  }
  if (has('collar')) {
    const high = 0.648, N = { near: 0.0145, thick: tunic ? 0.0125 : 0.0115 };
    const collar: Field = (x, y, z) => { const n = bar(x, y, z, [0, 0.52, -0.02], [0, 0.69, -0.002], a.build.woman ? 0.0495 : 0.059, a.build.woman ? 0.048 : 0.0565); return max(abs(n - N.near) - N.thick / 2, 0.54 - y - 0.45 * max(0, z), y - high + (z > 0 ? 0.55 * z : 0.05 * z), z > 0 ? 0.0065 + (y - 0.57) * 0.12 - abs(x) : -1); };
    add('top', collar, [-0.1, 0.49, -0.12], [0.1, 0.67, 0.1], F);
    if (col.trim) {
      const wall: Field = (x, y, z) => bar(x, y, z, [0, 0.52, -0.02], [0, 0.69, -0.002], a.build.woman ? 0.0495 : 0.059, a.build.woman ? 0.048 : 0.0565) - N.near - N.thick / 2, rim = (w: number): Vec3 => { let y = high; for (let i = 0; i < 4; i++) { const p = cast(wall, [sin(w) * 0.2, y, cos(w) * 0.2 - 0.008], [-sin(w), 0, -cos(w)]); y = high - (p[2] > 0 ? 0.55 : 0.05) * p[2]; } return cast(wall, [sin(w) * 0.2, y - 0.006, cos(w) * 0.2 - 0.008], [-sin(w), 0, -cos(w)]); };
      lay('trim', wall, k => rim(mix(0.13, PI * 2 - 0.13, k)), () => [0, 0.0055, 0], 60, 0.0018, undefined, { m: 2 });
      for (const s of [1, -1]) lay('trim', wall, k => { const y = mix(0.572, 0.608, k); return cast(wall, [s * (0.0125 + (y - 0.57) * 0.12), y, 0.2], [0, 0, -1]); }, () => [0.0042, 0, 0], 10, 0.0018);
    }
  }
  if (col.trim) {
    const outer = tunic ? cut : blouse;
    if (!bareArms) { cuff('trim', outer, tunic ? 0.45 : sleeveEnd - 0.009, 0.0085, 0.0024); if (tunic && !far) cuff('trim', outer, 0.418, 0.003, 0.0022); }
    if (tunic && !coat) around('trim', cut, () => hem + 0.007, 0.0065, 0.0024);
    if (tunic && !open && has('collar') && !far) for (const x of [-0.0055, 0.0295]) lay('trim', cut, k => cast(cut, [x, mix(0.55, hem, k), 0.34], [0, 0, -1]), () => [0.0028, 0, 0], 40, 0.0044);
    if (!tunic && !has('collar') && !armored && !has('low-neck')) collarRing(topRole, blouse, neckR + 0.0165, 0.0175, 0.003), collarRing("trim", blouse, neckR + 0.0125, 0.009, 0.0052);
  }
  if (has('buttons')) { const outer = tunic ? cut : blouse; for (let i = 0; i < 7; i++) for (const s of [-1, 1]) { const y = 0.5 - i * 0.082, p = onto(outer, [s * (0.035 + 0.03 * step(0.1, 0.5, y)), y, 0.16], 0.002); out.push({ role: 'trim', skin: skinOf(new THREE.SphereGeometry(0.0085, 12, 8).scale(1, 1, 0.6)), at: p, on: SPINE }); } }

  // ---- What lies over it
  const over = coat || tunic ? JO + 0.003 : base + 0.004, girt = over + (has('shawl') ? 0.0135 : 0);
  if (has('belt')) {
    const y0 = gown ? 0.115 : 0.06, h = has('wide-belt') ? 0.045 : 0.021, under: Field = (x, y, z) => trunk(x, y, z, girt), dip = (w: number) => y0 - 0.014 * cos(w) * (gown ? 1 : 0);
    around('band', under, dip, h, 0.0055, undefined, 5);
    if (col.trim) { for (const q of [1, -1]) around('trim', under, w => dip(w) + q * (h - 0.005), 0.0046, 0.0078); const p = onto((x, y, z) => trunk(x, y, z, girt + 0.006), [0, y0 - 0.012, 0.2]); out.push({ role: 'trim', skin: meshOf((x, y, z) => max(abs(x) * 0.8 + abs(y) - h * 1.25, abs(z) - 0.007), [-0.09, -0.08, -0.02], [0.09, 0.08, 0.02], 0.0045), at: p, on: WAIST }); if (has('jewels')) out.push({ role: 'jewel', skin: skinOf(new THREE.SphereGeometry(0.014, 14, 10).scale(0.8, 1.2, 0.6)), at: [p[0], p[1], p[2] + 0.007], on: WAIST }); }
  }
  if (has('jewels')) { const outer = tunic ? cut : blouse; for (const [y, k] of [[0.548, 0.011], [0.47, 0.013]]) { const p = onto(outer, [0, y, 0.16], 0.004); out.push({ role: 'jewel', skin: skinOf(new THREE.SphereGeometry(k, 14, 10).scale(0.8, 1.2, 0.6)), at: p, on: SPINE }, { role: 'trim', skin: skinOf(new THREE.TorusGeometry(k * 1.05, k * 0.28, 8, 20).scale(0.85, 1.22, 1)), at: p, on: SPINE }); }
    // A yoke: a pointed gold border over the chest.
    if (col.trim) for (const [q, w] of [[0.5, 0.011], [0.468, 0.0065], [0.445, 0.0035]]) lay('trim', outer, k => { const x = mix(-0.145, 0.145, k), y = q - 0.035 + abs(x) * 0.52; return cast(outer, [x, y, 0.32], [0, 0, -1]); }, k => [abs(k - 0.5) < 0.004 ? 0 : k < 0.5 ? w * 0.46 : -w * 0.46, w * 0.89, 0], 48, 0.003); }
  const diagonal = (x: number, y: number) => x * 0.86 - (y - 0.27) * 0.5;
  /** A loop around the chest, from one shoulder to the other hip. `q` moves it sideways. */
  const loop = (f: Field, s: number, q: number) => (k: number): Vec3 => { const w = k * PI * 2, S = sin(w), O = cos(w); let r = 0.05; for (let i = 0; i < 60; i++) { const x = S * r, d = f(x, 0.27 + (s * x * 0.86 - q) / 0.5, O * r - 0.004); if (d > -0.0004) break; r += max(0.0012, -d * 0.45); } return [S * r, 0.27 + (s * S * r * 0.86 - q) / 0.5, O * r - 0.004]; };
  if (has('sash')) { const f: Field = (x, y, z) => trunk(x, y, z, over), n: Vec3 = [-0.0315, -0.0183, 0]; lay('sash', f, loop(f, -1, 0), () => n, 110, 0.0055, undefined, { closed: true, m: 10, fold: (k, q) => 0.0016 * sin(q * 9 + k * 14) }); if (col.trim) for (const q of [-1, 1]) lay('trim', f, k => { const p = loop(f, -1, 0)(k); return [p[0] + n[0] * q * 0.93, p[1] + n[1] * q * 0.93, p[2]]; }, () => [-0.003, -0.0018, 0], 110, 0.0075, undefined, { closed: true }); }
  if (has('shawl')) {
    const s: Field = (x, y, z) => { const q = diagonal(x, y), v = a.armAt(1, x, y); let d = trunk(x, y, z, over + 0.009 + (far ? 0 : 0.0045 * sin(q * 95 + z * 14 + R[6]))); if (x > 0) d = melt(d, max(a.arm(1)(x, y, z, 0.03 + (far ? 0 : 0.004 * sin(v * 70))), v - 0.17), 0.04); return max(d, -q - 0.075, (x > 0.1 && y > 0.3 ? -1 : q - 0.105), -0.1 - y, neckline(x, y, z) - 0.01, bar(x, y, z, [0, 0.5, -0.02], [0, 0.7, 0], 0.075) * -1); };
    add('shawl', s, [-0.3, -0.13, -0.22], [0.42, 0.66, 0.24], far ? C : 0.0085);
    if (col.trim) { const f: Field = (x, y, z) => trunk(x, y, z, over + 0.011); for (const [q, h] of [[-0.069, 0.0085], [-0.05, 0.003]]) lay('trim', f, loop(f, 1, q), () => [h * 0.86, -h * 0.5, 0], 110, 0.0035, undefined, { closed: true }); }
  }
  if (has('epaulettes')) for (const s of [1, -1]) {
    // A board that lies on the shoulder and moves with the cloth under it. The fringe hangs from its outer end.
    const w = a.build.shoulder, top: Field = (x, y, z) => melt(trunk(x, y, z, over), a.arm(s)(x, y, z, over + 0.004), 0.035), u0 = w - 0.082, u1 = w + 0.022;
    const p = (x: number, z: number) => cast(top, [s * x, 0.75, z], [0, -1, 0]);
    out.push({ role: 'trim', skin: ribbon(top, k => p(mix(u0, u1, k), 0), k => [0, 0, 0.03 + 0.02 * step(0.5, 1, k)], far ? 6 : 18, 0.009, { m: 6, fold: (_k, q) => 0.004 * Math.sqrt(max(0, 1 - q * q)) }) });
    for (let i = 0; i < (far ? 5 : 15); i++) { const z = mix(-0.048, 0.048, i / (far ? 4 : 14)), q = p(u1 + 0.004, z), weights = weigher(a)(...q); out.push({ role: 'trim', skin: strand([[q[0], q[1] + 0.006, z], [q[0] + s * 0.011, q[1] - 0.004, z], [q[0] + s * 0.02, q[1] - 0.026, z], [q[0] + s * 0.026, q[1] - 0.05, z]], () => (far ? 0.009 : 0.0042), 1, 5), on: () => weights }); }
  }
  const plate = (off: number): Field => (x, y, z) => { const s = x < 0 ? -1 : 1; let d = trunk(x, y, z, off) + 0.004 * Math.exp(-((x / 0.012) ** 2)) * -1 * (z > 0 ? 1 : 0); const v = a.armAt(s, x, y); d = most(d, -a.arm(s)(x, y, z, 0.024) - 0.03 * step(-0.02, -0.06, v), 0.012); return most(d, max(neckR + 0.024 - hypot(x, z + 0.014), y - 0.572), 0.012); };
  if (has('breastplate')) { const low = has('sash') ? 0.24 : 0.17, p = plate(over + 0.009), f: Field = (x, y, z) => most(p(x, y, z), low + 0.18 * abs(x) - y, 0.008); add('armor', f, [-0.26, 0.1, -0.2], [0.26, 0.62, 0.24], far ? C : 0.007, SPINE); if (col.trim) { const q: Field = (x, y, z) => trunk(x, y, z, over + 0.009); around('trim', q, w => low + 0.006 + 0.18 * abs(sin(w)) * 0.15, 0.0065, 0.0032, SPINE); lay('trim', q, k => cast(q, [mix(-0.125, 0.125, k), 0.4 + 0.42 * abs(mix(-0.125, 0.125, k)), 0.34], [0, 0, -1]), () => [0, 0.0035, 0], 30, 0.006, SPINE); } }
  if (has('bracers')) for (const s of [1, -1]) { const f: Field = (x, y, z) => { const v = a.armAt(s, x, y); return max(a.arm(s)(x, y, z, 0.02), 0.345 - v - z * 0.35, v - 0.474); }, lo: Vec3 = s > 0 ? [0.25, 0.02, -0.12] : [-0.6, 0.02, -0.12], hi: Vec3 = s > 0 ? [0.6, 0.4, 0.14] : [-0.25, 0.4, 0.14]; add('armor', f, lo, hi, F, side(s) + 3); if (col.trim && s > 0) { const g: Field = (x, y, z) => min(a.arm(1)(x, y, z, 0.02), a.arm(-1)(x, y, z, 0.02)); cuff('trim', g, 0.467, 0.006, 0.0024); cuff('trim', g, 0.375, 0.004, 0.0024); } }
  if (has('mantle')) { const f: Field = (x, y, z) => { const q = hypot(x, (z + 0.012) * 1.15), low = 0.545 - (q - 0.1) * 0.42 - 0.9 * max(0, q - 0.2) ** 1.5; return max(abs(y - low - 0.012) - 0.009, q - 0.265 - 0.05 * max(0, 1 - abs(x) / 0.06), 0.082 - q); }; add('trim', f, [-0.32, 0.35, -0.3], [0.32, 0.6, 0.3], F, SPINE); add('armor', (x, y, z) => { const q = hypot(x, (z + 0.012) * 1.15), w = atan2(x, z); return max(f(x, y, z) - 0.003, 0.0045 - abs(q - 0.19) + 0.014, abs(sin(w * 8)) * 0.02 - 0.012); }, [-0.32, 0.35, -0.3], [0.32, 0.6, 0.3], F, SPINE); }

  // ---- Armour: plates with gaps between them
  if (armored) {
    const seg = (t: number, n: number, w: number) => w - abs(((t * n) % 1 + 1) % 1 - 0.5) / n, chest = plate(0.021);
    add('armor', (x, y, z) => max(chest(x, y, z) - 0.006 * step(0.02, 0.09, abs(x)) * step(0.5, 0.36, y), 0.265 + 0.22 * abs(x) - y, seg(x, z < 0 ? 11 : 0.0001, 0) + (z < 0 ? 0.0035 - abs(abs(x) - 0.045) : -1)), [-0.27, 0.1, -0.2], [0.27, 0.62, 0.24], far ? C : 0.0075);
    add('armor', (x, y, z) => { const q = y - abs(x) * 0.25, g = abs(((q * 19) % 1 + 1) % 1 - 0.5) / 19; return max(trunk(x, y, z, 0.016), y - 0.25 - 0.22 * abs(x), -0.09 - y + abs(x) * 0.35, g - 0.0225); }, [-0.26, -0.16, -0.2], [0.26, 0.34, 0.2], far ? C : 0.0075);
    for (const s of [1, -1]) {
      const X = (lo: Vec3, hi: Vec3): [Vec3, Vec3] => (s > 0 ? [lo, hi] : [[-hi[0], lo[1], lo[2]], [-lo[0], hi[1], hi[2]]]);
      add('armor', (x, y, z) => { const u = a.armOut(s, x, y), v = a.armAt(s, x, y); return max(a.arm(s)(x, y, z, 0.026 - 0.008 * ((v * 16 + 0.5) % 1)), v - 0.125, -0.045 - v, -0.035 - u * s); }, ...X([0.1, 0.3, -0.14], [0.4, 0.62, 0.14]), F, side(s));
      add('armor', (x, y, z) => { const v = a.armAt(s, x, y); return max(a.arm(s)(x, y, z, 0.019), min(max(0.345 - v, v - 0.47), max(0.155 - v, v - 0.25))); }, ...X([0.15, 0.02, -0.12], [0.6, 0.5, 0.14]), F);
      add('armor', (x, y, z) => { const v = a.legAt(s, x, y); return max(a.leg(s)(x, y, z, 0.02), min(max(0.12 - v - z * 0.5, v - 0.36, -0.06 - z), max(0.415 - v, v - 0.485, 0.0 - z), max(0.53 - v, v - 0.79))); }, ...X([-0.02, -0.92, -0.16], [0.28, -0.1, 0.18]), far ? C : 0.0078);
    }
  }
  return out;
}

/** Everything on and around the head. */
function headOf(has: Has, a: Anatomy, seed: number, col: Record<string, string>): Piece[] {
  const far = has('crowd'), out: Piece[] = [], at: Vec3 = [0, HEAD, 0], F = far ? 0.01 : 0.0045, f = faceOf(seed, a.build.woman, has('old')), skull = headField(f);
  if (has('visor')) {
    const shell: Field = (x, y, z) => { let d = egg(x, y - 0.02, z + 0.008, 0.106, 0.128, 0.132); d = melt(d, egg(x, y + 0.055, z - 0.03, 0.082, 0.085, 0.09), 0.05); return d; }, face = (x: number, y: number, z: number) => max(0.034 - z - 0.35 * (0.1 - abs(y)), abs(x) - 0.078 + max(0, -y) * 0.35, y - 0.082, -0.108 - y);
    out.push({ role: 'armor', skin: meshOf((x, y, z) => max(carve(shell(x, y, z), face(x, y, z), 0.004), -0.125 - y, -shell(x, y, z) - 0.02) * 0.9, [-0.13, -0.15, -0.16], [0.13, 0.17, 0.15], far ? 0.011 : 0.0055), at, on: SKULL });
    out.push({ role: 'visor', skin: meshOf((x, y, z) => max(shell(x, y, z) + 0.004, face(x, y, z) - 0.002) * 0.9, [-0.11, -0.13, -0.05], [0.11, 0.12, 0.15], far ? 0.011 : 0.0055), at, on: SKULL });
    out.push({ role: 'armor', skin: meshOf((x, y, z) => { const g = abs(((y * 48) % 1 + 1) % 1 - 0.5) / 48; return max(bar(x, y, z, [0, 0.5, -0.02], [0, 0.66, 0], 0.076, 0.07) - 0.006 * (g < 0.007 ? 1 : 0), 0.55 - y, y - 0.64) * 0.8; }, [-0.1, 0.52, -0.13], [0.1, 0.66, 0.11], F) });
    return out;
  }
  const h = headParts(f, far ? 0.0088 : 0.0052, far);
  out.push({ role: 'skin', skin: h.skin, at, on: SKULL }, { role: 'white', skin: h.white, at, on: SKULL }, { role: 'iris', skin: h.iris, at, on: SKULL }, { role: 'dark', skin: h.dark, at, on: SKULL }, { role: 'brows', skin: h.brows, at, on: SKULL });
  const covered = has('headscarf'), cut: Cut = covered ? 'none' : has('long-hair', 'waves') ? 'long' : has('bob') ? 'bob' : has('bun', 'braid', 'ponytail') ? 'back' : has('curls') ? 'curly' : has('cropped') ? 'cropped' : has('hair') ? 'short' : 'none';
  if (cut !== 'none') {
    const solid: Field = (x, y, z) => (y > -0.02 ? skull(x, y, z) : min(skull(x, y, z), a.trunk(x, y + HEAD, z, 0.012)));
    // Long hair follows the head at the top and the back further down.
    out.push({ role: 'hair', skin: hair(f, cut, seed, far, solid), at, on: (_x, y) => { const k = step(0.5, 0.64, y); return [[SKULL, k], [SPINE, 1 - k]]; } });
    const knot = (['bun', 'braid', 'ponytail'] as const).find(k => has(k)); if (knot) out.push({ role: 'hair', skin: tied(knot), at, on: (_x, y) => { const k = step(0.42, 0.62, y); return [[SKULL, k], [SPINE, 1 - k]]; } });
  }
  const whiskers = has('beard') ? 'full' : has('short-beard') ? 'short' : has('goatee') ? 'goatee' : has('moustache') ? 'moustache' : null;
  if (whiskers) out.push({ role: 'hair', skin: beard(f, whiskers, seed, far), at, on: SKULL });
  /** A band around the head, `y` above its middle, higher in front by `tilt`. */
  const ring = (y0: number, h0: number, off: number, tilt = 0): Field => (x, y, z) => max(egg(x, y - 0.03, z + 0.012, 0.0745 + off, 0.088 + off, 0.094 + off), abs(y - y0 - z * tilt) - h0);
  if (has('headband')) out.push({ role: 'hat', skin: meshOf(ring(0.052, 0.013, 0.0165, 0.1), [-0.11, 0, -0.13], [0.11, 0.11, 0.12], F), at, on: SKULL });
  if (has('circlet')) {
    out.push({ role: 'trim', skin: meshOf((x, y, z) => ring(0.05 + 0.004 * sin(atan2(x, z) * 9), 0.0055, 0.0175, 0.12)(x, y, z), [-0.11, 0, -0.13], [0.11, 0.12, 0.12], 0.0042), at, on: SKULL });
    const leaves: Skin[] = [], v = new THREE.Vector3(), q = new THREE.Matrix4(); for (let i = 0; i < 26; i++) { const s = i % 2 ? 1 : -1, b = 0.22 + (i >> 1) * 0.17, y = 0.05 + cos(b) * 0.012; v.set(sin(b) * s * 0.0935, y + (i % 4 < 2 ? 0.008 : -0.006), cos(b) * 0.112 - 0.012); q.compose(v, new THREE.Quaternion().setFromEuler(new THREE.Euler(0, b * s, s * (0.9 + (i % 4 < 2 ? 0.5 : -0.4)), 'YXZ')), new THREE.Vector3(1, 1, 1)); leaves.push(skinOf(new THREE.SphereGeometry(1, 8, 6).scale(0.0052, 0.013, 0.0024), q)); }
    out.push({ role: 'trim', skin: join(leaves), at, on: SKULL }, { role: 'trim', skin: skinOf(new THREE.OctahedronGeometry(0.017, 1).scale(0.75, 1.15, 0.45)), at: [0, HEAD + 0.064, 0.1005], on: SKULL }, { role: 'jewel', skin: skinOf(new THREE.SphereGeometry(0.0085, 14, 10).scale(0.8, 1.2, 0.7)), at: [0, HEAD + 0.064, 0.1075], on: SKULL });
  }
  if (has('crown')) { out.push({ role: 'trim', skin: meshOf((x, y, z) => { const w = abs(x), high = 0.017 + (z > 0 ? 0.03 * step(0.024, 0.008, w) : 0); return max(egg(x, y - 0.03, z + 0.012, 0.0925, 0.106, 0.112), -egg(x, y - 0.03, z + 0.012, 0.0865, 0.1, 0.106), abs(y - 0.058 - z * 0.12 - (high - 0.017) * 0.5) - high); }, [-0.12, 0, -0.14], [0.12, 0.15, 0.13], 0.0042), at, on: SKULL }); out.push({ role: 'jewel', skin: skinOf(new THREE.BoxGeometry(0.008, 0.038, 0.006)), at: [0, HEAD + 0.082, 0.1025], on: SKULL }); }
  if (covered) {
    const w = dice(seed + 3)() * 6, wrap: Field = (x, y, z) => { // around the middle of the head
      const g = 0.0035 * sin(y * 60 + abs(x) * 34 - z * 40 + w), hood = melt(egg(x, y - 0.025, z + 0.012, 0.098, 0.115, 0.12) - g, egg(x, y + 0.08, z + 0.03, 0.086, 0.09, 0.085) - g, 0.05); let d = melt(hood, egg(x, y + 0.135, z + 0.004, 0.105, 0.05, 0.1) - 0.006 * sin(y * 115 + x * 16 + z * 12), 0.045);
      d = melt(d, max(a.trunk(x, y + HEAD, z, 0.03) - 0.004 * sin(atan2(x, z) * 11 + w), -0.3 - y + 0.25 * (z < 0 ? 0 : z), abs(x) - 0.2), 0.05);
      return max(carve(d, egg(x, y + 0.018, z - 0.105, 0.0635, 0.096, 0.082), 0.012), far ? -1 : -egg(x, y - 0.03, z + 0.012, 0.079, 0.093, 0.1)) * 0.85; };
    out.push({ role: 'hat', skin: meshOf(wrap, [-0.24, -0.33, -0.2], [0.24, 0.17, 0.2], far ? 0.013 : 0.0078), at, on: (_x, y) => { const k = step(0.555, 0.64, y); return [[SKULL, k], [SPINE, 1 - k]]; } });
  }
  if (has('goggles')) {
    out.push({ role: 'band', skin: meshOf(ring(0.066, 0.0085, 0.021, 0.2), [-0.12, 0, -0.14], [0.12, 0.13, 0.13], F), at, on: SKULL });
    for (const s of [-1, 1]) { const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-0.5, 0.3 * s, 0)); out.push({ role: 'dark', skin: skinOf(new THREE.CylinderGeometry(0.027, 0.03, 0.022, 20).rotateX(PI / 2), m), at: [0.0325 * s, HEAD + 0.088, 0.093], on: SKULL }, { role: 'glassy', skin: skinOf(new THREE.SphereGeometry(0.0235, 18, 8).scale(1, 1, 0.35).translate(0, 0, 0.011), m), at: [0.0325 * s, HEAD + 0.088, 0.093], on: SKULL }); }
  }
  return out;
}

// ---------- Cloth that hangs ----------

interface Hang { update: (p: Pose, m: THREE.Matrix4[]) => void }
type Row = (s: number, p: Pose) => (angle: number, grow: number) => Vec3;

/** Skirts: a ring at every height, on the body above the hips, around both legs below. */
function skirtRows(a: Anatomy, flare: number, from: number, to: number, folds: number, count: number, seed: number, ragged: number): { row: Row; end: (angle: number) => number } {
  const NA = 64, NY = 12, high = -from, table: number[][] = [], r = dice(seed + 31), ph = Array.from({ length: 6 }, () => r() * 6.28);
  for (let j = 0; j <= NY; j++) { const y = mix(high, -0.09, j / NY); table.push(Array.from({ length: NA + 1 }, (_, i) => { const w = (i / NA) * PI * 2; let q = 0.05; for (let n = 0; n < 24; n++) { const X = sin(w) * q, Z = cos(w) * q, d = y > 0.03 ? a.trunk(X, y, Z) : melt(a.trunk(X, y, Z), a.leg(X < 0 ? -1 : 1)(X, y, Z, 0.006), 0.03); if (d > -0.0005) break; q += max(0.002, -d * 0.8); } return q; })); }
  const onBody = (y: number, w: number) => { const v = clamp((high - y) / (high + 0.09)) * NY, j = min(NY - 1, v | 0), u = (((w / (PI * 2)) % 1 + 1) % 1) * NA, i = min(NA - 1, u | 0), at = (n: number) => mix(table[n][i], table[n][i + 1], u - i); return mix(at(j), at(j + 1), v - j); };
  const pleat = (w: number) => 0.62 * cos(w * count + ph[0] + 0.6 * sin(w * 2 + ph[1])) + 0.38 * cos(w * (count + 5) + ph[2]);
  const tear = (w: number) => ragged * (0.5 + 0.28 * sin(w * 3 + ph[3]) + 0.2 * sin(w * 11 + ph[4]) + 0.16 * sin(w * 29 + ph[5]) + 0.1 * sin(w * 47));
  const row: Row = (s, p) => {
    if (s < 0.03) return (w, grow) => { const q = onBody(-s, w) + grow; return [sin(w) * q, -s, cos(w) * q]; };
    const legs = [[p.lHipX, p.lKnX, -0.092], [p.rHipX, p.rKnX, 0.092]].map(([h, k, x]) => (t: number, real = false): Vec3 => { const up = min(t, 0.45), low = max(0, t - 0.45), b = real ? h + k : min(h + k * 0.92, max(h, 0.7)); return [x, -0.05 - cos(h) * up - cos(b) * low, -sin(h) * up - sin(b) * low]; });
    const t = s - 0.03, A = legs[0](t), B = legs[1](t), A2 = legs[0](t + 0.02), B2 = legs[1](t + 0.02), my = (A[1] + B[1]) / 2 + 0.02, mz = (A[2] + B[2]) / 2, dy = (A2[1] + B2[1] - A[1] - B[1]) / 2, dz = (A2[2] + B2[2] - A[2] - B[2]) / 2, l = hypot(dy, dz) || 1, turn = step(0, 0.16, t), ny = (dz / l) * turn, nz = mix(1, -dy / l, turn), k = step(0, 0.16, t), v = clamp(t / 0.87);
    const push = max(0.5 * hypot(A[1] - B[1], A[2] - B[2]), ...legs.map(q => min(1, max(0, t - 0.1) / 0.2) * max(0, abs(q(min(0.95, t * 1.5), true)[2] - mz) * 1.15 - 0.03))), rx = 0.172 + flare * v ** 1.15, rz = 0.125 + flare * 0.86 * v ** 1.15 + push, ground = -p.hipsY + 0.006;
    return (w, grow) => { const body = onBody(-0.08, w), S = sin(w), O = cos(w), e = 1 / hypot(S / rx, O / rz), q = mix(body, e, k) * (1 + folds * pleat(w) * step(-0.02, 0.5, v)) + grow, c = O * q; return [S * q, abs(p.hipsX) > 0.5 ? my + c * ny : max(ground, my + c * ny), mz + c * nz]; };
  };
  return { row, end: w => to - 0.03 - tear(w) + 0.03 };
}
function sheetOf(parent: THREE.Object3D, m: THREE.Material, nu: number, nv: number, whole: boolean, f: (j: number, p: Pose) => (i: number) => Vec3): Hang {
  const g = new THREE.BufferGeometry(), pos = new THREE.Float32BufferAttribute(new Float32Array((nu + 1) * (nv + 1) * 3), 3), index: number[] = [];
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i; index.push(a, a + nu + 1, a + 1, a + 1, a + nu + 1, a + nu + 2); }
  g.setAttribute('position', pos); g.setIndex(index);
  const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; parent.add(mesh);
  return { update: p => {
    for (let j = 0; j <= nv; j++) { const row = f(j, p); for (let i = 0; i <= nu; i++) pos.setXYZ(j * (nu + 1) + i, ...row(i)); }
    pos.needsUpdate = true; g.computeVertexNormals();
    if (whole) { const n = g.getAttribute('normal'), v = new THREE.Vector3(); for (let j = 0; j <= nv; j++) { const a = j * (nu + 1), b = a + nu; v.set(n.getX(a) + n.getX(b), n.getY(a) + n.getY(b), n.getZ(a) + n.getZ(b)).normalize(); n.setXYZ(a, v.x, v.y, v.z); n.setXYZ(b, v.x, v.y, v.z); } }
  } };
}

/** A cape: from a line over the shoulders down the back. `line` holds the top edge, `fall` where each part of it hangs, `body` what it lies on. */
function capeOf(spine: THREE.Object3D, m: THREE.Material, trim: THREE.Material | null, body: Field, line: Vec3[], fall: Vec3[], low: number, folds: number, count: number, far: boolean, seed: number): Hang[] {
  const curve = new THREE.CatmullRomCurve3(line.map(p => new THREE.Vector3(...p))), hem = new THREE.CatmullRomCurve3(fall.map(p => new THREE.Vector3(...p))), nu = far ? 22 : 64, nv = far ? 10 : 30, ph = dice(seed + 9)() * 6, G: Vec3[][] = [], N: Vec3[][] = [];
  for (let j = 0; j <= nv; j++) { G.push([]); for (let i = 0; i <= nu; i++) {
    const u = i / nu, v = (j / nv) ** 1.25, a = curve.getPoint(u), b = hem.getPoint(u), k = step(0, 0.3, v), out = new THREE.Vector3(b.x, 0, b.z).normalize(), fold = folds * min(1, v * 2.4) * (cos(u * count * PI + ph) * 0.7 + 0.3 * cos(u * count * 1.9 * PI));
    let p: Vec3 = [mix(a.x, mix(b.x * 0.94, b.x * 1.12, v), k) + out.x * fold, mix(a.y, low, v), mix(a.z, mix(b.z * 0.9, b.z * 1.25, v), k) + out.z * fold];
    const clear = 0.009 + 0.004 * cos(u * count * PI + ph); if (body(...p) < clear || v < 0.02) p = onto(body, p, clear, 6);
    G[j].push(p);
  } }
  // Smooth where it was pushed out.
  for (let n = 0; n < 4; n++) for (let j = 1; j < nv; j++) for (let i = 0; i <= nu; i++) { const q = G[j][i], l = G[j][max(0, i - 1)], r = G[j][min(nu, i + 1)], t = G[j - 1][i], d = G[j + 1][i], k = 0.5 * (1 - step(0.25, 0.5, j / nv)); if (k > 0) { const p: Vec3 = [0, 1, 2].map(c => mix(q[c], (l[c] + r[c] + t[c] + d[c]) / 4, k)) as Vec3; G[j][i] = body(...p) < 0.007 ? onto(body, p, 0.007, 3) : p; } }
  for (let j = 0; j <= nv; j++) { N.push([]); for (let i = 0; i <= nu; i++) { const l = G[j][max(0, i - 1)], r = G[j][min(nu, i + 1)], t = G[max(0, j - 1)][i], d = G[min(nv, j + 1)][i], n = new THREE.Vector3(r[0] - l[0], r[1] - l[1], r[2] - l[2]).cross(new THREE.Vector3(d[0] - t[0], d[1] - t[1], d[2] - t[2])).normalize(); N[j].push([n.x, n.y, n.z]); } }
  const at = (u: number, v: number, p: Pose, grow: number): Vec3 => {
    const fi = clamp(u) * nu, fj = clamp(v) * nv, i = min(nu - 1, fi | 0), j = min(nv - 1, fj | 0), ku = fi - i, kv = fj - j, pick = (g: Vec3[][], c: number) => mix(mix(g[j][i][c], g[j][i + 1][c], ku), mix(g[j + 1][i][c], g[j + 1][i + 1][c], ku), kv), top = G[0][Math.round(fi)];
    let x = pick(G, 0) + grow * pick(N, 0), y = pick(G, 1) + grow * pick(N, 1), z = pick(G, 2) + grow * pick(N, 2);
    // It hangs, whichever way the back leans, and swings behind somebody who walks.
    const h = (j + kv) / nv, k = step(0.1, 0.45, h), lean = clamp(p.spineX + (abs(p.hipsX) > 0.8 ? 0 : p.hipsX), -0.6, 1.4), dy = y - top[1], dz = z - top[2], c = cos(-lean * k), s = sin(-lean * k), walk = abs(p.lHipX - p.rHipX);
    y = top[1] + dy * c - dz * s; z = top[2] + dy * s + dz * c - walk * 0.1 * h * h;
    return [x, abs(p.hipsX) > 0.8 ? y : max(y, -p.hipsY + 0.008), z];
  };
  const out = [sheetOf(spine, m, nu, nv, false, (j, p) => i => at(i / nu, j / nv, p, 0))];
  if (trim && !far) for (const g of [0.004, -0.004]) {
    out.push(sheetOf(spine, trim, nu, 2, false, (j, p) => i => at(i / nu, 0.955 + 0.03 * (j / 2), p, g)));
    for (const [u0, u1] of [[0.012, 0.045], [0.955, 0.988]]) out.push(sheetOf(spine, trim, 2, nv, false, (j, p) => i => at(mix(u0, u1, i / 2), j / nv, p, g)));
  }
  return out;
}

// ---------- The figure ----------

const shade = (c: string, k: number) => `#${new THREE.Color(c).multiplyScalar(k).getHexString()}`;

/** Somebody fine: all the detail while they are big in the picture, the lighter figure of a crowd while they are far away or not finished yet. `later` is told what is still on its way. */
export function person(c: Character, later: (p: Promise<unknown>) => void = () => {}): { root: THREE.Group; update: Updater } {
  const root = new THREE.Group(), all: { near?: ReturnType<typeof figure>; far?: ReturnType<typeof figure> } = {};
  const get = (k: 'near' | 'far') => { let f = all[k]; if (!f) { f = all[k] = figure(k === 'near' ? c : { ...c, attach: [...new Set([...(c.attach ?? []), 'crowd'])] }, later); f.root.visible = false; root.add(f.root); } return f; };
  if (c.attach?.includes('crowd')) return { root, update(s, t) { const f = get('far'); f.root.visible = true; f.update(s, t); } };
  return { root, update(s, t, close = true) {
    const k = close && get('near').ready() ? 'near' : 'far', other = all[k === 'near' ? 'far' : 'near'], now = get(k);
    now.root.visible = true; if (other) other.root.visible = false;
    now.update(s, t);
  } };
}
function figure(c: Character, later: (p: Promise<unknown>) => void): { root: THREE.Group; update: Updater; ready: () => boolean } {
  const col = c.colors ?? {}, has: Has = (...w) => w.some(q => c.attach?.includes(q)), build = buildOf(has), a = anatomy(build), seed = seedOf(c.id), far = has('crowd');
  const skinC = col.face ?? col.head ?? '#c9a184', hairC = col.hair ?? '#3a2c22', bodyC = col.body ?? '#999999', topC = col.torso ?? bodyC, gown = has('gown', 'skirt', 'long-skirt', 'robe'), trimC = col.trim ?? '#b8924a', armorC = col.armor ?? '#5a5e66';
  const two = { side: THREE.DoubleSide }, gold = { metalness: 0.62 }, silk = has('silk') ? 0.42 : 0.86;
  const looks: Record<Role, () => THREE.MeshStandardMaterial> = {
    skin: () => std(skinC, 0.55), top: () => std(topC, silk), sleeve: () => std(col.arm ?? topC, silk), under: () => std(col.shirt ?? shade(topC, 1.5), 0.85), legs: () => std(col.legs ?? shade(bodyC, 0.7), 0.88), shoes: () => std(col.shoes ?? '#1d1917', has('boots') ? 0.28 : 0.5), sole: () => std(shade(col.shoes ?? '#1d1917', 0.5), 0.8),
    hair: () => std(hairC, 0.5), brows: () => std(shade(hairC, 0.5), 0.8), white: () => std('#efe9e2', 0.18), iris: () => std(col.iris ?? '#54402e', 0.12), dark: () => std('#15110f', 0.4), trim: () => std(trimC, 0.36, gold), band: () => std(col.band ?? '#3a2a1c', 0.5), sash: () => std(col.sash ?? '#5a2a6a', 0.55), shawl: () => std(col.shawl ?? shade(bodyC, 0.7), 0.9), hat: () => std(col.hat ?? shade(bodyC, 0.85), 0.9), armor: () => std(armorC, 0.33, { metalness: 0.68 }),
    jewel: () => std(col.jewel ?? '#6a4fd0', 0.08, { emissive: col.jewel ?? '#6a4fd0', emissiveIntensity: 0.25 }), gloves: () => std(col.gloves ?? '#17171a', 0.55), visor: () => std('#050608', 0.06, { metalness: 0.5 }), glassy: () => std('#31424a', 0.08, { metalness: 0.3 }),
  };
  const used = new Map<string, THREE.MeshStandardMaterial>(), mat = (r: Role, tinted = false) => { const k = `${r}${tinted}`; if (!used.has(k)) { const m = looks[r](); m.vertexColors = tinted; used.set(k, m); } return used.get(k)!; };

  const root = new THREE.Group(), rest = restOf(a), bones = rest.map(() => { const b = new THREE.Bone(); b.matrixAutoUpdate = false; return b; }), now = rest.map(m => m.clone()), skeleton = new THREE.Skeleton(bones, rest.map(m => m.clone().invert()));
  root.scale.setScalar((c.height ?? 1.7) / 1.7);
  root.add(...bones);
  const hands: Record<string, THREE.Object3D[]> = {};
  let missing = 0;
  const attach = [...new Set(c.attach ?? [])].sort(), chosen = Object.keys(col).filter(k => ['arm', 'legs', 'trim'].includes(k)).sort();
  const put = (lots: Lot[]) => { for (const l of lots) {
    const mesh = new THREE.SkinnedMesh(l.geometry, mat(l.role, !!l.geometry.getAttribute('color')));
    mesh.frustumCulled = false; mesh.userData.sharedGeometry = true; mesh.receiveShadow = true; mesh.castShadow = l.role !== 'dark'; root.add(mesh); mesh.bind(skeleton, new THREE.Matrix4());
    if (l.only) (hands[l.only] ??= []).push(mesh);
  } };
  for (const part of ['body', 'head'] as const) {
    const who = far ? seed % (part === 'body' ? 3 : 7) : seed, l = wear(`${part}|${attach}|${chosen}|${who}`, { part, attach, chosen, seed: who });
    if (l instanceof Promise) { missing++; later(l.then(x => { missing--; put(x); })); } else put(l);
  }
  const group = (bone: number) => { const g = new THREE.Group(); g.matrixAutoUpdate = false; root.add(g); return { g, bone }; }, frames = [group(HIPS), group(SPINE), group(SKULL)], [hips, spine, skull] = frames.map(f => f.g);

  // Hats and glasses of the simple figure fit this head too.
  const face = new THREE.Group(); face.position.y = 0.1; skull.add(face);
  headwear({ face, has, col, bodyC, skinC });

  // ---- Cloth that hangs
  const hangs: Hang[] = [], nu = far ? 30 : 110, nv = far ? 9 : 24, whole = PI * 2;
  const skirt = (o: { role: THREE.Material; from: number; to: number; flare: number; folds: number; count: number; ragged?: number; range?: [number, number]; grow?: number; bands?: boolean; panel?: THREE.Material }) => {
    const { row, end } = skirtRows(a, o.flare, o.from, o.to, o.folds, o.count, seed, o.ragged ?? 0), [a0, a1] = o.range ?? [0, whole], g0 = o.grow ?? 0.009;
    const sheet = (m: THREE.Material, u0: number, u1: number, v0: number, v1: number, grow: number, nu1: number, nv1: number, all = false) => hangs.push(sheetOf(hips, m, nu1, nv1, all, (j, p) => {
      if (!o.ragged) { const f = row(mix(o.from, o.to, mix(v0, v1, j / nv1)), p); return i => f(mix(u0, u1, i / nu1), grow); }
      const v = mix(v0, v1, j / nv1); return i => { const w = mix(u0, u1, i / nu1); return row(mix(o.from, end(w), v), p)(w, grow); };
    }));
    sheet(o.role, a0, a1, 0, 1, g0, o.ragged ? (far ? 40 : 150) : nu, nv, a1 - a0 > 6.28);
    if (o.bands && !far) sheet(mat('trim'), a0, a1, 0.965, 0.992, g0 + 0.003, nu, 2, a1 - a0 > 6.28);
    if (o.panel) { sheet(o.panel, -0.36, 0.36, 0.02, 0.86, g0 + 0.007, 22, nv); if (!far && col.trim) { for (const w of [-0.36, 0.33]) sheet(mat('trim'), w, w + 0.03, 0.02, 0.86, g0 + 0.0095, 2, nv); sheet(mat('trim'), -0.36, 0.36, 0.835, 0.86, g0 + 0.0095, 22, 2); } }
  };
  const cloth = (color: string, rough = silk) => std(color, rough, two), dressM = cloth(col.skirt ?? bodyC);
  if (gown) {
    const [to, flare, folds, count] = has('robe') ? [0.915, 0.27, 0.075, 15] : has('long-skirt') ? [0.86, 0.14, 0.06, 11] : has('gown') ? [0.7, 0.12, 0.05, 11] : [0.5, 0.07, 0.035, 9], torn = has('torn');
    if (torn) { dressM.vertexColors = false; }
    skirt({ role: dressM, from: has('belt') || has('robe') ? -0.13 : -0.02, to: torn ? 0.62 : to, flare: torn ? 0.15 : flare, folds, count, ragged: torn ? 0.2 : 0, bands: !!col.trim && !torn, panel: has('panel') ? cloth(col.panel ?? shade(bodyC, 1.35)) : undefined });
    if (torn) skirt({ role: cloth(shade(bodyC, 0.35)), from: 0.1, to: 0.6, flare: 0.13, folds: folds * 1.4, count: count + 3, ragged: 0.12, grow: 0.002 });
    if (has('shawl')) skirt({ role: cloth(col.shawl ?? shade(bodyC, 0.7), 0.9), from: -0.05, to: (torn ? 0.6 : to) * 0.8, flare: flare * 1.02, folds, count, range: [PI * 0.78, PI * 2 - 0.12], grow: 0.018, bands: !!col.trim });
  } else if (has('shawl') || has('tunic')) skirt({ role: cloth(has('tunic') ? topC : col.shawl ?? topC, 0.9), from: -0.05, to: 0.4, flare: 0.09, folds: 0.04, count: 9, grow: 0.022, bands: !!col.trim });
  if (has('coat')) { const gap = has('open') ? 0.34 : 0.05; skirt({ role: cloth(topC), from: -0.03, to: 0.62, flare: 0.1, folds: 0.035, count: 8, range: [gap, whole - gap], grow: 0.021, bands: !!col.trim }); if (col.trim && !far) { const { row } = skirtRows(a, 0.1, -0.03, 0.62, 0.035, 8, seed, 0); for (const w of [gap, whole - gap - 0.05]) hangs.push(sheetOf(hips, mat('trim'), 2, nv, false, (j, p) => { const f = row(mix(-0.03, 0.62, j / nv), p); return i => f(w + (i / 2) * 0.05, 0.0235); })); } }
  if (has('apron')) skirt({ role: cloth(col.apron ?? '#eeebe4', 0.95), from: -0.1, to: 0.58, flare: has('long-skirt') ? 0.142 : 0.1, folds: has('long-skirt') ? 0.06 : 0.03, count: has('long-skirt') ? 11 : 9, range: [-1.15, 1.15], grow: 0.02 });
  const w = build.shoulder, pad = (has('coat', 'jacket') ? 0.026 : has('breastplate', 'armor') ? 0.026 : 0.012) + (has('epaulettes') ? 0.01 : 0) + (has('mantle') ? 0.01 : 0), lies: Field = (x, y, z) => min(a.trunk(x, y, z, pad), bar(abs(x), y, z, [w + 0.004, 0.505, 0], [0.205, 0.22, -0.002], 0.056 * build.limb + pad, 0.048 * build.limb + pad), bar(abs(x), y, z, [0.205, 0.22, -0.002], [0.205, -0.03, 0.002], 0.046 + pad, 0.04 + pad)), capeM = () => cloth(col.cape ?? shade(bodyC, 0.7), 0.8);
  mat('trim').side = THREE.DoubleSide;
  if (has('cape')) hangs.push(...capeOf(spine, capeM(), col.trim ? mat('trim') : null, lies, [[0.035, 0.475, 0.15], [0.085, 0.54, 0.12], [w * 0.7, 0.6, 0.03], [w * 0.66, 0.6, -0.05], [0.06, 0.585, -0.11], [-0.06, 0.55, -0.13]], [[w + 0.1, 0, 0.05], [w + 0.115, 0, -0.01], [w + 0.09, 0, -0.09], [w * 0.7, 0, -0.16], [0.06, 0, -0.185], [-0.07, 0, -0.18]], -0.5, 0.016, 9, far, seed));
  if (has('cloak')) { const L: Vec3[] = [[0.055, 0.56, 0.085], [w * 0.75, 0.588, 0.035], [w * 0.85, 0.585, -0.045], [0.05, 0.6, -0.1]], D: Vec3[] = [[w + 0.02, 0, 0.12], [w + 0.13, 0, 0.05], [w + 0.1, 0, -0.1], [0.08, 0, -0.2]], mirror = (l: Vec3[]) => [...l, ...[...l].reverse().map(([x, y, z]) => [-x, y, z] as Vec3)]; hangs.push(...capeOf(spine, capeM(), col.trim ? mat('trim') : null, lies, mirror(L), mirror(D), has('robe', 'long-skirt') ? -0.92 : -0.62, 0.02, 17, far, seed)); }
  if (has('hanging-sleeves')) for (const s of [1, -1]) {
    // Panels that hang from the upper arm to the ground, wherever the arm is. Open in front.
    const m = cloth(col.sleeves ?? bodyC), n = far ? 10 : 40, k0 = side(s) + 1, v0 = new THREE.Vector3(), c0 = new THREE.Vector3(), torn = has('torn');
    const wear = (u: number, v: number, M: THREE.Matrix4[], g: number): Vec3 => {
      const q = mix(0.95, -2.7, u), r = 0.069 * build.limb + 0.006, len = torn ? 0.55 + 0.08 * sin(u * 31) + 0.06 * sin(u * 77 + s) : 1, cq = cos(q), sq = sin(q);
      v0.set(s * cq * (r + g), -0.045 - 0.05 * u, sq * (r + g)).applyMatrix4(M[k0]); c0.set(0, -0.07, 0).applyMatrix4(M[k0]);
      const k = step(0, 0.25, v), wide = mix(r, 0.15, v) + 0.014 * v * sin(u * 23) + g; return [mix(v0.x, c0.x + s * (cq * wide + 0.02 * v), k), mix(v0.y, mix(v0.y, 0.01, len), v), mix(v0.z, c0.z + sq * wide * 1.1 - 0.03 * v, k)];
    };
    const hang = (m: THREE.Material, nu: number, u0: number, u1: number, g: number) => { let now: THREE.Matrix4[] = []; const h = sheetOf(root, m, nu, far ? 8 : 24, false, j => i => wear(mix(u0, u1, i / nu), j / (far ? 8 : 24), now, g)); hangs.push({ update: (p, M) => { now = M; h.update(p, M); } }); };
    hang(m, n, 0, 1, 0);
    if (col.trim && !far) for (const u of [0.004, 0.945]) for (const g of [0.003, -0.003]) hang(mat('trim'), 3, u, u + 0.05, g);
  }
  if (has('veil')) { const lace = std(col.veil ?? '#0c0b0d', 0.95, { side: THREE.DoubleSide, transparent: true, opacity: 0.62, depthWrite: false }); hangs.push(sheetOf(hips, lace, far ? 30 : 90, 26, true, (j, p) => { const v = j / 26, y = mix(HEAD + 0.142, -0.955, v), q = v < 0.06 ? 0.115 * Math.sqrt(v / 0.06) : v < 0.2 ? mix(0.115, 0.255, step(0.06, 0.2, v)) : mix(0.255, 0.44, (v - 0.2) / 0.8); return i => { const k = (i / (far ? 30 : 90)) * whole, f = 1 + 0.075 * step(0.1, 0.6, v) * (0.6 * cos(k * 13 + 1) + 0.4 * cos(k * 21)); return [sin(k) * q * f * (v > 0.12 ? 1.08 : 1), max(y, -p.hipsY + 0.01), cos(k) * q * f * (v > 0.12 ? 0.86 : 1.06) - 0.01]; }; })); }
  castAll(root);
  root.traverse(o => { if (o instanceof THREE.Mesh && o.material === mat('dark')) o.castShadow = false; });

  const under = has('gown', 'long-skirt', 'robe');
  return { root, ready: () => !missing, update(s) {
    posed(a, s.pose, under, now);
    bones.forEach((b, i) => b.matrix.copy(now[i]));
    for (const f of frames) f.g.matrix.copy(now[f.bone]);
    for (const h of hangs) h.update(s.pose, now);
    for (const k of ['r', 'l'] as const) { const closed = !!s.grip?.[k]; for (const o of hands[`${k}-closed`] ?? []) o.visible = closed; for (const o of hands[`${k}-open`] ?? []) o.visible = !closed; }
  } };
}
