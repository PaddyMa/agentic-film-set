// Turns the solids and materials of a scene file into geometry. Data in, meshes out.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Part, Solid, Vec3 } from '../../core/types.ts';

export const std = (color: THREE.ColorRepresentation = '#999999', roughness = 0.9, extra: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness, ...extra });
export const castAll = (o: THREE.Object3D) => o.traverse(m => { if (m instanceof THREE.Mesh) { m.receiveShadow = true; m.castShadow = !(m.material as THREE.Material).transparent; } });

/** The same numbers every time, so a picture drawn twice is the same picture. */
const chance = (seed: number) => () => { seed = (seed * 16807 + 11) % 2147483647; return seed / 2147483647; };

// ---------- Materials ----------

type Draw = (g: CanvasRenderingContext2D, rnd: () => number) => void;
const S = 512;
const speckle = (g: CanvasRenderingContext2D, rnd: () => number, n: number, light: number, dark: number, size = 2) => {
  for (let i = 0; i < n; i++) { const up = rnd() < 0.5; g.fillStyle = up ? `rgba(255,255,255,${light * rnd()})` : `rgba(0,0,0,${dark * rnd()})`; g.fillRect(rnd() * S, rnd() * S, size * (0.5 + rnd()), size * (0.5 + rnd())); }
};
const grain = (g: CanvasRenderingContext2D, rnd: () => number, x0: number, w: number) => {
  for (let i = 0; i < w / 4; i++) {
    const x = x0 + rnd() * w, sway = 3 + rnd() * 5, ph = rnd() * 6;
    g.strokeStyle = `rgba(40,20,0,${0.05 + 0.16 * rnd()})`; g.lineWidth = 0.6 + rnd() * 1.6; g.beginPath();
    for (let y = 0; y <= S; y += 32) g.lineTo(Math.min(x0 + w, Math.max(x0, x + Math.sin((y / S) * Math.PI * 2 + ph) * sway)), y);
    g.stroke();
  }
};
/** Drawn light, so the colour of the material tints them. One picture is `metres` wide. */
const TEXTURES: Record<string, { metres: number; draw: Draw }> = {
  wood: { metres: 0.8, draw: (g, r) => { g.fillStyle = '#eee4d8'; g.fillRect(0, 0, S, S); grain(g, r, 0, S); } },
  planks: { metres: 1, draw: (g, r) => {
    for (let i = 0; i < 6; i++) { const w = S / 6, x = i * w, k = 214 + r() * 41; g.fillStyle = `rgb(${k},${k * 0.95},${k * 0.88})`; g.fillRect(x, 0, w, S); grain(g, r, x, w); g.fillStyle = 'rgba(20,10,0,.6)'; g.fillRect(x, 0, 2.5, S); const y = r() * S; g.fillRect(x, y, w, 2.5); }
  } },
  brick: { metres: 1, draw: (g, r) => {
    g.fillStyle = '#5b5049'; g.fillRect(0, 0, S, S);
    for (let row = 0; row < 14; row++) for (let k = -1; k < 5; k++) { const h = S / 14, w = S / 4, x = k * w + (row % 2) * w / 2, c = 0.72 + r() * 0.5, col = `rgb(${118 * c},${86 * c},${72 * c})`; for (const dx of [0, k < 0 ? S : 0]) { g.fillStyle = col; g.beginPath(); g.roundRect(x + dx + 3, row * h + 3, w - 5, h - 5, 4); g.fill(); } }
    speckle(g, r, 5000, 0.12, 0.25);
  } },
  cobble: { metres: 1, draw: (g, r) => {
    g.fillStyle = '#17181a'; g.fillRect(0, 0, S, S);
    for (let row = 0; row < 8; row++) for (let k = 0; k < 8; k++) {
      const c = S / 8, x = k * c + (row % 2) * c / 2, y = row * c, v = 52 + r() * 34;
      for (const dx of [0, -S]) { const f = g.createRadialGradient(x + dx + c * 0.42, y + c * 0.36, 2, x + dx + c / 2, y + c / 2, c * 0.62); f.addColorStop(0, `rgb(${v + 34},${v + 36},${v + 40})`); f.addColorStop(1, `rgb(${v * 0.62},${v * 0.64},${v * 0.68})`); g.fillStyle = f; g.beginPath(); g.roundRect(x + dx + 3, y + 3, c - 6, c - 6, 15 + r() * 6); g.fill(); }
    }
    speckle(g, r, 2500, 0.08, 0.2);
  } },
  plaster: { metres: 2, draw: (g, r) => { g.fillStyle = '#ece8e0'; g.fillRect(0, 0, S, S); for (let i = 0; i < 60; i++) { const x = r() * S, y = r() * S, q = 30 + r() * 90, f = g.createRadialGradient(x, y, 0, x, y, q); f.addColorStop(0, `rgba(${r() < 0.5 ? '255,255,255' : '120,112,100'},.035)`); f.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = f; g.fillRect(0, 0, S, S); } speckle(g, r, 4000, 0.1, 0.04); } },
  concrete: { metres: 2, draw: (g, r) => { g.fillStyle = '#d6d6d4'; g.fillRect(0, 0, S, S); speckle(g, r, 16000, 0.2, 0.16); g.fillStyle = 'rgba(0,0,0,.28)'; g.fillRect(0, 0, S, 2); g.fillRect(0, 0, 2, S); } },
  tiles: { metres: 0.8, draw: (g, r) => { g.fillStyle = '#8f8f8b'; g.fillRect(0, 0, S, S); for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { const v = 226 + r() * 28; g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect((x * S) / 4 + 3, (y * S) / 4 + 3, S / 4 - 6, S / 4 - 6); } } },
  grass: { metres: 1.5, draw: (g, r) => { g.fillStyle = '#c4cfae'; g.fillRect(0, 0, S, S); for (let i = 0; i < 9000; i++) { g.strokeStyle = `rgba(${r() < 0.5 ? '30,50,10' : '235,255,190'},${0.25 * r()})`; const x = r() * S, y = r() * S; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (r() - 0.5) * 8, y - 6 - r() * 10); g.stroke(); } } },
  cloth: { metres: 0.25, draw: (g, r) => { g.fillStyle = '#f2f2f2'; g.fillRect(0, 0, S, S); for (let i = 0; i < S; i += 6) { g.fillStyle = 'rgba(0,0,0,.05)'; g.fillRect(i, 0, 2, S); g.fillRect(0, i, S, 2); } speckle(g, r, 4000, 0.1, 0.1, 3); } },
};
const pictures = new Map<string, THREE.CanvasTexture>();
function texture(name: string, repeat?: [number, number]): THREE.Texture {
  const key = `${name} ${repeat ?? ''}`, known = pictures.get(key);
  if (known) return known;
  const c = document.createElement('canvas'), { metres, draw } = TEXTURES[name];
  c.width = c.height = S;
  draw(c.getContext('2d')!, chance(7));
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  // With `repeat` the picture is tiled that often over each side. Without, it keeps its real size.
  if (repeat) t.repeat.set(...repeat); else t.repeat.set(1 / metres, 1 / metres);
  t.userData.shared = true;
  pictures.set(key, t);
  return t;
}
const BUILT_IN: Record<string, { map?: string; color?: string; rough: number; more?: THREE.MeshStandardMaterialParameters }> = {
  brick: { map: 'brick', rough: 0.95 }, cobble: { map: 'cobble', rough: 0.55, more: { metalness: 0.1 } }, wood: { map: 'wood', color: '#96704a', rough: 0.8 }, planks: { map: 'planks', color: '#96704a', rough: 0.85 },
  plaster: { map: 'plaster', color: '#e2dccf', rough: 1 }, concrete: { map: 'concrete', color: '#a3a3a0', rough: 0.95 }, tiles: { map: 'tiles', color: '#e8e8e4', rough: 0.35 }, grass: { map: 'grass', color: '#6f8f4a', rough: 1 },
  metal: { color: '#2a2e36', rough: 0.5, more: { metalness: 0.5 } }, puddle: { color: '#2c3a52', rough: 0.12, more: { metalness: 0.2 } },
};
/** Thins out towards its outline, so a round solid looks like a puff and many of them like a bank of fog. */
class Mist extends THREE.MeshStandardMaterial {
  onBeforeCompile(s: { fragmentShader: string }) { s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', 'diffuseColor.a *= smoothstep(0.08, 1.0, abs(dot(normalize(normal), normalize(vViewPosition))));\n#include <opaque_fragment>'); }
}
const FINISH: Record<string, (color: string) => THREE.MeshStandardMaterial> = {
  /** Shines by itself, whatever the light. It does not light other things. */
  glow: c => std('#000000', 1, { emissive: c, emissiveIntensity: 1.6 }),
  metal: c => std(c, 0.32, { metalness: 0.45 }), gloss: c => std(c, 0.14), glass: c => std(c, 0.05, { transparent: true, opacity: 0.28, depthWrite: false }),
  cloth: c => std(c, 1, { map: texture('cloth') }), mist: c => new Mist({ color: c, roughness: 1, transparent: true, opacity: 0.6, depthWrite: false, envMapIntensity: 0 }),
};
export function surface(name: string, repeat?: [number, number]): THREE.MeshStandardMaterial {
  const own = Object.hasOwn(BUILT_IN, name) ? BUILT_IN[name] : null, [finish, color] = name.split(':');
  if (own) return std(own.color ?? '#ffffff', own.rough, { ...own.more, ...(own.map ? { map: texture(own.map, repeat) } : {}) });
  if (!color) return std(name);
  return Object.hasOwn(FINISH, finish) ? FINISH[finish](color) : std(color, BUILT_IN[finish].rough, { map: texture(finish, repeat) });
}

// ---------- Solids ----------

/** Texture places in metres, seen straight on from each side, the grain along the longest side. */
export function measured(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const p = g.getAttribute('position'), n = g.getAttribute('normal'), uv = new Float32Array(p.count * 2);
  g.computeBoundingBox();
  const d = g.boundingBox!.getSize(new THREE.Vector3()), long = d.x > d.y && d.x > d.z ? 0 : d.z > d.y ? 2 : 1;
  for (let i = 0; i < p.count; i++) {
    const a = [Math.abs(n.getX(i)), Math.abs(n.getY(i)), Math.abs(n.getZ(i))], face = a[0] > a[1] && a[0] > a[2] ? 0 : a[1] > a[2] ? 1 : 2, v = [p.getX(i), p.getY(i), p.getZ(i)];
    const [u, w] = [0, 1, 2].filter(k => k !== face);
    [uv[i * 2], uv[i * 2 + 1]] = u === long ? [v[w], v[u]] : [v[u], v[w]];
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

let round: THREE.BufferGeometry | null = null;
function blob(radius: number, rough = 0.5, seed = 1): THREE.BufferGeometry {
  if (!round) {
    const ball = new THREE.IcosahedronGeometry(1, 6);
    for (const k of ['uv', 'normal']) ball.deleteAttribute(k);
    round = mergeVertices(ball);
  }
  const g = round.clone(), p = g.getAttribute('position'), r = chance(Math.floor(Math.abs(seed) * 977) + 3), v = new THREE.Vector3();
  const bumps = Array.from({ length: 26 }, () => ({ at: new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(), h: 0.12 + 0.3 * r(), w: 0.3 + 0.35 * r() }));
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    let k = 0;
    for (const b of bumps) { const far = v.distanceTo(b.at) / b.w; if (far < 1) k = Math.max(k, b.h * Math.sqrt(1 - far * far)); }
    v.multiplyScalar(radius * (1 - 0.1 * rough + k * rough));
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

/** Corners of an outline stay sharp, gentle bends get smooth. */
function lathe(profile: [number, number][], arc = Math.PI * 2): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  let run = [profile[0]];
  const flush = () => { if (run.length > 1) parts.push(new THREE.LatheGeometry(run.map(p => new THREE.Vector2(...p)), 28, 0, arc)); };
  for (let i = 1; i < profile.length; i++) {
    run.push(profile[i]);
    if (i === profile.length - 1) break;
    const [a, b, c] = [profile[i - 1], profile[i], profile[i + 1]], u = [b[0] - a[0], b[1] - a[1]], w = [c[0] - b[0], c[1] - b[1]];
    if (Math.abs(Math.atan2(u[0] * w[1] - u[1] * w[0], u[0] * w[0] + u[1] * w[1])) > 0.7) { flush(); run = [b]; }
  }
  flush();
  return mergeGeometries(parts);
}

function tube(points: Vec3[], radius: number, end = radius): THREE.BufferGeometry {
  const line = points.map(p => new THREE.Vector3(...p)), curve = points.length > 2 ? new THREE.CatmullRomCurve3(line) : new THREE.LineCurve3(line[0], line[1]), n = points.length > 2 ? (points.length - 1) * 6 : 1, g = new THREE.TubeGeometry(curve, n, radius, 10, false), p = g.getAttribute('position'), v = new THREE.Vector3();
  if (end !== radius) for (let i = 0; i <= n; i++) { const c = curve.getPointAt(i / n), k = (radius + (end - radius) * (i / n)) / radius; for (let j = 0; j <= 10; j++) { const at = i * 11 + j; v.fromBufferAttribute(p, at).sub(c).multiplyScalar(k).add(c); p.setXYZ(at, v.x, v.y, v.z); } }
  const caps = [[0, radius], [1, end]].map(([u, r]) => new THREE.SphereGeometry(Math.max(r, 1e-4), 10, 5).translate(...(curve.getPointAt(u).toArray() as Vec3)));
  return mergeGeometries([g, ...caps]);
}

export function solid(p: Solid): THREE.BufferGeometry {
  switch (p.shape) {
    case 'box': return p.round ? new RoundedBoxGeometry(...p.size, 2, Math.min(p.round, Math.min(...p.size) / 2.01)) : new THREE.BoxGeometry(...p.size);
    case 'sphere': { const g = new THREE.SphereGeometry(p.radius, 28, 16); return p.stretch ? g.scale(...p.stretch) : g; }
    case 'capsule': return new THREE.CapsuleGeometry(p.radius, Math.max(0.0001, p.height - 2 * p.radius), 5, 16);
    case 'torus': return new THREE.TorusGeometry(p.radius, p.tube, 8, 32, p.arc).rotateX(Math.PI / 2);
    case 'blob': return blob(p.radius, p.rough, p.seed);
    case 'lathe': return lathe(p.profile, p.arc);
    case 'extrude': {
      const round = Math.min(p.round ?? 0, p.depth / 2.01), s = new THREE.Shape(p.outline.map(q => new THREE.Vector2(...q)));
      // The bevel grows outwards, so it is drawn inwards by the same amount: the outline keeps its size.
      return new THREE.ExtrudeGeometry(s, { depth: p.depth - 2 * round, bevelEnabled: round > 0, bevelThickness: round, bevelSize: round, bevelOffset: -round, bevelSegments: 2, curveSegments: 12 }).translate(0, 0, -p.depth / 2 + round);
    }
    case 'tube': return tube(p.points, p.radius, p.end);
    default: return new THREE.CylinderGeometry(p.top ?? p.radius, p.radius, p.height, 24);
  }
}

/** Many solids become one mesh for each material, which is much faster to draw. */
export class Bag {
  private lots = new Map<THREE.Material, THREE.BufferGeometry[]>();
  add(g: THREE.BufferGeometry, m: THREE.Material, place?: THREE.Matrix4) {
    if (!g.getAttribute('uv')) measured(g);
    const flat = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(flat.attributes)) if (!['position', 'normal', 'uv'].includes(k)) flat.deleteAttribute(k);
    if (place) flat.applyMatrix4(place);
    const lot = this.lots.get(m) ?? [];
    lot.push(flat); this.lots.set(m, lot);
  }
  into(o: THREE.Object3D) { for (const [m, lot] of this.lots) o.add(new THREE.Mesh(mergeGeometries(lot), m)); this.lots.clear(); return o; }
}

/** Things made of the same parts share their geometry: eight chairs are built once. */
const built = new Map<string, THREE.Mesh[]>();
export function assemble(parts: Part[]): THREE.Group {
  const key = JSON.stringify(parts), group = new THREE.Group();
  if (!built.has(key)) {
    if (built.size > 400) built.clear();
    built.set(key, make(parts).children as THREE.Mesh[]);
  }
  for (const m of built.get(key)!) { const o = new THREE.Mesh(m.geometry, (m.material as THREE.Material).clone()); o.userData.sharedGeometry = true; group.add(o); }
  castAll(group);
  return group;
}
function make(parts: Part[]): THREE.Group {
  const bag = new Bag(), looks = new Map<string, THREE.Material>(), at = new THREE.Matrix4(), turn = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1);
  for (const p of parts) {
    if (!looks.has(p.material)) { const m = surface(p.material); if (p.shape === 'lathe') m.side = THREE.DoubleSide; looks.set(p.material, m); }
    if (p.shape === 'lathe') looks.get(p.material)!.side = THREE.DoubleSide;
    bag.add(measured(solid(p)), looks.get(p.material)!, at.compose(new THREE.Vector3(...p.pos), turn.setFromEuler(new THREE.Euler(...(p.rot ?? [0, 0, 0]))), one));
  }
  return bag.into(new THREE.Group()) as THREE.Group;
}
