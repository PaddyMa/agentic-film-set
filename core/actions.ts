// Every way to change a project, with its permission check. The server and the web demo both run this.
// Nothing here touches files: it takes the data, and returns the new data plus what to write in the log.
import type {
  AudioUsed,
  Actor, BoardEntry, Change, ChangeRequest, ClipContent, ClipVersion, Comment, Cut, Delegation, DeliveryTemplate, Done, Event, GenerationRequest,
  Instruction, Layer, ModelProfile, PlaybookRequest, Project, ProjectData, Request, Role, SceneContent, SceneRef, Take, Material, MaterialKind, Plan, PlannedScene, PlannedThing, Start, FilmData, Setting } from './types.ts';
import { LAYERS, LAYER_PERMISSIONS, PROJECT_PERMISSIONS } from './types.ts';
import { can, holders, isLendable, roleHas, roleOf, type Permission, type Scope } from './permissions.ts';
import { assetsFrom, plannedThing } from './breakdown.ts';
import { applyChange, blankScene, contentOf, filmWide, keepTheirOwn, layerOf, layersOf, shotsOf, structural, touched, undoOf, valueBefore, SCRIPT_LIMIT } from './changes.ts';
import { MAIN, modelOf, NOBODY, pictureNow, type Stamp } from './assets.ts';
import { adopt, currentVersion, importVersion, startVersions, useVersion, versionsOf, type Kept } from './versions.ts';
import { canonical, fingerprintAll, hash, hashesOf, sceneShot, snapshotsOf } from './fingerprint.ts';
import { cutOf, entryOf, outOfDate, shotStates } from './status.ts';
import { checkCuts } from './cuts.ts';
import { checkTemplate } from './deliver.ts';
import { segmentOf } from './evaluate.ts';
import { noAudio } from './prompt.ts';
import { renameInInstructions, renameInScene, renumbering } from './numbering.ts';

export type NewTake = Omit<Take, 'inputs' | 'createdBy' | 'cutsConfirmedBy' | 'request'>;

export type Action =
  /** `wording` = only the words change, not what they mean: a translation, a typo. The shots it reaches are marked so, and a person can clear them in one go. */
  | { type: 'change'; change: Change; note?: string; wording?: boolean }
  /** `change` = the approver's own version of what was asked for. */
  | { type: 'decide'; request: string; accept: boolean; note?: string; change?: Change }
  /** `version` = a note on another version of the previs than the one in use; `t` as in that version. With `take`: a note on that clip, at `t` seconds into it. `shot` may then be left empty. `whole` = about the whole clip the shot is in. */
  | { type: 'comment'; shot: string; whole?: boolean; take?: string; version?: number; layer: Layer | null; t: number; x: number | null; y: number | null; text: string }
  | { type: 'resolve'; comment: string }
  | { type: 'waive'; shots: string[]; note?: string }
  /** No shots = every shot of the take. */
  | { type: 'recommend'; shots?: string[]; take: string; note?: string }
  /** Puts a take aside with the reason, or brings it back. */
  | { type: 'void'; take: string; note: string }
  | { type: 'restore'; take: string }
  /** Gives segments and shots their numbers in story order: A01, A01a, A01b… */
  | { type: 'renumber' }
  | { type: 'sendBack'; shots: string[]; note?: string }
  /** `asIs` = the take is from before the latest changes, and whoever signs rules that they make no difference. */
  | { type: 'sign'; shots: string[]; take: string; note?: string; asIs?: boolean }
  | { type: 'confirmCuts'; take: string; cuts: Cut[] }
  | { type: 'trim'; take: string; shot: string; in: number; out: number }
  /** `count` = how many alternatives will be made with these settings; `cost` is for all of them. */
  | { type: 'requestGeneration'; shots: string[]; redo: string[]; t0: number; t1: number; model: string; prompt: string; refs: string[]; cost: number; note?: string; count?: number; /** Preview dialogue that goes along. */ audio?: AudioUsed }
  | { type: 'registerTake'; take: NewTake; request: string | null; warnings?: string[] }
  | { type: 'playbook'; text: string }
  | { type: 'lend'; role: string; permission: string; layers: Layer[]; within: string[]; maxCost: number | null; expires: string | null }
  | { type: 'revoke'; delegation: string }
  | { type: 'setRole'; role: Role }
  | { type: 'removeRole'; role: string }
  | { type: 'setTemplate'; template: DeliveryTemplate }
  | { type: 'useTemplate'; template: string }
  | { type: 'deliver'; template: string; folder: string }
  // The film and its scenes.
  /** `notice` = a note shown on every page of the project and put into every delivery, like "demo only". */
  | { type: 'film'; set: Partial<Pick<Project, 'name' | 'aspect' | 'fps' | 'currency' | 'notice' | 'previewAudio'>> }
  /** `after` = the scene it follows; null = at the start; missing = at the end. */
  | { type: 'sceneAdd'; scene: { id?: string; name: string; synopsis?: string }; after?: string | null; content?: Partial<SceneContent> }
  | { type: 'sceneSet'; scene: string; set: Partial<Pick<SceneRef, 'name' | 'synopsis' | 'omitted'>> }
  | { type: 'sceneMove'; scene: string; after: string | null }
  /** Takes a scene out of the film for good. The store puts it aside, so a person can bring it back. */
  | { type: 'sceneRemove'; scene: string }
  // Versions of the previs, counted for each clip.
  /** Keeps these clips as they are and starts the next version of each. */
  | { type: 'previsNew'; clips: string[]; why: string }
  /** `content` is put in by the server. */
  | { type: 'previsUse'; clip: string; version: number; content?: ClipContent }
  /** Brings in a clip from another scene as a version, without putting it to use. `content`, `notes` and `named` are put in by the server. */
  | { type: 'previsImport'; clip: string; why: string; from: { project?: string; scene: string; clip?: string; version?: number }; content?: ClipContent; notes?: Comment[]; named?: string }
  // Starting a film.
  /** Material and wishes of the person. `begin` = the words that hand them over to an agent. */
  | { type: 'start'; add?: (Pick<Material, 'name' | 'file' | 'path'> & { folder?: boolean })[]; remove?: string; wishes?: string; begin?: string }
  /** The agent proposes the scenes. */
  | ({ type: 'plan' } & Pick<Plan, 'scenes'> & Partial<Pick<Plan, 'people' | 'places' | 'things' | 'missing'>>)
  /** The person agrees: scenes, people, places and things are made, and `text` tells the agent what to build. build none = stop there. */
  | { type: 'agree'; plan: string; build: 'none' | 'first' | 'all'; text?: string }
  // Instructions for agents.
  /** `asset` = about a person, place or thing of the film. `planned` = about a part of the plan, before anybody agreed. */
  /** `whole` = about the whole clip the shot is in. `take` = the one the person was looking at. */
  | { type: 'instruct'; shot?: string | null; t?: number | null; whole?: boolean; take?: string | null; version?: number; text: string; box?: Instruction['box']; picked?: string; asset?: string; planned?: string }
  /** The agent says how it is going. */
  | { type: 'answer'; instruction: string; state: 'working' | 'asking' | 'done'; text?: string }
  /** The person says more. It goes back on the list. */
  | { type: 'reply'; instruction: string; text: string }
  | { type: 'keep'; instruction: string };

/** Actions about the film as a whole. They need no scene to be open. */
const FILM = ['film', 'start', 'plan', 'agree', 'sceneAdd', 'sceneSet', 'sceneMove', 'sceneRemove', 'playbook', 'lend', 'revoke', 'setRole', 'removeRole', 'setTemplate', 'useTemplate', 'deliver', 'answer', 'reply', 'keep'];
export const aboutFilm = (a: Action): boolean => FILM.includes(a.type);
/** Actions that overwrite nothing, so it does not matter what else changed in the meantime. */
export const neverStale = (a: Action): boolean => ['start', 'plan', 'agree', 'comment', 'resolve', 'instruct', 'answer', 'reply', 'keep', 'sceneAdd', 'playbook', 'deliver', 'registerTake', 'previsNew', 'previsImport'].includes(a.type);

/**
 * `instruction` = what the actor is working on. `made` = there are takes in some scene of the film.
 * `putAside` = the numbers of deleted scenes. A new scene does not get one of them, or the log of both would run together.
 */
export interface Context { now: string; id: () => string; models: ModelProfile[]; instruction?: string | null; made?: boolean; putAside?: string[] }
/** What belongs to a deleted scene besides its folder, for bringing it back. `after` = the scene it followed. */
export interface Removed { scene: SceneRef; after: string | null; instructions: Instruction[]; settings: Setting[] }
export interface Outcome {
  data: ProjectData;
  events: Event[];
  result: Record<string, unknown>;
  /** What was done, to be written down with the instruction. */
  did?: Done;
  /** New scenes to be stored. */
  created?: ProjectData['scene'][];
  /** A scene to be put aside. */
  removed?: Removed;
  /** Contents of versions to be stored. */
  keep?: Kept[];
}

