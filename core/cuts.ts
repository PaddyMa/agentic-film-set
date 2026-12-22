// Matches the cuts found in a generated clip with the planned shots.
import type { Cut, Shot } from './types.ts';

/** A frame where the picture jumps, and how much (0 to 1). */
export interface Jump { t: number; score: number }
export interface CutMatch {
  cuts: Cut[];
  /** What a person should look at. */
  warnings: string[];
}

const NEAR = 0.25, WEAK = 0.04, STRONG = 0.2, MIN_PIECE = 0.12;
const ms = (n: number) => Math.round(n * 1000) / 1000;

/** A sentence when a finished picture has another shape than the scene. Models round sizes, so a little off is fine. */
export function shapeWarning(width: number, height: number, [w, h]: [number, number]): string | null {
  const off = width / height / (w / h);
  return off > 0.94 && off < 1.06 ? null : `The picture is ${width}×${height}, but this scene is ${w}:${h}${w < h ? ' (upright)' : ''}. It will show with black bars.`;
}

/** `asked` = the scene time the clip was made for, handles included. `duration` = its real length. */
export function matchCuts(jumps: Jump[], shots: Shot[], asked: { t0: number; t1: number }, duration: number): CutMatch {
  const warnings: string[] = [], starts: { shot: string; at: number }[] = [], used: Jump[] = [];
  shots.forEach((s, i) => {
    const plan = Math.max(0, s.t0 - asked.t0);
    if (i === 0 && plan === 0) { starts.push({ shot: s.id, at: 0 }); return; }
    if (plan >= duration - MIN_PIECE) { warnings.push(`The clip ends before ${s.id}.`); return; }
    const best = jumps.filter(j => Math.abs(j.t - plan) <= NEAR && j.score >= WEAK).sort((a, b) => b.score - a.score)[0];
    if (best) used.push(best);
    else if (i > 0 && !s.continues) warnings.push(`No cut found near ${plan.toFixed(2)} s for ${s.id}. Using the planned time.`);
    starts.push({ shot: s.id, at: ms(best?.t ?? plan) });
  });
  // Spare length stays outside the cuts: it is there to trim into. If the model cut there, that is where the shot ends.
  const last = shots[shots.length - 1], planned = last.t1 - asked.t0, spare = asked.t1 > last.t1 + 0.01;
  const early = spare ? jumps.filter(j => Math.abs(j.t - planned) <= NEAR && j.score >= STRONG && !used.includes(j)).sort((a, b) => b.score - a.score)[0] : undefined;
  if (early) used.push(early);
  const end = spare ? Math.min(duration, early?.t ?? planned) : duration;
  for (const j of jumps) if (j.score >= STRONG && !used.some(u => Math.abs(u.t - j.t) < MIN_PIECE)) warnings.push(`Unplanned cut at ${j.t.toFixed(2)} s.`);
  return { cuts: starts.map((s, i) => ({ shot: s.shot, in: s.at, out: starts[i + 1]?.at ?? ms(end) })).filter(c => c.out > c.in), warnings };
}

/** Problems with a cut list a person typed. */
export function checkCuts(cuts: Cut[], shotIds: string[], duration: number | null): string[] {
  const out: string[] = [], named = cuts.map(c => c.shot).filter(s => s !== null);
  if (!cuts.length) out.push('there are no cuts');
  for (const id of named) if (!shotIds.includes(id)) out.push(`no shot "${id}"`);
  for (const id of new Set(named.filter((s, i) => named.indexOf(s) !== i))) out.push(`${id} appears twice`);
  for (const c of cuts) if (!(Number.isFinite(c.in) && Number.isFinite(c.out) && c.in >= 0 && c.out > c.in && (duration === null || c.out <= duration + 0.05))) out.push(`${c.shot ?? 'extra piece'}: ${c.in}–${c.out} is not a valid range`);
  return out;
}
