// Draws a scene.json as a grey-box previs. All positions come from core/evaluate.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { Character, Light, Scene, SetPiece, Shot, Vec3 } from '../../core/types.ts';
import { inShot } from '../../core/world.ts';
import { cameraAt, evaluate, shotAt, type BeamState, type SceneState } from '../../core/evaluate.ts';
import type { Handle } from '../../core/changes.ts';
import { mannequin, type Updater } from './figure.ts';
import { assemble, castAll, measured, solid, std, surface } from './solids.ts';


/** Model files, read once and shared by every stage on the page. */
const files = new Map<string, Promise<THREE.Group>>();
const read = (url: string) => {
  let f = files.get(url);
  if (!f) files.set(url, (f = new GLTFLoader().loadAsync(url).then(g => { g.scene.traverse(o => { o.userData.shared = true; }); castAll(g.scene); return g.scene; })));
  return f;
};
/** The model stands on the origin and is scaled to fit into `size`. */
function fitted(source: THREE.Group, size: Vec3): THREE.Group {
  const model = source.clone(true), box = new THREE.Box3().setFromObject(model), was = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3()), g = new THREE.Group();
  const k = Math.min(...[was.x, was.y, was.z].map((n, i) => (n > 1e-6 ? size[i] / n : Infinity)));
  model.position.set(-mid.x, -box.min.y, -mid.z);
  g.add(model); g.scale.setScalar(Number.isFinite(k) ? k : 1);
  return g;
}

type Load = (file: string, size: Vec3, into: THREE.Object3D) => void;
function piece(p: SetPiece, load: Load): THREE.Object3D {
  let o: THREE.Object3D;
  if (p.shape === 'group') o = assemble(p.parts);
  else if (p.shape === 'model') { o = new THREE.Group(); load(p.file, p.size, o); }
  else {
    const flat = p.shape === 'plane' || p.shape === 'disc', geometry = p.shape === 'plane' ? new THREE.PlaneGeometry(...p.size) : p.shape === 'disc' ? new THREE.CircleGeometry(p.radius, 48) : solid(p), look = surface(p.material, p.repeat);
    if (p.shape === 'lathe') look.side = THREE.DoubleSide;
    o = new THREE.Mesh(p.repeat ? geometry : measured(geometry), look);
    if (flat) o.rotation.x = -Math.PI / 2;
    if (p.shape === 'disc') o.scale.x = p.stretch ?? 1;
    o.castShadow = !flat && !look.transparent;
    o.receiveShadow = p.shape !== 'disc';
  }
  o.position.set(...p.pos);
  if (p.rot) o.rotation.set(...p.rot);
  return o;
}

// ---------- Characters ----------

function drone(c: Character): { root: THREE.Group; update: Updater } {
  const col = c.colors ?? {}, root = new THREE.Group();
  const body = std(col.body, 0.4, { metalness: 0.6 }), dark = std('#2a2e36', 0.5, { metalness: 0.5 });
  const outline = new THREE.Shape();
  outline.moveTo(-1, 0); outline.quadraticCurveTo(-0.45, 0.5, 0, 0.55); outline.quadraticCurveTo(0.45, 0.5, 1, 0);
  outline.quadraticCurveTo(0.45, -0.5, 0, -0.55); outline.quadraticCurveTo(-0.45, -0.5, -1, 0);
  const hull = new THREE.ExtrudeGeometry(outline, { depth: 0.06, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 3, curveSegments: 24 });
  hull.rotateX(-Math.PI / 2); hull.translate(0, -0.03, 0);
  root.add(new THREE.Mesh(hull, body));
  const hump = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), body);
  hump.scale.set(0.62, 0.09, 0.33); hump.position.y = 0.06; root.add(hump);
  const blades: THREE.Group[] = [], glow = std(col.fans, 1, { emissive: '#3f78ff', emissiveIntensity: 2 });
  for (const [x, z] of [[-0.85, 0], [0.85, 0], [0, 0.45], [0, -0.45]]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.018, 8, 24), glow);
    ring.rotation.x = Math.PI / 2; ring.position.set(x, 0.07, z); root.add(ring);
    const g = new THREE.Group(); g.position.set(x, 0.07, z); root.add(g); blades.push(g);
    for (let k = 0; k < 3; k++) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.01, 0.03), dark); b.rotation.y = (k * Math.PI) / 3; g.add(b); }
  }
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.02, 10, 40), std(col.ring, 1, { emissive: '#ff1010', emissiveIntensity: 4 }));
  ring.rotation.x = Math.PI / 2; ring.position.y = -0.07; root.add(ring);
  castAll(root);
  const under = new THREE.PointLight('#ff2222', 1.5, 4, 2);
  under.position.y = -0.2; root.add(under);
  return { root, update: (_s, t) => { for (const b of blades) b.rotation.y = t * 40; } };
}

