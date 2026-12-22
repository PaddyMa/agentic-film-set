import type { Actor, Delegation, Layer, LayerPermission, Lendable, Project, ProjectPermission, Role } from './types.ts';
import { LAYER_PERMISSIONS, LENDABLE } from './types.ts';
import { ROLE_PRESETS } from './roles.ts';

export type Permission = LayerPermission | ProjectPermission;
/** `within` = the shots it is about, as "scene/shot". */
export interface Scope { layer?: Layer; within?: string[]; cost?: number }
export interface Verdict { ok: boolean; reason: string; delegation?: Delegation }

export const roleOf = (project: Project, id: string): Role | undefined => project.roles.find(r => r.id === id);

export function roleHas(role: Role | undefined, p: Permission, layer?: Layer): boolean {
  if (!role) return false;
  // A layer added after the project was made: the role keeps what its preset has there, or may look and comment.
  if ((LAYER_PERMISSIONS as readonly string[]).includes(p)) return !!layer && !!(role.layers[layer] ?? ROLE_PRESETS.find(r => r.id === role.id)?.layers[layer] ?? ['view', 'comment']).includes(p as LayerPermission);
  return role.project.includes(p as ProjectPermission);
}

/** Names of the roles that hold a permission, for messages like "ask Art Director". */
export const holders = (project: Project, p: Permission, layer?: Layer): string[] =>
  project.roles.filter(r => r.id !== 'solo' && roleHas(r, p, layer)).map(r => r.name);

function covers(d: Delegation, s: Scope, now: string): string | null {
  if (d.revoked) return 'it was revoked';
  if (d.expires && d.expires <= now) return 'it has expired';
  if (d.layers.length && (!s.layer || !d.layers.includes(s.layer))) return `it does not cover ${s.layer}`;
  if (d.within.length && !(s.within?.length && s.within.every(id => d.within.includes(id) || d.within.includes(id.split('/')[0])))) return 'it does not cover these shots';
  if (d.maxCost !== null && d.spent + (s.cost ?? 0) > d.maxCost) return `only ${d.maxCost - d.spent} is left of the ${d.maxCost} limit`;
  return null;
}

export function can(project: Project, actor: Actor, p: Permission, scope: Scope = {}, now = new Date().toISOString()): Verdict {
  const role = roleOf(project, actor.role);
  if (!role) return { ok: false, reason: `There is no role "${actor.role}".` };
  const what = scope.layer ? `${p} on ${scope.layer}` : p;
  if (actor.kind === 'human' || p === 'view' || p === 'comment' || p === 'edit')
    return roleHas(role, p, scope.layer) ? { ok: true, reason: '' } : { ok: false, reason: `${role.name} has no "${what}" permission.` };
  if (!(LENDABLE as readonly string[]).includes(p)) return { ok: false, reason: `Agents can never "${p}". A person has to do it.` };
  const lent = project.delegations.filter(d => d.role === actor.role && d.permission === p);
  const good = lent.find(d => !covers(d, scope, now));
  if (good) return { ok: true, reason: '', delegation: good };
  return { ok: false, reason: lent.length ? `The delegation does not allow this: ${covers(lent[lent.length - 1], scope, now)}.` : `Nobody has lent "${what}" to agents working for ${role.name}.` };
}

export const isLendable = (p: string): p is Lendable => (LENDABLE as readonly string[]).includes(p);
