// What the script asks for, scene by scene, and where each person, place and thing appears.
// It reads the film as it stands. Only what cannot be read from it is stored: Scene.breakdown.
import type { Asset, Breakdown, Plan, PlannedThing, ProjectData, Scene, Setting } from './types.ts';
import { clipsOf, type ClipState } from './review.ts';
import { shotStates, type ShotState } from './status.ts';
import { visibleIn } from './visibility.ts';
import { aspectOf } from './evaluate.ts';

export type Group = 'people' | 'places' | 'things';
/** A pet, a car or a drone stands in the scene like a person, but nobody would look for it among the people. */
export const groupOf = (a: Asset): Group => (a.kind === 'place' ? 'places' : a.kind === 'prop' || a.type || a.figure?.rig === 'object' || a.figure?.rig === 'drone' ? 'things' : 'people');

/** Kinds of things the page offers. Any other word works too. */
export const TYPES = ['prop', 'animal', 'vehicle', 'weapon', 'machine', 'effect'] as const;
/** Things of one kind stand together, in the order above, then words of one's own, then whatever has no kind. */
export const byType = (a?: string, b?: string): number => { const at = (t?: string) => { const i = TYPES.indexOf(t as typeof TYPES[number]); return !t ? 99 : i < 0 ? 50 : i; }; return at(a) - at(b) || (a ?? '').localeCompare(b ?? ''); };
/** Where a setting belongs in a list: by what it describes, not by who decides on it. */
export const sectionOf = (s: Setting, library: Asset[]): Group | 'look' | 'sound' | null => {
  if (s.layer === 'look' || s.layer === 'sound') return s.layer;
  const a = library.find(x => s.appliesTo.includes(x.id));
  return a ? groupOf(a) : s.layer === 'styling' ? 'people' : s.layer === 'art' ? 'places' : null;
};
const placeIn = (s: Setting, library: Asset[]) => library.some(a => a.kind === 'place' && s.appliesTo.includes(a.id));
/** Pictures of a place nobody can tell apart: there are several, and these do not say which way they look. */
export const unnamedViews = (s: Setting, library: Asset[]): string[] => (s.images.length > 1 && placeIn(s, library) ? s.images.filter(f => !s.views?.[f]) : []);
/** A name for a picture out of its file name, if that says anything. Cameras and phones only count. */
export function viewFrom(file: string): string | null {
  const name = file.replace(/^.*[\\/]/, '').replace(/\.\w+$/, '').replace(/[_\-\s]+/g, ' ').trim();
  return !/\p{L}{2}/u.test(name) || /^(img|image|dscn?|pxl|photo|picture|screen ?shot|unnamed|untitled|download|mmexport|微信图片|截屏|截图|图片|下载)[\s\d().:]*$/i.test(name) || /[0-9a-f]{8}/i.test(name) ? null : name.slice(0, 60);
}

/** What the breakdown says about one scene. */
export interface SceneParts {
  /** Ids from the library: what the script asks for, and what is in the scene. The place is not in it. */
  has: string[];
  place?: string;
  /** Asked for by the script, but nobody put it into the scene yet. Only once there is something in the scene. */
  absent: string[];
  /** The text of the script is there. */
  written: boolean;
  /** How long it may get, as long as there are no shots to count. */
  guess?: { seconds?: number; clips?: number };
}
export function partsOf(scene: Scene, library: Asset[]): SceneParts {
  const b = scene.breakdown ?? {}, known = new Set(library.filter(a => a.kind !== 'place').map(a => a.id)), built = [scene, ...scene.segments.flatMap(g => g.world ?? [])].flatMap(w => [...[...w.characters, ...w.set, ...w.props].map(x => x.id), ...(w.uses ?? []).map(u => u.asset)]).concat(scene.shots.flatMap(s => s.cast ?? []));
  const asked = [...(b.people ?? []), ...(b.things ?? [])].filter(x => known.has(x)), there = new Set(built);
  return {
    has: [...new Set([...asked, ...built.filter(x => known.has(x))])], ...(scene.place ? { place: scene.place } : {}),
    absent: scene.shots.length ? asked.filter(x => !there.has(x)) : [], written: !!b.script,
    ...(!scene.shots.length && (b.seconds || b.clips) ? { guess: { seconds: b.seconds, clips: b.clips } } : {}),
  };
}

/** One person, place or thing: what holds in the whole film, and what only holds in some scenes. */
export interface Looks {
  always: Setting[];
  /** Costumes and other states: settings that name their scenes. */
  some: Setting[];
  /** Scenes it is in where no look was chosen, although it has some. */
  open: string[];
  /** Scenes with more than one look at the same time. */
  twice: string[];
}
/** `scenes` = the scenes it appears in. `style` = the look of the film in use. */
export function looksOf(settings: Setting[], id: string, scenes: string[], style: string): Looks {
  const own = settings.filter(s => s.layer !== 'look' && s.appliesTo.includes(id) && (!s.look || s.look === style)), some = own.filter(s => s.scenes?.length), count = (scene: string) => some.filter(s => s.scenes!.includes(scene)).length;
  return { always: own.filter(s => !s.scenes?.length), some, open: some.length ? scenes.filter(x => !count(x)) : [], twice: scenes.filter(x => count(x) > 1) };
}

