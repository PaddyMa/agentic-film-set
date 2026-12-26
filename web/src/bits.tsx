// Small pieces used all over the page.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Change, Comment, Event, Layer, Setting, ShotStatus } from '../../core/types.ts';
import { previewChange, targetOf } from '../../core/actions.ts';
import { noteOn } from '../../core/review.ts';
import { filmWide, onServer } from '../../core/changes.ts';
import type { Reach } from '../../server/store.ts';
import { api, mediaUrl } from './api.ts';
import { idFor, TYPES, type Group } from '../../core/breakdown.ts';
import { useSession, useUnder } from './session.ts';

export function Status({ of, short }: { of: ShotStatus; short?: boolean }) {
  const { say } = useSession();
  return <span className={`status ${of}`} title={say(`status:${of}`)}><i />{!short && say(`status:${of}`)}</span>;
}

/** A field that saves when you leave it or press Enter. Empty or unreadable input goes back to the old value. */
export function NumberField({ label, value, step = 0.1, digits = 2, unit, disabled, onSave }: { label: string; value: number; step?: number; digits?: number; unit?: string; disabled?: boolean; onSave: (n: number) => void }) {
  const shown = String(Number(value.toFixed(digits))), [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const save = () => { const n = Number(text); if (!text.trim() || !Number.isFinite(n)) setText(shown); else if (n !== Number(shown)) onSave(n); };
  return (
    <label className="field"><span>{label}</span>
      <input type="number" step={step} value={text} disabled={disabled} onChange={e => setText(e.target.value)} onBlur={save} onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setText(shown); }} />
      {unit && <em>{unit}</em>}
    </label>
  );
}

/** Text with a save button that only appears when something changed. */
export function TextEditor({ label, value, saveLabel, onSave, rows = 3 }: { label: string; value: string; saveLabel: string; onSave: (s: string) => void; rows?: number }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const changed = text.trim() !== value.trim();
  return (
    <div className="texteditor">
      <textarea aria-label={label} placeholder={label} value={text} rows={rows} onChange={e => setText(e.target.value)} />
      {changed && <div className="row"><button className="main" onClick={() => onSave(text.trim())}>{saveLabel}</button><Cancel onClick={() => setText(value)} /></div>}
    </div>
  );
}
export function Cancel({ onClick }: { onClick: () => void }) { const { say } = useSession(); return <button className="quiet" onClick={onClick}>{say('Cancel')}</button>; }

export function Dialog({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} onClose={onClose} onClick={e => { if (e.target === ref.current) ref.current?.close(); }}><div className="dialog"><h2>{title}</h2>{children}</div></dialog>;
}

export const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/** A change in words: what it was, what it becomes. */
export function ChangeView({ change, before }: { change: Change; before: unknown }) {
  const { say, id, data } = useSession();
  const side = (label: string, body: ReactNode, cls: string) => <div className={cls}><small>{say(label)}</small>{body}</div>;
  const none = <i className="undecided">{say('undecided')}</i>;
  const text = (s: string | null | undefined) => (s ? <p>{s}</p> : none);
  if (change.op === 'setting') {
    const old = before as Setting | null, pics = (s: Setting | null) => s?.images.map(f => <figure key={f} className="named"><img className="ref" src={mediaUrl(id, f)} alt={s.title} />{s.views?.[f] && <small>{s.views[f]}</small>}</figure>);
    return <div className="beforeafter">{side('before', <>{text(old?.text)}{pics(old)}</>, 'was')}{side('after', <>{text(change.setting.text)}{pics(change.setting)}</>, 'now')}</div>;
  }
  const lookName = (l: unknown) => data.settings.find(s => s.id === l)?.title ?? String(l);
  const show = (c: Change, v: unknown): ReactNode => {
    switch (c.op) {
      case 'shot.notes': case 'segment.notes': return text(v as string);
      case 'look': return <p>{lookName(v)}</p>;
      case 'shot.option': return <p>{String(v ?? '–')}</p>;
      default: return <dl className="values">{Object.entries(v as object).map(([k, x]) => <div key={k}><dt>{k}</dt><dd>{brief(x)}</dd></div>)}</dl>;
    }
  };
  const after = change.op === 'shot.notes' || change.op === 'segment.notes' ? change.text : change.op === 'look' ? change.look : change.op === 'shot.option' ? change.option
    : change.op === 'shot.time' ? { t0: change.t0, t1: change.t1 } : change.op === 'shot.camera' ? change.camera : 'set' in change ? change.set : null;
  // Adding, removing, dividing: the thing itself says it best.
  if (after === null) { const { op: _op, ...rest } = change; return <dl className="values">{Object.entries(rest).filter(([k]) => k !== 'content').map(([k, x]) => <div key={k}><dt>{k}</dt><dd>{brief(x).slice(0, 300)}</dd></div>)}</dl>; }
  return <div className="beforeafter">{side('before', show(change, before), 'was')}{side('after', show(change, after), 'now')}</div>;
}
/** Numbers and key lists in a readable form. */
function brief(v: unknown): string {
  if (typeof v === 'number') return String(Math.round(v * 100) / 100);
  if (Array.isArray(v)) return v.length && typeof v[0] === 'object' ? v.map(k => (k && 't' in k && 'v' in k ? `${brief(k.t)}s: ${brief(k.v)}` : brief(k))).join('; ') : v.map(brief).join(', ');
  if (v && typeof v === 'object') return 'keys' in v ? brief((v as { keys: unknown }).keys) : Object.entries(v).map(([k, x]) => `${k} ${brief(x)}`).join(', ');
  return v === null || v === undefined ? '–' : String(v);
}

