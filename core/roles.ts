import type { Layer, LayerPermission, Role } from './types.ts';
import { LAYERS, PROJECT_PERMISSIONS } from './types.ts';

const OWN: LayerPermission[] = ['view', 'comment', 'edit', 'approve'];

/** Everyone can see and comment on every layer. `own` lists the layers they run, `edit` the ones they may only edit. */
function role(id: string, name: string, own: Layer[], project: Role['project'] = [], edit: Layer[] = []): Role {
  const layers: Role['layers'] = {};
  for (const l of LAYERS) layers[l] = own.includes(l) ? [...OWN] : ['view', 'comment', ...(edit.includes(l) ? ['edit' as const] : [])];
  return { id, name, layers, project };
}

/** Starting presets. A project may change, add or remove any of them. */
export const ROLE_PRESETS: Role[] = [
  role('solo', 'Solo', [...LAYERS], [...PROJECT_PERMISSIONS]),
  role('director', 'Director', ['blocking', 'look', 'sound'], ['sign', 'manage']),
  role('ad', 'Assistant Director', [], [], ['blocking']),
  role('dp', 'Cinematographer', ['camera', 'lighting']),
  role('art', 'Art Director', ['art', 'styling']),
  role('editor', 'Editor', ['edit']),
  role('sound', 'Sound Designer', ['sound']),
  role('gensup', 'Generation Supervisor', [], ['review'], ['edit']),
  role('producer', 'Producer', [], ['spend']),
  role('dit', 'DIT', [], ['organize']),
];
