// Makes room in a scene, or takes time out of it. Everything after that moment moves along:
// shots, cameras, people, poses, falls and beams. What came before keeps its movement.
import type { Action, Aim, Key, Scene, Track } from './types.ts';
import { clockOf } from './poses.ts';
import { sample } from './track.ts';
import { withWorld, worldOf } from './world.ts';

const EPS = 1e-6, HAIR = 0.001;
const r = (n: number) => Math.round(n * 1e6) / 1e6;
type Spans = <T extends [number, number] | undefined>(s: T) => T;

/** The key that ends the stretch from `x0` to `x1` (0 to 1) of the move into `k`. */
function part(k: Key, x0: number, x1: number): Omit<Key, 't' | 'v'> {
  if (k.ease === 'linear' || k.ease === 'step') return { ease: k.ease };
  const [a, b] = k.span ?? [0, 1];
  return { ...(k.ease ? { ease: k.ease } : {}), span: [a + (b - a) * x0, a + (b - a) * x1] };
}
const share = (keys: Track, i: number, at: number) => (at - keys[i - 1].t) / (keys[i].t - keys[i - 1].t);

function through(scene: Scene, track: (k: Track) => Track, when: (t: number) => number, span: Spans, actions: (a: Action[]) => Action[], pauses: (p: [number, number][]) => [number, number][]): Scene {
  const aim = (a: Aim): Aim => ('keys' in a ? { keys: track(a.keys) } : a);
  return {
    ...scene,
    characters: scene.characters.map(c => ({
      ...c, path: track(c.path), ...(c.rot ? { rot: track(c.rot) } : {}), ...(c.headTurn ? { headTurn: track(c.headTurn) } : {}), ...(c.tail ? { tail: track(c.tail) } : {}), ...(c.scale ? { scale: track(c.scale) } : {}), ...(c.fade ? { fade: track(c.fade) } : {}),
      ...(c.gaze ? { gaze: c.gaze.map(g => ({ ...g, t: when(g.t) })).filter((g, i, all) => all[i + 1]?.t !== g.t) } : {}),
      ...(c.actions ? { actions: actions(c.actions) } : {}), ...(c.visible ? { visible: span(c.visible) } : {}), ...(c.held ? { held: c.held.map(h => { const [t0, t1] = span([h.t0, h.t1]); return { ...h, t0, t1 }; }).filter(h => h.t1 > h.t0) } : {}), ...(c.bob ? { bob: { ...c.bob, pauses: pauses(c.bob.pauses ?? []) } } : {}),
    })),
    props: scene.props.map(p => (p.fall ? { ...p, fall: { ...p.fall, t0: when(p.fall.t0) } } : p)),
    lights: scene.lights.map(l => (l.type === 'beam' ? { ...l, height: track(l.height), visible: span(l.visible) } : l.level ? { ...l, level: track(l.level) } : l)),
    shots: scene.shots.map(s => ({ ...s, ...(s.lines ? { lines: s.lines.map(l => (l.t === undefined ? l : { ...l, t: when(l.t) })) } : {}), camera: { ...s.camera, pos: aim(s.camera.pos), look: aim(s.camera.look) } })),
  };
}

/** Everything stands still for `d` seconds at `at`. Shots that start there or later move back. */
export const insertTime = (scene: Scene, at: number, d: number): Scene => everyWorld(scene, s => insertOne(s, at, d));
function insertOne(scene: Scene, at: number, d: number): Scene {
  const later = (t: number) => (t >= at - EPS ? r(t + d) : t);
  const track = (keys: Track): Track => {
    const before = keys.filter(k => k.t < at - EPS), after = keys.filter(k => k.t >= at - EPS), moved = after.map(k => ({ ...k, t: later(k.t) }));
    if (!before.length || !after.length || Math.abs(after[0].t - at) < EPS) {
      // Already resting here, or a key sits exactly on the spot: hold its value.
      return before.length && after.length ? [...before, { ...after[0], t: r(at) }, { ...moved[0], ease: 'linear' }, ...moved.slice(1)] : [...before, ...moved];
    }
    const v = sample(keys, at), x = share(keys, before.length, at);
    return [...before, { t: r(at), v, ...part(after[0], 0, x) }, { t: r(at + d), v, ease: 'linear' }, { t: moved[0].t, v: moved[0].v, ...part(after[0], x, 1) }, ...moved.slice(1)];
  };
  const actions = (list: Action[]): Action[] => {
    const before = list.filter(a => a.t0 < at - EPS), after = list.filter(a => a.t0 >= at - EPS), running = before.at(-1);
    const move = (a: Action, t0: number): Action => ({ ...a, t0, from: r(clockOf(a, scene.poses) + d) });
    // The pose that was running picks up after the gap where it left off, also when the next one only blends out of it.
    const next = after[0] && Math.abs(after[0].t0 - at) < EPS, again = running && !(next && !after[0].blend) ? [{ ...move(running, r(at + d - (next ? HAIR : 0))), blend: 0 }] : [];
    return [...before, ...again, ...after.map(a => move(a, later(a.t0)))];
  };
  const next = through(scene, track, later, s => (s ? [later(s[0]), s[1] > at + EPS ? r(s[1] + d) : s[1]] as typeof s : s), actions, p => [...p.map(([t, n]): [number, number] => [later(t), n]), [r(at), d]]);
  return { ...next, duration: r(scene.duration + d), shots: next.shots.map(s => (s.t0 >= at - EPS ? { ...s, t0: r(s.t0 + d), t1: r(s.t1 + d) } : s)) };
}

