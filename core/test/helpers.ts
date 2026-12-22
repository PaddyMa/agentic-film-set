import { readFileSync } from 'node:fs';
import type { Actor, ModelProfile, ProjectData } from '../types.ts';
import { act, type Action, type Outcome } from '../actions.ts';
import { blankScene } from '../changes.ts';

const root = new URL('../../', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), 'utf8');
export const models: ModelProfile[] = JSON.parse(read('models.json'));

export function load(id = 'alley', scene = 's01'): ProjectData {
  const j = (f: string) => JSON.parse(read(`projects/${id}/seed/${f}.json`)), s = (f: string) => j(`scenes/${scene}/${f}`);
  return {
    project: j('project'), library: j('library'), settings: j('settings'), instructions: j('instructions'), playbook: read(`projects/${id}/seed/playbook.md`),
    scene: s('scene'), takes: s('takes'), board: s('board'), requests: s('requests'), comments: s('comments'), snapshots: s('snapshots'),
  };
}
/** A film with nothing in it, and one empty scene. */
export function blank(kind: 'video' | 'still' = 'video'): ProjectData {
  const { project } = load();
  return { project: { ...project, id: 'new', name: 'New', kind, look: '', scenes: [{ id: 's01', name: 'One' }] }, library: [], settings: [], instructions: [], playbook: '', scene: blankScene('s01'), takes: [], board: {}, requests: [], comments: [], snapshots: {} };
}

export const human = (role: string): Actor => ({ kind: 'human', name: role, role });
export const agent = (role: string): Actor => ({ kind: 'agent', name: 'claude', role });

/** Plays actions one after another and keeps the state. */
export class Play {
  data: ProjectData;
  events: unknown[] = [];
  private n = 0;
  last!: Outcome;
  constructor(from?: string | ProjectData) { this.data = typeof from === 'object' ? from : load(from); }
  do(actor: Actor, action: Action, now = '2026-12-22T00:00:00.000Z', instruction?: string): Record<string, unknown> {
    const o = (this.last = act(this.data, actor, action, { now, id: () => `x${++this.n}`, models, instruction }));
    this.data = o.data;
    this.events.push(...o.events);
    return o.result;
  }
}