/** Puts a deleted scene back where it was. `id` is another one than before if its number was given away. */
export function broughtBack(data: FilmData, x: Removed, id: string): FilmData {
  const at = x.after === null ? 0 : data.project.scenes.findIndex(s => s.id === x.after) + 1 || data.project.scenes.length, scenes = [...data.project.scenes], old = x.scene.id;
  scenes.splice(at, 0, { ...x.scene, id });
  const settings = data.settings.map(s => (x.settings.some(y => y.id === s.id) && s.scenes?.length && !s.scenes.includes(id) ? { ...s, scenes: [...s.scenes, id] } : s));
  // What only counted in this scene went with it.
  const own = x.settings.filter(y => !settings.some(s => s.id === y.id)).map(y => ({ ...y, scenes: [id] }));
  const instructions = [...data.instructions, ...x.instructions.map(i => ({ ...i, scene: id, did: i.did.map(d => (d.scene === old ? { ...d, scene: id } : d)) }))].sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
  return { ...data, project: { ...data.project, scenes }, settings: [...settings, ...own], instructions };
}

/** What a file is, as far as its name tells. */
export function materialKind(name: string): MaterialKind {
  const end = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? '';
  const kinds: [MaterialKind, string][] = [['script', 'fountain fdx pdf doc docx txt md rtf odt'], ['picture', 'jpg jpeg png webp gif tif tiff heic avif psd'], ['video', 'mp4 mov webm mkv m4v avi'], ['sound', 'mp3 wav m4a aac flac ogg'], ['model', 'glb gltf fbx obj blend stl usdz']];
  return kinds.find(([, ends]) => ends.split(' ').includes(end))?.[0] ?? 'other';
}

/** Thrown when this person or agent may not do this. */
export class Refused extends Error {}

const text = (s: unknown, max = 2000): string => {
  if (s === undefined || s === null) return '';
  if (typeof s !== 'string' || s.length > max) throw new Error('text is too long');
  return s.trim();
};
const join = (...s: (string | false | undefined)[]) => s.filter(Boolean).join(' ');

export function targetOf(c: Change): string {
  switch (c.op) {
    case 'entity': return c.id;
    case 'copy': { const ids = Object.keys(c.marks); return ids.length > 3 ? `${ids.slice(0, 2).join(', ')} +${ids.length - 2}` : ids.join(', '); }
    case 'setting': return c.setting.title;
    case 'look': case 'environment': case 'duration': case 'segments': case 'scene': case 'breakdown': return c.op;
    case 'asset': return c.asset.name;
    case 'picture.version': case 'picture.use': return c.setting;
    case 'model.version': case 'model.use': case 'asset.mark': return c.asset;
    case 'share.take': return c.from;
    case 'share.own': return c.assets.join(', ').slice(0, 80);
    case 'settle': return c.setting ?? c.asset ?? '';
    case 'restore': return c.id;
    case 'use': return c.as ?? c.asset;
    case 'set.share': return c.clip;
    case 'forget': case 'remove': return c.id;
    case 'add': return c.item.id;
    case 'pose': return c.name;
    case 'segment.set': return c.segment;
    case 'shot.add': return c.shot.id;
    case 'shot.notes': return `${c.shot} ${c.layer}`;
    case 'segment.notes': return `${c.segment} ${c.layer}`;
    default: return c.shot;
  }
}

/** What a change would do, without doing it. */
export function previewChange(data: ProjectData, change: Change, stamp: Stamp = NOBODY): { layer: Layer; affected: { shot: string; layers: Layer[] }[]; next: ProjectData } {
  const next = applyChange(data, change, false, stamp), was = shotStates(data), now = shotStates(next);
  const affected = next.scene.shots.map(s => s.id).filter(id => was[id] && now[id].changed.some(l => !was[id].changed.includes(l)));
  return { layer: layerOf(data, change), next, affected: affected.map(id => ({ shot: id, layers: now[id].changed })) };
}

/** Marks the shots a change reached: who reopened them, and why. */
const reopen = (data: ProjectData, shots: string[], by: Actor, time: string, note: string, wording = false): ProjectData =>
  shots.length ? { ...data, board: { ...data.board, ...Object.fromEntries(shots.map(id => [id, { ...entryOf(data.board, id), reopened: { by: by.name, role: by.role, time, note, ...(wording ? { wording } : {}) } }])) } } : data;

/** A film-wide change as another scene sees it. `before` and `after` are the same scene with the old and the new film. */
export function spread(before: ProjectData, change: Change, by: Actor, note: string, now: string, wording = false): { data: ProjectData; hit: string[] } {
  const { next, affected } = previewChange(before, change, { by: by.name, time: now, kind: by.kind === 'agent' ? 'agent' : 'human', note }), hit = affected.map(a => a.shot);
  return { data: reopen(next, hit, by, now, note, wording), hit };
}

/** Big contents are not written into the log, only what kind of change it was. */
const forLog = (c: Change): unknown => (c.op === 'breakdown' ? { op: c.op, set: Object.keys(c.set) } : c.op === 'scene' ? { op: c.op, shots: c.content.shots?.length ?? 0 } : c.op === 'share.take' ? { ...c, content: undefined } : c.op === 'use' ? { ...c, content: undefined, was: undefined } : c.op === 'model.version' ? { ...c, content: undefined, from: undefined } : c);

/** To take it back, the ids of what was handed over are enough. */
const toKeep = (c: Change): Change => (c.op === 'share.take' && c.content ? { ...c, content: { assets: c.content.assets.map(({ id, kind, name }) => ({ id, kind, name })), settings: c.content.settings.map(({ id, layer, appliesTo, title }) => ({ id, layer, appliesTo, title, text: null, images: [] })) } } : c);

/** Hash of what a change left behind, to see later whether somebody else has changed it since. */
export const mark = (data: ProjectData, c: Change): string => hash(canonical(structural(c) ? contentOf(data.scene) : valueBefore(data, c)));

/**
 * Takes back what was done for an instruction in one scene. `was` = the scene before it.
 * Values that somebody changed since stay as they are and are named in `kept`.
 */
export function takeBack(data: ProjectData, did: Done[], was: SceneContent | null): { data: ProjectData; kept: string[] } {
  const own = did.filter(d => !d.request), whole = own.some(d => structural({ op: d.op, ripple: true } as Change) && !d.change), kept: string[] = [];
  let next = data;
  if (whole) {
    // Everything moved along, so the scene goes back as a whole, or not at all.
    const last = own.findLast(d => !filmWide({ op: d.op } as Change))!, now = last.change ? mark(data, last.change) : hash(canonical(contentOf(data.scene)));
    if (!was || now !== last.after) return { data, kept: ['scene'] };
    next = { ...data, scene: { ...was, id: data.scene.id, rev: data.scene.rev } };
  }
  for (const d of [...own].reverse()) {
    if (!d.change || (whole && !filmWide(d.change))) continue;
    try {
      const back = undoOf(d.change, d.before);
      if (!back || mark(next, d.change) !== d.after) { kept.push(d.target); continue; }
      next = applyChange(next, back);
    } catch { kept.push(d.target); }
  }
  return { data: next, kept };
}

const addLine = (book: string, line: string) => `${book.trimEnd()}\n- ${line}\n`;

/** Somebody must still be able to sign and to manage roles. */
function keepKeys(roles: Role[]) {
  for (const p of ['sign', 'manage'] as const)
    if (!roles.some(r => r.id !== 'solo' && r.project.includes(p))) throw new Error(`at least one role must keep "${p}"`);
}

