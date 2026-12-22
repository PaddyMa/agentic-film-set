// Media organisation (the DIT's desk): how files are named and filed, and what goes on the timeline.
import type { Cut, DeliveryTemplate, ProjectData, Take } from './types.ts';
import { cutOf, entryOf, shotStates } from './status.ts';
import { slate } from './numbering.ts';

export const DELIVERY_TEMPLATES: DeliveryTemplate[] = [
  {
    id: 'whole', name: 'Whole files', mode: 'whole', handles: 0,
    folder: '{project}_{date}',
    selects: '01_Selects/{scene}/{project}_{slate}_{model}_{take}',
    alternates: '02_Alternates/{scene}/{look}/{project}_{slate}_{model}_{take}',
    references: '03_References/{layer}/{name}',
    previs: '04_Previs/{project}_{scene}_previs',
  },
  {
    id: 'shots', name: 'One file per shot', mode: 'shots', handles: 0.5,
    folder: '{project}_{date}_shots',
    selects: '01_Selects/{scene}/{project}_{slate}_{model}_{take}',
    alternates: '02_Alternates/{scene}/{shot}/{project}_{slate}_{model}_{take}',
    references: '03_References/{layer}/{name}',
    previs: '04_Previs/{project}_{scene}_previs',
  },
];

/** `slate` = scene number and shot, S02A05c; for a whole clip the first and last, S02A05a-A05f. */
export const TOKENS = ['project', 'scene', 'shot', 'shots', 'slate', 'model', 'take', 'look', 'layer', 'name', 'status', 'date'] as const;
type Token = (typeof TOKENS)[number];

// ---------- Names ----------

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** Letters, digits, dash and underscore only, so every system and editing program accepts it. */
export function safeName(s: string): string {
  const out = s.normalize('NFKC').replace(/[\s.]+/g, '-').replace(/[^\p{L}\p{N}_-]+/gu, '').replace(/-{2,}/g, '-').replace(/^[-_]+|[-_]+$/g, '').slice(0, 80);
  return RESERVED.test(out) ? `${out}_` : out || 'untitled';
}

export function fillPattern(pattern: string, values: Partial<Record<Token, string>>): string {
  return pattern.split('/')
    .map(part => safeName(part.replace(/\{(\w+)\}/g, (_m, k: string) => safeName(values[k as Token] ?? 'none'))))
    .join('/');
}

export function checkTemplate(t: DeliveryTemplate): string[] {
  const out: string[] = [];
  if (!/^[a-z0-9-]{1,40}$/.test(t?.id)) return ['the id uses small letters, digits and dashes'];
  if (typeof t.name !== 'string' || !t.name.trim() || t.name.length > 60) out.push('it needs a short name');
  if (t.mode !== 'whole' && t.mode !== 'shots') out.push('the mode is "whole" or "shots"');
  if (!Number.isFinite(t.handles) || t.handles < 0 || t.handles > 5) out.push('handles are between 0 and 5 seconds');
  const patterns = { folder: t.folder, selects: t.selects, alternates: t.alternates, references: t.references, previs: t.previs };
  for (const [k, v] of Object.entries(patterns)) {
    if (v === null && k !== 'folder' && k !== 'selects') continue; // null = leave this kind out
    if (typeof v !== 'string' || !v.trim() || v.length > 200) { out.push(`${k}: pattern missing or too long`); continue; }
    if (k === 'folder' && v.includes('/')) out.push('folder: one folder only, no "/"');
    for (const [, name] of v.matchAll(/\{([^}]*)\}/g)) if (!(TOKENS as readonly string[]).includes(name)) out.push(`${k}: unknown token {${name}}`);
    if (v.split('/').some(p => !p.trim() || /^\.+$/.test(p.trim()))) out.push(`${k}: empty or dotted folder name`);
  }
  if (t.mode === 'shots' && typeof t.selects === 'string' && !t.selects.includes('{shot}') && !t.selects.includes('{slate}')) out.push('selects: use {slate} or {shot}, or every shot gets the same name');
  return out;
}

