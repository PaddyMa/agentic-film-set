// Talks to the local server for the MCP tools: which project and scene is meant, and for whom the agent works.
import type { Action } from '../core/actions.ts';
import type { Actor, Event, FilmData, ModelProfile, ProjectData, SceneData } from '../core/types.ts';
import type { SceneLine } from '../server/store.ts';

export const URL_BASE = (process.env.FILMSET_URL ?? 'http://127.0.0.1:5180').replace(/\/$/, '');
/** Set in the MCP settings to tie this agent to one role. Otherwise it works for whoever is at the page. */
export const FIXED_ROLE = process.env.FILMSET_ROLE;

export type Film = FilmData & { outline: SceneLine[]; next: number; models: ModelProfile[]; ffmpeg: boolean; folder: string };
export type Looking = { project: string; actor: Actor; scene: string | null; shot: string | null; t: number | null; picked: string | null };

export async function call<T>(path: string, body?: unknown): Promise<T> {
  let r: Response;
  try { r = await fetch(`${URL_BASE}/api/${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); }
  catch { throw new Error(`The project server is not running at ${URL_BASE}. Start it with "npm start" in the agentic-film-set folder, and keep it running.`); }
  const out = await r.json().catch(() => null);
  if (!r.ok) throw new Error(out?.error ?? `The server answered ${r.status}.`);
  return out as T;
}
export const at = (project: string, ...rest: string[]) => ['projects', project, ...rest].map(encodeURIComponent).join('/');
export const looking = () => call<Looking | null>('looking');
export const film = (project: string) => call<Film>(at(project));

/** Without a name: the project from the settings, the one open in the page, or the only one there is. */
export async function projectId(given?: string): Promise<string> {
  const named = given ?? process.env.FILMSET_PROJECT ?? (await looking())?.project;
  if (named) return named;
  const all = await call<{ id: string }[]>('projects');
  if (all.length === 1) return all[0].id;
  throw new Error(`Say which project: ${all.map(p => p.id).join(', ') || 'there is none yet, create_project makes one'}.`);
}

export async function who(project: string, instruction?: string): Promise<Actor> {
  let role = FIXED_ROLE;
  if (!role && instruction) role = (await film(project)).instructions.find(x => x.id === instruction)?.by.role;
  if (!role) { const l = await looking(); if (l?.project === project) role = l.actor.role; }
  return { kind: 'agent', name: process.env.FILMSET_NAME ?? 'agent', role: role ?? 'solo' };
}

/** The versions this agent has seen, so a change on top of something newer is caught. */
export const seen = new Map<string, number>();

export interface Open { project: string; scene: string; data: ProjectData; events: Event[]; models: ModelProfile[] }
/** `any` = it is about the whole film, so any scene will do. */
export async function open(a: { project?: string; scene?: string }, any = false): Promise<Open> {
  const project = await projectId(a.project), f = await film(project), all = f.project.scenes;
  let scene = a.scene ?? (all.length === 1 ? all[0].id : null);
  if (!scene) { const l = await looking(); scene = l?.project === project ? l.scene : null; }
  if (!scene && any && all.length) scene = all[0].id;
  if (!scene) throw new Error(all.length ? `Say which scene: ${all.slice(0, 20).map(s => s.id).join(', ')}${all.length > 20 ? ` and ${all.length - 20} more, see get_project` : ''}.` : 'This film has no scene yet. Make one with edit_film: {"type":"sceneAdd","scene":{"name":"..."}}.');
  const s = await call<{ data: SceneData; events: Event[] }>(at(project, 'scenes', scene));
  seen.set(project, f.project.rev); seen.set(`${project}/${scene}`, s.data.scene.rev);
  return { project, scene, data: { ...f, ...s.data }, events: s.events, models: f.models };
}

export type Did = Record<string, unknown> & { rev: number; filmRev: number };
export async function act(project: string, scene: string | null, action: Action, instruction?: string, rev: number | null = null): Promise<Did> {
  return call<Did>(scene ? at(project, 'scenes', scene, 'act') : at(project, 'act'), { rev, actor: await who(project, instruction), action, instruction });
}
