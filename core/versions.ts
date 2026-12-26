// Versions of the previs, counted for each clip (one generation). The version in use lives in the scene and is worked on there.
// Every other one is kept whole: its shots and their length, its set, its people, its words.
import type { ClipContent, ClipVersion, Comment, Project, ProjectData, Scene, Segment, Shot } from './types.ts';
import { checkScene, has3D } from './evaluate.ts';
import { canonical, previsPrint } from './fingerprint.ts';
import { letter } from './numbering.ts';
import { cutTime, insertTime, quietest, shiftTime } from './time.ts';
import { eachWorld, inClip, SET, withWorld, worldOf } from './world.ts';

const r = (n: number) => Math.round(n * 1e6) / 1e6;
export const clipKey = (clip: string, n: number) => `${clip}@${n}`;
const segmentIn = (scene: Pick<Scene, 'segments'>, clip: string): Segment => {
  const g = scene.segments.find(x => x.id === clip);
  if (!g) throw new Error(`there is no clip "${clip}" in this scene. It has: ${scene.segments.map(x => x.id).join(', ') || 'none'}`);
  return g;
};

/** All versions of a clip, oldest first. A clip nobody made a second version of has one, the one in the scene. */
export function versionsOf(data: Pick<ProjectData, 'versions' | 'scene'>, clip: string): ClipVersion[] {
  const own = (data.versions ?? []).filter(v => v.clip === clip).sort((a, b) => a.n - b.n);
  if (own.length) return own;
  const g = data.scene.segments.find(x => x.id === clip), shots = data.scene.shots.filter(s => g?.shots.includes(s.id));
  return [{ clip, n: 1, time: '', by: '', why: '', current: true, shots: shots.map(s => s.id), seconds: shots.length ? r(shots.at(-1)!.t1 - shots[0].t0) : 0 }];
}
export const currentVersion = (data: Pick<ProjectData, 'versions' | 'scene'>, clip: string): ClipVersion => versionsOf(data, clip).find(v => v.current)!;
/** The version of the previs a note without a take was written on. */
export const noteVersion = (x: { version?: number }) => x.version ?? 1;

/** How another version of the previs is called where a take or the previs can stand: `previs:2`. */
export const previsAt = (n: number): string => `previs:${n}`;
export const versionIn = (source: string): number | null => { const m = /^previs:(\d+)$/.exec(source); return m ? Number(m[1]) : null; };

/** A clip as it is now, whole enough to be put back at any time. Times stay as they are; `t0` says where it began. */
export function freeze(scene: Scene, clip: string): ClipContent {
  const { world, ...segment } = segmentIn(scene, clip), shots = scene.shots.filter(s => segment.shots.includes(s.id));
  return { t0: shots[0].t0, segment, shots, world: world ?? worldOf(scene) };
}
/** A kept clip as a scene of its own, starting at 0, to look at or to draw. */
export function asScene(id: string, c: ClipContent, aspect?: Scene['aspect']): Scene {
  const end = c.shots.at(-1)!.t1, scene = withWorld({ id, rev: 0, duration: end, shots: c.shots, segments: [c.segment], ...(aspect ? { aspect } : {}) } as unknown as Scene, c.world);
  return shiftTime(scene, -c.t0);
}

/** Do two clips stand in the same set? People and their moves do not count. */
export const setPrint = (scene: Scene): string => canonical(SET.map(k => scene[k] ?? null));
/** Clips whose set is not the one most of the scene uses. */
export function oddSets(scene: Scene): string[] {
  if (!scene.segments.some(g => g.world)) return [];
  const prints = scene.segments.map(g => [g.id, setPrint(inClip(scene, g.id))] as const), count = new Map<string, number>();
  for (const [, p] of prints) count.set(p, (count.get(p) ?? 0) + 1);
  if (count.size < 2) return [];
  const most = [...count].sort((a, b) => b[1] - a[1] || prints.findIndex(x => x[1] === a[0]) - prints.findIndex(x => x[1] === b[0]))[0][0];
  return prints.filter(([, p]) => p !== most).map(([id]) => id);
}

/**
 * Puts a kept clip in the place of the one in the scene. Clips after it move when its length is different.
 * Its own set and people come with it. Other clips keep theirs.
 */
