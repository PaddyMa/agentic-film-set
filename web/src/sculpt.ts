// Clay for the fine figures: forms described by a distance to their surface, melted together, then turned into a mesh that bends with the joints.
import * as THREE from 'three';
import type { Vec3 } from '../../core/types.ts';

const { abs, min, max, sqrt, hypot, sin, cos } = Math;
/** Distance to a surface: below 0 is inside. */
export type Field = (x: number, y: number, z: number) => number;

export const clamp = (v: number, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const mix = (a: number, b: number, k: number) => a + (b - a) * k;
export const step = (a: number, b: number, v: number) => { const k = clamp((v - a) / (b - a)); return k * k * (3 - 2 * k); };
/** Two forms melt into each other over `k` metres. */
export const melt = (a: number, b: number, k: number) => { const h = max(k - abs(a - b), 0) / k; return min(a, b) - h * h * k * 0.25; };
/** Cuts `b` out of `a` with a soft edge. */
export const carve = (a: number, b: number, k: number) => -melt(-a, b, k);
export const egg = (x: number, y: number, z: number, rx: number, ry: number, rz: number) => { const a = hypot(x / rx, y / ry, z / rz), b = hypot(x / (rx * rx), y / (ry * ry), z / (rz * rz)); return b < 1e-9 ? -min(rx, ry, rz) : (a * (a - 1)) / b; };
/** A bar between two points, `ra` thick at the first and `rb` at the second. */
export const bar = (x: number, y: number, z: number, a: Vec3, b: Vec3, ra: number, rb = ra) => { const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], k = clamp(((x - a[0]) * dx + (y - a[1]) * dy + (z - a[2]) * dz) / (dx * dx + dy * dy + dz * dz)); return hypot(x - a[0] - dx * k, y - a[1] - dy * k, z - a[2] - dz * k) - mix(ra, rb, k); };

/** Slices of a body from top to bottom: height, half width, half depth, how far forward the middle sits, how boxy (2 = an ellipse). */
export type Slices = [y: number, rx: number, rz: number, z?: number, boxy?: number][];
const N = 160;
/** A body through its slices. `off` makes it thicker: clothes. */
export function body(slices: Slices): (x: number, y: number, z: number, off?: number) => number {
  const top = slices[0][0], low = slices.at(-1)![0], t = new Float32Array((N + 1) * 4), get = (j: number, f: number) => slices[clamp(j, 0, slices.length - 1)][f] ?? (f === 4 ? 2 : 0);
  for (let n = 0; n <= N; n++) {
    const y = mix(top, low, n / N); let i = 0;
    while (i < slices.length - 2 && y < slices[i + 1][0]) i++;
    const k = clamp((slices[i][0] - y) / (slices[i][0] - slices[i + 1][0]));
    for (let f = 1; f < 5; f++) { const a = get(i - 1, f), b = get(i, f), c = get(i + 1, f), d = get(i + 2, f), m = (c - a) / 2, q = (d - b) / 2, k2 = k * k, k3 = k2 * k; t[n * 4 + f - 1] = min(max(a, b, c, d), max(min(a, b, c, d), (2 * k3 - 3 * k2 + 1) * b + (k3 - 2 * k2 + k) * m + (3 * k2 - 2 * k3) * c + (k3 - k2) * q)); }
  }
  return (x, y, z, off = 0) => {
    const n = clamp((top - y) / (top - low)) * N, i = min(N - 1, n | 0), k = n - i, a = i * 4, rx = mix(t[a], t[a + 4], k) + off, rz = mix(t[a + 1], t[a + 5], k) + off, dz = z - mix(t[a + 2], t[a + 6], k), p = mix(t[a + 3], t[a + 7], k), u = abs(x) / rx, w = abs(dz) / rz, side = p < 2.02 ? sqrt(u * u + w * w) : (u ** p + w ** p) ** (1 / p), r = hypot(x, dz) || 1e-6;
    // Along the line from the middle this is exact enough to grow clothes from.
    const d = side < 1e-4 ? -min(rx, rz) : side < 1 ? (side - 1) * min(rx, rz) : r * (1 - 1 / side), up = max(y - top - off, low - off - y);
    return up > 0 ? (d > 0 ? hypot(d, up) : up) : max(d, up);
  };
}

// ---------- From clay to a mesh ----------

export interface Skin { pos: number[]; nor: number[]; index: number[]; color?: number[] }

