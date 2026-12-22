import type { Board, BoardEntry, Cut, GenerationRequest, Layer, ProjectData, ShotStatus, Take } from './types.ts';
import { changedLayers, fingerprintAll, type Fingerprint } from './fingerprint.ts';

export interface ShotState {
  status: ShotStatus;
  /** Layers that differ from what the take in use was made from. */
  changed: Layer[];
  entry: BoardEntry;
  take: Take | null;
  candidate: Take | null;
  request: GenerationRequest | null;
}

/** How far a scene is, in one word. What needs work comes before what only needs a look. */
export type SceneStage = 'redo' | 'look' | 'making' | 'finished' | 'empty';
export function sceneStage({ status, shots }: { status: Partial<Record<ShotStatus, number>>; shots: number }): SceneStage {
  return !shots ? 'empty' : status.stale ? 'redo' : status.review || status.generating ? 'look' : status.locked === shots ? 'finished' : 'making';
}
/** The scenes somebody means by a few letters: every word has to be in the number, the name, what happens or who is in it. */
export function findScenes<T extends { id: string; name: string; synopsis?: string; cast?: string[] }>(scenes: T[], words: string): T[] {
  const list = words.toLowerCase().split(/\s+/).filter(Boolean);
  return list.length ? scenes.filter(s => { const all = [s.id, s.name, s.synopsis ?? '', ...(s.cast ?? [])].join(' ').toLowerCase(); return list.every(w => all.includes(w)); }) : scenes;
}

/** Shots that have to be generated: changed since their take, or never made. */
export const toMake = (states: Record<string, ShotState>): string[] => Object.keys(states).filter(id => states[id].status === 'stale' || states[id].status === 'draft');

export const emptyEntry = (): BoardEntry => ({ take: null, signedBy: null, signedAt: null, candidate: null, waived: {}, waivedBy: null, reopened: null });
export const entryOf = (board: Board, shot: string): BoardEntry => board[shot] ?? emptyEntry();
export const cutOf = (take: Take | null | undefined, shot: string): Cut | undefined => take?.cuts.find(c => c.shot === shot);

export function takeChanges(data: ProjectData, prints: Record<string, Fingerprint>, take: Take | null, shot: string): Layer[] {
  const then = take?.inputs?.[shot];
  return then ? changedLayers(prints[shot], then, data.snapshots) : [];
}

/** The same, without the changes a person ruled to make no difference. */
export const outOfDate = (data: ProjectData, prints: Record<string, Fingerprint>, take: Take | null, shot: string): Layer[] => { const { waived } = entryOf(data.board, shot); return takeChanges(data, prints, take, shot).filter(l => waived[l] !== prints[shot].hashes[l]); };

/** What the state of a shot refers to. */
function partsOf(data: ProjectData, shot: string): Omit<ShotState, 'status' | 'changed'> {
  const find = (id: string | null | undefined) => data.takes.find(t => t.id === id) ?? null, entry = entryOf(data.board, shot);
  return { entry, take: find(entry.take), candidate: find(entry.candidate?.take), request: data.requests.find((r): r is GenerationRequest => r.kind === 'generation' && r.status === 'accepted' && r.redo.includes(shot)) ?? null };
}

/** The part of the states that takes work. Small enough to keep on disk. */
export type Worked = Record<string, Pick<ShotState, 'status' | 'changed'>>;
export const workedOut = (states: Record<string, ShotState>): Worked => Object.fromEntries(Object.entries(states).map(([id, { status, changed }]) => [id, { status, changed }]));
/** The states again, from what was worked out for exactly this data before. */
export const statesFrom = (data: ProjectData, worked: Worked): Record<string, ShotState> => Object.fromEntries(data.scene.shots.map(s => [s.id, { ...worked[s.id], ...partsOf(data, s.id) }]));

export function shotStates(data: ProjectData, prints = fingerprintAll(data)): Record<string, ShotState> {
  return Object.fromEntries(data.scene.shots.map(s => {
    const { entry, take, candidate, request } = partsOf(data, s.id);
    // A ruling that a change makes no difference holds for every take of the shot.
    const differs = (t: Take | null) => outOfDate(data, prints, t, s.id);
    const ready = !!candidate && !differs(candidate).length;
    // Without a take in use, a take put forward that is out of date counts the same way.
    const changed = take ? differs(take) : candidate ? differs(candidate) : [];
    const status: ShotStatus = request ? 'generating' : ready ? 'review' : !take && !candidate ? 'draft' : changed.length ? 'stale' : entry.signedBy ? 'locked' : 'review';
    return [s.id, { status, changed, entry, take, candidate, request }];
  }));
}