/** Which finished shots a change would send back for a redo. */
export function Affected({ change }: { change: Change }) {
  const { data, say, id, sceneId } = useSession();
  const wide = filmWide(change), key = JSON.stringify(change), [film, setFilm] = useState<Reach[] | null>(null), there = onServer(change), [hit, setHit] = useState<string[] | null>(null);
  // Something the whole film shares: ask how far it reaches, once the typing stops.
  useEffect(() => { setFilm(null); setHit(null); if (!(wide || there) || !sceneId) return; let on = true; const t = setTimeout(() => { api.preview(id, sceneId, change).then(r => { if (on) { setFilm(r.film ?? []); setHit(r.affected.map(a => a.shot)); } }, () => {}); }, 400); return () => { on = false; clearTimeout(t); }; }, [key, sceneId]);
  if (wide && film) {
    const n = film.reduce((a, r) => a + r.shots.length, 0);
    if (n) return <p className="affected">{say('Reaches {scenes} scenes and {shots} finished shots, {s} s to generate again: {where}', { scenes: film.length, shots: n, s: Math.round(film.reduce((a, r) => a + r.seconds, 0)), where: film.slice(0, 6).map(r => r.scene).join(', ') + (film.length > 6 ? '…' : '') })}</p>;
  }
  let shots: string[];
  if (there && !hit) return null;
  try { shots = hit && there ? hit : previewChange(data, change).affected.map(a => a.shot); } catch (e) { return <p className="warn">{(e as Error).message}</p>; }
  return <p className="affected">{shots.length ? say('If accepted, these shots need a redo: {shots}', { shots: shots.join(', ') }) : say('No finished shot is affected.')}</p>;
}

export function RequestDialog({ change, layer, onClose, onSent }: { change: Change; layer: Layer; onClose: () => void; onSent: () => void }) {
  const { say, owners, data, run, tell } = useSession(), [note, setNote] = useState('');
  const isEmpty = change.op === 'setting' && !change.setting.text && !change.setting.images.length;
  const send = async () => { const r = await run({ type: 'change', change, note }); if (!r) return; tell(say('Request sent to {names}', { names: owners(layer) })); onSent(); };
  const old = change.op === 'setting' ? data.settings.find(s => s.id === change.setting.id) : null;
  return (
    <Dialog title={say('This belongs to {names}', { names: owners(layer) })} onClose={onClose}>
      <p>{say('It will not change until they accept.')}</p>
      <p><b>{say(layer)}</b> · {old?.title ?? targetOf(change)}</p>
      {!isEmpty && <Affected change={change} />}
      <textarea autoFocus rows={3} aria-label={say('Why? (they will see this)')} placeholder={say('Why? (they will see this)')} value={note} onChange={e => setNote(e.target.value)} />
      <div className="row"><button className="main" disabled={isEmpty && !note.trim()} onClick={send}>{say('Send request')}</button><Cancel onClick={onClose} /></div>
    </Dialog>
  );
}

