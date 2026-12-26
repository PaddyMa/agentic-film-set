// Two projects, one library. A project takes people, places and things over from another one, with the pictures and
// models in use there, and remembers what it took. The owner goes on working; the other hears that there is something
// newer and changes only when somebody says so.
import type { Asset, Change, Linked, Model, ModelVersion, PictureVersion, ProjectData, Setting } from './types.ts';
import { pictureNow, picturesOf, usePicture, type Stamp } from './assets.ts';
import { canonical, hash } from './fingerprint.ts';

type Library = Pick<ProjectData, 'library' | 'settings'>;
/** What another project hands over: each entry with the version in use there and nothing about how it is worked on. */
export interface Handed { assets: Asset[]; settings: Setting[]; /** Files that got another name here, because theirs was taken. */ files?: Record<string, string> }
type Take = Extract<Change, { op: 'share.take' }>;

const ABOUT = ['name', 'type', 'figure'] as const;
const same = (a: unknown, b: unknown) => canonical(a ?? null) === canonical(b ?? null);
const about = (a: Asset): Pick<Asset, 'name' | 'type' | 'figure'> => ({ name: a.name, ...(a.type ? { type: a.type } : {}), ...(a.figure ? { figure: a.figure } : {}) });
/** Changes when the words, the pictures or the version in use change. */
export const settingPrint = (s: Setting): string => hash(canonical([s.layer, s.title, s.text, s.images, s.views ?? null, pictureNow(s)?.n ?? null]));
const styles = (s: Setting) => ['art', 'styling'].includes(s.layer);

export function handOver(owner: Library, ids: string[]): Handed {
  const assets = ids.map(id => {
    const a = owner.library.find(x => x.id === id);
    if (!a) throw new Error(`that project's library has no "${id}"`);
    return { id, kind: a.kind, ...about(a), ...(a.voice ? { voice: a.voice } : {}), ...(a.models?.length ? { models: a.models.map((m): Model => ({ id: m.id, ...(m.name ? { name: m.name } : {}), current: m.current, versions: m.versions.filter(v => v.n === m.current) })) } : {}) } as Asset;
  });
  return { assets, settings: owner.settings.filter(s => styles(s) && s.appliesTo.some(a => ids.includes(a))).map(s => { const { linked: _l, versions, version: _v, ...rest } = s, now = versions && pictureNow(s); return { ...rest, ...(now ? { versions: [now], version: now.n } : {}) }; }) };
}
/** Settings that only hold in some scenes there. The other project has scenes of its own, so somebody has to say in which. */
export const bound = (h: Handed): Setting[] => h.settings.filter(s => s.scenes?.length);