/** Grid lines from `a` to `b`: `fine` apart between `c` and `d`, `coarse` elsewhere. */
export function lines(a: number, b: number, coarse: number, c = 0, d = 0, fine = coarse): number[] { const out = [a - coarse / 2]; while (out.at(-1)! < b + coarse) { const v = out.at(-1)!, k = min(step(c - coarse * 4, c, v), step(d + coarse * 4, d, v)); out.push(v + (d > c ? mix(coarse, fine, k) : coarse)); } return out; }
/** The surface of a field inside a box, in cells of `cell` metres, or between the grid lines given. */
export function meshOf(f: Field, lo: Vec3, hi: Vec3, cell: number, axes?: [number[], number[], number[]]): Skin {
  const [gx, gy, gz] = axes ?? [0, 1, 2].map(i => lines(lo[i], hi[i], cell)), nx = gx.length, ny = gy.length, nz = gz.length, v = new Float32Array(nx * ny * nz).fill(1), at = (i: number, j: number, k: number) => i + nx * (j + ny * k);
  // Blocks that are far from the surface are not looked at closely.
  const look = (i0: number, j0: number, k0: number, B: number) => {
    if (i0 >= nx || j0 >= ny || k0 >= nz) return;
    const i1 = min(nx, i0 + B) - 1, j1 = min(ny, j0 + B) - 1, k1 = min(nz, k0 + B) - 1, m = f((gx[i0] + gx[i1]) / 2, (gy[j0] + gy[j1]) / 2, (gz[k0] + gz[k1]) / 2);
    if (abs(m) > hypot(gx[i1] - gx[i0], gy[j1] - gy[j0], gz[k1] - gz[k0]) * 0.56 + cell * 1.5 + 0.003) { if (m < 0) for (let k = k0; k < min(nz, k0 + B); k++) for (let j = j0; j < min(ny, j0 + B); j++) v.fill(m, at(i0, j, k), at(min(nx, i0 + B) - 1, j, k) + 1); return; }
    if (B > 3) { const q = B >> 1; for (let n = 0; n < 8; n++) look(i0 + (n & 1) * q, j0 + ((n >> 1) & 1) * q, k0 + (n >> 2) * q, q); return; }
    for (let k = k0; k < min(nz, k0 + B); k++) for (let j = j0; j < min(ny, j0 + B); j++) for (let i = i0; i < min(nx, i0 + B); i++) v[at(i, j, k)] = f(gx[i], gy[j], gz[k]);
  };
  for (let k = 0; k < nz; k += 16) for (let j = 0; j < ny; j += 16) for (let i = 0; i < nx; i += 16) look(i, j, k, 16);
  const pos: number[] = [], nor: number[] = [], index: number[] = [], id = new Int32Array(nx * ny * nz).fill(-1), e = cell * 0.3;
  const grad = (x: number, y: number, z: number): Vec3 => { const a = f(x + e, y, z) - f(x - e, y, z), b = f(x, y + e, z) - f(x, y - e, z), c = f(x, y, z + e) - f(x, y, z - e), l = hypot(a, b, c) || 1; return [a / l, b / l, c / l]; };
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let sx = 0, sy = 0, sz = 0, c = 0;
    const o = at(i, j, k), q = [v[o], v[o + 1], v[o + nx], v[o + nx + 1], v[o + nx * ny], v[o + nx * ny + 1], v[o + nx * ny + nx], v[o + nx * ny + nx + 1]];
    let inside = 0; for (const d of q) if (d < 0) inside++;
    if (!inside || inside === 8) continue;
    for (let a = 0; a < 8; a++) for (const bit of [1, 2, 4]) { if (a & bit) continue; const b = a | bit; if (q[a] < 0 === q[b] < 0) continue; const t = q[a] / (q[a] - q[b]); sx += (a & 1) + (bit === 1 ? t : 0); sy += ((a >> 1) & 1) + (bit === 2 ? t : 0); sz += ((a >> 2) & 1) + (bit === 4 ? t : 0); c++; }
    const wx = gx[i + 1] - gx[i], wy = gy[j + 1] - gy[j], wz = gz[k + 1] - gz[k], most = min(wx, wy, wz) * 0.6;
    let x = gx[i] + (sx / c) * wx, y = gy[j] + (sy / c) * wy, z = gz[k] + (sz / c) * wz, g = grad(x, y, z);
    // One step onto the true surface keeps edges crisp.
    const d = clamp(f(x, y, z), -most, most); x -= g[0] * d; y -= g[1] * d; z -= g[2] * d; g = grad(x, y, z);
    id[o] = pos.length / 3; pos.push(x, y, z); nor.push(...g);
  }
  const quad = (a: number, b: number, c: number, d: number, turn: boolean) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; if (turn) index.push(a, c, b, a, d, c); else index.push(a, b, c, a, c, d); };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const o = at(i, j, k), s = v[o] < 0;
    if (s !== v[o + 1] < 0) quad(id[o - nx - nx * ny], id[o - nx * ny], id[o], id[o - nx], !s);
    if (s !== v[o + nx] < 0) quad(id[o - 1 - nx * ny], id[o - 1], id[o], id[o - nx * ny], !s);
    if (s !== v[o + nx * ny] < 0) quad(id[o - 1 - nx], id[o - nx], id[o], id[o - 1], !s);
  }
  return { pos, nor, index };
}

