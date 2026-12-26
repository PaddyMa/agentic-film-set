// What every part of the page can reach: the project, who you are, and how to change things.
import { createContext, useContext, useSyncExternalStore } from 'react';
import type { Actor, Change, Event, Layer, ModelProfile, ProjectData, Role, Scene, Shot } from '../../core/types.ts';
import type { Action } from '../../core/actions.ts';
import type { ShotState } from '../../core/status.ts';
import type { Permission, Scope } from '../../core/permissions.ts';
import type { Todo } from '../../core/todo.ts';
import type { Handle } from '../../core/changes.ts';
import type { Clip } from '../../core/review.ts';
import { shotAt } from '../../core/evaluate.ts';
import type { SceneLine } from '../../server/store.ts';
import type { Say } from './text.ts';

/** What the player of an open clip shows: the previs, another version of it (`previs:2`), the clip as picked shot by shot, two sides, or one take by its id. */
export type Source = 'previs' | 'picked' | 'side' | (string & {});
export type Panel = 'talk' | 'decide' | 'manual' | 'library' | 'redo' | 'history' | 'delivery' | 'team';
export type Box = [number, number, number, number];
/** The area being marked in the picture, or marked and not sent yet. */
export interface Mark { on: boolean; box: Box | null; shot: string; t: number }
export const NO_MARK: Mark = { on: false, box: null, shot: '', t: 0 };
/** The scene as it was before an instruction, shown instead of the present one. */
export interface Peek { instruction: string; scene: Scene }

/** Another version of the previs of the open clip, as a scene of its own from 0 on. `t0` = where it began in the scene when it was kept: notes on it count from there. */
export interface Other { key: string; n: number; scene: Scene; t0: number }

export interface Session {
  id: string;
  /** What the film shares, with the open scene. Without one: an empty scene. */
  data: ProjectData;
  events: Event[];
  originals: string[];
  models: ModelProfile[];
  ffmpeg: boolean;
  outline: SceneLine[];
  /** The folder of the program on this computer. */
  root: string;
  /** Is an agent listening for instructions right now? */
  listening: boolean;
  /** How many things wait for this person, by scene. */
  waiting: Record<string, number>;
  sceneId: string | null;
  openScene: (scene: string | null, shot?: string, t?: number) => void;
  /** The scene somebody has open in the breakdown, while the whole film is shown. */
  looking: string | null;
  setLooking: (scene: string | null) => void;
  reload: () => Promise<void>;
  /** Width divided by height. */
  aspect: number;
  /** Where a file from media/ can be read. */
  url: (file: string) => string;
  states: Record<string, ShotState>;
  todo: Todo[];
  actor: Actor;
  role: Role;
  say: Say;
  can: (p: Permission, scope?: Scope) => boolean;
  /** Names of the roles that decide on a layer. */
  owners: (l: Layer) => string;
  /** Runs an action. Shows the reason and returns null when it is refused. `film` = not about the open scene. */
  run: (a: Action, film?: boolean) => Promise<Record<string, unknown> | null>;
  /** Applies a change, or asks the owner of the layer when it is not yours. */
  change: (c: Change) => Promise<void>;
  /** Shows a message at the bottom of the page. */
  tell: (text: string, bad?: boolean) => void;
  /** Runs something slow, shows its error if it fails. */
  attempt: <T>(job: () => Promise<T>) => Promise<T | null>;

