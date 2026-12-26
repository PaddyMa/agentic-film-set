// Reviewing by generation: every clip that came back is looked at as a whole, in the segment it was made for.
// Shots are only places inside a clip. Exact cuts are the editor's job later.
import type { Comment, Instruction, ProjectData, Segment, Shot, Take } from './types.ts';
import { fingerprintAll } from './fingerprint.ts';
import { outOfDate, shotStates, type ShotState } from './status.ts';
import { segmentOf } from './evaluate.ts';
import { noteVersion, previsAt, versionsOf } from './versions.ts';

/** `otherLook` = made in a look that is not in use now, kept to compare. */
export type TakeState = 'signed' | 'recommended' | 'void' | 'stale' | 'otherLook' | 'new';

export interface Generation {
  take: Take;
  state: TakeState;
  /** Shots of the scene it shows, in order. */
  shots: string[];
  /** Whom it was recommended or signed by, and the note. */
  by: string | null;
  note: string;
  /** Notes on it, people's and agents' checks, with `at` = seconds into this clip. Notes on the previs or on another take are not among them. */
  notes: { c: Comment; at: number }[];
  /** Takes that repair a part of this one. */
  repairs: Generation[];
}
export interface SegmentReview { segment: Segment; takes: Generation[] }

/** The segment a take belongs to: the one it says, or the one of its first shot. */
export function segmentOfTake(data: ProjectData, t: Take): Segment | undefined {
  const own = t.segment ? data.scene.segments.find(g => g.id === t.segment) : undefined, first = t.cuts.find(c => c.shot)?.shot;
  return own ?? (first ? segmentOf(data.scene, first) : undefined);
}

export function takeState(data: ProjectData, t: Take, states: Record<string, ShotState> = shotStates(data), prints = fingerprintAll(data)): { state: TakeState; by: string | null; note: string } {
  const shots = t.cuts.flatMap(c => (c.shot && states[c.shot] ? [c.shot] : []));
  if (t.void) return { state: 'void', by: t.void.by, note: t.void.note };
  const signed = shots.find(id => states[id].entry.take === t.id && states[id].entry.signedBy);
  if (signed) return { state: 'signed', by: states[signed].entry.signedBy, note: '' };
  const put = shots.find(id => states[id].entry.candidate?.take === t.id);
  if (t.look && data.project.look && t.look !== data.project.look) return { state: 'otherLook', by: null, note: '' };
  const old = shots.some(id => outOfDate(data, prints, t, id).length);
  if (old) return { state: 'stale', by: null, note: '' };
  if (put) { const c = states[put].entry.candidate!; return { state: 'recommended', by: c.by, note: c.note === 'New take' ? '' : c.note }; }
  return { state: 'new', by: null, note: '' };
}

/** Every segment of the scene with the takes made for it, newest first; repairs hang under the take they repair. */
export function reviewOf(data: ProjectData): SegmentReview[] {
  const states = shotStates(data), prints = fingerprintAll(data), ids = new Set(data.scene.shots.map(s => s.id));
  const notesOn = (t: Take) => data.comments.flatMap(c => (c.take === t.id ? [{ c, at: c.t }] : []));
  const gen = (t: Take): Generation => ({ take: t, ...takeState(data, t, states, prints), shots: t.cuts.flatMap(c => (c.shot && ids.has(c.shot) ? [c.shot] : [])), notes: notesOn(t), repairs: [] });
  const all = data.takes.filter(t => t.cuts.some(c => c.shot && ids.has(c.shot))).map(gen), byId = new Map(all.map(g => [g.take.id, g]));
  // A take that shows fewer shots than its segment, taken in after a full one, repairs that one unless it says otherwise.
  // Takes from before Film Set kept time stamps are only grouped when they say so.
  for (const g of all) {
    const seg = segmentOfTake(data, g.take), parent = g.take.patches ? byId.get(g.take.patches) : seg && g.take.time && g.shots.length < seg.shots.length
      ? all.filter(x => x !== g && segmentOfTake(data, x.take)?.id === seg.id && x.shots.length === seg.shots.length && (x.take.time ?? '') <= g.take.time! && g.shots.every(s => x.shots.includes(s))).at(-1)
      : undefined;
    if (parent && parent !== g) parent.repairs.push(g);
  }
  const repairs = new Set(all.flatMap(g => g.repairs));
  const newest = (a: Generation, b: Generation) => ((b.take.time ?? '') > (a.take.time ?? '') ? 1 : (b.take.time ?? '') < (a.take.time ?? '') ? -1 : data.takes.indexOf(b.take) - data.takes.indexOf(a.take));
  return data.scene.segments.map(segment => ({ segment, takes: all.filter(g => !repairs.has(g) && segmentOfTake(data, g.take)?.id === segment.id).sort(newest) }));
}

