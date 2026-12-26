// A shot's fingerprint: everything it is made from, per layer, turned into short hashes.
// If a layer's hash differs from the one stored with a take, that take is out of date.
import type { Aim, Layer, LayerHashes, LayerInput, Project, ProjectData, Scene, Setting, Shot } from './types.ts';
import { LAYERS } from './types.ts';
import { aspectOf, cameraAt, evaluate, segmentOf, type SceneState } from './evaluate.ts';
import { visibleIn } from './visibility.ts';
import { JOINTS } from './poses.ts';
import { inShot } from './world.ts';

const STEP = 1 / 12;
const round = (n: number) => Math.round(n * 1e4) / 1e4 || 0;

/** JSON with sorted keys, so the order things were written in makes no difference. */
export function canonical(v: unknown): string {
  if (typeof v === 'number') { const n = round(v); return Number.isFinite(n) ? String(n) : 'null'; }
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}

/** cyrb53: small, fast, the same in Node and the browser. Not for security. */
export function hash(text: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36).padStart(11, '0');
}

export type Source = Pick<ProjectData, 'project' | 'scene' | 'settings'>;
/** With the world of the clip this shot is in. */
const seenBy = (src: Source, shot: Shot): Source => { const scene = inShot(src.scene, shot.id); return scene === src.scene ? src : { project: src.project, settings: src.settings, scene }; };

/** The settings of one layer that count here. `seen` = what is in the picture. */
export function settingsFor({ project, scene, settings }: Source, layer: Layer, seen: Set<string>, look = project.look): Setting[] {
  return settings.filter(s => s.layer === layer && (!s.look || s.look === look) && (!s.scenes?.length || s.scenes.includes(scene.id)) &&
    (layer === 'look' ? s.id === look : !s.appliesTo.length || s.appliesTo.some(id => seen.has(id) || id === scene.place)));
}

/** Characters whose place matters although they may be out of frame: the ones a camera follows or looks at. */
function aimedAt(shot: Shot): string[] {
  return [shot.camera.pos, shot.camera.look].flatMap(a => ('follow' in a ? [a.follow] : 'lookAt' in a ? [a.lookAt.split('.')[0]] : []));
}

/** What each layer of a shot is made from. Every layer is worked out when somebody asks for it: following everybody through the shot takes time. */
export function shotInputs(src: Source, shot: Shot, look = src.project.look, seen = visibleIn(src.scene, shot, aspectOf(src))): Record<Layer, LayerInput> {
  src = seenBy(src, shot);
  const { scene } = src, clip = segmentOf(scene, shot.id)?.notes;
  const people = scene.characters.filter(c => seen.has(c.id)), props = scene.props.filter(p => seen.has(p.id));
  const placed = scene.characters.filter(c => c.rig !== 'none' && (seen.has(c.id) || aimedAt(shot).includes(c.id)));
  const beams = scene.lights.filter(l => l.type === 'beam' && l.visible[0] < shot.t1 && l.visible[1] > shot.t0);

  const steps = shot.kind === 'still' ? 1 : Math.max(1, Math.floor((shot.t1 - shot.t0) / STEP + 1e-6));
  let moments: SceneState[] | null = null, cameras: ReturnType<typeof cameraAt>[] | null = null;
  const states = () => (moments ??= Array.from({ length: steps }, (_, i) => evaluate(scene, shot.t0 + i * STEP))), cams = () => (cameras ??= states().map(s => cameraAt(shot, s)));
  const over = (f: (s: SceneState, i: number) => number[]) => states().map((s, i) => f(s, i).map(round));

  const layer = (l: Layer, fixed: object, items: LayerInput['items'] = {}): LayerInput => {
    const decided = settingsFor(src, l, seen, look);
    return { fixed: { notes: shot.notes?.[l] || undefined, clip: clip?.[l] || undefined, ...fixed }, items: { ...items, ...Object.fromEntries(decided.map(({ id, text, images }) => [`setting:${id}`, { is: { text, images } }])) } };
  };
  const each = <T extends { id: string }>(list: T[], f: (o: T) => LayerInput['items'][string]) => Object.fromEntries(list.map(o => [o.id, f(o)]));
  // A camera that follows someone is described by its rule, so that person moving counts as blocking, not camera.
  const aim = (a: Aim, k: 'pos' | 'look') => ('keys' in a ? { is: 'keys', at: over((_s, i) => cams()[i][k]) } : { is: a });

  return lazily({
    blocking: () => layer('blocking', {}, {
      ...each(placed, c => ({ is: 'placed', at: over(s => { const p = s.characters[c.id]; return [...p.pos, ...p.rot, p.visible ? 1 : 0, p.tail, ...JOINTS.map(j => p.pose[j]), ...(c.scale ? [p.scale] : []), ...(c.fade ? [p.fade] : [])]; }) })),
      ...each(beams, b => ({ is: 'aimed', at: over(s => { const x = s.beams[b.id]; return x ? [...x.from, x.to[0], x.to[2]] : []; }) })),
    }),
    camera: () => layer('camera', { aspect: scene.aspect, fov: shot.camera.fov, previs: shot.previs ?? segmentOf(scene, shot.id)?.previs, option: shot.option, continues: shot.continues || undefined }, { pos: aim(shot.camera.pos, 'pos'), look: aim(shot.camera.look, 'look') }),
    lighting: () => layer('lighting', { lights: scene.lights.filter(l => l.type !== 'beam').map(l => ({ ...l, level: undefined })) }, { ...each(scene.lights.filter(l => l.level), l => ({ is: 'level', at: over(s => [s.levels[l.id]]) })), ...each(beams, b => ({ is: { ...b, height: undefined, visible: undefined }, at: over(s => (s.beams[b.id] ? [s.beams[b.id].to[1]] : [])) })) }),
    art: () => layer('art', { environment: scene.environment }, {
      ...each(scene.set.filter(p => seen.has(p.id)), p => ({ is: p })),
      ...each(props, p => ({ is: { ...p, pos: undefined, rot: undefined, fall: undefined }, at: over(s => [...s.props[p.id].pos, ...s.props[p.id].rot]) })),
    }),
    styling: () => layer('styling', {}, each(people, c => ({ is: { height: c.height, colors: c.colors, attach: c.attach, body: c.body, model: c.model, copy: c.copy } }))),
    sound: () => layer('sound', { lines: shot.lines?.length ? shot.lines.map(l => (l.t === undefined ? l : { ...l, t: round(l.t - shot.t0) })) : undefined }),
    edit: () => layer('edit', { seconds: round(shot.t1 - shot.t0) }),
    look: () => layer('look', {}),
  });
}