/** A strand: a flat bar along points, thick in the middle. Hair, braids, cords. */
export function strand(points: Vec3[], width: (k: number) => number, flat = 0.55, sides = 6, facing?: (p: Vec3) => Vec3): Skin {
  const pos: number[] = [], nor: number[] = [], index: number[] = [], n = points.length, T = new THREE.Vector3(), U = new THREE.Vector3(), W = new THREE.Vector3(), prev = new THREE.Vector3(0, 0, 1);
  for (let i = 0; i < n; i++) {
    const a = points[max(0, i - 1)], b = points[min(n - 1, i + 1)], p = points[i], r = width(i / (n - 1));
    T.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    U.copy(facing ? new THREE.Vector3(...facing(p)) : prev); U.addScaledVector(T, -U.dot(T)); if (U.lengthSq() < 1e-8) U.set(1, 0, 0).addScaledVector(T, -T.x); U.normalize(); prev.copy(U); W.crossVectors(T, U);
    for (let j = 0; j <= sides; j++) { const q = (j / sides) * Math.PI * 2, c = cos(q), s = sin(q); pos.push(p[0] + (U.x * c * flat + W.x * s) * r, p[1] + (U.y * c * flat + W.y * s) * r, p[2] + (U.z * c * flat + W.z * s) * r); const m = new THREE.Vector3(U.x * c + W.x * s * flat, U.y * c + W.y * s * flat, U.z * c + W.z * s * flat).normalize(); nor.push(m.x, m.y, m.z); }
  }
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < sides; j++) { const a = i * (sides + 1) + j, b = a + sides + 1; index.push(a, a + 1, b, a + 1, b + 1, b); }
  return { pos, nor, index };
}
export function join(list: Skin[]): Skin {
  const out: Skin = { pos: [], nor: [], index: [], color: list.some(s => s.color) ? [] : undefined };
  for (const s of list) { const base = out.pos.length / 3; for (const v of s.pos) out.pos.push(v); for (const v of s.nor) out.nor.push(v); for (const v of s.index) out.index.push(v + base); if (out.color) for (let i = 0; i < s.pos.length; i++) out.color.push(s.color ? s.color[i] : 1); }
  return out;
}
/** A flat band laid onto a surface: `line` is its middle, `across` the way to its edge. Borders, sashes, straps. The edges sink in, so nothing gapes. */
export function ribbon(f: Field, line: (k: number) => Vec3, across: (k: number) => Vec3, n: number, thick: number, o: { closed?: boolean; m?: number; fold?: (k: number, q: number) => number } = {}): Skin {
  const m = o.m ?? 2, pos: number[] = [], index: number[] = [], w = m + 3, e = 0.001;
  for (let i = 0; i <= n; i++) { const k = i / n, a = line(k), b = across(k); for (let j = 0; j < w; j++) { const q = clamp((j - 1) / m) * 2 - 1, off = j === 0 || j === w - 1 ? -0.004 : thick + (o.fold?.(k, q) ?? 0); let x = a[0] + b[0] * q, y = a[1] + b[1] * q, z = a[2] + b[2] * q;
    for (let t = 0; t < 4; t++) { const d = f(x, y, z) - off, u = f(x + e, y, z) - f(x - e, y, z), v = f(x, y + e, z) - f(x, y - e, z), c = f(x, y, z + e) - f(x, y, z - e), l = hypot(u, v, c) || 1; x -= (u / l) * d; y -= (v / l) * d; z -= (c / l) * d; } pos.push(x, y, z); } }
  for (let i = 0; i < n; i++) for (let j = 0; j < w - 1; j++) { const a = i * w + j, b = a + w; index.push(a, b, a + 1, a + 1, b, b + 1); }
  // Outwards is where the surface points.
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(index); g.computeVertexNormals();
  const N = g.getAttribute('normal'), mid = (n >> 1) * w + 1 + (m >> 1), p = [pos[mid * 3], pos[mid * 3 + 1], pos[mid * 3 + 2]], away = N.getX(mid) * (f(p[0] + e, p[1], p[2]) - f(p[0] - e, p[1], p[2])) + N.getY(mid) * (f(p[0], p[1] + e, p[2]) - f(p[0], p[1] - e, p[2])) + N.getZ(mid) * (f(p[0], p[1], p[2] + e) - f(p[0], p[1], p[2] - e));
  const nor = Array.from(N.array); if (o.closed) for (let j = 0; j < w; j++) for (let c = 0; c < 3; c++) { const a = j * 3 + c, b = (n * w + j) * 3 + c, s = nor[a] + nor[b]; nor[a] = nor[b] = s / 2; }
  if (away < 0) { for (let i = 0; i < index.length; i += 3) [index[i], index[i + 1]] = [index[i + 1], index[i]]; for (let i = 0; i < nor.length; i++) nor[i] = -nor[i]; }
  return { pos, nor, index };
}
/** Any geometry of three.js as clay, moved to its place. */
export function skinOf(g: THREE.BufferGeometry, place?: THREE.Matrix4): Skin {
  if (place) g.applyMatrix4(place);
  const p = g.getAttribute('position'), n = g.getAttribute('normal');
  return { pos: Array.from(p.array), nor: Array.from(n.array), index: g.index ? Array.from(g.index.array) : Array.from({ length: p.count }, (_, i) => i) };
}
/** Colours a surface point by point. 1, 1, 1 leaves the material as it is. */
export function paint(s: Skin, f: (x: number, y: number, z: number) => Vec3): Skin { s.color = []; for (let i = 0; i < s.pos.length; i += 3) s.color.push(...f(s.pos[i], s.pos[i + 1], s.pos[i + 2])); return s; }