export function splice(scene: Scene, clip: string, content: ClipContent): { scene: Scene; renamed: Record<string, string> } {
  const old = segmentIn(scene, clip), at = scene.segments.indexOf(old), was = scene.shots.filter(s => old.shots.includes(s.id)), s0 = was[0].t0, e0 = was.at(-1)!.t1, last = at === scene.segments.length - 1;
  const seconds = r(content.shots.at(-1)!.t1 - content.shots[0].t0), d = r(seconds - (e0 - s0));
  let rest: Scene = { ...scene, shots: scene.shots.filter(s => !old.shots.includes(s.id)), segments: scene.segments.filter(g => g !== old) };
  // The clips after it, with everything that moves in them, go later or come earlier.
  if (!last && d > 1e-6) rest = insertTime(rest, e0, d);
  if (!last && d < -1e-6) { const a = quietest(rest, s0, e0, -d); rest = cutTime(rest, a, r(a - d)); }
  const from = shiftTime(withWorld({ ...rest, shots: content.shots, segments: [content.segment] }, content.world), r(s0 - content.t0));
  // Names count within a version. If another clip has one of them by now, this clip gives way.
  const taken = new Set(rest.shots.map(s => s.id)), clash = from.shots.some(s => taken.has(s.id)), renamed: Record<string, string> = {};
  if (clash) { const free = (n: number, i: number): string => { const id = `${clip}${letter(i)}${n ? `-${n + 1}` : ''}`; return taken.has(id) ? free(n + 1, i) : id; }; from.shots.forEach((s, i) => { const id = free(0, i); if (id !== s.id) renamed[s.id] = id; }); }
  const name = (id: string) => renamed[id] ?? id, shots: Shot[] = from.shots.map(s => ({ ...s, id: name(s.id) })), world = worldOf(from), alone = !rest.shots.length;
  const shares = alone || canonical(world) === canonical(worldOf(rest)), segment: Segment = { ...content.segment, id: clip, shots: content.segment.shots.map(name), ...(shares ? {} : { world }) };
  const base = alone ? withWorld(rest, world) : rest, all = [...base.shots, ...shots].sort((a, b) => a.t0 - b.t0), segments = [...base.segments.slice(0, at), segment, ...base.segments.slice(at)];
  const next: Scene = { ...base, shots: scene.shots[0]?.kind === 'still' ? segments.flatMap(g => g.shots.map(id => [...base.shots, ...shots].find(s => s.id === id)!)) : all, segments, duration: r(last ? Math.max(all.at(-1)!.t1, scene.duration + d) : base.duration) };
  const problems = checkScene(next);
  if (problems.length) throw new Error(`This version cannot stand in the scene as it is now: ${problems.join('; ')}`);
  return { scene: next, renamed };
}

// ---------- The list of versions ----------

/** `keep` = contents to be written to files, by the name in `file`. */
export interface Kept { file: string; content: ClipContent }
export interface NewVersion { why: string; by: string; kind: 'human' | 'agent'; time: string; /** The instruction it was made for, with the round of the conversation. */ instruction?: string; from?: string }
export const fileOf = (clip: string, n: number, id: string) => `previs/${clip}-${n}-${id}.json`;

const outline = (shots: Shot[]) => ({ shots: shots.map(s => s.id), seconds: r(shots.at(-1)!.t1 - shots[0].t0) });
/** The list with an entry for every version of `clip`, also when it only had the first one so far. */
const written = (data: ProjectData, clip: string): ClipVersion[] => { const list = data.versions ?? []; return list.some(v => v.clip === clip) ? list : [...list, { ...currentVersion(data, clip) }]; };
const put = (list: ClipVersion[], clip: string, n: number, patch: Partial<ClipVersion>): ClipVersion[] => list.map(v => (v.clip === clip && v.n === n ? { ...v, ...patch } : v));

/**
 * What these clips were in `before` becomes a kept version of each, and what is in `data` now is the next one.
 * Clips that go together say so in `with`.
 */
export function startVersions(data: ProjectData, before: Scene, clips: string[], x: NewVersion, id: () => string): { data: ProjectData; keep: Kept[]; made: ClipVersion[] } {
  let versions = data.versions ?? [];
  const keep: Kept[] = [], made: ClipVersion[] = [];
  for (const clip of clips) {
    segmentIn(data.scene, clip);
    const list = written({ ...data, versions }, clip), old = list.find(v => v.clip === clip && v.current)!, content = freeze(before, clip), n = Math.max(...list.filter(v => v.clip === clip).map(v => v.n)) + 1, file = fileOf(clip, old.n, id());
    const shots = data.scene.shots.filter(s => segmentIn(data.scene, clip).shots.includes(s.id));
    keep.push({ file, content });
    const next: ClipVersion = { clip, n, time: x.time, by: x.by, kind: x.kind, why: x.why, current: true, ...outline(shots), ...(clips.length > 1 ? { with: clips.filter(c => c !== clip) } : {}), ...(x.instruction ? { instruction: x.instruction } : {}), ...(x.from ? { from: x.from } : {}) };
    versions = [...put(list, clip, old.n, { current: undefined, file, ...outline(content.shots) }), next].map(v => (v.current === undefined ? Object.fromEntries(Object.entries(v).filter(([, y]) => y !== undefined)) as unknown as ClipVersion : v));
    made.push(next);
  }
  return { data: { ...data, versions }, keep, made };
}

