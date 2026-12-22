import type { Action, PoseDef } from './types.ts';
import { lerpAll, sample, smooth } from './track.ts';

/** Joint angles in radians, except hipsY (metres, for a 1.7 m body). */
/** `hipsX` tips the whole body: -1.57 lies on the back, 1.57 on the front. */
export const JOINTS = ['hipsY', 'hipsX', 'spineX', 'headX', 'headY', 'rShX', 'rShZ', 'rElX', 'lShX', 'lShZ', 'lElX', 'rHipX', 'rKnX', 'lHipX', 'lKnX'] as const;
export type Joint = (typeof JOINTS)[number];
export type Pose = Record<Joint, number>;

const pose = (o: Partial<Pose>) => JOINTS.map(k => o[k] ?? (k === 'hipsY' ? 0.95 : 0));
const phase = (t: number, p: Record<string, number>) => t * Math.PI * 2 * (p.rate ?? 2.6);

type Clip = (t: number, params: Record<string, number>) => number[];
const still = (o: Partial<Pose>): Clip => { const v = pose(o); return () => v; };

export const CLIPS: Record<string, Clip> = {
  stand: still({}),
  walk: (t, p) => {
    const ph = phase(t, { rate: p.rate ?? 0.95 }), s = Math.sin(ph);
    return pose({
      hipsY: 0.93 + 0.015 * Math.abs(Math.cos(ph)), spineX: p.lean ?? 0.05, rShX: 0.4 * s, lShX: -0.4 * s, rElX: -0.25, lElX: -0.25,
      rHipX: -0.42 * s, lHipX: 0.42 * s, rKnX: 0.08 + 0.5 * Math.max(0, -Math.cos(ph)), lKnX: 0.08 + 0.5 * Math.max(0, Math.cos(ph)),
    });
  },
  sit: still({ hipsY: 0.52, spineX: 0.05, rShX: -0.5, lShX: -0.5, rElX: -0.7, lElX: -0.7, rHipX: -1.5, lHipX: -1.5, rKnX: 1.5, lKnX: 1.5 }),
  kneel: still({ hipsY: 0.52, spineX: 0.05, rElX: -0.4, lElX: -0.4, rHipX: -1.5, rKnX: 1.5, lKnX: 1.7 }),
  lie: still({ hipsY: 0.14, hipsX: -1.5, rShZ: 0.35, lShZ: -0.35, rKnX: 0.15 }),
  point: still({ rShX: -1.5, rElX: -0.05, lElX: -0.15 }),
  reach: still({ spineX: 0.25, rShX: -1.5, lShX: -1.4, rElX: -0.2, lElX: -0.2 }),
  carry: still({ spineX: -0.05, rShX: -0.7, lShX: -0.7, rElX: -1.2, lElX: -1.2 }),
  talk: (t, p) => { const s = Math.sin(phase(t, { rate: p.rate ?? 0.5 })); return pose({ rShX: -0.45 - 0.2 * s, rElX: -1.1 - 0.25 * s, lElX: -0.2, headX: 0.04 * s }); },
  wave: (t, p) => { const s = Math.sin(phase(t, { rate: p.rate ?? 1.6 })); return pose({ rShX: -2.7, rShZ: 0.25 + 0.3 * s, rElX: -0.4, lElX: -0.1 }); },
  bow: still({ spineX: 0.8, headX: 0.3, rShX: -0.6, lShX: -0.6 }),
  run: (t, p) => {
    const ph = phase(t, p), s = Math.sin(ph);
    return pose({
      hipsY: 0.9 + 0.03 * Math.abs(Math.cos(ph)), spineX: p.lean ?? 0.3, headX: -0.1,
      rShX: 0.9 * s, lShX: -0.9 * s, rElX: -1.3, lElX: -1.3, rHipX: -0.8 * s, lHipX: 0.8 * s,
      rKnX: 0.3 + Math.max(0, -s), lKnX: 0.3 + Math.max(0, s),
    });
  },
  climb: (t, p) => {
    const s = Math.sin(phase(t, p));
    return pose({
      hipsY: 0.8, spineX: 0.35, headX: -0.4, rShX: -2.6 + 0.5 * s, lShX: -2.6 - 0.5 * s, rElX: -0.6, lElX: -0.6,
      rHipX: -1.4 + 0.5 * s, lHipX: -1.4 - 0.5 * s, rKnX: 1.6, lKnX: 1.6,
    });
  },
  lunge: still({ hipsY: 0.9, spineX: 0.18, headX: -0.45, rShX: -2.3, rShZ: -0.05, rElX: -0.1, lShX: 0.6, lShZ: 0.2, lElX: -0.5, rHipX: -0.55, rKnX: 0.35, lHipX: 0.35, lKnX: 0.7 }),
  lookUp: still({ hipsY: 0.93, spineX: -0.05, headX: -0.6, rShZ: 0.15, lShZ: -0.15, rElX: -0.2, lElX: -0.2, rKnX: 0.1, lKnX: 0.1 }),
  frozen: still({ hipsY: 0.94, spineX: -0.1, headX: -0.35, rShX: 0.1, rShZ: 0.4, lShX: 0.1, lShZ: -0.4, rElX: -0.4, lElX: -0.4 }),
  crouch: still({ hipsY: 0.48, spineX: 0.55, rShX: -0.9, lShX: -1.2, rElX: -0.6, lElX: -0.6, rHipX: -1.2, rKnX: 1.9, lHipX: -1.7, lKnX: 2.1 }),
  jump: still({ hipsY: 0.6, spineX: 0.9, headX: 0.3, rShX: -2.8, lShX: -2.8, rHipX: -0.4, lHipX: 0.3, rKnX: 1.2, lKnX: 1.4 }),
};

/** Turns a pose from the scene file into a clip. */
const made = new WeakMap<PoseDef, Clip>();
function custom(def: PoseDef): Clip {
  let clip = made.get(def);
  if (!clip) made.set(def, (clip = track(def)));
  return clip;
}
function track(def: PoseDef): Clip {
  const keys = def.keys.map(k => ({ t: k.t, v: pose(k.joints as Partial<Pose>), ease: 'smooth' as const })), end = keys[keys.length - 1].t;
  return t => sample(keys, def.loop && end > 0 ? ((t % end) + end) % end : t);
}

/** When the clip's own time starts. */
export const clockOf = (a: Action, own: Record<string, PoseDef> = {}): number => a.from ?? (Object.hasOwn(own, a.clip) ? a.t0 : 0);

/** Pose at time t: the current action, blended in from the one before it. */
export function poseAt(actions: Action[] | undefined, t: number, own: Record<string, PoseDef> = {}): Pose {
  const list = actions?.length ? actions : [{ t0: 0, clip: 'stand' } as Action];
  let i = 0;
  while (i + 1 < list.length && t >= list[i + 1].t0) i++;
  const play = (a: Action) => {
    // A pose of the scene plays from the moment its action starts. The built-in ones keep the scene's clock.
    if (Object.hasOwn(own, a.clip)) return custom(own[a.clip])(t - clockOf(a, own), {});
    if (!Object.hasOwn(CLIPS, a.clip)) throw new Error(`unknown pose "${a.clip}"`);
    return CLIPS[a.clip](t - clockOf(a, own), a.params ?? {});
  };
  const a = list[i];
  let v = play(a);
  if (i > 0 && a.blend && t < a.t0 + a.blend) v = lerpAll(play(list[i - 1]), v, smooth((t - a.t0) / a.blend));
  const out = {} as Pose;
  for (let n = 0; n < JOINTS.length; n++) out[JOINTS[n]] = v[n];
  return out;
}