  shot: Shot;
  picked: Handle | null;
  pick: (h: Handle | null) => void;
  /** Selects a shot, and puts the playhead at its start, at `t`, or so many seconds into it. */
  go: (shot: string, t?: number, into?: number) => void;
  cue: Cue;
  /** The scene as a row of clips, one for each generation, and the one that is open. null = the whole scene is shown. */
  clips: Clip[];
  clip: Clip | null;
  openClip: (clip: string | null, source?: Source, shot?: string) => void;
  /** The shot chosen inside the open clip. null = everything is about the whole clip. */
  chosen: Shot | null;
  choose: (shot: string | null) => void;
  source: Source;
  setSource: (s: Source) => void;
  /** The version in the player, when it is not the one in use. */
  other: Other | null;
  /** Every other version that is on screen, by its name (`previs:2`). */
  others: Record<string, Other>;
  /** Opens the clip a shot is in, at that shot. */
  lookAt: (shot: string, source?: Source) => void;
  open: (p: Panel) => void;
  /** What is shown side by side: take ids or "previs". */
  sides: [string, string] | null;
  /** What stands left and right in the comparison: takes, `previs`, `previs:2` for another version, or `previs@` and the id of an earlier version of it. */
  pair: [string, string];
  /** What the player shows of a shot, or of the clip as a whole: a take, null for the previs, or `previs:2` for another version of it. Two when they stand side by side. A note belongs to the last one. */
  versions: (shot: string | null) => (string | null)[];
  compare: (shot: string | null, a: string, b: string) => void;
  /** Shots marked by hand to be made again, for the "Generate" panel. null = what the system found. */
  /** Marked or unmarked by hand to be made again, by shot. */
  marks: Record<string, boolean>;
  setMarks: (m: Record<string, boolean>) => void;
  wanted: string[] | null;
  want: (shots: string[] | null) => void;
  mark: Mark;
  setMark: (m: Mark) => void;
  peek: Peek | null;
  setPeek: (p: Peek | null) => void;
}
/** Where the players should jump to. `n` changes with every jump. */
export interface Cue { shot: string; t: number; n: number; /** Seconds into the shot, whatever scene it is in. */ into?: number }

export const SessionContext = createContext<Session | null>(null);
export function useSession(): Session {
  const s = useContext(SessionContext);
  if (!s) throw new Error('no project is open');
  return s;
}

/** The playhead moves many times a second, so it lives outside React's state. */
class Playhead {
  t = 0;
  private listeners = new Set<() => void>();
  set(t: number) { if (t === this.t) return; this.t = t; this.listeners.forEach(f => f()); }
  subscribe = (f: () => void) => { this.listeners.add(f); return () => { this.listeners.delete(f); }; };
  private players = new Set<() => void>();
  /** Stops whatever plays: somebody starts to write about this moment. */
  hold() { this.players.forEach(f => f()); }
  onHold = (f: () => void) => { this.players.add(f); return () => { this.players.delete(f); }; };
}
export const playhead = new Playhead();
export const usePlayhead = () => useSyncExternalStore(playhead.subscribe, () => playhead.t);
/** A clip played to the first frame of a shot reports a hair less than its start. */
const SLACK = 0.004;
/** The moment in the scene, kept inside the open clip: a take can start before its first shot and end after its last. */
export const within = (clip: Clip | null, t: number): number => (clip ? Math.min(clip.t0 + clip.seconds - SLACK, Math.max(clip.t0, t + SLACK)) : t + SLACK);
/** The same in another version of the previs, which begins at 0. */
export const inside = (other: Other, t: number): number => Math.min(other.scene.duration - SLACK, Math.max(0, t + SLACK));
/** The shot under the playhead. Changes only when the shot does. */
export function useUnder(): Shot {
  const { data, shot, clip, other } = useSession(), scene = other?.scene ?? data.scene, id = useSyncExternalStore(playhead.subscribe, () => (scene.shots.length ? shotAt(scene, other ? inside(other, playhead.t) : within(clip, playhead.t)).id : ''));
  return scene.shots.find(s => s.id === id) ?? shot;
}
/** The exact spot of the clip being looked at, for notes and for buttons like "set from here". */
export const spot: { shot: string | null; file: string | null; time: number } = { shot: null, file: null, time: 0 };

/** Small choices this browser remembers. */
export const kept = (key: string, otherwise: string) => { try { return localStorage.getItem(`filmset.${key}`) ?? otherwise; } catch { return otherwise; } };
export const keep = (key: string, value: string) => { try { localStorage.setItem(`filmset.${key}`, value); } catch { /* private window */ } };

export const typing = (e: KeyboardEvent) => e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON|SUMMARY)$/.test(e.target.tagName));
/** What a shot is called inside its clip: A05c is c. */
export const letterOf = (clip: { segment: { id: string } }, shot: string) => (shot.length > clip.segment.id.length && shot.startsWith(clip.segment.id) ? shot.slice(clip.segment.id.length) : shot);
export const clock = (s: number) => { const two = (n: number) => String(Math.floor(n)).padStart(2, '0'); return s < 3600 ? `${Math.floor(s / 60)}:${two(s % 60)}` : `${Math.floor(s / 3600)}:${two((s % 3600) / 60)}:${two(s % 60)}`; };
export const seconds = (n: number, digits = 1) => `${n.toFixed(digits)} s`;