/** Makes an earlier version the one in use. The one that leaves is kept as it is now. */
export function useVersion(data: ProjectData, clip: string, n: number, content: ClipContent | undefined, id: () => string): { data: ProjectData; keep: Kept[]; renamed: Record<string, string>; from: ClipVersion; to: ClipVersion } {
  segmentIn(data.scene, clip);
  const list = written(data, clip), from = list.find(v => v.clip === clip && v.current)!, to = list.find(v => v.clip === clip && v.n === n);
  if (!to) throw new Error(`${clip} has no version ${n}. It has: ${list.filter(v => v.clip === clip).map(v => v.n).join(', ')}`);
  if (from === to) throw new Error(`version ${n} of ${clip} is in use already`);
  if (!content) throw new Error('the content of this version is missing');
  const kept = freeze(data.scene, clip), file = fileOf(clip, from.n, id()), { scene, renamed } = splice(data.scene, clip, content), shots = scene.shots.filter(s => scene.segments.find(g => g.id === clip)!.shots.includes(s.id));
  const versions = list.map(v => {
    if (v === from) { const { current: _c, ...rest } = v; return { ...rest, file, ...outline(kept.shots) }; }
    if (v === to) { const { file: _f, ...rest } = v; return { ...rest, current: true as const, ...outline(shots) }; }
    return v;
  });
  return { data: { ...data, scene, versions }, keep: [{ file, content: kept }], renamed, from, to };
}

/** Adds a clip from somewhere else as a version, without putting it to use. */
export function importVersion(data: ProjectData, clip: string, content: ClipContent, x: NewVersion, id: () => string): { data: ProjectData; keep: Kept[]; made: ClipVersion } {
  segmentIn(data.scene, clip);
  if (!content.shots.length || content.shots.some(s => s.kind !== data.scene.shots.find(y => segmentIn(data.scene, clip).shots.includes(y.id))!.kind)) throw new Error('there are no shots in it that could stand in this clip');
  const problems = eachWorld(asScene(data.scene.id, content)).flatMap(checkScene);
  if (problems.length) throw new Error(problems.join('; '));
  const list = written(data, clip), n = Math.max(...list.filter(v => v.clip === clip).map(v => v.n)) + 1, file = fileOf(clip, n, id());
  const made: ClipVersion = { clip, n, time: x.time, by: x.by, kind: x.kind, why: x.why, file, ...outline(content.shots), ...(x.from ? { from: x.from } : {}) };
  return { data: { ...data, versions: [...list, made] }, keep: [{ file, content }], made };
}

/** Clips whose previs looks different now. Those that were not built yet had nothing to keep. */
export function differentClips(before: Scene, now: Scene, project: Project): string[] {
  return now.segments.filter(g => {
    const was = before.segments.find(x => x.id === g.id);
    if (!was || !was.shots.length || !(has3D(inClip(before, was.id)) || before.shots.some(s => was.shots.includes(s.id) && s.previs) || was.previs)) return false;
    const old = previsPrint(before, was.shots, project);
    return old !== null && old !== previsPrint(now, g.shots, project);
  }).map(g => g.id);
}

/** A whole scene as one clip, to bring it in as a version of a clip. */
export function freezeAll(scene: Scene): ClipContent {
  if (!scene.shots.length) throw new Error('there are no shots in that scene');
  if (scene.segments.length === 1) return freeze(scene, scene.segments[0].id);
  return { t0: scene.shots[0].t0, segment: { id: scene.segments[0].id, shots: scene.shots.map(s => s.id) }, shots: scene.shots, world: worldOf(scene) };
}

/**
 * The list of versions when an instruction is taken back. `then` = the list as it was before it, `now` = as it is.
 * Clips somebody made another version of since keep theirs.
 */
export function withdrawn(now: ClipVersion[] | undefined, then: ClipVersion[] | undefined, instruction: string, switched: string[]): { versions: ClipVersion[] | undefined; gone: { clip: string; n: number; to: number }[] } {
  const gone: { clip: string; n: number; to: number }[] = [], out: ClipVersion[] = [];
  for (const clip of new Set((now ?? []).map(v => v.clip))) {
    const all = now!.filter(v => v.clip === clip), old = (then ?? []).filter(v => v.clip === clip), cur = all.find(v => v.current)!, was = old.find(v => v.current)?.n ?? 1, own = (v: ClipVersion) => v.instruction === instruction && !old.some(o => o.n === v.n);
    if (!(own(cur) || switched.includes(clip) || cur.n === was)) { out.push(...all); continue; }
    const others = all.filter(v => !own(v) && !old.some(o => o.n === v.n) && !(v.n === 1 && !old.length));
    for (const v of all.filter(own)) gone.push({ clip, n: v.n, to: was });
    // Back to the only one there was: nothing to list.
    if (old.length || others.length) out.push(...(old.length ? old : all.filter(v => v.n === 1).map(({ file: _f, ...v }) => ({ ...v, current: true as const }))), ...others.map(({ current: _c, ...v }) => v));
  }
  return { versions: out.length || then ? out : undefined, gone };
}

/** Notes that came with a clip from another scene: they stay with this version. */
export const adopt = (notes: Comment[], content: ClipContent, version: number, id: () => string): Comment[] =>
  notes.filter(c => !c.take && content.shots.some(s => s.id === c.shot)).map(c => ({ ...c, id: id(), version }));
