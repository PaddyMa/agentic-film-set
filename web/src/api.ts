// Talks to the local server. The page never writes files itself.
import type { AudioUsed, Actor, Change, ClipVersion, Cut, Event, FilmData, Layer, ModelProfile, Scene, SceneContent, SceneData } from '../../core/types.ts';
import type { Action } from '../../core/actions.ts';
import type { News } from '../../core/share.ts';
import type { SaveWhat } from '../../core/edit.ts';
import type { SaveState } from '../../server/save.ts';

import type { ClipParts } from '../../core/breakdown.ts';
import type { DeletedProject, DeletedScene, NewProject, PrevisVersion, Reach, SceneLine } from '../../server/store.ts';

/** `root` = the Film Set folder on this machine, for the command that starts the server again. */
export type Film = FilmData & { outline: SceneLine[]; models: ModelProfile[]; ffmpeg: boolean; listening: boolean; root: string; folder: string };
export interface OpenScene { data: SceneData; events: Event[]; originals: string[] }
export interface Reference { t0: number; t1: number; seconds: number; previs: { file: string; path: string } | null; sheet: { file: string; path: string } | null; prompt: string; undecided: string[]; audio?: { files: { number: number; who: string; path: string }[]; forTheRequest: AudioUsed } }
/** Preview dialogue of a scene: every line with its moment, and the recording where there is one. */
export interface Voices { clips: { shot: string; i: number; who: string; text: string; start: number; end: number; measured: boolean; file: string | null; voice: string | null }[]; warnings: string[]; provider: string | null; paid: boolean; made: number }
/** A service set up on this computer, without its address and keys. */
export interface ProviderInfo { id: string; name: string; kind: 'voice' | 'video' | 'image'; type?: string; paid?: boolean; voices?: string[]; languages?: Record<string, string>; about?: Record<string, string>; lacks?: string; usage?: { month: string; used: number; free: number } }
export interface Registered { take: string; cuts: Cut[]; warnings: string[] }
export interface Delivered { folder: string; path: string; xml: string | null; files: number; seconds: number; warnings: string[] }
export interface RenderJob { id: string; project: string; scene: string; at?: number[]; view?: 'shot' | 'top'; shots: string[]; t0: number; t1: number; fps: number; frames: number; labels: boolean; /** No shot and second in the corner. */ bare?: true; have?: number[]; around?: [number, number, number]; alone?: { clip: string; version: number } | { asset: string; model?: string; version?: number; plain?: true } }

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init), body = await r.json().catch(() => null);
  if (!r.ok) throw new ApiError(r.status, body?.error ?? `The server answered ${r.status}.`);
  return body as T;
}
const post = <T,>(url: string, body: unknown) => call<T>(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
export interface Sharing { from: { project: string; name: string | null; entries: number }[]; news: News[] }
export interface Shareable { project: string; name: string; entries: { id: string; name: string; kind: string; type?: string; pictures: number; models: number; here: 'linked' | 'own' | null; onlyInScenes?: { setting: string; title: string; scenes: string[] }[] }[] }
const at = (id: string, what = '') => `/api/projects/${encodeURIComponent(id)}${what}`;

const inScene = (id: string, scene: string, what = '') => at(id, `/scenes/${encodeURIComponent(scene)}${what}`);

export const mediaUrl = (id: string, file: string) => `/api/media/${encodeURIComponent(id)}/${file.split('/').map(encodeURIComponent).join('/')}`;

export const saveUrl = (id: string, job: string) => at(id, `/save/${job}/file`);

export const api = {
  /** Starts to put a video together, asks how far it is, stops it or clears it away. */
  save: (id: string, what: SaveWhat) => post<SaveState>(at(id, '/save'), what),
  saveState: (id: string, job: string) => call<SaveState>(at(id, `/save/${job}`)),
  endSave: (id: string, job: string) => post<{ ok: true }>(at(id, `/save/${job}`), {}),
  sharing: (id: string) => call<Sharing>(at(id, '/shared')),
  shareable: (id: string, from: string) => call<Shareable>(at(id, `/shared/${encodeURIComponent(from)}`)),
  projects: () => call<{ id: string; name: string; kind: string }[]>('/api/projects'),
  create: (p: NewProject) => post<{ id: string }>('/api/projects', p),
  film: (id: string) => call<Film>(at(id)),
  remove: (id: string, actor: Actor, name: string) => post<{ key: string; path: string }>(at(id, '/delete'), { actor, name }),
  deleted: () => call<DeletedProject[]>('/api/trash'),
  restore: (key: string, actor: Actor) => post<{ id: string }>('/api/trash', { key, actor }),
  deletedScenes: (id: string) => call<DeletedScene[]>(at(id, '/trash')),
  restoreScene: (id: string, actor: Actor, key: string) => post<{ scene: string }>(at(id, '/trash'), { actor, key }),
  scene: (id: string, scene: string) => call<OpenScene>(inScene(id, scene)),
  /** How many things wait for this role in each scene. */
  waiting: (id: string, role: string) => call<Record<string, number>>(at(id, `/todo?count=1&role=${encodeURIComponent(role)}`)),
  act: (id: string, scene: string | null, rev: number, actor: Actor, action: Action) => post<Record<string, unknown>>(scene ? inScene(id, scene, '/act') : at(id, '/act'), { rev, actor, action }),
  preview: (id: string, scene: string, change: Change) => post<{ layers: Layer[]; affected: { shot: string }[]; film?: Reach[] }>(inScene(id, scene, '/preview'), { change }),
  breakdown: (id: string, scene: string) => call<{ script: string; clips: ClipParts[] }>(inScene(id, scene, '/breakdown')),
  /** Another version of the previs of a clip, as a scene of its own from 0 on. `t0` = where it began in its scene. */
  previs: (id: string, scene: string, clip: string, version: number) => call<{ scene: Scene; t0: number; version: ClipVersion }>(inScene(id, scene, `/previs/${encodeURIComponent(clip)}?version=${version}`)),
  /** A 3D model by itself, seen through its check cameras. */
  model: (id: string, asset: string, model?: string, version?: number) => call<Scene>(at(id, `/model/${encodeURIComponent(asset)}?${new URLSearchParams({ ...(model ? { model } : {}), ...(version ? { version: String(version) } : {}) })}`)),
  /** What the open scene changed for itself on the models that stand in it. */
  ownChanges: (id: string, scene: string) => call<{ asset: string; as?: string; own: string[] }[]>(inScene(id, scene, '/models')),
  versions: (id: string, scene: string) => call<PrevisVersion[]>(inScene(id, scene, '/versions')),
  before: (id: string, scene: string, instruction: string) => call<SceneContent | null>(inScene(id, scene, `/before/${encodeURIComponent(instruction)}`)),
  renumberScenes: (id: string, actor: Actor) => post<{ renamed: Record<string, string> }>(at(id, '/act?renumber=scenes'), { actor }),
  undo: (id: string, actor: Actor, instruction: string) => post<{ undone: boolean; kept: string[] }>(at(id, '/undo'), { actor, instruction }),
  looking: (id: string, where: { actor: Actor; scene: string | null; clip: string | null; take: string | null; chosen: string | null; shot: string | null; t: number | null; version?: number; picked: string | null }) => post(at(id, '/looking'), where),
  voices: (id: string, scene: string) => call<Voices>(inScene(id, scene, '/voice')),
  providers: (id: string) => call<ProviderInfo[]>(at(id, '/providers')),
  tryVoice: (id: string, actor: Actor, provider: string, voice: string, who?: string) => post<{ file: string }>(at(id, '/voice'), who ? { actor, who } : { actor, provider, voice }),
  makeVoices: (id: string, scene: string, actor: Actor) => post<Voices>(inScene(id, scene, '/voice'), { actor }),
  inbox: (id: string) => call<{ path: string; files: string[] }>(at(id, '/inbox')),
  reference: (id: string, scene: string, shots: string[]) => post<Reference>(inScene(id, scene, '/reference'), { shots }),
  register: (id: string, scene: string, actor: Actor, file: string, request: string | null, shots?: string[]) => post<Registered>(inScene(id, scene, '/register'), { actor, file, request, shots }),
  deliver: (id: string, actor: Actor, template: string, scenes?: string[]) => post<Delivered>(at(id, '/deliver'), { actor, template, scenes }),
  reveal: (id: string, path: string) => post<{ ok: true }>(at(id, '/reveal'), { path }),
  grab: (id: string, scene: string, take: string, time: number, name: string) => post<{ file: string }>(inScene(id, scene, '/frame'), { take, time, name }),
  picture: (id: string, name: string, file: Blob) => call<{ file: string }>(at(id, `/picture?name=${encodeURIComponent(name)}`), { method: 'POST', body: file }),
  material: (id: string, name: string, file: Blob) => call<{ file: string }>(at(id, `/material?name=${encodeURIComponent(name)}`), { method: 'POST', body: file }),
  folder: (id: string, title: string) => call<{ path: string | null }>(at(id, `/folder?title=${encodeURIComponent(title)}`), { method: 'POST' }),
  /** Live updates. Returns the function that ends them. */
  listen(id: string, on: { change: (scene: string | null) => void; listening: (on: boolean) => void; render: (job: RenderJob) => void }): () => void {
    const s = new EventSource(at(id, '/stream'));
    s.addEventListener('change', e => on.change(JSON.parse((e as MessageEvent).data).scene));
    s.addEventListener('listening', e => on.listening(JSON.parse((e as MessageEvent).data).on));
    s.addEventListener('render', e => on.render(JSON.parse((e as MessageEvent).data)));
    // After a lost connection something may have changed unseen.
    let lost = false;
    s.onerror = () => { lost = true; };
    s.onopen = () => { if (lost) { lost = false; on.change(null); } };
    return () => s.close();
  },
  claim: (job: string, visible: boolean) => post<{ mine: boolean; retry?: number }>(`/api/jobs/${job}/claim`, { visible }),
  release: (job: string) => post<{ ok: boolean }>(`/api/jobs/${job}/release`, {}),
  frame: (job: string, n: number, jpg: Blob) => call(`/api/jobs/${job}/frame/${n}`, { method: 'POST', body: jpg }),
  jobDone: (job: string) => post(`/api/jobs/${job}/done`, {}),
};