// ---------- Comments on the picture ----------

/** `on` = the take that is in the picture, or null for the previs. */
export function Pins({ on }: { on: (shot: string) => string | null }) {
  const { data, clip } = useSession(), shot = useUnder(), take = on(shot.id), now = clip?.version ?? data.versions?.find(v => v.current && data.scene.segments.find(g => g.id === v.clip)?.shots.includes(shot.id))?.n;
  const list = data.comments.filter((c): c is Comment & { x: number; y: number } => c.shot === shot.id && noteOn(c, now ?? 1) === take && !c.resolvedBy && c.x !== null && c.y !== null);
  return <div className="pins">{list.map((c, i) => <span key={c.id} className="pin" style={{ left: `${c.x * 100}%`, top: `${c.y * 100}%` }} title={`${c.by.name}: ${c.text}`}>{i + 1}</span>)}</div>;
}

export const who = (e: Pick<Event, 'actor' | 'kind' | 'role'>, say: (s: string, v?: Record<string, string>) => string, roleName: string) =>
  e.kind === 'agent' ? `${e.actor} (${say('agent for {role}', { role: say(roleName) })})` : say(e.actor);

/** What kind of thing it is: one of the usual ones, or a word of one's own. */
export function TypeField({ value, onChange }: { value: string; onChange: (type: string) => void }) {
  const { say } = useSession(), known = (TYPES as readonly string[]).includes(value), [own, setOwn] = useState<string | null>(null);
  if (own !== null) return <form className="row" onSubmit={e => { e.preventDefault(); if (own.trim()) onChange(own.trim()); setOwn(null); }}><input autoFocus value={own} maxLength={30} aria-label={say('What kind of thing')} placeholder={say('What kind of thing')} onChange={e => setOwn(e.target.value)} /><button disabled={!own.trim()}>{say('Add')}</button><Cancel onClick={() => setOwn(null)} /></form>;
  return <select value={value} aria-label={say('What kind of thing')} onChange={e => (e.target.value === '+' ? setOwn(known ? '' : value) : onChange(e.target.value))}>
    {!value && <option value="">{say('What kind of thing')}</option>}{TYPES.map(t => <option key={t} value={t}>{say(`type:${t}`)}</option>)}{value && !known && <option value={value}>{value}</option>}<option value="+">{say('Something else…')}</option>
  </select>;
}

/** Adds a person, a place or a thing to the film, with an empty setting to fill. */
export function NewAsset({ group }: { group: Group }) {
  const { say, data, run } = useSession(), [name, setName] = useState<string | null>(null), [type, setType] = useState('prop');
  const add = async () => {
    const title = name!.trim(), id = idFor(title, x => data.library.some(a => a.id === x) || data.settings.some(s => s.id === x || s.id === `${x}-look`), group === 'people' ? 'person' : group === 'places' ? 'place' : 'thing');
    if (!(await run({ type: 'change', change: { op: 'asset', asset: { id, kind: group === 'people' ? 'character' : group === 'places' ? 'place' : 'prop', ...(group === 'things' ? { type } : {}), name: title } } }, true))) return;
    if (await run({ type: 'change', change: { op: 'setting', setting: { id: `${id}-look`, layer: group === 'people' ? 'styling' : 'art', appliesTo: [id], title, text: null, images: [] } } }, true)) setName(null);
  };
  if (name === null) return <button className="quiet" onClick={() => setName('')}>+ {say(group === 'people' ? 'Add a person' : group === 'places' ? 'Add a place' : 'Add a prop, animal, vehicle…')}</button>;
  return <div className="row newasset">{group === 'things' && <TypeField value={type} onChange={setType} />}<form className="row" onSubmit={e => { e.preventDefault(); if (name.trim()) void add(); }}><input autoFocus value={name} maxLength={60} aria-label={say('Name')} placeholder={say('Name')} onChange={e => setName(e.target.value)} /><button className="main" disabled={!name.trim()}>{say('Add')}</button><Cancel onClick={() => setName(null)} /></form></div>;
}