/** An object whose values are made when they are first read. */
function lazily<K extends string, V>(make: Record<K, () => V>): Record<K, V> {
  const out = {} as Record<K, V>;
  for (const k of Object.keys(make) as K[]) Object.defineProperty(out, k, { enumerable: true, configurable: true, get() { const value = make[k](); Object.defineProperty(out, k, { enumerable: true, value }); return value; } });
  return out;
}

/**
 * What was worked out for a shot before, and from which objects. Nothing here is changed in place:
 * a change makes new objects for what it touches and keeps the others, so the same objects mean the same result.
 */
interface Known { from: unknown[]; seen: Set<string>; layers: Partial<Record<Layer, { from: unknown[]; hash: string }>> }
const known = new WeakMap<Shot, Known[]>(), KEEP = 3;
const same = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((x, i) => x === b[i]);
function knownOf(src: Source, shot: Shot): Known {
  const { scene } = src, clip = segmentOf(scene, shot.id);
  const from = [scene.characters, scene.set, scene.props, scene.lights, scene.environment, scene.poses, scene.place, scene.id, scene.aspect?.join(), src.project.aspect.join(), clip?.previs];
  let list = known.get(shot);
  if (!list) known.set(shot, (list = []));
  let k = list.find(x => same(x.from, from));
  // Two or three versions of a scene are compared with each other while a change is tried.
  if (!k) { list.unshift((k = { from, seen: visibleIn(scene, shot, aspectOf(src)), layers: {} })); list.length = Math.min(list.length, KEEP); }
  return k;
}

export interface Fingerprint { hashes: LayerHashes; inputs: Record<Layer, LayerInput> }

export function fingerprint(src: Source, shot: Shot, look?: string): Fingerprint {
  src = seenBy(src, shot);
  const k = knownOf(src, shot), inputs = shotInputs(src, shot, look, k.seen), notes = segmentOf(src.scene, shot.id)?.notes;
  const hashOf = (l: Layer): string => {
    const from = [notes?.[l], ...settingsFor(src, l, k.seen, look)], old = k.layers[l];
    if (old && same(old.from, from)) return old.hash;
    const now = hash(canonical(inputs[l]));
    k.layers[l] = { from, hash: now };
    return now;
  };
  return { inputs, hashes: Object.fromEntries(LAYERS.map(l => [l, hashOf(l)])) as LayerHashes };
}