/** Cars, animals, doors: whatever moves as one piece. */
function object(c: Character, load: Load): { root: THREE.Group; update: Updater } {
  const root = c.body ? assemble(c.body) : new THREE.Group();
  if (c.model) load(c.model.file, c.model.size, root);
  // Fading needs materials of its own, also for models, which share theirs.
  const own: THREE.Material[] = [];
  let ready = false, seen = 1;
  return { root, update: s => {
    root.scale.setScalar(s.scale);
    if (!c.fade || (ready && s.fade === seen)) return;
    if (!ready && (!c.model || root.children.length)) {
      ready = true;
      root.traverse(o => { if (o instanceof THREE.Mesh) { o.material = Array.isArray(o.material) ? o.material.map(m => m.clone()) : o.material.clone(); own.push(...[o.material].flat()); } });
      for (const m of own) m.userData.full = m.opacity;
    }
    seen = s.fade;
    for (const m of own) { const full = m.userData.full as number, clear = s.fade < 1 || full < 1; if (m.transparent !== clear) { m.transparent = clear; m.needsUpdate = true; } m.opacity = s.fade * full; m.depthWrite = !clear; }
  } };
}

// ---------- Lights ----------

function light(l: Exclude<Light, { type: 'beam' }>): THREE.Light {
  if (l.type === 'sky') return new THREE.HemisphereLight(l.color, l.ground, l.intensity);
  const o = l.type === 'point' ? new THREE.PointLight(l.color, l.intensity, l.distance, l.decay)
    : l.type === 'spot' ? new THREE.SpotLight(l.color, l.intensity, l.distance, l.angle, l.penumbra, l.decay)
    : new THREE.DirectionalLight(l.color, l.intensity);
  o.position.set(...l.pos);
  if (l.type !== 'point') (o as THREE.SpotLight | THREE.DirectionalLight).target.position.set(...l.target);
  if ('shadow' in l && l.shadow) {
    o.castShadow = true;
    o.shadow!.mapSize.set(l.shadow, l.shadow);
    // Without this, round shapes and floors shade themselves in stripes.
    o.shadow!.normalBias = 0.03;
    if (o instanceof THREE.DirectionalLight && l.type === 'sun') {
      if (!l.area) Object.assign(o.shadow.camera, { left: -6, right: 6, top: 12, bottom: -12, near: 1, far: 40 });
      else { // Only the direction counts: the light steps back until everything in the area is in front of it.
        const a = l.area, to = new THREE.Vector3(...l.target);
        o.position.sub(to).normalize().multiplyScalar(a * 2.5).add(to);
        Object.assign(o.shadow.camera, { left: -a, right: a, top: a, bottom: -a, near: a * 0.05, far: a * 5 });
        o.shadow.normalBias = Math.max(0.03, (a / l.shadow) * 2.5);
      }
    }
  }
  return o;
}

