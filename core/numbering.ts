// Shot numbers the way a set names them: scene, setup, shot. S02A05c = scene 2, setup A05, shot c.
// Here a setup is a segment: one generation. Inside a scene, ids are the setup and the letter, A05c;
// the scene number comes from the film's order and is put in front for slates and file names.
import type { Comment, GenerationRequest, Instruction, ProjectData, Request, Scene, SceneData, Take } from './types.ts';

/** Shot letters. i, l and o are left out: they look like 1 and 0 on a slate. */
export const LETTERS = 'abcdefghjkmnpqrstuvwxyz';
export const letter = (n: number): string => (n < LETTERS.length ? LETTERS[n] : letter(Math.floor(n / LETTERS.length) - 1) + LETTERS[n % LETTERS.length]);
export const setupId = (n: number): string => `A${String(n + 1).padStart(2, '0')}`;

/** S02, from the scene's place in the film. Scenes cut from the film keep counting, as call sheets do. */
export function sceneNumber(project: ProjectData['project'], scene: string): string {
  const i = project.scenes.findIndex(s => s.id === scene);
  return `S${String(i < 0 ? 0 : i + 1).padStart(2, '0')}`;
}
/** The full number of a shot, for slates and file names: S02A05c. Shots named some other way get a separator: S01_S5. */
export const slate = (project: ProjectData['project'], scene: string, shot: string): string => `${sceneNumber(project, scene)}${/^[A-Z]\d{2}[a-z]/.test(shot) ? '' : '_'}${shot}`;

/** New ids for every segment and shot of a scene, in story order. Only what changes is listed. */
export function renumbering(scene: Scene): { segments: Record<string, string>; shots: Record<string, string> } {
  const segments: Record<string, string> = {}, shots: Record<string, string> = {};
  scene.segments.forEach((g, i) => {
    const id = setupId(i);
    if (g.id !== id) segments[g.id] = id;
    g.shots.forEach((s, j) => { const n = `${id}${letter(j)}`; if (s !== n) shots[s] = n; });
  });
  return { segments, shots };
}

const keys = <T,>(o: Record<string, T>, map: Record<string, string>): Record<string, T> => Object.fromEntries(Object.entries(o).map(([k, v]) => [map[k] ?? k, v]));

/** Renames shots and segments everywhere in one scene's data. Ids that are not in the map stay. */
export function renameInScene(d: SceneData, shots: Record<string, string>, segments: Record<string, string>): SceneData {
  const s = (id: string) => shots[id] ?? id, sn = (id: string | null) => (id === null ? null : s(id));
  const scene: Scene = {
    ...d.scene,
    shots: d.scene.shots.map(x => ({ ...x, id: s(x.id) })),
    segments: d.scene.segments.map(g => ({ ...g, id: segments[g.id] ?? g.id, shots: g.shots.map(s) })),
  };
  const takes: Take[] = d.takes.map(t => ({ ...t, cuts: t.cuts.map(c => ({ ...c, shot: sn(c.shot) })), inputs: t.inputs && keys(t.inputs, shots), ...(t.segment ? { segment: segments[t.segment] ?? t.segment } : {}) }));
  const requests: Request[] = d.requests.map(r => {
    if (r.kind === 'generation') { const g: GenerationRequest = { ...r, shots: r.shots.map(s), redo: r.redo.map(s), plan: r.plan.map(p => ({ ...p, shot: s(p.shot) })), inputs: keys(r.inputs, shots) }; return g; }
    if (r.kind === 'change' && 'shot' in r.change && typeof r.change.shot === 'string') return { ...r, change: { ...r.change, shot: s(r.change.shot) } as typeof r.change };
    if (r.kind === 'change' && 'segment' in r.change) return { ...r, change: { ...r.change, segment: segments[r.change.segment] ?? r.change.segment } as typeof r.change };
    return r;
  });
  const comments: Comment[] = d.comments.map(c => ({ ...c, shot: s(c.shot) }));
  // Names of shots inside earlier versions belong to those versions.
  const g = (id: string) => segments[id] ?? id, versions = d.versions?.map(v => ({ ...v, clip: g(v.clip), ...(v.with ? { with: v.with.map(g) } : {}), ...(v.current ? { shots: v.shots.map(s) } : {}) }));
  return { ...d, scene, takes, requests, comments, board: keys(d.board, shots), ...(versions ? { versions } : {}) };
}

/** Instructions that point at a renamed shot or segment of this scene. */
export const renameInInstructions = (list: Instruction[], scene: string, shots: Record<string, string>, segments: Record<string, string>): Instruction[] =>
  list.map(x => (x.scene !== scene ? x : { ...x, ...(x.shot && shots[x.shot] ? { shot: shots[x.shot] } : {}), ...(x.segment && segments[x.segment] ? { segment: segments[x.segment] } : {}) }));