/** What the rough cut uses for each shot: the signed take, else the one put forward. null = previs or nothing. */
export function roughCut(data: ProjectData, states: Record<string, ShotState> = shotStates(data)): Record<string, Take | null> {
  return Object.fromEntries(data.scene.shots.map(s => [s.id, states[s.id].take ?? states[s.id].candidate ?? null]));
}

// ---------- One clip: what it is made of, and what it needs ----------

/** none = nothing made yet; asked = somebody has to approve it first, nothing is spent yet; busy = approved, being made; look = one take to look at; choose = several, none chosen; redo = something in it has to be made again; picked = every shot has its signed take. */
export type ClipState = 'none' | 'asked' | 'busy' | 'look' | 'choose' | 'redo' | 'picked';

export interface Clip {
  segment: Segment;
  shots: Shot[];
  t0: number;
  seconds: number;
  state: ClipState;
  /** Every take made for it, newest first, repairs included. */
  takes: Generation[];
  /** The take most of it comes from. null = nobody chose or put one forward. */
  main: Take | null;
  /** The take to show first: the main one, else the newest that can be used. */
  shown: Take | null;
  /** Shots that come from another take than the main one. */
  swapped: Record<string, Take>;
  /** Shots changed since the take they use. */
  changed: string[];
  /** Shots that should be made again: changed ones, and those a person left an open note on, in the take that is used. */
  redo: string[];
  notes: { whole: Comment[]; shots: Record<string, Comment[]> };
  /** What people told their agents about it and have not closed yet. */
  told: { whole: Instruction[]; shots: Record<string, Instruction[]> };
  /** The version of its previs that is in use, and what was said about the others. */
  version: number;
  others: { n: number; notes: Comment[]; told: Instruction[] }[];
  /** The main take was picked by a person, for at least one shot, not only put forward. */
  chosen: boolean;
}

/** Names shots as people see them: a whole clip by its id, single shots by theirs. */
export function nameShots(segments: Pick<Segment, 'id' | 'shots'>[], ids: string[]): string {
  const left = new Set(ids), out: string[] = [];
  for (const g of segments) {
    const own = g.shots.filter(id => left.delete(id));
    if (own.length) out.push(...(own.length === g.shots.length ? [g.id] : own));
  }
  return [...out, ...left].join(', ');
}

/** What a note is about: the take that was in the player when it was written, or null for the previs. `now` = the version in use: a note on another one says `previs:2`. */
export const noteOn = (x: { take?: string; version?: number }, now?: number): string | null => x.take ?? (now === undefined || noteVersion(x) === now ? null : previsAt(noteVersion(x)));
/** Open notes and instructions on one take, or with null on the previs. Of a shot, or without a shot of the clip and everything in it. */
export const countNotes = (c: Clip, on: string | null, shot?: string): number => {
  const other = on === null ? undefined : c.others.find(o => previsAt(o.n) === on);
  if (other) return [...other.notes, ...other.told].filter(x => !shot || x.shot === shot).length;
  const n = (list: { take?: string }[] | undefined) => (list ?? []).filter(x => noteOn(x) === on).length;
  return shot ? n(c.notes.shots[shot]) + n(c.told.shots[shot]) : n(c.notes.whole) + n(c.told.whole) + c.segment.shots.reduce((sum, id) => sum + countNotes(c, on, id), 0);
};

