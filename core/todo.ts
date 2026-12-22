// What is waiting for one person or agent right now. The inbox and the MCP server both show this list.
import type { Actor, Layer, ProjectData, Request, Take } from './types.ts';
import { can } from './permissions.ts';
import { shotsOf } from './changes.ts';
import { cutOf, shotStates } from './status.ts';

export type Todo =
  | { kind: 'request'; request: Request }
  /** New takes put forward, grouped by take. */
  | { kind: 'sign'; take: Take; shots: string[]; by: string; note: string }
  | { kind: 'cuts'; take: Take }
  /** Signed shots that one change opened again. */
  | { kind: 'reopened'; shots: string[]; changed: Layer[]; by: string; time: string; note: string; wording?: boolean };

/** May this actor answer this request, going by role and loans? Cost limits included. */
export function canDecide(data: ProjectData, actor: Actor, r: Request, now?: string): boolean {
  if (r.kind === 'change') return can(data.project, actor, 'approve', { layer: r.layer, within: shotsOf(data, r.change) }, now).ok;
  if (r.kind === 'playbook') return can(data.project, actor, 'review', {}, now).ok;
  return can(data.project, actor, 'spend', { within: r.redo.map(s => `${data.scene.id}/${s}`), cost: r.cost }, now).ok;
}

export function todoFor(data: ProjectData, actor: Actor, states = shotStates(data), now?: string): Todo[] {
  const out: Todo[] = [], open = data.requests.filter(r => r.status === 'open');
  for (const request of open) if (canDecide(data, actor, request, now)) out.push({ kind: 'request', request });

  const review = can(data.project, actor, 'review', {}, now).ok, sign = can(data.project, actor, 'sign', {}, now).ok;
  if (sign) {
    const groups = new Map<string, Extract<Todo, { kind: 'sign' }>>();
    for (const [shot, s] of Object.entries(states)) {
      const c = s.entry.candidate;
      if (!c || !s.candidate || !cutOf(s.candidate, shot)) continue;
      const g = groups.get(c.take) ?? { kind: 'sign' as const, take: s.candidate, shots: [], by: c.by, note: c.note };
      g.shots.push(shot);
      groups.set(c.take, g);
    }
    out.push(...groups.values());
  }
  if (review || sign) {
    const groups = new Map<string, Extract<Todo, { kind: 'reopened' }>>();
    for (const [shot, { status, changed, entry: { reopened: r } }] of Object.entries(states)) {
      if (status !== 'stale') continue;
      // Out of date without a record of who changed it: an older take, or one put forward before the change.
      if (!r) { const g = groups.get('unknown') ?? { kind: 'reopened' as const, shots: [], changed: [], by: '', time: '', note: '' }; g.shots.push(shot); g.changed = [...new Set([...g.changed, ...changed])]; groups.set('unknown', g); continue; }
      // Changes of wording come in many small steps (a translation): one card for all of them.
      const key = r.wording ? `wording ${r.by}` : `${r.by} ${r.time} ${changed.join()}`, g = groups.get(key) ?? { kind: 'reopened' as const, shots: [], changed: [], by: r.by, time: r.time, note: r.wording ? '' : r.note, ...(r.wording ? { wording: true } : {}) };
      g.shots.push(shot);
      g.changed = [...new Set([...g.changed, ...changed])];
      groups.set(key, g);
    }
    out.push(...groups.values());
  }
  return out;
}
