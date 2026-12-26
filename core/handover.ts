// What somebody needs to know to generate a piece, in numbers: where the cuts are, where the camera stands, how big people are
// in the picture, when each line is said, and which notes are still open. The pictures and the prompt come with it.
import type { ProjectData, Vec3 } from './types.ts';
import { aspectOf, cameraAt, evaluate, has3D, segmentOf } from './evaluate.ts';
import { sceneShot } from './fingerprint.ts';
import { placeLines } from './lines.ts';
import { motionOf } from './motion.ts';
import { noteVersion, versionsOf } from './versions.ts';
import { inPicture } from './visibility.ts';
import { inShot } from './world.ts';

const r = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d, r3 = (v: Vec3) => v.map(n => r(n));

/** Where a piece starts and ends. `handles` = spare seconds at each end. `seconds` = make it exactly this long instead: models that only take whole seconds. */
export function pieceTimes(scene: { duration: number }, from: number, to: number, opts: { handles: number; seconds?: number }): { t0: number; t1: number } {
  if (opts.seconds === undefined) return { t0: Math.max(0, from - opts.handles), t1: Math.min(scene.duration, to + opts.handles) };
  const spare = opts.seconds - (to - from);
  if (spare < -0.005) throw new Error(`these shots are ${r(to - from)} s long, so ${opts.seconds} s is too short. Say at least ${Math.ceil(to - from - 0.005)}`);
  // Half in front, as far as the scene has something there. The rest runs on after the last shot.
  const t0 = Math.max(0, from - spare / 2);
  return { t0, t1: t0 + opts.seconds };
}

export interface HandedShot {
  shot: string; /** Seconds in the piece. */ from: number; to: number; frames: [number, number]; continues?: true;
  camera?: { lens: number; start: { pos: number[]; look: number[] }; end?: { pos: number[]; look: number[] }; speed?: { average: number; start: number; end: number } };
  /** In the middle of the shot. `tall` = how much of the picture's height it takes, in percent. `metres` = width, height, depth. */
  inPicture?: { what: string; metres: number[]; away: number; tall: number; across: [number, number]; copy?: 'exact' | 'place' }[];
  lines?: { who: string; text: string; from: number; to: number; measured: boolean; vo?: true }[];
}
export interface Handover {
  /** Moments in the piece, in seconds and frames, where the picture cuts. */ cuts: { at: number; frame: number; to: string }[];
  /** Seconds to trim off at each end afterwards. */ spare: { before: number; after: number };
  shots: HandedShot[];
  openNotes: { about: string; on: string; by: string; text: string }[];
}

/** `durations` = measured lengths of the preview voices, by lineKey. */
export function handover(data: ProjectData, shots: string[], t0: number, t1: number, durations: Record<string, number> = {}): Handover {
  const { fps } = data.project, aspect = aspectOf(data), list = shots.map(id => sceneShot(data.scene, id)), frame = (t: number) => Math.round((t - t0) * fps), spoken = placeLines(data.scene, durations).lines;
  const name = (id: string) => data.library.find(a => a.id === id)?.name ?? data.scene.characters.find(c => c.id === id)?.name ?? id;
  const handed = list.map((s): HandedShot => {
    const own = inShot(data.scene, s.id), out: HandedShot = { shot: s.id, from: r(s.t0 - t0), to: r(s.t1 - t0), frames: [frame(s.t0), Math.max(frame(s.t0), frame(s.t1) - 1)], ...(s.continues ? { continues: true as const } : {}) };
    if (has3D(own) && !s.previs && !segmentOf(data.scene, s.id)?.previs) {
      const view = (t: number) => { const c = cameraAt(s, evaluate(own, t)); return { pos: r3(c.pos), look: r3(c.look) }; }, start = view(s.t0), end = view(Math.max(s.t0, s.t1 - 1 / fps)), m = motionOf(data.scene, s, aspect, 9);
      out.camera = { lens: s.camera.fov, start, ...(JSON.stringify(start) === JSON.stringify(end) ? {} : { end }), ...(m && m.peak > 0.1 ? { speed: { average: m.average, start: m.start, end: m.end } } : {}) };
      const t = (s.t0 + s.t1) / 2, state = evaluate(own, t), all = inPicture(own, state, cameraAt(s, state), aspect), people = all.filter(x => x.kind === 'characters'), marked = all.filter(x => x.kind !== 'characters' && x.copy), big = all.filter(x => x.kind !== 'characters' && !x.copy && !x.around).sort((a, b) => b.area - a.area).slice(0, 5);
      out.inPicture = [...people, ...marked, ...big].map(x => ({ what: name(x.id), metres: r3(x.metres), away: r(x.away, 1), tall: Math.round(x.tall * 100), across: [Math.round(x.across[0] * 100), Math.round(x.across[1] * 100)], ...(x.copy ? { copy: x.copy } : {}) }));
    }
    const lines = spoken.filter(l => l.shot === s.id);
    if (lines.length) out.lines = lines.map(l => ({ who: name(l.who), text: l.text, from: r(l.start - t0), to: r(l.end - t0), measured: l.measured, ...(s.lines![l.i].vo ? { vo: true as const } : {}) }));
    return out;
  });
  const now = (shot: string) => { const g = segmentOf(data.scene, shot); return g ? versionsOf(data, g.id).find(v => v.current)?.n ?? 1 : 1; };
  const notes = data.comments.filter(c => !c.resolvedBy && shots.includes(c.shot) && (c.take ? !data.takes.find(t => t.id === c.take)?.void : noteVersion(c) === now(c.shot)));
  return {
    cuts: list.slice(1).filter(s => !s.continues).map(s => ({ at: r(s.t0 - t0, 3), frame: frame(s.t0), to: s.id })),
    spare: { before: r(list[0].t0 - t0), after: r(t1 - list.at(-1)!.t1) }, shots: handed,
    openNotes: notes.map(c => ({ about: c.whole ? 'whole clip' : c.shot, on: c.take ? `take ${c.take}` : 'previs', by: c.by.name, text: c.text })),
  };
}