/** The sky as a ball around the camera, with its suns. Goes through the same exposure as everything else, so fog of the same colour runs into it. */
function sky(e: Scene['environment'], lights: Light[]): THREE.Mesh {
  const suns = lights.filter(l => l.type === 'sun').filter(l => l.disc).slice(0, 4), dir = Array.from({ length: 4 }, (_, i) => (suns[i] ? new THREE.Vector3(...suns[i].pos).sub(new THREE.Vector3(...suns[i].target)).normalize() : new THREE.Vector3(0, -1, 0)));
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color(e.sky!.top) }, low: { value: new THREE.Color(e.sky!.horizon ?? e.fog.color) }, dir: { value: dir }, tint: { value: dir.map((_, i) => new THREE.Color(suns[i]?.color ?? '#000000')) }, wide: { value: dir.map((_, i) => ((suns[i]?.disc ?? 0) / 2) * (Math.PI / 180)) } },
    vertexShader: 'varying vec3 v; void main() { v = position; vec4 p = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.0); gl_Position = p.xyww; }',
    fragmentShader: `varying vec3 v; uniform vec3 top, low, dir[4], tint[4]; uniform float wide[4];
      void main() {
        vec3 d = normalize(v), c = mix(low, top, pow(clamp(d.y, 0.0, 1.0), 0.55));
        for (int i = 0; i < 4; i++) if (wide[i] > 0.0) { float a = acos(clamp(dot(d, dir[i]), -1.0, 1.0)); c += tint[i] * (3.0 * smoothstep(wide[i] * 1.06, wide[i] * 0.94, a) + 0.55 * exp(-max(0.0, a - wide[i]) / (wide[i] * 1.6)) + 0.22 * exp(-a * 3.2)); }
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const o = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), m);
  o.frustumCulled = false; o.renderOrder = -10;
  return o;
}

function beam(l: Extract<Light, { type: 'beam' }>, scene: THREE.Object3D): (s: BeamState | undefined) => void {
  const cone = new THREE.ConeGeometry(1, 1, 32, 1, true);
  cone.translate(0, -0.5, 0); cone.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(cone, new THREE.MeshBasicMaterial({ color: '#ff2020', transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
  const spot = new THREE.SpotLight(l.color, 0, 12, 0.06, 0.4, 2);
  spot.castShadow = true;
  scene.add(mesh, spot, spot.target);
  return s => {
    mesh.visible = !!s;
    spot.intensity = s ? l.intensity : 0;
    if (!s) return;
    const from = new THREE.Vector3(...s.from), to = new THREE.Vector3(...s.to);
    mesh.position.copy(from); mesh.lookAt(to); mesh.scale.set(l.width, l.width, from.distanceTo(to));
    spot.position.copy(from); spot.target.position.copy(to);
  };
}

// ---------- Stage ----------

export type View = 'shot' | 'free';

/** Name labels in the picture, so a video model can tell the grey figures apart. */
function drawLabels(g: CanvasRenderingContext2D, scene: Scene, state: SceneState, camera: THREE.Camera, w: number, h: number) {
  // By the shorter side: in an upright picture a name must not cover half the width.
  const size = Math.round(Math.min(w, h) / 26);
  g.font = `bold ${size}px Arial`;
  for (const c of scene.characters) {
    const s = state.characters[c.id];
    if (!s.visible || c.rig === 'none' || c.label === false || (c.rig === 'object' && c.label !== true)) continue;
    const top = c.model?.size[1] ?? Math.max(0, ...(c.body ?? []).map(p => p.pos[1])), v = new THREE.Vector3(...(c.rig === 'mannequin' ? s.head : c.rig === 'object' ? [s.pos[0], s.pos[1] + top * 0.9, s.pos[2]] as Vec3 : s.pos)).project(camera), x = ((v.x + 1) / 2) * w, y = ((1 - v.y) / 2) * h, name = c.name.toUpperCase();
    if (v.z > 1 || x < 0 || x > w || y < 0 || y > h) continue;
    const tx = Math.min(Math.max(x + 14, 6), w - g.measureText(name).width - 6), ty = Math.max(size, y - size);
    g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.moveTo(x, y); g.lineTo(tx, ty); g.stroke();
    g.strokeStyle = '#000'; g.lineWidth = 4; g.strokeText(name, tx, ty);
    g.fillStyle = '#fff'; g.fillText(name, tx, ty);
  }
}

const release = (o: THREE.Object3D) => o.traverse(m => {
  if (m instanceof THREE.Light) m.dispose();
  if (!(m instanceof THREE.Mesh || m instanceof THREE.Line) || m.userData.shared) return;
  if (!m.userData.sharedGeometry) m.geometry.dispose();
  for (const x of [m.material].flat()) { const map = (x as THREE.MeshStandardMaterial).map; if (!map?.userData.shared) map?.dispose(); x.dispose(); }
});

/** A JPEG at once. `toBlob` waits for a quiet moment, which takes half a second a frame in a page nobody looks at. */
function jpeg(c: HTMLCanvasElement): Blob {
  const raw = atob(c.toDataURL('image/jpeg', 0.93).split(',')[1] ?? ''), out = new Uint8Array(raw.length);
  if (!raw.length) throw new Error('no picture');
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return new Blob([out], { type: 'image/jpeg' });
}

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly shotCamera = new THREE.PerspectiveCamera(50, 16 / 9, 0.05, 100);
  readonly freeCamera = new THREE.PerspectiveCamera(50, 16 / 9, 0.05, 200);
  view: View = 'shot';
  private three = new THREE.Scene();
  private world = new THREE.Group();
  private data!: Scene;
  private people: { id: string; root: THREE.Group; update: Updater; tall: number; close?: boolean }[] = [];
  private now: ReturnType<typeof evaluate> | null = null; private fresh = false;
  private props: { id: string; mesh: THREE.Object3D }[] = [];
  private beams: { id: string; set: (s: BeamState | undefined) => void }[] = [];
  private shot = '';
  private t = 0;
  private size = { w: 1280, h: 720 };
  private fog: THREE.FogExp2 | null = null;
  private dome: THREE.Mesh | null = null;
  private mirror: THREE.WebGLRenderTarget | null = null;

  // Editing tools. Only made when the view can be edited.
  private orbit: OrbitControls | null = null;
  private gizmo: TransformControls | null = null;
  private marks: { camera: THREE.Group; look: THREE.Group; line: THREE.Line; frustum: THREE.CameraHelper } | null = null;
  private lit: { id: string; o: THREE.Light; full: number }[] = [];
  private lamps: { id: string; mesh: THREE.Mesh }[] = [];
  /** Lights the free view, so a night scene can be worked on. Never in the shot itself. */
  private worklight = new THREE.HemisphereLight('#ffffff', '#6d7075', 1.6);
  private walls: { mesh: THREE.Mesh; box: THREE.Box3 }[] = [];
  private handle: Handle | null = null;
  private from = new THREE.Vector3();
  /** Called once when a drag ends, never while dragging. */
  onMove: ((h: Handle, delta: [number, number, number]) => void) | null = null;
  onPick: ((h: Handle | null) => void) | null = null;

  private url: (file: string) => string;
  private loading: Promise<unknown>[] = []; private waiting = 0; private soon = 0;

  /** `url` = where a file from media/ can be read. */
  constructor(canvas: HTMLCanvasElement, url: (file: string) => string, editable = false) {
    this.url = url;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(1);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    if (editable) this.addTools(canvas);
  }

  private addTools(canvas: HTMLCanvasElement) {
    this.orbit = new OrbitControls(this.freeCamera, canvas);
    this.orbit.addEventListener('change', () => this.draw());
    this.gizmo = new TransformControls(this.freeCamera, canvas);
    this.gizmo.setSize(0.8);
    this.gizmo.addEventListener('change', () => this.draw());
    this.gizmo.addEventListener('dragging-changed', e => {
      const o = this.gizmo!.object;
      this.orbit!.enabled = !e.value && this.view === 'free';
      if (!o) return;
      if (e.value) { this.from.copy(o.position); return; }
      const d = o.position.clone().sub(this.from);
      if (d.length() > 0.001 && this.handle) this.onMove?.(this.handle, d.toArray());
      else this.draw();
    });
    this.three.add(this.gizmo.getHelper(), this.worklight);
    this.worklight.visible = false;

    const flat = (color: string) => new THREE.MeshBasicMaterial({ color, fog: false, toneMapped: false });
    const mark = (...meshes: THREE.Mesh[]) => { const g = new THREE.Group(); g.add(...meshes); this.three.add(g); return g; };
    const lens = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.24, 4), flat('#e9e6dc'));
    lens.rotation.x = -Math.PI / 2; lens.rotation.y = Math.PI / 4; lens.position.z = 0.26;
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ color: '#e9e6dc', fog: false, transparent: true, opacity: 0.5 }));
    line.frustumCulled = false;
    const frustum = new THREE.CameraHelper(this.shotCamera);
    this.three.add(line, frustum);
    this.marks = { camera: mark(new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.36), flat('#e9e6dc')), lens), look: mark(new THREE.Mesh(new THREE.OctahedronGeometry(0.13), flat('#e9e6dc'))), line, frustum };

    // A click picks, a drag looks around.
    let down = [0, 0];
    canvas.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
    canvas.addEventListener('pointerup', e => {
      if (e.button || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4 || this.gizmo?.dragging || this.gizmo?.axis) return;
      const r = canvas.getBoundingClientRect(), ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), this.camera);
      const targets = [this.world, ...(this.view === 'free' ? [this.marks!.camera, this.marks!.look] : [])];
      this.onPick?.(this.handleOf(ray.intersectObjects(targets, true).find(h => shown(h.object))?.object ?? null));
    });
  }

  private handleOf(o: THREE.Object3D | null): Handle | null {
    for (; o; o = o.parent) {
      if (o === this.marks?.camera) return { what: 'camera', shot: this.shot };
      if (o === this.marks?.look) return { what: 'look', shot: this.shot };
      if (o.userData.id) return { what: 'entity', id: o.userData.id };
    }
    return null;
  }

  get camera() { return this.view === 'free' ? this.freeCamera : this.shotCamera; }

  /** Shows a scene. Call again when the file changes. */
  setScene(data: Scene) { this.whole = data; this.build(inShot(data, data.shots.find(s => s.id === this.shot)?.id)); }
  /** All clips, some of which can have a set of their own. */
  private whole!: Scene;
  /** Builds everything one clip sees. */
  private build(data: Scene) {
    this.gizmo?.detach();
    this.three.remove(this.world);
    release(this.world);
    this.world = new THREE.Group();
    this.data = data;
    this.people = []; this.props = []; this.beams = []; this.lamps = []; this.lit = []; this.walls = [];
    this.renderer.toneMappingExposure = data.environment.exposure;
    this.three.background = new THREE.Color(data.environment.background);
    this.three.fog = this.fog = new THREE.FogExp2(data.environment.fog.color, data.environment.fog.density);
    if (this.dome) { this.three.remove(this.dome); release(this.dome); this.dome = null; }
    this.mirror?.dispose(); this.mirror = null; this.three.environment = null;
    if (data.environment.sky) {
      this.dome = sky(data.environment, data.lights);
      const make = new THREE.PMREMGenerator(this.renderer), alone = new THREE.Scene(); alone.add(this.dome);
      this.mirror = make.fromScene(alone, 0.02); make.dispose();
      this.three.environment = this.mirror.texture; this.three.environmentIntensity = 0.45; this.three.add(this.dome);
    }
    const world = this.world;
    this.loading = [];
    const load: Load = (file, size, into) => {
      this.loading.push(read(this.url(file)).then(g => { if (this.world !== world) return; into.add(fitted(g, size)); this.reach(); this.draw(); }, e => console.error(`The model ${file} could not be read:`, e)));
    };
    // A figure that is finished appears, together with others that are finished at about the same time.
    const later = (p: Promise<unknown>) => { this.waiting++; this.loading.push(p.then(() => {}, e => console.error('A figure could not be made:', e)).then(() => { this.waiting--; if (this.world !== world) return; this.fresh = true; this.soon ||= window.setTimeout(() => { this.soon = 0; if (this.world === world && this.now) this.draw(); }, 40); })); };
    const add = (id: string, o: THREE.Object3D) => { o.userData.id = id; this.world.add(o); };
    for (const p of data.set) {
      const o = piece(p, load);
      add(p.id, o);
      const box = new THREE.Box3().setFromObject(o);
      // Walls, and ceilings: a wide flat piece over people's heads.
      if (o instanceof THREE.Mesh && (box.max.y - box.min.y > 1.5 || (box.min.y > 2 && Math.min(box.max.x - box.min.x, box.max.z - box.min.z) > 2))) this.walls.push({ mesh: o, box });
    }
    for (const p of data.props) { const mesh = piece(p, load); add(p.id, mesh); this.props.push({ id: p.id, mesh }); }
    for (const c of data.characters) { if (c.rig === 'none') continue; const o = c.rig === 'drone' ? drone(c) : c.rig === 'object' ? object(c, load) : mannequin(c, later); add(c.id, o.root); this.people.push({ id: c.id, tall: c.height ?? 1.7, ...o }); }
    for (const l of data.lights) {
      if (l.type === 'beam') { this.beams.push({ id: l.id, set: beam(l, this.world) }); continue; }
      const o = light(l);
      if (l.level) this.lit.push({ id: l.id, o, full: l.intensity });
      this.world.add(o);
      if (o instanceof THREE.SpotLight || o instanceof THREE.DirectionalLight) this.world.add(o.target);
      if (this.gizmo && 'pos' in l) {
        const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 8), new THREE.MeshBasicMaterial({ color: l.color, wireframe: true, fog: false, toneMapped: false }));
        mesh.position.set(...l.pos);
        add(l.id, mesh);
        this.lamps.push({ id: l.id, mesh });
      }
    }
    this.three.add(this.world);
    this.reach();
    this.attach();
  }

  /** The cameras see as far as the set goes. */
  private reach() {
    const size = new THREE.Box3().setFromObject(this.world).getSize(new THREE.Vector3()).length(), far = Number.isFinite(size) ? Math.min(20000, size * 1.3) : 0;
    this.shotCamera.far = Math.max(100, far); this.freeCamera.far = Math.max(200, far);
    for (const c of [this.shotCamera, this.freeCamera]) c.near = c.far > 400 ? 0.1 : 0.05;
  }

  /** Resolves when every model file is in the picture. */
  async ready() { for (let n = -1; n !== this.loading.length;) { n = this.loading.length; await Promise.all(this.loading); } }

  setSize(w: number, h: number) {
    if (this.size.w === w && this.size.h === h && this.renderer.domElement.width === w) return;
    this.size = { w, h };
    this.renderer.setSize(w, h, false);
  }

  select(h: Handle | null) { this.handle = h; this.attach(); this.draw(); }

  setView(v: View) {
    this.view = v;
    if (this.orbit) this.orbit.enabled = v === 'free';
    if (this.gizmo) this.gizmo.camera = this.camera;
    this.attach();
    this.draw();
  }

  /** Looks at the current shot's camera from above and behind, near enough to grab it. */
  frame() {
    if (!this.orbit) return;
    const dir = new THREE.Vector3(), at = this.orbit.target;
    this.shotCamera.getWorldDirection(dir);
    at.copy(this.shotCamera.position).addScaledVector(dir, 1.5);
    const back = dir.setY(0).normalize(), side = new THREE.Vector3(-back.z, 0, back.x);
    this.freeCamera.position.copy(at).addScaledVector(back, -4.5).addScaledVector(side, 3).add(new THREE.Vector3(0, 4, 0));
    this.orbit.update();
    this.draw();
  }

  /** The whole of a model that stands alone, from the front and above. */
  private alone = false;
  frameAll(size: Vec3 | null) {
    this.alone = true;
    if (!this.orbit) return;
    const [w, h, d] = size ?? [4, 3, 4], far = Math.hypot(w, h, d) * 0.85;
    this.orbit.target.set(0, h / 3, 0);
    this.freeCamera.position.set(far * 0.55, h / 3 + far * 0.55, far * 0.75);
    this.orbit.update();
    this.draw();
  }

  /** Walls between you and what you are looking at turn to glass. */
  private seeThrough(on: boolean) {
    const eye = this.freeCamera.position, target = this.orbit?.target ?? eye, ray = new THREE.Ray(eye, target.clone().sub(eye).normalize()), far = eye.distanceTo(target), hit = new THREE.Vector3();
    for (const { mesh, box } of this.walls) {
      const glass = on && !!ray.intersectBox(box, hit) && hit.distanceTo(eye) < far;
      for (const m of [mesh.material].flat()) if (m.transparent !== glass) { m.transparent = glass; m.opacity = glass ? 0.14 : 1; m.depthWrite = !glass; m.needsUpdate = true; }
      mesh.userData.glass = glass;
    }
  }

  /** Puts the arrows on the picked thing. The camera can only be grabbed from outside. */
  private attach() {
    if (!this.gizmo) return;
    const h = this.handle;
    const o = !h ? null : h.what === 'entity' ? this.world.children.find(c => c.userData.id === h.id) : h.shot === this.shot && this.view === 'free' ? this.marks![h.what] : null;
    if (o) this.gizmo.attach(o); else this.gizmo.detach();
  }

  /** Time t, through the camera of `shot`, or of the shot that is playing then. */
  render(t: number, shot = shotAt(this.whole, t)) {
    const own = inShot(this.whole, shot.id);
    if (own !== this.data) { this.build(own); this.shot = ''; }
    const moved = shot.id !== this.shot;
    this.t = t; this.shot = shot.id;
    const state = evaluate(this.data, t);
    for (const p of this.people) {
      const s = state.characters[p.id];
      p.root.visible = s.visible;
      p.root.position.set(...s.pos);
      p.root.rotation.set(...s.rot);
    }
    for (const p of this.props) { const s = state.props[p.id]; p.mesh.position.set(...s.pos); p.mesh.rotation.set(...s.rot); }
    for (const b of this.beams) b.set(state.beams[b.id]);
    for (const l of this.lit) l.o.intensity = l.full * state.levels[l.id];
    const cam = cameraAt(shot, state);
    this.shotCamera.position.set(...cam.pos);
    this.shotCamera.lookAt(...cam.look);
    this.shotCamera.fov = cam.fov;
    if (this.marks) {
      this.marks.camera.position.set(...cam.pos);
      this.marks.camera.lookAt(...cam.look);
      this.marks.look.position.set(...cam.look);
      this.marks.line.geometry.setFromPoints([this.marks.camera.position, this.marks.look.position]);
      if (moved) this.attach();
    }
    this.now = state; this.fresh = true;
    this.draw();
    return state;
  }

  private draw() {
    const c = this.camera, free = this.view === 'free';
    c.aspect = this.size.w / this.size.h;
    c.updateProjectionMatrix(); c.updateMatrixWorld();
    if (this.now) {
      // Somebody who takes up less than a quarter of the height of the picture gets by with the lighter figure.
      const eye = c.position, ahead = c.getWorldDirection(new THREE.Vector3()), k = 2 * Math.tan((c.fov * Math.PI) / 360), d = new THREE.Vector3();
      for (const p of this.people) {
        const s = this.now.characters[p.id]; if (!s) continue;
        d.copy(p.root.position); d.y += p.tall / 2; d.sub(eye);
        const close = d.dot(ahead) > -1 && p.tall / (k * Math.max(0.1, d.length())) > 0.25;
        if (this.fresh || close !== p.close) { p.close = close; if (s.visible) p.update(s, this.t, close); }
      }
      this.fresh = false;
    }
    if (this.marks) {
      this.worklight.visible = free;
      this.three.fog = free ? null : this.fog;
      this.seeThrough(free);
      for (const o of [this.marks.camera, this.marks.look, this.marks.line, this.marks.frustum]) o.visible = free && !this.alone;
      for (const l of this.lamps) l.mesh.visible = free && !this.alone;
      // The view cone reaches a few metres, not the whole street.
      if (free) { const s = this.shotCamera, far = s.far; s.far = 3; s.aspect = this.size.w / this.size.h; s.updateProjectionMatrix(); s.updateMatrixWorld(); this.marks.frustum.update(); s.far = far; }
    }
    this.renderer.render(this.three, c);
  }

  /**
   * A plan of the set: straight down, cut open at 2.4 m, with a grid in metres and the camera of the shot.
   * Whoever builds a scene can read positions off it.
   */
  async plan(t: number, shot: Shot, around?: [number, number, number]): Promise<Blob> {
    const { w, h } = this.size, state = this.render(t, shot), cam = cameraAt(shot, state);
    // The plan is framed on the camera and the people. Things far away, such as ships on the horizon, would make the room tiny.
    const people = this.data.characters.filter(c => c.rig === 'mannequin' || c.rig === 'drone').map(c => state.characters[c.id].pos), core = new THREE.Box3().setFromPoints([cam.pos, ...people].map(p => new THREE.Vector3(...p)));
    const near = core.clone().expandByScalar(7), things = this.data.characters.filter(c => c.rig === 'object').map(c => state.characters[c.id].pos).filter(p => near.containsPoint(new THREE.Vector3(...p)));
    let box = core.clone();
    things.forEach(p => box.expandByPoint(new THREE.Vector3(...p)));
    const reach = box.clone().expandByScalar(7);
    for (const p of [...this.data.set, ...this.data.props]) if (p.shape !== 'plane') { const o = this.world.children.find(c => c.userData.id === p.id), b = o && new THREE.Box3().setFromObject(o); if (b && !b.isEmpty()) box.union(b.intersect(reach)); }
    if (around) box = new THREE.Box3(new THREE.Vector3(around[0] - around[2], 0, around[1] - around[2]), new THREE.Vector3(around[0] + around[2], 2, around[1] + around[2]));
    const mid = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3()), k = Math.max((size.x + 2) / w, (size.z + 2) / h), top = new THREE.OrthographicCamera((-w * k) / 2, (w * k) / 2, (h * k) / 2, (-h * k) / 2, 0, 200);
    top.position.set(mid.x, 2.4, mid.z); top.up.set(0, 0, -1); top.lookAt(mid.x, 0, mid.z);
    const background = this.three.background, fog = this.three.fog, tools = this.world.children.filter(o => this.lamps.some(l => l.mesh === o));
    this.three.background = new THREE.Color('#24272b'); this.three.fog = null; if (this.dome) this.dome.visible = false; this.three.add(this.worklight); this.worklight.visible = true; tools.forEach(o => (o.visible = false));
    this.renderer.render(this.three, top);
    this.three.background = background; this.three.fog = fog; if (this.dome) this.dome.visible = true; this.worklight.visible = false;

    const c = document.createElement('canvas'), g = c.getContext('2d')!, px = (x: number) => (x - mid.x) / k + w / 2, pz = (z: number) => (z - mid.z) / k + h / 2;
    c.width = w; c.height = h;
    g.drawImage(this.renderer.domElement, 0, 0);
    const step = [0.5, 1, 2, 5, 10, 20].find(n => n / k > 55) ?? 50, font = Math.round(h / 40);
    g.font = `${font}px Arial`; g.lineWidth = 1; g.strokeStyle = '#ffffff30'; g.fillStyle = '#ffffffb0';
    for (let x = Math.ceil((mid.x - (w * k) / 2) / step) * step; px(x) < w; x += step) { g.beginPath(); g.moveTo(px(x), 0); g.lineTo(px(x), h); g.stroke(); g.fillText(`x ${Math.round(x * 10) / 10}`, px(x) + 3, h - 5); }
    for (let z = Math.ceil((mid.z - (h * k) / 2) / step) * step; pz(z) < h; z += step) { g.beginPath(); g.moveTo(0, pz(z)); g.lineTo(w, pz(z)); g.stroke(); g.fillText(`z ${Math.round(z * 10) / 10}`, 4, pz(z) - 4); }
    g.lineWidth = 1.5;
    for (const p of [...this.data.set, ...this.data.props]) {
      const o = this.world.children.find(c => c.userData.id === p.id);
      if (!o || p.shape === 'plane' || p.shape === 'disc') continue;
      // The box of the thing itself, turned with it.
      const was = o.matrix.clone(), at = o.matrixWorld.clone(), own = new THREE.Box3();
      o.matrixAutoUpdate = false; o.matrix.identity(); o.updateMatrixWorld(true); own.setFromObject(o);
      o.matrix.copy(was); o.matrixAutoUpdate = true; o.updateMatrixWorld(true);
      if (own.isEmpty()) continue;
      const c = [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1], [0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]].map(([a, b, d]) => new THREE.Vector3(a ? own.max.x : own.min.x, b ? own.max.y : own.min.y, d ? own.max.z : own.min.z).applyMatrix4(at));
      const low = Math.min(...c.map(v => v.y)), flat = Math.max(...c.map(v => v.y)) - low < 0.03, across = new THREE.Box3().setFromPoints(c).getSize(new THREE.Vector3());
      // Ground and ceilings would only hide what matters.
      if (flat || low > 2.4) continue;
      g.strokeStyle = '#e8e4dcb0'; g.beginPath();
      c.slice(0, 4).forEach((v, i) => g[i ? 'lineTo' : 'moveTo'](px(v.x), pz(v.z))); g.closePath(); g.stroke();
      if (Math.max(across.x, across.z) / k > 60) { const mx = c.reduce((n, v) => n + v.x, 0) / 8, mz = c.reduce((n, v) => n + v.z, 0) / 8; g.fillStyle = '#e8e4dc'; g.font = `${Math.round(font * 0.8)}px Arial`; g.fillText(p.id, Math.min(w - 90, Math.max(4, px(mx) + 4)), Math.min(h - 24, Math.max(font, pz(mz)))); }
    }
    const to = Math.atan2(cam.look[2] - cam.pos[2], cam.look[0] - cam.pos[0]), half = Math.atan(Math.tan((cam.fov * Math.PI) / 360) * (w / h)), x = px(cam.pos[0]), y = pz(cam.pos[2]);
    g.fillStyle = '#ffd34d30'; g.strokeStyle = '#ffd34d'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(to - half) * 4 / k, y + Math.sin(to - half) * 4 / k); g.lineTo(x + Math.cos(to + half) * 4 / k, y + Math.sin(to + half) * 4 / k); g.closePath(); g.fill(); g.stroke();
    g.fillStyle = '#ffd34d'; g.beginPath(); g.arc(x, y, 6, 0, 7); g.fill(); g.font = `bold ${font}px Arial`; g.fillText(`${shot.id} camera`, x + 9, y - 6);
    for (const p of this.data.characters) {
      const s = state.characters[p.id];
      if (!s.visible || p.rig === 'none') continue;
      const cx = px(s.pos[0]), cy = pz(s.pos[2]), face = [Math.sin(s.rot[1]), Math.cos(s.rot[1])];
      g.strokeStyle = '#6fd0ff'; g.lineWidth = 3; g.beginPath(); g.arc(cx, cy, 8, 0, 7); g.moveTo(cx, cy); g.lineTo(cx + face[0] * 22, cy + face[1] * 22); g.stroke();
      g.strokeStyle = '#000'; g.lineWidth = 4; g.strokeText(p.name, cx + 12, cy + font); g.fillStyle = '#fff'; g.fillText(p.name, cx + 12, cy + font);
    }
    return jpeg(c);
  }

  /** A finished frame as JPEG, for the previs video. */
  async picture(t: number, shot: Shot, labels: boolean, stamp?: string): Promise<Blob> {
    const { w, h } = this.size, c = document.createElement('canvas'); let state = this.render(t, shot);
    // Figures that come close here for the first time may still be on their way.
    if (this.waiting) { await this.ready(); state = this.render(t, shot); }
    c.width = w; c.height = h;
    const g = c.getContext('2d')!;
    g.drawImage(this.renderer.domElement, 0, 0);
    if (labels) drawLabels(g, this.data, state, this.shotCamera, w, h);
    // Which shot and moment this is, for sheets of many pictures. Never in a previs a model sees.
    if (stamp) { const size = Math.round(h / 22); g.font = `bold ${size}px Arial`; g.fillStyle = '#000000a0'; g.fillRect(0, 0, g.measureText(stamp).width + size, size * 1.6); g.fillStyle = '#ffd34d'; g.fillText(stamp, size / 2, size * 1.15); }
    return jpeg(c);
  }

  dispose() {
    this.now = null; this.gizmo?.dispose(); this.orbit?.dispose();
    release(this.world);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

const shown = (o: THREE.Object3D | null): boolean => !o || (o.visible && !o.userData.glass && shown(o.parent));