// ---------- Plan ----------

export interface DeliveryFile {
  scene: string;
  /** Path inside the package, with extension. */
  to: string;
  /** Path inside media/. */
  from: string;
  kind: 'select' | 'alternate' | 'reference' | 'previs';
  take: string | null;
  /** The piece to cut out, in seconds. null = copy the file untouched. */
  piece: { in: number; out: number } | null;
}
/** Frames. `in`/`out` count inside the file, `at` on the timeline. */
export interface DeliveryClip { scene: string; shot: string; file: string; in: number; out: number; at: number; track: number; name: string; take?: string }
/** A note at a frame of the timeline, so the editor sees it in Premiere or Resolve. `kind`: a person's note, an agent's check, or an instruction. */
export interface Marker { at: number; name: string; note: string; kind: 'note' | 'qc' | 'instruction' }
export interface DeliveryPlan {
  folder: string;
  files: DeliveryFile[];
  clips: DeliveryClip[];
  markers: Marker[];
  /** Length of the edit, in frames. */
  frames: number;
  warnings: string[];
}

const ext = (f: string) => /\.[a-z0-9]+$/i.exec(f)?.[0].toLowerCase() ?? '';

/** `previsFile` is a clip of the whole scene, in scene time. `hasOriginal` says which originals are on this computer. */
export function deliveryPlan(data: ProjectData, tpl: DeliveryTemplate, date: string, previsFile: string | null, hasOriginal: (file: string) => boolean = () => true): DeliveryPlan {
  const problems = checkTemplate(tpl);
  if (problems.length) throw new Error(problems.join('; '));
  const { project, scene, takes, settings } = data, sid = scene.id, fps = project.fps, still = project.kind === 'still', states = shotStates(data);
  const files: DeliveryFile[] = [], clips: DeliveryClip[] = [], warnings: string[] = [], taken = new Set<string>();
  const frame = (s: number) => Math.round(s * fps);
  const unique = (path: string, e: string) => {
    let to = path + e;
    for (let n = 2; taken.has(to.toLowerCase()); n++) to = `${path}_${n}${e}`;
    taken.add(to.toLowerCase());
    return to;
  };
  const source = (t: Take) => (t.original && hasOriginal(t.original) ? t.original : t.file!);
  const values = (t: Take, shot: string | null) => {
    const ids = t.cuts.flatMap(c => c.shot ?? []);
    return {
      project: project.id, scene: sid, date, model: t.model ?? 'unknown', take: `T${String(takes.indexOf(t) + 1).padStart(2, '0')}`, look: t.look ?? 'none',
      shot: shot ?? ids.join('-'), shots: ids.length > 1 ? `${ids[0]}-${ids[ids.length - 1]}` : ids[0] ?? 'none',
      slate: slate(project, sid, shot ?? (ids.length > 1 ? `${ids[0]}-${ids[ids.length - 1]}` : ids[0] ?? '')),
      status: shot ? states[shot].status : 'mixed',
    };
  };

  /** The delivered file that holds one shot of a take, and where the shot sits inside it. */
  const place = (t: Take, cut: Cut, kind: 'select' | 'alternate') => {
    const from = source(t), pattern = kind === 'select' ? tpl.selects : tpl.alternates!;
    if (tpl.mode === 'whole' || still) {
      const known = files.find(f => f.take === t.id);
      if (known) return { to: known.to, in: cut.in, out: cut.out };
      const to = unique(fillPattern(pattern, values(t, still ? cut.shot : null)), ext(from));
      files.push({ scene: sid, to, from, kind, take: t.id, piece: null });
      return { to, in: cut.in, out: cut.out };
    }
    const a = Math.max(0, frame(cut.in - tpl.handles) / fps), b = Math.min(t.duration ?? Infinity, frame(cut.out + tpl.handles) / fps);
    const to = unique(fillPattern(pattern, values(t, cut.shot)), '.mp4');
    files.push({ scene: sid, to, from, kind, take: t.id, piece: { in: a, out: b } });
    return { to, in: cut.in - a, out: cut.out - a };
  };

  // Track 1: the rough cut. The signed take of each shot, else the one put forward. Fine cutting is the editor's.
  const slots: { shot: string; at: number; frames: number; take: Take; in: number }[] = [];
  let at = 0;
  for (const s of scene.shots) {
    const { status } = states[s.id], take = states[s.id].take ?? states[s.id].candidate, cut = cutOf(take, s.id);
    if (!take?.file || !cut) { warnings.push(`${s.id} has no take. It is left out.`); continue; }
    if (status !== 'locked') warnings.push(`${s.id} is not signed yet (${status}).`);
    if (source(take) !== take.original) warnings.push(`${s.id}: the original of ${take.id} is not on this computer. Using the small copy.`);
    const p = place(take, cut, 'select');
    if (still) continue;
    const a = frame(p.in), n = Math.max(1, frame(p.out) - a);
    clips.push({ scene: sid, shot: s.id, file: p.to, in: a, out: a + n, at, track: 1, name: `${s.id} ${take.id}`, take: take.id });
    slots.push({ shot: s.id, at, frames: n, take, in: cut.in });
    at += n;
  }

  // Notes as markers: on a take at its second, on a shot at scene time, and the instructions given on a shot.
  const markers: Marker[] = [], put = (shot: string, seconds: (slot: typeof slots[number]) => number, m: Omit<Marker, 'at'>) => {
    const slot = slots.find(x => x.shot === shot);
    if (!slot) return;
    markers.push({ ...m, at: slot.at + Math.min(slot.frames - 1, Math.max(0, frame(seconds(slot)))) });
  };
  const shotOf = (id: string) => scene.shots.find(x => x.id === id);
  for (const c of data.comments) {
    const kind = c.by.kind === 'agent' ? 'qc' as const : 'note' as const, m = { kind, name: `${kind === 'qc' ? 'QC' : 'Note'} · ${c.by.name}${c.resolvedBy ? ' · done' : ''}`, note: c.text };
    if (c.take) { const owner = slots.find(x => x.shot === c.shot); if (owner && owner.take.id === c.take) put(c.shot, x => c.t - x.in, m); else put(c.shot, () => 0, { ...m, name: `${m.name} · on ${c.take}` }); }
    else { const s = shotOf(c.shot); if (s) put(c.shot, () => c.t - s.t0, m); }
  }
  for (const x of data.instructions) {
    if (x.scene !== sid || !x.shot || x.state === 'undone') continue;
    const s = shotOf(x.shot);
    if (s) put(x.shot, () => (x.t ?? s.t0) - s.t0, { kind: 'instruction', name: `Instruction · ${x.by.name} · ${x.state}`, note: x.text });
  }
  markers.sort((a, b) => a.at - b.at);

  // Tracks above: other takes in the same look, then the previs. Other looks go in the folder only.
  let track = 1;
  if (tpl.alternates) for (const t of takes) {
    // Takes put aside are not delivered.
    if (!t.file || t.void) continue;
    const row: DeliveryClip[] = [];
    for (const cut of t.cuts) {
      if (!cut.shot || slots.find(x => x.shot === cut.shot)?.take.id === t.id) continue;
      const p = place(t, cut, 'alternate'), slot = slots.find(x => x.shot === cut.shot);
      if (t.look !== project.look || !slot) continue;
      const a = frame(p.in);
      row.push({ scene: sid, shot: cut.shot, file: p.to, in: a, out: Math.max(a + 1, Math.min(frame(p.out), a + slot.frames)), at: slot.at, track: track + 1, name: `${cut.shot} ${t.id}`, take: t.id });
    }
    if (row.length) { track++; clips.push(...row); }
  }
  if (previsFile && tpl.previs) {
    const to = unique(fillPattern(tpl.previs, { project: project.id, scene: sid, date }), ext(previsFile));
    files.push({ scene: sid, to, from: previsFile, kind: 'previs', take: null, piece: null });
    for (const slot of slots) {
      const s = scene.shots.find(x => x.id === slot.shot)!, a = frame(s.t0);
      clips.push({ scene: sid, shot: s.id, file: to, in: a, out: Math.max(a + 1, Math.min(frame(s.t1), a + slot.frames)), at: slot.at, track: track + 1, name: `${s.id} previs` });
    }
  }
  if (tpl.references) for (const s of settings) for (const f of s.images) {
    if (files.some(x => x.from === f)) continue;
    const name = [f.replace(/^.*\//, '').replace(/\.\w+$/, ''), s.views?.[f]].filter(Boolean).join(' ');
    files.push({ scene: sid, to: unique(fillPattern(tpl.references, { project: project.id, scene: sid, date, layer: s.layer, name }), ext(f)), from: f, kind: 'reference', take: null, piece: null });
  }
  return { folder: fillPattern(tpl.folder, { project: project.id, date }), files, clips, markers, frames: at, warnings };
}

/**
 * The same for several scenes in story order, on one timeline. Each scene has its takes on the same tracks:
 * 1 the edit, then the alternates, then the previs.
 */
export function filmPlan(scenes: ProjectData[], tpl: DeliveryTemplate, date: string, previsOf: (scene: string) => string | null, hasOriginal?: (file: string) => boolean): DeliveryPlan {
  const out: DeliveryPlan = { folder: '', files: [], clips: [], markers: [], frames: 0, warnings: [] }, taken = new Set<string>(), several = scenes.length > 1;
  for (const d of scenes) {
    const p = deliveryPlan(d, tpl, date, previsOf(d.scene.id), hasOriginal), names = new Map<string, string>();
    for (const f of p.files) {
      // A picture that several scenes use is packed once.
      if (f.kind === 'reference' && out.files.some(x => x.from === f.from)) continue;
      let to = f.to;
      for (let n = 2; taken.has(to.toLowerCase()); n++) to = f.to.replace(/(\.\w+)?$/, `_${n}$1`);
      taken.add(to.toLowerCase()); names.set(f.to, to);
      out.files.push({ ...f, to });
    }
    out.clips.push(...p.clips.map(c => ({ ...c, file: names.get(c.file)!, at: c.at + out.frames, name: several ? `${c.scene} ${c.name}` : c.name })));
    out.markers.push(...p.markers.map(m => ({ ...m, at: m.at + out.frames, name: several ? `${d.scene.id} ${m.name}` : m.name })));
    out.warnings.push(...p.warnings.map(w => (several ? `${d.scene.id} ${w}` : w)));
    out.folder = p.folder; out.frames += p.frames;
  }
  return out;
}

// ---------- Manifest ----------

/** Quotes a cell, and keeps spreadsheets from reading it as a formula. */
const cell = (v: unknown) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};

export function manifestCsv(scenes: ProjectData[], plan: DeliveryPlan): string {
  const rows: unknown[][] = [['file', 'kind', 'scene', 'shot', 'in_frame', 'out_frame', 'edit_start_frame', 'track', 'take', 'model', 'cost', 'signed_by', 'source']];
  for (const f of plan.files) {
    const data = scenes.find(d => d.scene.id === f.scene)!, t = data.takes.find(x => x.id === f.take), used = plan.clips.filter(c => c.file === f.to);
    for (const c of used.length ? used : [null]) {
      const entry = c && entryOf(data.board, c.shot);
      rows.push([f.to, f.kind, f.kind === 'reference' ? null : f.scene, c?.shot, c?.in, c?.out, c?.at, c ? `V${c.track}` : null, f.take, t?.model, t?.cost, entry && entry.take === f.take ? entry.signedBy : null, f.from]);
    }
  }
  return '\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
