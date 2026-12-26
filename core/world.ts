// What stands and moves around a shot. All clips of a scene share one world, until a clip gets its own:
// an earlier set that somebody went back to, or a change that was meant for this clip only.
import type { Scene, World } from './types.ts';

export const WORLD = ['environment', 'characters', 'set', 'props', 'lights', 'poses', 'place', 'uses'] as const;
/** The parts of a world that belong to the place, not to the action. */
export const SET = ['environment', 'set', 'props', 'lights', 'place', 'uses'] as const;

export const worldOf = (scene: Scene): World => Object.fromEntries(WORLD.filter(k => scene[k] !== undefined).map(k => [k, scene[k]])) as unknown as World;
/** `scene` with another world in it. */
export const withWorld = (scene: Scene, world: World): Scene => { const { poses: _p, place: _l, uses: _u, ...rest } = scene; return { ...rest, ...world }; };

const made = new WeakMap<World, { from: Scene; out: Scene }>();
/** The scene as a shot sees it: with the world of its clip. The same objects give the same result, so what was worked out from it is found again. */
export function inShot(scene: Scene, shot: string | undefined): Scene {
  const world = shot === undefined ? undefined : scene.segments.find(g => g.shots.includes(shot))?.world;
  if (!world) return scene;
  const known = made.get(world);
  if (known && known.from.shots === scene.shots && known.from.segments === scene.segments && known.from.id === scene.id && known.from.aspect === scene.aspect) return known.out;
  const out = withWorld(scene, world);
  made.set(world, { from: scene, out });
  return out;
}
export const inClip = (scene: Scene, clip: string): Scene => inShot(scene, scene.segments.find(g => g.id === clip)?.shots[0]);
/** The scene once for every world in it, the shared one first. Each only with the shots that see it. */
export function eachWorld(scene: Scene): Scene[] {
  const own = scene.segments.filter(g => g.world);
  if (!own.length) return [scene];
  const part = (base: Scene, shots: string[]): Scene => ({ ...base, shots: scene.shots.filter(s => shots.includes(s.id)), segments: scene.segments.filter(g => shots.includes(g.shots[0])).map(({ world: _w, ...g }) => g) });
  return [part(scene, scene.segments.filter(g => !g.world).flatMap(g => g.shots)), ...own.map(g => part(withWorld(scene, g.world!), g.shots))];
}
