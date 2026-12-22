import type { Ease, Track } from './types.ts';

export const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
export const smooth = (x: number) => { x = clamp01(x); return x * x * (3 - 2 * x); };
export const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
export const lerpAll = (a: number[], b: number[], k: number) => a.map((v, i) => lerp(v, b[i], k));

const EASE: Record<Ease, (x: number) => number> = {
  smooth,
  linear: clamp01,
  step: x => (x >= 1 ? 1 : 0),
};

const stretch = ([a, b]: [number, number], x: number) => (smooth(lerp(a, b, x)) - smooth(a)) / (smooth(b) - smooth(a) || 1);

/** Value of a keyframe track at time t. Holds the first and last value outside its range. */
export function sample(track: Track, t: number): number[] {
  if (track.length === 0) throw new Error('empty track');
  if (t <= track[0].t) return track[0].v.slice();
  for (let i = 1; i < track.length; i++) {
    const a = track[i - 1], b = track[i];
    if (t <= b.t) return lerpAll(a.v, b.v, b.span ? stretch(b.span, clamp01((t - a.t) / (b.t - a.t))) : EASE[b.ease ?? 'smooth']((t - a.t) / (b.t - a.t)));
  }
  return track[track.length - 1].v.slice();
}