export function act(data: ProjectData, actor: Actor, action: Action, ctx: Context): Outcome {
  if (typeof actor?.name !== 'string' || !actor.name.trim() || actor.name.length > 60 || !['human', 'agent'].includes(actor.kind)) throw new Error('who is acting?');
  // An agent works with the rights of the person who gave the instruction, never with more.
  const job = ctx.instruction ? data.instructions.find(x => x.id === ctx.instruction) : null;
  if (ctx.instruction && !job) throw new Error('no such instruction');
  if (job && actor.kind === 'agent' && job.by.role !== actor.role) throw new Refused(`This instruction came from "${job.by.role}". Work on it for that role.`);
  const { project, scene } = data, events: Event[] = [], shotIds = scene.shots.map(s => s.id);

  const log = (type: string, target: string, before: unknown, after: unknown, note = '') =>
    events.push({ time: ctx.now, ...(aboutFilm(action) || !scene.id ? {} : { scene: scene.id }), ...(ctx.instruction ? { instruction: ctx.instruction } : {}), actor: actor.name, kind: actor.kind, role: actor.role, type, target, before, after, note });
  const done = (next: ProjectData, result: Record<string, unknown> = {}): Outcome => ({ data: next, events, result });
  const check = (p: Permission, scope: Scope = {}) => can(project, actor, p, scope, ctx.now);
  /** Passes or throws. Returns the delegation an agent used, if any. */
  const need = (p: Permission, scope: Scope = {}) => {
    const v = check(p, scope);
    if (!v.ok) throw new Refused(v.reason);
    return v.delegation;
  };
  const human = () => { if (actor.kind !== 'human') throw new Refused('Only a person can do this.'); };
  const under = (d: Delegation | undefined) => d && `Lent by ${d.grantedBy}.`;

  const within = (ids: string[]) => ids.map(id => `${scene.id}/${id}`);
  const theTake = (id: string) => {
    const t = data.takes.find(x => x.id === id);
    if (!t) throw new Error(`no take "${id}"`);
    return t;
  };
  const theShots = (ids: string[]) => {
    if (!Array.isArray(ids) || !ids.length) throw new Error('which shots?');
    ids.forEach(id => sceneShot(scene, id));
    return ids;
  };
  const withEntries = (base: ProjectData, shots: string[], f: (e: BoardEntry, id: string) => BoardEntry): ProjectData =>
    ({ ...base, board: { ...base.board, ...Object.fromEntries(shots.map(id => [id, f(entryOf(base.board, id), id)])) } });
  const withTake = (t: Take, patch: Partial<Take>): ProjectData => ({ ...data, takes: data.takes.map(x => (x === t ? { ...x, ...patch } : x)) });
  const withProject = (patch: Partial<typeof project>): ProjectData => ({ ...data, project: { ...project, ...patch } });
  const charge = (d: Delegation | undefined, cost: number, base: ProjectData): ProjectData =>
    d ? { ...base, project: { ...base.project, delegations: base.project.delegations.map(x => (x.id === d.id ? { ...x, spent: x.spent + cost } : x)) } } : base;
  const newRequest = (note: unknown) => ({ id: ctx.id(), time: ctx.now, by: actor, note: text(note), decidedBy: null, decidedAt: null, answer: null });

  /** The version of the previs a clip is in now, once there is more than one. */
  const previsOf = (shot: string): { previs?: number } => { const clip = segmentOf(scene, shot)?.id; return clip && data.versions?.some(v => v.clip === clip) ? { previs: currentVersion(data, clip).n } : {}; };
  const otherVersion = (n: number | undefined, shot: string): ClipVersion | undefined => {
    if (n === undefined) return undefined;
    const known = (data.versions ?? []).filter(v => v.n === n && v.shots.includes(shot)), v = known.find(x => scene.segments.find(g => g.id === x.clip)?.shots.includes(shot)) ?? known[0];
    if (!v && !(n === 1 && shotIds.includes(shot))) throw new Error(`version ${n} of the previs has no shot "${shot}"`);
    return v?.current ? undefined : v;
  };
  /** A note on the previs belongs to the version it was written on. */
  const versionNow = (shot: string, other?: ClipVersion): { version?: number } => { const n = other?.n ?? previsOf(shot).previs; return n ? { version: n } : {}; };
  const mayStage = () => { if (!(['blocking', 'camera', 'edit', 'art', 'lighting'] as const).some(layer => check('edit', { layer }).ok)) need('edit', { layer: 'blocking' }); };

  /** An instruction about the whole film. */
  const told = (body: string): Instruction => ({ id: ctx.id(), time: ctx.now, by: actor, scene: null, shot: null, t: null, text: body, state: 'waiting', replies: [], did: [] });

  /** Applies a change, and notes on each shot it reaches who reopened it. */
  const apply = (change: Change, by: Actor, note: string, wording = false) => {
    const { next, affected } = previewChange(data, change, { by: by.name, time: ctx.now, kind: by.kind === 'agent' ? 'agent' : 'human', note }), hit = affected.map(a => a.shot);
    return { hit, next: reopen(next, hit, by, ctx.now, note, wording) };
  };

  /** What a person settled stays as it is until a person decides otherwise. */
  const settledStays = (c: Change) => {
    if (c.op === 'restore') throw new Error('there is no change called "restore"');
    if (actor.kind !== 'agent') return;
    const open = 'Add a new version beside it: it waits there until a person takes it. If they already said yes to it, use {"op":"settle"} with their exact words.';
    if (c.op === 'setting') { const old = data.settings.find(s => s.id === c.setting?.id), now = old && pictureNow(old); if (old && now?.settled && (canonical(old.images) !== canonical(c.setting.images ?? []) || old.text !== (c.setting.text?.trim() || null))) throw new Refused(`"${old.title}" was settled by ${now.settled.by}. ${open}`); }
    if (c.op === 'picture.use' || (c.op === 'picture.version' && c.use)) { const old = data.settings.find(s => s.id === c.setting), now = old && pictureNow(old); if (now?.settled) throw new Refused(`"${old!.title}" was settled by ${now.settled.by} in version ${now.n}. ${open}`); }
    if (c.op === 'model.use' || (c.op === 'model.version' && c.use)) { const m = modelOf(data.library.find(a => a.id === c.asset), c.model ?? MAIN), now = m?.versions.find(v => v.n === m.current); if (now?.settled) throw new Refused(`This model was settled by ${now.settled.by} in version ${now.n}. ${open}`); }
    if (c.op === 'forget') { const s = c.what === 'setting' ? data.settings.find(x => x.id === c.id) : undefined, a = c.what === 'asset' ? data.library.find(x => x.id === c.id) : undefined; if ((s && pictureNow(s)?.settled) || a?.models?.some(m => m.versions.some(v => v.settled))) throw new Refused('A person settled this, so a person takes it out, in the page.'); }
    if (c.op === 'settle') {
      if (!c.approval) throw new Refused('Only a person opens something again that was settled, in the page. Add a new version beside it instead.');
      if (!c.approval.who?.trim() || !c.approval.words?.trim() || !c.approval.source?.trim()) throw new Refused('Only people settle things. When somebody said yes outside the page, write down who, their exact words and where they said it: "approval": {"who": "Mei", "words": "Yes, take the second one", "source": "chat, 25 December"}. Do not settle anything nobody said yes to.');
    }
  };

  switch (action.type) {
    case 'change': {
      settledStays(action.change);
      const { change } = action, layers = layersOf(data, change), layer = layers[0], before = valueBefore(data, change), note = text(action.note) || (job?.text.slice(0, 2000) ?? ''), target = targetOf(change);
      const did = (shots: string[], after: ProjectData, request?: string): Done =>
        ({ scene: scene.id, op: change.op, target, shots, ...(structural(change) ? {} : { change: toKeep(change), before }), after: mark(after, change), ...(request ? { request } : {}) });
      // Settling belongs to whoever approves the layer. An agent writes down what such a person said.
      const locked = change.op === 'settle' ? layers.filter(layer => !can(project, { ...actor, kind: 'human' }, 'approve', { layer }, ctx.now).ok) : layers.filter(l => !check('edit', { layer: l }).ok);
      if (change.op === 'settle' && locked.length) throw new Refused(`This is settled by ${holders(project, 'approve', layer).join(', ')}.`);
      if (!locked.length) {
        const { next, hit } = apply(change, actor, note, action.wording === true);
        log('change', target, before, forLog(change), join(action.wording === true && 'Only the wording.', note));
        const own = keepTheirOwn(data, change);
        return { ...done(next, { applied: true, layer, affected: hit, ...(own.length ? { notIn: own } : {}) }), did: did(hit, next) };
      }
      if (layers.length > 1) throw new Refused(`This new version of the scene also changes ${locked.map(l => `${l} (${holders(project, 'approve', l).join(', ')})`).join(', ')}. Send those as single changes, so their owners can decide.`);
      if (structural(change) && change.op !== 'shot.time') throw new Refused(`${['use', 'set.share'].includes(change.op) ? 'The set' : 'Adding and removing shots'} belongs to ${holders(project, 'approve', layer).join(', ')}. Leave a comment for them.`);
      need('comment', { layer });
      // Refuse impossible requests now, not when somebody accepts them. Asking for a decision without proposing one is fine, with a note.
      if (canonical(applyChange(data, change)) === canonical(data) && !note) throw new Error('This changes nothing. Say in a note what you need.');
      const r: ChangeRequest = { ...newRequest(note), kind: 'change', status: 'open', layer, change, before };
      log('request', target, before, change, note);
      return { ...done({ ...data, requests: [...data.requests, r] }, { applied: false, request: r.id, layer, askedOf: holders(project, 'approve', layer) }), did: did([], data, r.id) };
    }

    case 'decide': {
      const r = data.requests.find(x => x.id === action.request);
      if (!r) throw new Error('no such request');
      if (r.status !== 'open') throw new Error(`this request is already ${r.status}`);
      const answer = text(action.note), status: Request['status'] = action.accept ? 'accepted' : 'declined';
      const closed = (base: ProjectData): ProjectData =>
        ({ ...base, requests: base.requests.map(x => (x.id === r.id ? { ...x, status, decidedBy: actor.name, decidedAt: ctx.now, answer: answer || null } : x)) });

      if (r.kind === 'change') {
        const lent = need('approve', { layer: r.layer, within: shotsOf(data, r.change) }), target = targetOf(r.change);
        if (!action.accept) { log('decline', target, null, r.change, join(answer, under(lent))); return done(closed(data)); }
        if (canonical(valueBefore(data, r.change)) !== canonical(r.before)) throw new Error('This request is out of date: the value changed after it was sent. Decline it and ask for a new one.');
        const change = action.change ?? r.change;
        settledStays(change);
        if (change.op !== r.change.op || targetOf(change) !== target || layerOf(data, change) !== r.layer || (change.op === 'setting' && r.change.op === 'setting' && change.setting.id !== r.change.setting.id)) throw new Error('answer the request that was made, or decline it and change something else yourself');
        const { next, hit } = apply(change, r.by, r.note);
        if (canonical(next.scene) === canonical(data.scene) && canonical([next.settings, next.library]) === canonical([data.settings, data.library]) && next.project.look === project.look) throw new Error('Nothing is decided yet. Fill it in, then accept.');
        log('accept', target, r.before, change, join(answer, under(lent)));
        return done(closed(next), { affected: hit });
      }
      if (r.kind === 'playbook') {
        const lent = need('review');
        log(action.accept ? 'accept' : 'decline', 'playbook', null, r.text, join(answer, under(lent)));
        return done(closed(action.accept ? { ...data, playbook: addLine(data.playbook, r.text) } : data));
      }
      const lent = need('spend', { within: within(r.redo), cost: action.accept ? r.cost : 0 });
      log(action.accept ? 'spend' : 'decline', r.shots.join(' '), null, { cost: r.cost, model: r.model, request: r.id }, join(answer, under(lent)));
      return done(action.accept ? charge(lent, r.cost, closed(data)) : closed(data));
    }

    case 'comment': {
      const on = action.take ? theTake(action.take) : null;
      // A note on a clip belongs to the shot playing at that moment of it.
      const shotId = action.shot || on?.cuts.find(c => c.shot && action.t >= c.in && action.t < c.out)?.shot || on?.cuts.find(c => c.shot)?.shot || '';
      if (on && !shotId) throw new Error('this take shows no planned shot');
      // A note on another version of the previs may be about a shot that is not in the scene now.
      const other = on ? undefined : otherVersion(action.version, shotId);
      if (!other) sceneShot(scene, shotId);
      const layer = action.layer ?? null, inPicture = (n: number | null) => n === null || (Number.isFinite(n) && n >= 0 && n <= 1);
      if (layer && !LAYERS.includes(layer)) throw new Error(`no layer "${layer}"`);
      need('comment', { layer: layer ?? LAYERS.find(l => roleHas(roleOf(project, actor.role), 'comment', l)) ?? 'blocking' });
      const body = text(action.text);
      if (!body) throw new Error('write something first');
      if (!inPicture(action.x) || !inPicture(action.y) || !Number.isFinite(action.t)) throw new Error('that spot is not in the picture');
      const c: Comment = { id: ctx.id(), time: ctx.now, by: actor, shot: shotId, ...(action.whole ? { whole: true as const } : {}), ...(on ? { take: on.id } : versionNow(shotId, other)), layer, t: action.t, x: action.x, y: action.y, text: body, resolvedBy: null };
      log('comment', on ? `${on.id} ${shotId}` : shotId, null, body);
      return done({ ...data, comments: [...data.comments, c] }, { comment: c.id });
    }

    case 'resolve': {
      const c = data.comments.find(x => x.id === action.comment);
      if (!c) throw new Error('no such comment');
      need('comment', { layer: c.layer ?? 'blocking' });
      log('resolve', c.shot, null, c.text);
      return done({ ...data, comments: data.comments.map(x => (x === c ? { ...x, resolvedBy: actor.name } : x)) });
    }

    case 'waive': {
      const shots = theShots(action.shots), states = shotStates(data), prints = fingerprintAll(data), note = text(action.note);
      const lent = check('sign').ok ? undefined : need('review', { within: within(shots) });
      for (const id of shots) if (states[id].status !== 'stale') throw new Error(`${id} is not waiting for a redo: it is ${states[id].status}`);
      log('waive', shots.join(' '), null, [...new Set(shots.flatMap(id => states[id].changed))], join(note, under(lent)));
      return done({ ...data, board: { ...data.board, ...Object.fromEntries(shots.map(id => {
        const e = entryOf(data.board, id);
        return [id, { ...e, waived: { ...e.waived, ...Object.fromEntries(states[id].changed.map(l => [l, prints[id].hashes[l]])) }, waivedBy: actor.name, reopened: null }];
      })) } });
    }

    case 'recommend': {
      const take = theTake(action.take), shots = theShots(action.shots?.length ? action.shots : take.cuts.flatMap(c => (c.shot && shotIds.includes(c.shot) ? [c.shot] : []))), note = text(action.note), lent = need('review', { within: within(shots) });
      for (const id of shots) if (!cutOf(take, id)) throw new Error(`${take.id} does not contain ${id}`);
      if (!take.file) throw new Error('the picture of this take was not kept');
      if (take.void) throw new Error(`${take.id} was put aside: ${take.void.note}. Bring it back first.`);
      log('recommend', shots.join(' '), null, take.id, join(note, under(lent)));
      return done(withEntries(data, shots, e => ({ ...e, candidate: { take: take.id, by: actor.name, note } })));
    }

    case 'void':
    case 'restore': {
      const take = theTake(action.take), note = action.type === 'void' ? text(action.note) : '';
      const lent = check('sign').ok ? undefined : need('review', { within: within(take.cuts.flatMap(c => c.shot ?? [])) });
      if (action.type === 'restore') {
        if (!take.void) throw new Error(`${take.id} is not put aside`);
        log('restore', take.id, take.void, null, under(lent));
        const { void: _v, ...back } = take;
        return done({ ...data, takes: data.takes.map(x => (x === take ? back : x)) });
      }
      if (!note) throw new Error('Say why it is put aside, so nobody tries it again for the same reason.');
      const used = shotIds.filter(id => entryOf(data.board, id).take === take.id && entryOf(data.board, id).signedBy);
      if (used.length) throw new Error(`${take.id} is signed for ${used.join(', ')}. Sign another take first.`);
      log('void', take.id, null, note, under(lent));
      // Shots that had it put forward lose it.
      const put = shotIds.filter(id => entryOf(data.board, id).candidate?.take === take.id);
      return done(withEntries(withTake(take, { void: { by: actor.name, time: ctx.now, note } }), put, e => ({ ...e, candidate: null })));
    }

    case 'renumber': {
      need('edit', { layer: 'edit' });
      const { segments, shots } = renumbering(scene), n = Object.keys(shots).length + Object.keys(segments).length;
      if (!n) return done(data, { renamed: 0 });
      const taken = new Set([...scene.characters, ...scene.set, ...scene.props, ...scene.lights].map(e => e.id));
      const clash = Object.values(shots).find(id => taken.has(id));
      if (clash) throw new Error(`"${clash}" is already the name of something in the scene. Rename that first.`);
      const renamed = renameInScene(data, shots, segments);
      log('renumber', scene.id, { ...segments, ...shots }, null);
      const within = (w: string) => { const [sc, sh] = w.split('/'); return sc === scene.id && sh && shots[sh] ? `${sc}/${shots[sh]}` : w; };
      return done({ ...data, ...renamed, instructions: renameInInstructions(data.instructions, scene.id, shots, segments), project: { ...project, delegations: project.delegations.map(d => ({ ...d, within: d.within.map(within) })) } }, { renamed: n, shots, segments });
    }

    case 'sendBack': {
      const shots = theShots(action.shots), note = text(action.note);
      need('sign');
      for (const id of shots) if (!entryOf(data.board, id).candidate) throw new Error(`${id} has nothing to send back`);
      log('sendBack', shots.join(' '), entryOf(data.board, shots[0]).candidate!.take, null, note);
      return done(withEntries(data, shots, e => ({ ...e, candidate: null })));
    }

    case 'sign': {
      const shots = theShots(action.shots), take = theTake(action.take), note = text(action.note);
      need('sign');
      if (!take.file) throw new Error('the picture of this take was not kept');
      if (take.void) throw new Error(`${take.id} was put aside: ${take.void.note}. Bring it back first.`);
      // Exact in and out points are the editor's job, later. The cuts found by machine are good enough to sign.
      const prints = fingerprintAll(data), ruled: Record<string, Layer[]> = {};
      for (const id of shots) {
        if (!cutOf(take, id)) throw new Error(`${take.id} does not contain ${id}`);
        const old = outOfDate(data, prints, take, id);
        if (old.length && !action.asIs) throw new Error(`${id} changed after this take was made (${old.join(', ')}). Redo it, or mark the change as making no difference.`);
        if (old.length) ruled[id] = old;
      }
      // A take of unknown origin counts as matching the scene from the moment someone signs it.
      const fresh = shots.filter(id => !take.inputs?.[id]), known = Object.fromEntries(fresh.map(id => [id, prints[id]]));
      const next = fresh.length ? { ...withTake(take, { inputs: { ...take.inputs, ...hashesOf(known) } }), snapshots: { ...data.snapshots, ...snapshotsOf(known) } } : data;
      log('sign', shots.join(' '), Object.fromEntries(shots.map(id => [id, entryOf(data.board, id).take])), take.id, note);
      if (Object.keys(ruled).length) log('waive', Object.keys(ruled).join(' '), null, [...new Set(Object.values(ruled).flat())], note);
      return done(withEntries(next, shots, (e, id) => ({
        ...e, take: take.id, signedBy: actor.name, signedAt: ctx.now, candidate: null, reopened: null,
        ...(ruled[id] ? { waived: { ...e.waived, ...Object.fromEntries(ruled[id].map(l => [l, prints[id].hashes[l]])) }, waivedBy: actor.name } : {}),
      })));
    }

    case 'confirmCuts': {
      const take = theTake(action.take), lent = need('review'), problems = checkCuts(action.cuts, shotIds, take.duration);
      if (problems.length) throw new Error(problems.join('; '));
      const cuts = action.cuts.map(c => ({ shot: c.shot, in: c.in, out: c.out }));
      log('confirmCuts', take.id, take.cuts, cuts, under(lent));
      return done(withTake(take, { cuts, cutsConfirmedBy: actor.name }));
    }

    case 'trim': {
      const take = theTake(action.take), old = cutOf(take, action.shot);
      need('edit', { layer: 'edit' });
      if (!old) throw new Error(`${take.id} does not contain ${action.shot}`);
      const cuts = take.cuts.map(c => (c === old ? { ...c, in: action.in, out: action.out } : c)), problems = checkCuts(cuts, shotIds, take.duration);
      if (problems.length) throw new Error(problems.join('; '));
      log('trim', `${action.shot} ${take.id}`, { in: old.in, out: old.out }, { in: action.in, out: action.out });
      return done(withTake(take, { cuts }));
    }

    case 'requestGeneration': {
      const { redo, t0, t1, cost } = action, shots = theShots(action.shots), first = shotIds.indexOf(shots[0]);
      if (shots.some((id, i) => shotIds[first + i] !== id)) throw new Error('the shots must follow each other');
      if (shots.some(id => segmentOf(scene, id) !== segmentOf(scene, shots[0]))) throw new Error('these shots are in different segments. One generation stays inside one segment: ask for each on its own, or change the division first.');
      if (!redo?.length || redo.some(id => !shots.includes(id))) throw new Error('say which of these shots need the redo');
      if (!Number.isFinite(cost) || cost < 0) throw new Error('an estimated cost is needed');
      const count = action.count ?? 1;
      if (!Number.isInteger(count) || count < 1 || count > 20) throw new Error('count is how many takes will be made, from 1 to 20');
      const model = ctx.models.find(m => m.id === action.model || m.name === action.model);
      if (project.kind !== 'still') {
        const from = sceneShot(scene, shots[0]), to = sceneShot(scene, shots[shots.length - 1]), seconds = t1 - t0, e = 1e-6;
        if (!(t0 >= 0 && t0 <= from.t0 + e && t1 >= to.t1 - e && t1 <= scene.duration + 5)) throw new Error('the time range must cover the shots and may run at most 5 s past the end of the scene');
        if (model && (seconds < model.minSeconds - e || seconds > model.maxSeconds + e)) throw new Error(`${model.name} makes ${model.minSeconds}–${model.maxSeconds} s, this is ${seconds.toFixed(1)} s`);
      }
      const busy = data.requests.find(r => r.kind === 'generation' && ['open', 'accepted'].includes(r.status) && r.redo.some(id => redo.includes(id)));
      if (busy) throw new Error(`request ${busy.id} already covers some of these shots`);

      const all = fingerprintAll(data), prints = Object.fromEntries(shots.map(id => [id, all[id]])), may = check('spend', { within: within(redo), cost }), { audio } = action;
      if (audio) {
        if (!['timbre', 'lipsync'].includes(audio.use) || ![audio.files, audio.voices].every(l => Array.isArray(l) && l.length <= 20 && l.every(x => typeof x === 'string' && x.length <= 300)) || !audio.files.length) throw new Error('audio is {"use": "timbre" or "lipsync", "files": [...], "voices": ["Mei: google, en-US-Chirp3-HD-Kore"]}, as export_reference gives it');
        if (model?.audio && !model.audio.includes(audio.use)) throw new Error(noAudio(model, audio.use));
      }
      // Whether a preview voice may go to a video model is for a person: for the whole film beforehand, or for this one clip.
      const v = may.ok && audio && actor.kind === 'agent' && (project.previewAudio ?? 'none') !== audio.use ? { ...may, ok: false as const } : may;
      const r: GenerationRequest = {
        ...newRequest(action.note), kind: 'generation', status: v.ok ? 'accepted' : 'open',
        decidedBy: v.ok ? v.delegation?.grantedBy ?? actor.name : null, decidedAt: v.ok ? ctx.now : null, answer: under(v.delegation) ?? null,
        shots, redo, t0, t1, cost, plan: shots.map(id => { const s = sceneShot(scene, id); return { shot: id, t0: s.t0, t1: s.t1 }; }), model: model?.name ?? text(action.model, 80), prompt: text(action.prompt, 30000), refs: action.refs ?? [], inputs: hashesOf(prints), ...previsOf(shots[0]), take: null, ...(count > 1 ? { count, takes: [] } : {}), ...(audio ? { audio: { use: audio.use, files: audio.files, voices: audio.voices } } : {}),
      };
      log('requestGeneration', shots.join(' '), null, { request: r.id, model: r.model, cost }, r.note);
      if (v.ok) log('spend', shots.join(' '), null, { cost, model: r.model, request: r.id }, under(v.delegation));
      const next = { ...data, requests: [...data.requests, r], snapshots: { ...data.snapshots, ...snapshotsOf(prints) } };
      return done(v.ok ? charge(v.delegation, cost, next) : next, { request: r.id, status: r.status, askedOf: v.ok ? [] : holders(project, 'spend') });
    }

    case 'registerTake': {
      const { take } = action;
      if (!/^[a-z0-9-]{1,60}$/.test(take.id) || data.takes.some(t => t.id === take.id)) throw new Error(`"${take.id}" is in use or not a valid id`);
      const problems = checkCuts(take.cuts, shotIds, take.duration);
      if (problems.length) throw new Error(problems.join('; '));
      const r = action.request ? data.requests.find((x): x is GenerationRequest => x.id === action.request && x.kind === 'generation') : null;
      if (action.request && !r) throw new Error('no such generation request');
      if (r && r.status !== 'accepted') throw new Error(`this request is ${r.status}, not approved and waiting`);
      if (!r) need('review');
      if (take.patches && !data.takes.some(t => t.id === take.patches)) throw new Error(`there is no take "${take.patches}" to repair`);
      const first = take.cuts.find(c => c.shot)?.shot, segment = first ? segmentOf(scene, first)?.id : undefined;
      const full: Take = { ...take, inputs: r?.inputs ?? null, createdBy: actor.name, request: r?.id ?? null, cutsConfirmedBy: project.kind === 'still' ? actor.name : null, time: ctx.now, ...(segment ? { segment } : {}), ...(r ? (r.previs ? { previs: r.previs } : {}) : first ? previsOf(first) : {}) };
      // A request for several alternatives stays open until the last one is in.
      const made = [...(r?.takes ?? []), take.id], all = !r || made.length >= (r.count ?? 1);
      const ready = r?.redo.filter(id => cutOf(full, id)) ?? [];
      const next: ProjectData = { ...data, takes: [...data.takes, full], requests: data.requests.map(x => (x === r ? { ...x, status: all ? 'done' : 'accepted', take: take.id, ...(r.count ? { takes: made } : {}) } : x)) };
      log('registerTake', take.id, null, { request: r?.id ?? null, model: take.model, cost: take.cost, warnings: action.warnings ?? [] }, take.note);
      // Alternatives after the first do not push the first one aside: a person compares them.
      const put = made.length > 1 ? ready.filter(id => !entryOf(data.board, id).candidate) : ready;
      return done(withEntries(next, put, e => ({ ...e, candidate: { take: take.id, by: actor.name, note: 'New take' } })), { take: take.id, readyForReview: ready, ...(all ? {} : { stillToCome: (r!.count ?? 1) - made.length }) });
    }

    case 'playbook': {
      const line = text(action.text, 600).replace(/\s+/g, ' ');
      if (!line) throw new Error('write something first');
      if (check('review').ok) { log('playbook', 'playbook', null, line); return done({ ...data, playbook: addLine(data.playbook, line) }, { applied: true }); }
      const r: PlaybookRequest = { ...newRequest(''), kind: 'playbook', status: 'open', text: line };
      log('request', 'playbook', null, line);
      return done({ ...data, requests: [...data.requests, r] }, { applied: false, request: r.id, askedOf: holders(project, 'review') });
    }

    case 'lend': {
      human();
      const { permission, role, within = [], maxCost, expires } = action, layers = permission === 'approve' ? action.layers : [];
      if (!isLendable(permission)) throw new Refused(`"${permission}" can never be lent to an agent.`);
      if (!roleOf(project, role)) throw new Error(`no role "${role}"`);
      if (permission !== 'approve') need(permission);
      else if (!layers.length) throw new Error('say which layers');
      else layers.forEach(layer => need('approve', { layer }));
      for (const w of within) if (!project.scenes.some(x => x.id === w.split('/')[0])) throw new Error(`no scene "${w.split('/')[0]}"`);
      if (permission === 'spend' && !(Number.isFinite(maxCost) && maxCost! > 0)) throw new Error('set a limit for spending');
      const d: Delegation = { id: ctx.id(), role, permission, layers, within, maxCost: permission === 'spend' ? maxCost : null, spent: 0, expires, grantedBy: actor.name, revoked: false };
      log('lend', role, null, d);
      return done(withProject({ delegations: [...project.delegations, d] }), { delegation: d.id });
    }

    case 'revoke': {
      human();
      const d = project.delegations.find(x => x.id === action.delegation);
      if (!d) throw new Error('no such delegation');
      if (!check('manage').ok) {
        if (d.permission === 'approve') d.layers.forEach(layer => need('approve', { layer }));
        else need(d.permission);
      }
      log('revoke', d.role, d, null);
      return done(withProject({ delegations: project.delegations.map(x => (x === d ? { ...x, revoked: true } : x)) }));
    }

    case 'setRole': {
      need('manage');
      const r = action.role, old = roleOf(project, r?.id);
      if (!/^[a-z0-9-]{1,30}$/.test(r?.id) || typeof r.name !== 'string' || !r.name.trim() || r.name.length > 40) throw new Error('a role needs an id and a name');
      const clean: Role = {
        id: r.id, name: r.name.trim(),
        layers: Object.fromEntries(LAYERS.map(l => [l, LAYER_PERMISSIONS.filter(p => p === 'view' || r.layers?.[l]?.includes(p))])),
        project: PROJECT_PERMISSIONS.filter(p => r.project?.includes(p)),
      };
      const roles = old ? project.roles.map(x => (x === old ? clean : x)) : [...project.roles, clean];
      keepKeys(roles);
      log('setRole', r.id, old ?? null, clean);
      return done(withProject({ roles }));
    }

    case 'removeRole': {
      need('manage');
      const old = roleOf(project, action.role), roles = project.roles.filter(r => r !== old);
      if (!old) throw new Error('no such role');
      keepKeys(roles);
      log('removeRole', old.id, old, null);
      return done(withProject({ roles, delegations: project.delegations.map(d => (d.role === old.id ? { ...d, revoked: true } : d)) }));
    }

    case 'setTemplate': {
      const lent = need('organize'), t = action.template, problems = checkTemplate(t);
      if (problems.length) throw new Error(problems.join('; '));
      const clean: DeliveryTemplate = { id: t.id, name: t.name.trim(), mode: t.mode, handles: t.handles, folder: t.folder, selects: t.selects, alternates: t.alternates, references: t.references, previs: t.previs };
      const old = project.templates.find(x => x.id === t.id);
      log('setTemplate', t.id, old ?? null, clean, under(lent));
      return done(withProject({ templates: old ? project.templates.map(x => (x === old ? clean : x)) : [...project.templates, clean] }));
    }

    case 'useTemplate':
    case 'deliver': {
      const lent = need('organize');
      if (!project.templates.some(t => t.id === action.template)) throw new Error('no such template');
      if (action.type === 'useTemplate') {
        log('useTemplate', action.template, project.template, action.template, under(lent));
        return done(withProject({ template: action.template }));
      }
      log('deliver', text(action.folder, 200), null, action.template, under(lent));
      return done(data);
    }

    case 'film': {
      if (action.set?.previewAudio !== undefined && actor.kind === 'agent') throw new Refused('Whether preview voices may go to a video model is for a person to decide, in the page: "People, places, look", "Preview voices". It depends on the terms of the speech service and of the video platform.');
      // An agent may carry it out when a person who may do this asked for it in the page.
      const asked = actor.kind === 'agent' && ctx.instruction ? data.instructions.find(i => i.id === ctx.instruction && ['waiting', 'working', 'asking'].includes(i.state)) : undefined;
      if (!check('manage').ok && !(asked?.by.kind === 'human' && asked.by.role === actor.role && can(project, asked.by, 'manage').ok)) throw new Refused(`The name and shape of the film belong to ${holders(project, 'manage').join(', ') || 'the people who manage roles'}. ${actor.kind === 'agent' ? 'If they asked for it in an instruction in the page, pass the id of that instruction. Otherwise ask the person in your answer (state "asking"), with the exact new value.' : ''}`.trim());
      const { name, aspect, fps, currency, notice, previewAudio } = action.set ?? {}, bad = (what: string) => { throw new Error(`the ${what} is not valid`); };
      if (name !== undefined && (!text(name, 80))) bad('name');
      if (aspect !== undefined && !(Array.isArray(aspect) && aspect.length === 2 && aspect.every(n => Number.isFinite(n) && n > 0 && n < 100))) bad('aspect');
      if (aspect !== undefined && ctx.made && aspect.join(':') !== project.aspect.join(':')) throw new Error('Something was generated for this film already, and it would no longer fit. The picture shape of the film stays as it is.');
      if (fps !== undefined && ![24, 25, 30, 48, 50, 60].includes(fps)) bad('frame rate');
      if (currency !== undefined && !text(currency, 20)) bad('currency');
      if (notice !== undefined && typeof notice !== 'string') bad('notice');
      if (previewAudio !== undefined && !['none', 'timbre', 'lipsync'].includes(previewAudio)) bad('use of preview audio');
      const set = { ...(name ? { name: name.trim() } : {}), ...(aspect ? { aspect } : {}), ...(fps ? { fps } : {}), ...(currency ? { currency: currency.trim() } : {}), ...(previewAudio !== undefined ? { previewAudio: previewAudio === 'none' ? undefined : previewAudio } : {}), ...(notice !== undefined ? { notice: text(notice, 600) || undefined } : {}) };
      log('film', project.id, Object.fromEntries(Object.keys(set).map(k => [k, project[k as keyof Project]])), set);
      return done(withProject(set));
    }

    case 'start': {
      human(); need('manage');
      const now: Start = project.start ?? { material: [], wishes: '' }, had = new Set(now.material.map(m => m.file ?? m.path));
      const added = (action.add ?? []).flatMap((m): Material[] => {
        const name = text(m.name, 300), file = text(m.file, 500), at = text(m.path, 1000);
        if (!name || !file === !at) throw new Error('material needs a name, and either a file in the project or a place on this computer');
        if (file && file.split('/').some(p => !p || p === '.' || p === '..')) throw new Error('path not allowed');
        if (had.has(file || at)) return [];
        had.add(file || at);
        return [{ id: ctx.id(), kind: m.folder ? 'folder' : materialKind(name), name, ...(file ? { file } : { path: at }) }];
      });
      const gone = action.remove ? now.material.find(m => m.id === action.remove) : undefined;
      if (action.remove && !gone) throw new Error('no such material');
      const start: Start = { ...now, material: [...now.material.filter(m => m !== gone), ...added], wishes: action.wishes === undefined ? now.wishes : text(action.wishes, 8000) };
      if (start.material.length > 300) throw new Error('that are too many single files: put them in one folder and point to it');
      let { instructions } = data;
      const open = instructions.find(x => x.id === start.asked && ['waiting', 'working', 'asking'].includes(x.state));
      if (action.begin && !open) {
        if (!start.material.length && !start.wishes) throw new Error('Add something first: a file, a folder, or one sentence about the film.');
        const x = told(text(action.begin));
        start.asked = x.id; instructions = [...instructions, x];
      }
      if (added.length || gone || action.begin) log('start', project.id, null, [...added.map(m => m.name), ...(gone ? [`without ${gone.name}`] : [])].join(', ').slice(0, 500));
      return done({ ...withProject({ start }), instructions }, { ...(gone?.file ? { removed: gone.file } : {}), ...(start.asked ? { instruction: start.asked } : {}) });
    }
    case 'plan': {
      need('edit', { layer: 'blocking' });
      if (project.start?.plan?.agreed || project.scenes.length) throw new Error('This film has its scenes already. Add to them or change them with edit_film, and write down what the script asks for with the change "breakdown".');
      const list = (v: unknown, what: string) => { if (v === undefined) return []; if (!Array.isArray(v) || v.length > 200) throw new Error(`${what} is a list`); return v; };
      if (!Array.isArray(action.scenes) || !action.scenes.length || action.scenes.length > 200) throw new Error('propose at least one scene');
      const all = action.scenes.length, found = (v: unknown, what: string): PlannedThing[] => {
        const out = list(v, what).map((x: string | PlannedThing): PlannedThing => {
          const { id, name: n, type, text: t, looks } = plannedThing(x ?? ''), name = text(n, 60), about = text(t);
          if (!name) throw new Error(`${what}: every entry needs a name of at most 60 characters`);
          if (id !== undefined && !/^[a-z0-9][a-z0-9-]{0,29}$/.test(id)) throw new Error(`${what}: "${id}" is not a valid id: small letters, digits and dashes`);
          if (type !== undefined && (what !== 'things' || typeof type !== 'string' || !type.trim() || type.length > 30)) throw new Error(`${name}: type is for things, like "animal" or "vehicle", in at most 30 characters`);
          const each = list(looks, 'looks').map((l: { name: string; text?: string; scenes: number[] }) => {
            const called = text(l?.name, 60), says = text(l?.text);
            if (!called || !Array.isArray(l.scenes) || !l.scenes.length || !l.scenes.every(q => Number.isInteger(q) && q >= 1 && q <= all)) throw new Error(`${name}: a look needs a name and the numbers of its scenes, from 1 to ${all}`);
            return { name: called, ...(says ? { text: says } : {}), scenes: [...new Set(l.scenes)] };
          });
          return { ...(id ? { id } : {}), name, ...(type ? { type: type.trim() } : {}), ...(about ? { text: about } : {}), ...(each.length ? { looks: each } : {}) };
        });
        const double = out.find((x, i) => out.some((y, k) => k < i && y.name === x.name));
        if (double) throw new Error(`"${double.name}" is in ${what} twice`);
        return out;
      };
      const people = found(action.people, 'people'), places = found(action.places, 'places'), things = found(action.things, 'things');
      const scenes = action.scenes.map((s, i): PlannedScene => {
        const name = text(s?.name, 80), synopsis = text(s?.synopsis), script = text(s?.script, SCRIPT_LIMIT);
        if (!name || !synopsis) throw new Error(`scene ${i + 1} needs a name and one or two sentences about what happens`);
        if (!(Number.isFinite(s.seconds) && s.seconds > 0) || !(Number.isInteger(s.clips) && s.clips > 0)) throw new Error(`scene ${i + 1}: estimate its seconds and the number of clips it takes`);
        const known = (names: unknown, from: PlannedThing[], what: string) => [...new Set(list(names, what).map(n => {
          const x = from.find(y => y.name === n || y.id === n);
          if (!x) throw new Error(`scene ${i + 1}: "${n}" is not in ${what}. ${from.length ? `That list has: ${from.map(y => y.name).join(', ')}. ` : ''}Use the same name, or add it there`);
          return x.name;
        }))];
        const who = known(s.people, people, 'people'), what = known(s.things, things, 'things'), [place] = known(s.place ? [s.place] : [], places, 'places');
        return { name, synopsis, seconds: Math.round(s.seconds), clips: s.clips, ...(who.length ? { people: who } : {}), ...(what.length ? { things: what } : {}), ...(place ? { place } : {}), ...(script ? { script } : {}) };
      });
      const missing = list(action.missing, 'missing').map(s => text(s, 300)).filter(Boolean);
      const plan: Plan = { id: ctx.id(), by: actor, time: ctx.now, scenes, people, places, things, missing };
      log('plan', project.id, null, scenes.map(s => s.name).join(', ').slice(0, 500));
      return done(withProject({ start: { ...(project.start ?? { material: [], wishes: '' }), plan } }), { plan: plan.id, scenes: scenes.length });
    }
    case 'agree': {
      human(); need('edit', { layer: 'blocking' });
      const start = project.start, plan = start?.plan;
      if (!start || !plan) throw new Error('there is no scene list to agree to');
      if (plan.agreed) throw new Error('this scene list was agreed to already');
      if (plan.id !== action.plan) throw new Error('Your agent has changed the list in the meantime. Look at it again.');
      if (!['none', 'first', 'all'].includes(action.build)) throw new Error('build is "none", "first" or "all"');
      const body = text(action.text), scenes = [...project.scenes], made: string[] = [];
      if (!body && action.build !== 'none') throw new Error('say what your agent should build');
      for (const s of plan.scenes) {
        let n = scenes.length + 1;
        while (scenes.some(x => x.id === `s${String(n).padStart(2, '0')}`)) n++;
        const id = `s${String(n).padStart(2, '0')}`;
        scenes.push({ id, name: s.name, synopsis: s.synopsis }); made.push(id);
      }
      const { library, settings, breakdowns } = assetsFrom(plan, data.library, data.settings, made, layer => check('edit', { layer }).ok), x = body && action.build !== 'none' ? told(body) : null;
      // From now on the scenes hold the script. Two copies would drift apart.
      const lighter = { ...plan, scenes: plan.scenes.map(({ script: _s, ...s }) => s), agreed: { by: actor.name, build: action.build } };
      log('agree', project.id, null, { build: action.build, scenes: made });
      return {
        ...done({ ...withProject({ scenes, start: { ...start, plan: lighter } }), library, settings, instructions: [...data.instructions.map(i => ((i.id === start.asked || i.planned) && i.state === 'done' ? { ...i, state: 'kept' as const } : i)), ...(x ? [x] : [])] }, { scenes: made, ...(x ? { instruction: x.id } : {}) }),
        created: made.map((id, i) => ({ ...blankScene(id), ...breakdowns[i] })),
      };
    }

    // Whoever may lay out the action also divides the story into scenes.
    case 'sceneAdd': {
      need('edit', { layer: 'blocking' });
      const name = text(action.scene?.name, 80), synopsis = text(action.scene?.synopsis);
      let n = project.scenes.length + 1;
      while ([...project.scenes.map(s => s.id), ...(ctx.putAside ?? [])].includes(`s${String(n).padStart(2, '0')}`)) n++;
      const id = action.scene.id ?? `s${String(n).padStart(2, '0')}`, at = action.after === undefined ? project.scenes.length : action.after === null ? 0 : project.scenes.findIndex(s => s.id === action.after) + 1;
      if (!name) throw new Error('a scene needs a name');
      if (!/^[a-z0-9][a-z0-9-]{0,19}$/.test(id) || project.scenes.some(s => s.id === id)) throw new Error(`"${id}" is in use or not a valid scene id: small letters, digits and dashes`);
      if (action.after && !at) throw new Error(`no scene "${action.after}"`);
      const scenes = [...project.scenes];
      scenes.splice(at, 0, { id, name, ...(synopsis ? { synopsis } : {}) });
      const empty: ProjectData = { ...withProject({ scenes }), scene: blankScene(id), takes: [], board: {}, requests: [], comments: [], snapshots: {} };
      const created = action.content ? applyChange(empty, { op: 'scene', content: action.content }).scene : empty.scene;
      log('sceneAdd', id, null, { name });
      return { ...done(withProject({ scenes }), { scene: id }), created: [created] };
    }
    case 'sceneSet':
    case 'sceneMove': {
      need('edit', { layer: 'blocking' });
      const old = project.scenes.find(s => s.id === action.scene);
      if (!old) throw new Error(`no scene "${action.scene}"`);
      if (action.type === 'sceneMove') {
        const rest = project.scenes.filter(s => s !== old), at = action.after === null ? 0 : rest.findIndex(s => s.id === action.after) + 1;
        if (action.after !== null && !at) throw new Error(`no scene "${action.after}"`);
        rest.splice(at, 0, old);
        log('sceneMove', old.id, project.scenes[project.scenes.indexOf(old) - 1]?.id ?? null, action.after);
        return done(withProject({ scenes: rest }));
      }
      const { name, synopsis, omitted } = action.set ?? {};
      if (name !== undefined && !text(name, 80)) throw new Error('a scene needs a name');
      const next: SceneRef = { id: old.id, name: name === undefined ? old.name : text(name, 80), synopsis: (synopsis === undefined ? old.synopsis : text(synopsis)) || undefined, omitted: (omitted ?? old.omitted) || undefined };
      log('sceneSet', old.id, old, next);
      return done(withProject({ scenes: project.scenes.map(s => (s === old ? next : s)) }));
    }

    case 'sceneRemove': {
      if (actor.kind !== 'human') throw new Refused('Only a person can delete a scene. Cut it from the film (sceneSet with "omitted": true), and say in your answer that they can delete it on the page "The film".');
      need('manage');
      const at = project.scenes.findIndex(s => s.id === action.scene), old = project.scenes[at], id = action.scene;
      if (!old) throw new Error(`no scene "${id}"`);
      const about = (s: Setting) => !!s.scenes?.includes(id), alone = (s: Setting) => about(s) && s.scenes!.every(x => x === id) && s.id !== project.look;
      const inside = (w: string) => w.split('/')[0] === id;
      const next: ProjectData = {
        ...withProject({
          scenes: project.scenes.filter(s => s !== old),
          // A loan with nothing left to cover would cover everything. So it ends.
          delegations: project.delegations.map(d => (!d.within.some(inside) ? d : d.within.every(inside) ? { ...d, revoked: true } : { ...d, within: d.within.filter(w => !inside(w)) })),
        }),
        // In the same way a setting without a scene would count everywhere.
        settings: data.settings.some(about) ? data.settings.filter(s => !alone(s)).map(s => (about(s) && s.id !== project.look ? { ...s, scenes: s.scenes!.filter(x => x !== id) } : s)) : data.settings,
        instructions: data.instructions.filter(i => i.scene !== id).map(i => (i.did.some(d => d.scene === id) ? { ...i, did: i.did.filter(d => d.scene !== id) } : i)),
      };
      log('sceneRemove', id, { name: old.name }, null);
      return { ...done(next, { scene: id }), removed: { scene: old, after: project.scenes[at - 1]?.id ?? null, instructions: data.instructions.filter(i => i.scene === id), settings: data.settings.filter(s => about(s) && s.id !== project.look) } };
    }

    case 'previsNew': {
      mayStage();
      const why = text(action.why, 500), clips = [...new Set(action.clips ?? [])];
      if (!why) throw new Error('say why there is a new version, in one sentence');
      if (!clips.length) throw new Error(`say which clips it is for. This scene has: ${scene.segments.map(g => g.id).join(', ') || 'none yet'}`);
      const r = startVersions(data, scene, clips, { why, by: actor.name, kind: actor.kind === 'agent' ? 'agent' : 'human', time: ctx.now, ...(ctx.instruction ? { instruction: ctx.instruction } : {}) }, ctx.id), names = r.made.map(v => `${v.clip} v${v.n}`).join(', ');
      log('previsNew', names, null, clips, why);
      return { ...done(r.data, { versions: r.made.map(v => ({ clip: v.clip, version: v.n })) }), keep: r.keep };
    }
    case 'previsUse': {
      const r = useVersion(data, action.clip, action.version, action.content, ctx.id), layers = touched(contentOf(scene), contentOf(r.data.scene)), locked = layers.filter(l => !check('edit', { layer: l }).ok);
      if (locked.length) throw new Refused(`This version differs in ${locked.map(l => `${l} (${holders(project, 'approve', l).join(', ')})`).join(', ')}. One of them puts it to use.`);
      const what = `${action.clip} v${r.from.n} → v${r.to.n}`, was = shotStates(data), now = shotStates(r.data), hit = r.data.scene.shots.map(s => s.id).filter(id => was[id] && now[id].changed.some(l => !was[id].changed.includes(l)));
      // Its notes came with the times and names it had then.
      const start = (s: typeof scene) => sceneShot(s, s.segments.find(g => g.id === action.clip)!.shots[0]).t0, d = start(r.data.scene) - action.content!.t0, own = action.content!.shots.map(s => s.id);
      const move = <T extends { shot: string | null; t: number | null; take?: string; version?: number }>(x: T): T => (!x.take && x.shot && (x.version ?? 1) === r.to.n && own.includes(x.shot) ? { ...x, shot: r.renamed[x.shot] ?? x.shot, t: x.t === null ? null : Math.round((x.t + d) * 1e6) / 1e6 } : x);
      const moved = { ...r.data, comments: data.comments.map(move), instructions: data.instructions.map(x => (x.scene === scene.id ? move(x) : x)) };
      log('previsUse', what, null, r.to.why);
      return { ...done(reopen(moved, hit, actor, ctx.now, `Previs ${what}`), { version: r.to.n, was: r.from.n, affected: hit, ...(Object.keys(r.renamed).length ? { renamed: r.renamed } : {}) }), keep: r.keep, did: { scene: scene.id, op: 'version', target: what, shots: hit, after: hash(canonical(contentOf(r.data.scene))) } };
    }
    case 'previsImport': {
      mayStage();
      const why = text(action.why, 500);
      if (!action.content) throw new Error('the content of this version is missing');
      if (!why) throw new Error('say in one sentence what this version is');
      const from = text(action.named, 200) || action.from.scene, r = importVersion(data, action.clip, action.content, { why, by: actor.name, kind: actor.kind === 'agent' ? 'agent' : 'human', time: ctx.now, from, ...(ctx.instruction ? { instruction: ctx.instruction } : {}) }, ctx.id), notes = adopt(action.notes ?? [], action.content, r.made.n, ctx.id);
      log('previsImport', `${action.clip} v${r.made.n}`, from, null, why);
      return { ...done({ ...r.data, comments: [...data.comments, ...notes] }, { clip: action.clip, version: r.made.n, notes: notes.length }), keep: r.keep };
    }

    case 'instruct': {
      if (!LAYERS.some(layer => check('comment', { layer }).ok)) need('comment', { layer: 'blocking' });
      const body = text(action.text, 20000), { box, picked } = action, shot = action.shot ?? null;
      if (!body) throw new Error('write something first');
      const other = shot && !action.take ? otherVersion(action.version, shot) : undefined;
      if (shot && !other) sceneShot(scene, shot);
      const clip = other ? scene.segments.find(g => g.id === other.clip) : shot ? segmentOf(scene, shot) : undefined, start = clip ? sceneShot(scene, clip.shots[0]).t0 : 0;
      if (action.take) theTake(action.take);
      if (action.asset && !data.library.some(a => a.id === action.asset)) throw new Error(`the library has no "${action.asset}"`);
      const planned = text(action.planned, 200);
      if (box && !(Array.isArray(box) && box.length === 4 && box.every(n => Number.isFinite(n) && n >= 0 && n <= 1))) throw new Error('that area is not in the picture');
      const x: Instruction = { id: ctx.id(), time: ctx.now, by: actor, scene: scene.id || null, shot, t: Number.isFinite(action.t) ? action.t! : null, ...(clip ? { segment: clip.id } : {}), ...(clip && Number.isFinite(action.t) && project.kind !== 'still' ? { at: Math.max(0, Math.round((action.t! - start) * 100) / 100) } : {}), ...(clip && action.whole ? { whole: true as const } : {}), ...(action.take ? { take: action.take } : shot ? versionNow(shot, other) : {}), ...(action.asset ? { asset: action.asset } : {}), ...(planned ? { planned } : {}), text: body, ...(box ? { box } : {}), ...(picked ? { picked: text(picked, 80) } : {}), state: 'waiting', replies: [], did: [] };
      log('instruct', (action.whole ? clip?.id : null) ?? shot ?? (scene.id || project.id), null, body.slice(0, 500));
      return done({ ...data, instructions: [...data.instructions, x] }, { instruction: x.id });
    }
    case 'answer':
    case 'reply':
    case 'keep': {
      const x = data.instructions.find(i => i.id === action.instruction);
      if (!x) throw new Error('no such instruction');
      const put = (patch: Partial<Instruction>) => done({ ...data, instructions: data.instructions.map(i => (i === x ? { ...x, ...patch } : i)) }, { instruction: x.id });
      if (action.type === 'answer') {
        if (actor.kind === 'agent' && actor.role !== x.by.role) throw new Refused(`This instruction came from "${x.by.role}". Work on it for that role.`);
        if (!['working', 'asking', 'done'].includes(action.state)) throw new Error('the state is working, asking or done');
        if (['kept', 'undone'].includes(x.state)) throw new Error('this instruction is closed');
        const body = text(action.text, 4000);
        if (action.state !== 'working' && !body) throw new Error('say what you did, or what you need to know');
        return put({ state: action.state, ...(body ? { replies: [...x.replies, { by: actor, time: ctx.now, text: body }] } : {}) });
      }
      human();
      if (action.type === 'keep') { if (x.state !== 'done') throw new Error('there is nothing to keep yet'); return put({ state: 'kept' }); }
      const body = text(action.text, 20000);
      if (!body) throw new Error('write something first');
      return put({ state: 'waiting', replies: [...x.replies, { by: actor, time: ctx.now, text: body }] });
    }

    default: throw new Error('unknown action');
  }
}