export const fingerprintAll = (src: Source, look?: string): Record<string, Fingerprint> =>
  Object.fromEntries(src.scene.shots.map(s => [s.id, fingerprint(src, s, look)]));

/** Equal, give or take the rounding: a shot that only moved in time must not count as changed. */
const near = (a: unknown, b: unknown): boolean =>
  typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 2.5e-4 : Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((v, i) => near(v, b[i])) : a === b;

type Difference = 'none' | 'members' | 'content';
const compared = new Map<string, Difference>();

/** `members` = the same things look the same, but something came into the shot or left it. */
function compare(a: LayerInput, b: LayerInput): Difference {
  if (canonical(a.fixed) !== canonical(b.fixed)) return 'content';
  const ids = Object.keys(a.items), shared = ids.filter(id => id in b.items);
  for (const id of shared) {
    const x = a.items[id], y = b.items[id];
    // Only over the time both versions share: trimming a shot is an edit change, not a camera change.
    const n = Math.min(x.at?.length ?? 0, y.at?.length ?? 0);
    if (canonical(x.is) !== canonical(y.is) || !near(x.at?.slice(0, n) ?? [], y.at?.slice(0, n) ?? [])) return 'content';
  }
  return shared.length === ids.length && shared.length === Object.keys(b.items).length ? 'none' : 'members';
}

/** Which layers differ from the ones a take was made from. */
/** A layer with nothing in it. Takes made before a layer existed count as made with it empty. */
const EMPTY = hash(canonical({ fixed: {}, items: {} }));

/** A shot without what is written about it. The same shot gives the same object, so what was worked out for it is found again. */
const bared = new WeakMap<Shot, Shot>();
function bare(shot: Shot): Shot {
  let out = bared.get(shot);
  if (!out) { const { notes: _n, lines: _l, desc: _d, ...s } = shot; bared.set(shot, (out = { ...s, desc: '' })); }
  return out;
}
/** Tells two states of the previs of some shots apart: what is seen and how long, not what is written about it. null = none of them is there. */
export function previsPrint(scene: Pick<Scene, 'shots' | 'segments'>, shots: string[], project: Project): string | null {
  const plain: Scene = { ...(scene as Scene), shots: scene.shots.map(bare), segments: scene.segments.map(({ notes: _n, ...g }) => g) };
  const list = plain.shots.filter(s => shots.includes(s.id));
  return list.length ? hash(canonical(list.map(s => [s.id, Math.round((s.t1 - s.t0) * 100), s.previs ?? null, fingerprint({ project, scene: plain, settings: [] }, s, '').hashes]))) : null;
}

export function changedLayers(now: Fingerprint, then: LayerHashes, snapshots: Record<string, LayerInput>): Layer[] {
  const differ = LAYERS.filter(l => now.hashes[l] !== (then[l] ?? EMPTY));
  if (!differ.length) return [];
  // A hash stands for its content, so two hashes compare the same way every time.
  const how = new Map(differ.map(l => {
    const old = snapshots[then[l]], key = `${now.hashes[l]} ${then[l]}`;
    if (!old) return [l, 'content' as Difference];
    let d = compared.get(key);
    if (!d) { if (compared.size > 50_000) compared.clear(); compared.set(key, (d = compare(now.inputs[l], old))); }
    return [l, d];
  }));
  // Moving the camera or a person brings other things into frame. That is not a change by the people who made those things.
  const moved = how.get('camera') === 'content' || (how.get('blocking') ?? 'none') !== 'none' || how.get('edit') === 'content';
  return differ.filter(l => how.get(l) === 'content' || (how.get(l) === 'members' && (l === 'blocking' ? how.get('camera') !== 'content' : !moved)));
}

/** Snapshot entries for a set of fingerprints, stored once per hash. */
export function snapshotsOf(prints: Record<string, Fingerprint>): Record<string, LayerInput> {
  const out: Record<string, LayerInput> = {};
  for (const p of Object.values(prints)) for (const l of LAYERS) out[p.hashes[l]] = p.inputs[l];
  return out;
}

export const hashesOf = (prints: Record<string, Fingerprint>, shots?: string[]): Record<string, LayerHashes> =>
  Object.fromEntries(Object.entries(prints).filter(([id]) => !shots || shots.includes(id)).map(([id, p]) => [id, p.hashes]));

export function sceneShot(scene: Scene, id: string): Shot {
  const s = scene.shots.find(x => x.id === id);
  if (!s) throw new Error(`no shot "${id}"`);
  return s;
}