/** Number of a take inside its segment, in the order they came in. */
export const takeNumber = (clip: Pick<Clip, 'takes'>, take: string): number => { const i = clip.takes.findIndex(g => g.take.id === take); return i < 0 ? 0 : clip.takes.length - i; };

/** The scene as a row of clips, in story order. This is what the page and the agents see first; shots are inside. */
export function clipsOf(data: ProjectData, states: Record<string, ShotState> = shotStates(data)): Clip[] {
  const rough = roughCut(data, states), wants = (status: string) => new Set(data.requests.flatMap(r => (r.kind === 'generation' && r.status === status ? r.redo : []))), asked = wants('open'), making = wants('accepted');
  return reviewOf(data).map(({ segment, takes: groups }) => {
    const shots = segment.shots.map(id => data.scene.shots.find(s => s.id === id)!), at = (g: Generation) => data.takes.indexOf(g.take);
    const takes = groups.flatMap(g => [g, ...g.repairs]).sort((a, b) => (b.take.time ?? '').localeCompare(a.take.time ?? '') || at(b) - at(a)), usable = takes.filter(g => g.take.file && !g.take.void);
    const seconds = new Map<Take, number>();
    for (const s of shots) { const t = rough[s.id]; if (t) seconds.set(t, (seconds.get(t) ?? 0) + s.t1 - s.t0); }
    const main = [...seconds].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null, shown = main ?? usable.find(g => g.shots.length === shots.length)?.take ?? usable[0]?.take ?? null;
    const swapped = Object.fromEntries(shots.flatMap(s => { const t = rough[s.id]; return t && t !== main ? [[s.id, t]] : []; }));
    const all = versionsOf(data, segment.id), n = all.find(v => v.current)!.n, here = (x: { take?: string; version?: number }) => !!x.take || noteVersion(x) === n;
    // Notes on another version of the previs belong there.
    const open = data.comments.filter(c => !c.resolvedBy && segment.shots.includes(c.shot) && here(c)), whole = open.filter(c => c.whole), own: Clip['notes']['shots'] = {};
    for (const c of open) if (!c.whole) (own[c.shot] ??= []).push(c);
    const living = (x: Instruction) => x.state !== 'kept' && x.state !== 'undone', others = all.filter(v => !v.current).map(v => { const on = (x: { shot: string | null; take?: string; version?: number }) => !x.take && noteVersion(x) === v.n && !!x.shot && v.shots.includes(x.shot); return { n: v.n, notes: data.comments.filter(c => !c.resolvedBy && on(c)), told: data.instructions.filter(x => x.scene === data.scene.id && living(x) && on(x)) }; });
    const told: Clip['told'] = { whole: [], shots: {} };
    for (const x of data.instructions) if (x.scene === data.scene.id && x.shot && segment.shots.includes(x.shot) && here(x) && living(x)) { if (x.whole) told.whole.push(x); else (told.shots[x.shot] ??= []).push(x); }
    const changed = segment.shots.filter(id => states[id].changed.length), picked = segment.shots.every(id => states[id].status === 'locked');
    // A person's note on a shot asks for a new one, if it is about the take that is used there.
    const wanted = (id: string) => (own[id] ?? []).some(c => c.by.kind === 'human' && c.take === (rough[id] ?? shown)?.id);
    const redo = picked ? [] : segment.shots.filter(id => changed.includes(id) || (shown && wanted(id)));
    const state: ClipState = segment.shots.some(id => making.has(id)) ? 'busy' : segment.shots.some(id => asked.has(id)) ? 'asked' : !usable.length ? 'none' : picked ? 'picked' : redo.length ? 'redo' : usable.filter(g => g.shots.length === shots.length).length > 1 && !main ? 'choose' : 'look';
    return { segment, shots, t0: shots[0].t0, seconds: shots[shots.length - 1].t1 - shots[0].t0, state, takes, main, shown, swapped, changed, redo, notes: { whole, shots: own }, told, version: n, others, chosen: !!main && segment.shots.some(id => states[id].entry.take === main.id && !!states[id].entry.signedBy) };
  });
}
