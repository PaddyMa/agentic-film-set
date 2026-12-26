// Divides scenes into segments, and works out which piece of a segment has to be generated again.
import type { ModelProfile, Scene, Segment, Shot } from './types.ts';

/** One generation: a whole segment, or the part of it that changed. */
export interface Piece {
  /** The segment it belongs to. */
  segment?: string;
  shots: string[];
  /** Shots that need the redo. The others only ride along and keep their old take. */
  redo: string[];
  t0: number;
  t1: number;
  tooLong: boolean;
  /** The whole segment is shorter than the model can make. */
  tooShort: boolean;
}
export interface RedoPlan {
  segments: Piece[];
  /** Neighbouring pieces that could also be made as one, at some extra length. */
  couldMerge: { a: number; b: number; extraSeconds: number }[];
}

const EPS = 1e-6;

export function redoPlan(shots: Shot[], stale: string[], model: Pick<ModelProfile, 'minSeconds' | 'maxSeconds'>): RedoPlan {
  const video = shots.filter(s => s.kind === 'video');
  type Range = [number, number];
  const len = ([a, b]: Range) => video.slice(a, b + 1).reduce((n, s) => n + s.t1 - s.t0, 0);

  /** Grow to the shortest range of whole shots that reaches the model's minimum. */
  const grow = (r: Range): Range => {
    let best: Range | null = null;
    for (let a = r[0]; a >= 0; a--) for (let b = r[1]; b < video.length; b++) {
      if (len([a, b]) + EPS < model.minSeconds) continue;
      if (!best || len([a, b]) < len(best) - EPS) best = [a, b];
      break;
    }
    return best ?? [0, video.length - 1];
  };

  const ranges: Range[] = [];
  video.forEach((s, i) => {
    if (!stale.includes(s.id)) return;
    const last = ranges.at(-1);
    if (last && last[1] === i - 1 && len([last[0], i]) <= model.maxSeconds + EPS) last[1] = i;
    else ranges.push([i, i]);
  });

  // Join two pieces when one longer piece costs no more than two, or when growing makes them overlap.
  for (let i = 0; i + 1 < ranges.length;) {
    const joined: Range = [ranges[i][0], ranges[i + 1][1]], a = grow(ranges[i]), b = grow(ranges[i + 1]);
    if (len(joined) <= model.maxSeconds + EPS && (len(joined) <= len(a) + len(b) + EPS || a[1] >= b[0])) { ranges.splice(i, 2, joined); i = Math.max(0, i - 1); }
    else i++;
  }

  const grown = ranges.map(grow);
  const segments = grown.map(([a, b]) => {
    const part = video.slice(a, b + 1);
    return { shots: part.map(s => s.id), redo: part.filter(s => stale.includes(s.id)).map(s => s.id), t0: part[0].t0, t1: part[part.length - 1].t1, tooLong: len([a, b]) > model.maxSeconds + EPS, tooShort: len([a, b]) < model.minSeconds - EPS };
  });
  const couldMerge = [];
  for (let i = 0; i + 1 < grown.length; i++) {
    const all: Range = [grown[i][0], grown[i + 1][1]], extra = len(all) - len(grown[i]) - len(grown[i + 1]);
    if (extra <= 2 && len(all) <= model.maxSeconds) couldMerge.push({ a: i, b: i + 1, extraSeconds: Math.round(extra * 100) / 100 });
  }
  return { segments, couldMerge };
}

/** The same for a scene: a piece never crosses into another segment. */
export function scenePlan(scene: Scene, stale: string[], model: Pick<ModelProfile, 'minSeconds' | 'maxSeconds'>): RedoPlan {
  const segments: Piece[] = [], couldMerge: RedoPlan['couldMerge'] = [];
  for (const g of scene.segments) {
    const need = g.shots.filter(id => stale.includes(id));
    if (!need.length) continue;
    const plan = redoPlan(g.shots.map(id => scene.shots.find(s => s.id === id)!), need, model), base = segments.length;
    segments.push(...plan.segments.map(p => ({ segment: g.id, ...p })));
    couldMerge.push(...plan.couldMerge.map(m => ({ ...m, a: m.a + base, b: m.b + base })));
  }
  return { segments, couldMerge };
}

/** Fills segments one after another, up to `maxSeconds` each. A first division for people to adjust. */
export function autoSegments(shots: Shot[], maxSeconds: number): Segment[] {
  const out: { shots: string[]; from: number }[] = [];
  for (const s of shots) {
    const last = out.at(-1);
    if (last && s.kind === 'video' && s.t1 - last.from <= maxSeconds + EPS) last.shots.push(s.id);
    else out.push({ shots: [s.id], from: s.t0 });
  }
  return out.map((g, i) => ({ id: `G${i + 1}`, shots: g.shots }));
}

/** Keeps the division after shots came or went: new shots join the segment before them, or get their own. */
export function fitSegments(segments: Segment[], shots: Shot[], apart = false): Segment[] {
  const of = new Map(segments.flatMap(g => g.shots.map(id => [id, g.id] as const))), out: Segment[] = [];
  const free = () => { let n = 1; while (segments.some(g => g.id === `G${n}`) || out.some(g => g.id === `G${n}`)) n++; return `G${n}`; };
  for (const s of shots) {
    const id = of.get(s.id) ?? (apart ? undefined : out.at(-1)?.id ?? segments[0]?.id) ?? free(), last = out.at(-1);
    if (last?.id === id) { last.shots.push(s.id); continue; }
    const old = segments.find(g => g.id === id), again = out.some(g => g.id === id);
    // A segment that something was put in the middle of becomes two. What held for the whole clip holds for both.
    out.push(again ? { id: free(), shots: [s.id], ...(old?.notes ? { notes: old.notes } : {}), ...(old?.world ? { world: old.world } : {}) } : { ...old, id, shots: [s.id] });
  }
  return out;
}