/** Every file it needs, below media/. Versions of models are files of their own, next to it. */
export const filesIn = (v: unknown): string[] => [...new Set(JSON.stringify(v).match(/"(?:refs|models|previs|voice)\/[^"\\/]+\.\w+"/g)?.map(f => f.slice(1, -1)) ?? [])];
export const renamed = <T>(v: T, files: Record<string, string> = {}): T => (Object.keys(files).length ? JSON.parse(JSON.stringify(v), (_k, x) => (typeof x === 'string' && files[x] ? files[x] : x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).some(k => files[k]) ? Object.fromEntries(Object.entries(x).map(([k, y]) => [files[k] ?? k, y])) : x)) as T : v);

const nextNumber = (list: { n: number }[], n: number) => (list.some(v => v.n >= n) ? Math.max(...list.map(v => v.n)) + 1 : n);

/** Takes entries over, or their newer state. Voices, names and figures that were set here stay; older versions stay beside the new one. */
export function taken(data: Library, c: Take, stamp: Stamp): { assets: Asset[]; settings: Setting[]; left: string[] } {
  if (!c.content) throw new Error('what the other project hands over is missing');
  const { files } = c.content, left: string[] = [], waits = (v?: { settled?: unknown }) => !!v?.settled && stamp.kind === 'agent';
  const assets = c.content.assets.map((x): Asset => {
    const old = data.library.find(a => a.id === x.id), { models: theirs = [], voice, ...rest } = x, from: Linked = { project: c.from, id: x.id };
    if (old && old.kind !== x.kind && (old.kind === 'place' || x.kind === 'place')) throw new Error(`"${x.id}" is a ${old.kind} here and a ${x.kind} in ${c.from}. Give one of them another id first`);
    const linked: Linked = { ...from, took: about(x) };
    if (!old) return { ...rest, ...(voice ? { voice: renamed(voice, files) } : {}), ...(theirs.length ? { models: theirs.map(m => ({ ...renamed(m, files), linked: { ...from, version: m.current } })) } : {}), linked };
    // An entry that was here before keeps its name and its grey figure, also when it has none: the scenes it stands in look as they did.
    const took = old.linked?.took, kept = Object.fromEntries(ABOUT.map(k => [k, took ? (same(old[k], took[k]) ? x[k] : old[k]) : k === 'type' ? old.type ?? x.type : old[k]]).filter(([, v]) => v !== undefined));
    const models = [...old.models ?? []];
    for (const m of theirs) {
      const at = models.findIndex(o => o.id === m.id), here = models[at], v = renamed(m.versions[0], files), link: Linked = { ...from, version: m.current };
      if (!here) { models.push({ ...m, versions: [v], linked: link }); continue; }
      const there = here.versions.find(o => o.file === v.file);
      if (there && here.linked?.version === m.current) continue;
      const n = there?.n ?? nextNumber(here.versions, v.n), versions: ModelVersion[] = there ? here.versions : [...here.versions, { ...v, n }];
      models[at] = { ...here, versions, current: waits(here.versions.find(o => o.n === here.current)) ? here.current : n, linked: link };
    }
    const { name: _n, type: _t, figure: _f, linked: _l, models: _m, ...own } = old;
    return { ...own, ...(kept as Pick<Asset, 'name'>), ...(models.length ? { models } : {}), linked };
  });
  const known = new Set([...data.library.map(a => a.id), ...assets.map(a => a.id)]), settings: Setting[] = [];
  for (const raw of c.content.settings) {
    const old = data.settings.find(s => s.id === raw.id), scenes = c.scenes?.[raw.id] ?? old?.scenes;
    if (raw.scenes?.length && !scenes?.length) { left.push(raw.id); continue; }
    if (old && old.layer !== raw.layer) throw new Error(`the setting "${raw.id}" belongs to ${old.layer} here and to ${raw.layer} in ${c.from}. Give one of them another id first`);
    const print = settingPrint(raw), { scenes: _s, ...x } = renamed(raw, files), v: PictureVersion | undefined = pictureNow(x), linked: Linked = { project: c.from, id: x.id, ...(v ? { version: v.n } : {}), print };
    const appliesTo = [...new Set([...(old?.appliesTo ?? []), ...x.appliesTo.filter(a => known.has(a))])], where = scenes?.length ? { scenes } : {};
    if (!old) { settings.push({ ...x, appliesTo, ...where, linked }); continue; }
    if (old.linked?.print === print) { settings.push({ ...old, appliesTo, ...where }); continue; }
    if (!v) { settings.push({ ...old, appliesTo, ...where, ...(waits(pictureNow(old)) ? {} : { title: x.title, text: x.text }), linked }); continue; }
    const all = picturesOf(old), twin = all.find(o => same([o.images, o.text], [v.images, v.text])), n = twin?.n ?? nextNumber(all, v.n), versions = twin ? all : [...all, { ...v, n, time: v.time || stamp.time, by: v.by || c.from }];
    const next: Setting = { ...old, appliesTo, ...where, versions, version: pictureNow(old)?.n ?? n, linked };
    settings.push(waits(pictureNow(old)) ? next : { ...usePicture(next, n), title: x.title });
  }
  return { assets, settings, left };
}

/** Makes entries the project's own: nothing is heard from the other project about them any more. */
export function madeOwn(data: Library, ids: string[]): { assets: Asset[]; settings: Setting[] } {
  const cut = <T extends { linked?: Linked }>({ linked: _l, ...x }: T) => x as T;
  return {
    assets: ids.map(id => { const a = data.library.find(x => x.id === id); if (!a) throw new Error(`the library has no "${id}"`); return cut({ ...a, ...(a.models ? { models: a.models.map(cut) } : {}) }); }),
    settings: data.settings.filter(s => s.linked && s.appliesTo.some(a => ids.includes(a))).map(cut),
  };
}

export interface News { asset: string; name: string; from: string; /** about = name, kind or the grey figure. */ what: 'pictures' | 'model' | 'about' | 'gone'; id?: string; title?: string; have?: number; now?: number; why?: string; by?: string; time?: string }
/** What changed in the project the entries came from since they were taken over. */
export function news(data: Library, from: string, owner: Library): News[] {
  const out: News[] = [];
  for (const a of data.library.filter(x => x.linked?.project === from)) {
    const is = { asset: a.id, name: a.name, from }, there = owner.library.find(x => x.id === a.linked!.id);
    if (!there) { out.push({ ...is, what: 'gone' }); continue; }
    if (!same(about(there), a.linked!.took)) out.push({ ...is, what: 'about' });
    const of = (v?: { why: string; by: string; time: string }) => (v ? { ...(v.why ? { why: v.why } : {}), ...(v.by ? { by: v.by } : {}), ...(v.time ? { time: v.time } : {}) } : {});
    for (const m of there.models ?? []) {
      const have = a.models?.find(x => x.id === m.id)?.linked?.version;
      if (have !== m.current) out.push({ ...is, what: 'model', id: m.id, ...(m.name ? { title: m.name } : {}), ...(have ? { have } : {}), now: m.current, ...of(m.versions.find(v => v.n === m.current)) });
    }
    for (const s of owner.settings.filter(x => styles(x) && x.appliesTo.includes(there.id))) {
      const mine = data.settings.find(x => x.id === s.id), v = pictureNow(s);
      if (!mine && s.scenes?.length) continue;
      if (mine?.linked?.print !== settingPrint(s)) out.push({ ...is, what: 'pictures', id: s.id, title: s.title, ...(mine?.linked?.version ? { have: mine.linked.version } : {}), ...(v ? { now: v.n } : {}), ...of(v) });
    }
  }
  return out;
}