/** The clips and shots of one scene, for the breakdown. */
export interface ClipParts { id: string; name?: string; seconds: number; state: ClipState; shots: { id: string; desc: string; seconds: number; has: string[]; lines: number; take: string | null }[] }
export function clipParts(data: ProjectData, states: Record<string, ShotState> = shotStates(data)): ClipParts[] {
  const known = new Set(data.library.filter(a => a.kind !== 'place').map(a => a.id)), still = data.project.kind === 'still';
  return clipsOf(data, states).map(c => ({
    id: c.segment.id, ...(c.segment.name ? { name: c.segment.name } : {}), seconds: still ? 0 : c.seconds, state: c.state,
    shots: c.shots.map(s => ({ id: s.id, desc: s.desc, seconds: still ? 0 : s.t1 - s.t0, has: [...visibleIn(data.scene, s, aspectOf(data))].filter(x => known.has(x)), lines: s.lines?.length ?? 0, take: (states[s.id]?.take ?? states[s.id]?.candidate)?.id ?? null })),
  }));
}

/** In older projects a plan only holds names. */
export const plannedThing = (x: string | PlannedThing): PlannedThing => (typeof x === 'string' ? { name: x } : x);
/** The numbers of the planned scenes something is in, from 1. */
export const plannedIn = (plan: Plan, group: Group, x: PlannedThing): number[] =>
  plan.scenes.flatMap((s, i) => ((group === 'places' ? [s.place] : group === 'people' ? s.people : s.things)?.includes(x.name) ? [i + 1] : []));

/** A new id made from a name. Names without Latin letters get a word and a number. */
export function idFor(name: string, taken: (id: string) => boolean, otherwise: string): string {
  const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30), start = /^[a-z0-9]{2}/.test(base) ? base : otherwise;
  let id = start;
  for (let n = 2; taken(id); n++) id = `${start}-${n}`;
  return id;
}

/** What a plan that was agreed to puts into the film: people, places and things, each with a setting to fill. */
export function assetsFrom(plan: Plan, library: Asset[], settings: Setting[], scenes: string[], may: (layer: 'art' | 'styling') => boolean): { library: Asset[]; settings: Setting[]; breakdowns: { place?: string; breakdown: Breakdown }[] } {
  const all = [...library], looks = [...settings], ids: Record<Group, Map<string, string>> = { people: new Map(), places: new Map(), things: new Map() };
  const takenId = (id: string) => all.some(a => a.id === id) || looks.some(s => s.id === id);
  for (const group of ['people', 'places', 'things'] as const) for (const x of (plan[group] ?? []).map(plannedThing)) {
    const kind = group === 'people' ? 'character' as const : group === 'places' ? 'place' as const : 'prop' as const, layer = group === 'people' ? 'styling' as const : 'art' as const;
    const old = all.find(a => groupOf(a) === group && (a.id === x.id || a.name === x.name)), id = old?.id ?? (x.id && !takenId(x.id) ? x.id : idFor(x.name, takenId, kind === 'character' ? 'person' : kind === 'prop' ? 'thing' : 'place'));
    if (!old) all.push({ id, kind, ...(group === 'things' && x.type ? { type: x.type } : {}), name: x.name });
    ids[group].set(x.name, id);
    // Whoever agrees to the scenes does not always decide how people look. Then it stays open for the one who does.
    const say = (t?: string) => (may(layer) ? t || null : null), id2 = (name: string) => idFor(name, takenId, id);
    if (!looks.some(s => s.appliesTo.includes(id) && !s.scenes?.length)) looks.push({ id: id2(`${id}-look`), layer, appliesTo: [id], title: x.name, text: say(x.text), images: [] });
    for (const l of x.looks ?? []) looks.push({ id: id2(`${id}-${l.name}`.slice(0, 34)), layer, appliesTo: [id], scenes: l.scenes.map(n => scenes[n - 1]), title: `${x.name}, ${l.name}`.slice(0, 80), text: say(l.text), images: [] });
  }
  const at = (group: Group, names?: string[]) => (names ?? []).map(n => ids[group].get(n)!);
  return { library: all, settings: looks, breakdowns: plan.scenes.map(s => ({ ...(s.place ? { place: ids.places.get(s.place)! } : {}), breakdown: { ...(s.script ? { script: s.script } : {}), people: at('people', s.people), things: at('things', s.things), seconds: s.seconds, clips: s.clips } })) };
}