/** Takes the time from `a` to `b` out. Shots inside it have to be gone already. */
export const cutTime = (scene: Scene, a: number, b: number): Scene => everyWorld(scene, s => cutOne(s, a, b));
function cutOne(scene: Scene, a: number, b: number): Scene {
  const d = b - a, later = (t: number) => (t >= b - EPS ? r(t - d) : t > a ? a : t);
  const track = (keys: Track): Track => {
    const before = keys.filter(k => k.t < a - HAIR), after = keys.filter(k => k.t > b + EPS).map(k => ({ ...k, t: later(k.t) }));
    const i = keys.findIndex(k => k.t >= a - EPS), j = keys.findIndex(k => k.t > b + EPS), stop = sample(keys, a), go = sample(keys, b), at0 = a < HAIR;
    if (i < 0) return keys;
    const end = keys[i], into = i ? part(end, 0, share(keys, i, a)) : {};
    if (j > 0 && after.length) after[0] = { t: after[0].t, v: after[0].v, ...part(keys[j], share(keys, j, b), 1) };
    // Nothing moved during the cut, so the two sides join as they were.
    if (!at0 && stop.every((v, n) => Math.abs(v - go[n]) < EPS)) return [...before.filter(k => k.t < a - EPS), { t: r(a), v: go, ...into }, ...after];
    return [...before, ...(at0 ? [] : [{ t: r(a - HAIR), v: stop, ...into }]), { t: r(a), v: go, ...(at0 ? {} : { ease: 'step' as const }) }, ...after];
  };
  const actions = (list: Action[]): Action[] => {
    const before = list.filter(x => x.t0 < a - EPS), running = list.filter(x => x.t0 <= b + EPS).at(-1), after = list.filter(x => x.t0 > b + EPS);
    const move = (x: Action, t0: number): Action => ({ ...x, t0, from: r(clockOf(x, scene.poses) - d) });
    return [...before, ...(running ? [{ ...move(running, r(a)), ...(Math.abs(running.t0 - b) < EPS ? {} : { blend: 0 }) }] : []), ...after.map(x => move(x, later(x.t0)))];
  };
  const next = through(scene, track, later, s => (s ? [later(s[0]), later(s[1])] as typeof s : s), actions, p => {
    const same = p.findIndex(([t, n]) => Math.abs(t - a) < EPS && Math.abs(n - d) < EPS), rest = p.filter((_x, i) => i !== same).map(([t, n]): [number, number] => [later(t), n]);
    return same >= 0 ? rest : [...rest, [r(a), -r(d)]];
  });
  return { ...next, duration: r(scene.duration - d), shots: next.shots.map(s => (s.t0 >= b - EPS ? { ...s, t0: r(s.t0 - d), t1: r(s.t1 - d) } : s)) };
}

/** Clips with a world of their own move along with the rest. */
function everyWorld(scene: Scene, f: (s: Scene) => Scene): Scene {
  const next = f(scene);
  return scene.segments.some(g => g.world) ? { ...next, segments: next.segments.map(g => (g.world ? { ...g, world: worldOf(f(withWorld(scene, g.world))) } : g)) } : next;
}

/** The whole scene `d` seconds later, or earlier. Nothing moves differently, only at another time. */
export const shiftTime = (scene: Scene, d: number): Scene => (Math.abs(d) < EPS ? scene : everyWorld(scene, s => {
  const later = (t: number) => r(t + d), next = through(s, k => k.map(x => ({ ...x, t: later(x.t) })), later, x => (x ? [later(x[0]), later(x[1])] as typeof x : x), a => a.map(x => ({ ...x, t0: later(x.t0), from: r(clockOf(x, s.poses) + d) })), p => p.map(([t, n]): [number, number] => [later(t), n]));
  return { ...next, characters: next.characters.map(c => (c.bob ? { ...c, bob: { ...c.bob, from: r((c.bob.from ?? 0) + d) } } : c)), duration: Math.max(0, r(s.duration + d)), shots: next.shots.map(x => (x.kind === 'still' ? x : { ...x, t0: r(x.t0 + d), t1: r(x.t1 + d) })) };
}));

/** Where `d` seconds can be taken out between `a` and `b` so that the least is lost: the stretch in which the fewest things begin, end or turn. */
export function quietest(scene: Scene, a: number, b: number, d: number): number {
  const times: number[] = [], note = (t: number) => { times.push(t); return t; };
  for (const s of [scene, ...scene.segments.flatMap(g => (g.world ? [withWorld(scene, g.world)] : []))]) {
    through({ ...s, shots: [] }, k => { k.forEach(x => note(x.t)); return k; }, note, x => { x?.forEach(note); return x; }, l => { l.forEach(x => note(x.t0)); return l; }, p => p);
    for (const p of s.props) if (p.fall) for (let k = 1; k <= 8; k++) note(p.fall.t0 + (p.fall.dur * k) / 8);
  }
  const last = r(b - d), starts = [last, a, ...times.filter(t => t > a && t < last)], busy = (t: number) => times.filter(x => x > t + HAIR && x < t + d - HAIR).length;
  return starts.map(t => [busy(t), -t, t]).sort((x, y) => x[0] - y[0] || x[1] - y[1])[0][2];
}
