// The panel that shows one shot layer by layer, for adjusting by hand, and the cards of settings.
import { useMemo, useRef, useState, type ReactNode } from 'react';
import type { Change, Event, Layer, Setting } from '../../core/types.ts';
import { LAYERS } from '../../core/types.ts';
import { layerOf } from '../../core/changes.ts';
import { settingsFor } from '../../core/fingerprint.ts';
import { visibleIn } from '../../core/visibility.ts';
import { api, mediaUrl } from './api.ts';
import { playhead, useSession } from './session.ts';
import { LinesEditor } from './voice.tsx';
import { Affected, Dialog, NumberField, Status, TextEditor, when } from './bits.tsx';

// ---------- One shot, layer by layer ----------

/** The last applied change that matches. */
const lastChange = (events: Event[], f: (c: Change) => boolean) => events.findLast(e => (e.type === 'change' || e.type === 'accept') && !!e.after && typeof e.after === 'object' && 'op' in e.after && f(e.after as Change));

export function ShotPanel() {
  const { shot, say } = useSession();
  return shot.id ? <Layers key={shot.id} /> : <section className="panel"><p className="muted">{say('Open a scene with a shot in it first.')}</p></section>;
}
function Layers() {
  const s = useSession(), { data, shot, states, say, can, run, open, owners, change, events } = s, st = states[shot.id], { project, scene } = data, still = project.kind === 'still';
  const seen = useMemo(() => visibleIn(scene, shot, s.aspect), [scene, shot, s.aspect]);
  const settings = (l: Layer) => settingsFor(data, l, seen);
  const { entry } = st;

  const body = (l: Layer): ReactNode => {
    const mine = can('edit', { layer: l });
    switch (l) {
      case 'camera': return <>
        {shot.options ? <label className="field"><span>{say('Setup')}</span><select value={shot.option} onChange={e => change({ op: 'shot.option', shot: shot.id, option: e.target.value })}>{shot.options.map(o => <option key={o.id} value={o.id}>{o.id} · {o.name}</option>)}</select></label>
          : hasCamera && <NumberField label={say('Lens angle')} value={shot.camera.fov} step={1} unit="°" onSave={fov => change({ op: 'shot.camera', shot: shot.id, camera: { ...shot.camera, fov } })} />}
      </>;
      case 'lighting': return scene.lights.filter(x => x.type !== 'beam').map(x => (
        <div key={x.id} className="row light"><span>{x.id}</span>
          <NumberField label={say('Intensity')} value={x.intensity} step={0.5} onSave={intensity => change({ op: 'entity', id: x.id, set: { intensity } })} />
          <ColourField label={say('Colour')} value={x.color} onSave={color => change({ op: 'entity', id: x.id, set: { color } })} />
        </div>
      ));
      case 'edit': return still ? null : <div className="row">
        <NumberField label={say('Starts')} value={shot.t0} digits={3} unit="s" onSave={t0 => change({ op: 'shot.time', shot: shot.id, t0, t1: shot.t1 })} />
        <NumberField label={say('Ends')} value={shot.t1} digits={3} unit="s" onSave={t1 => change({ op: 'shot.time', shot: shot.id, t0: shot.t0, t1 })} />
      </div>;
      case 'look': return <>
        <label className="field"><span>{say('Look in use')}</span><select value={project.look} onChange={e => change({ op: 'look', look: e.target.value })}>{data.settings.filter(x => x.layer === 'look').map(x => <option key={x.id} value={x.id}>{x.title}</option>)}</select></label>
        {settings('look').map(x => <SettingCard key={x.id} setting={x} mine={mine} />)}
      </>;
      case 'sound': return still ? null : <><LinesEditor />{settings(l).map(x => <SettingCard key={x.id} setting={x} mine={mine} />)}</>;
      case 'art': case 'styling': return settings(l).map(x => <SettingCard key={x.id} setting={x} mine={mine} />);
      default: return null;
    }
  };
  const hasCamera = scene.set.length > 0;
  const waivedBy = entry.waivedBy && !st.changed.length && Object.keys(entry.waived).length > 0 ? entry.waivedBy : null;

  return (
    <section className="panel">
      <header className="shothead">
        <h2>{shot.id} <Status of={st.status} /></h2>
        <p>{shot.desc}</p>
        <p className="muted">{entry.signedBy ? say('Signed by {name}', { name: say(entry.signedBy) }) : say('Not signed')}{waivedBy && ` · ${say('Change ruled to make no difference by {name}', { name: say(waivedBy) })}`}</p>
        {st.status === 'stale' && (
          <div className="notice">
            <p>{say('Changed since this take was made: {layers}', { layers: st.changed.map(l => say(l)).join(', ') })}{entry.reopened && <> · {say('by {name}', { name: say(entry.reopened.by) })}</>}</p>
            {entry.reopened?.note && <p className="quote">{entry.reopened.note}</p>}
            <div className="row"><button onClick={() => open('redo')}>{say('Plan the redo')}</button>{(can('review') || can('sign')) && <button onClick={() => run({ type: 'waive', shots: [shot.id] })}>{say('Makes no difference')}</button>}</div>
          </div>
        )}
      </header>
      {LAYERS.map(l => {
        const mine = can('edit', { layer: l }), last = lastChange(events, c => { try { return ('shot' in c ? c.shot === shot.id : true) && layerOf(data, c) === l && (c.op !== 'entity' || l === 'lighting' || seen.has(c.id)); } catch { return false; } });
        return (
          <details key={l} className={`layer ${st.changed.includes(l) ? 'changed' : ''}`} open={mine || st.changed.includes(l) || undefined}>
            <summary><b>{say(l)}</b>{st.changed.includes(l) && <em>{say('changed')}</em>}<span className={mine ? 'yours' : 'locked'}>{mine ? say('yours') : owners(l)}</span></summary>
            {body(l)}
            {l !== 'edit' && l !== 'look' && <TextEditor label={say('Written direction')} value={shot.notes?.[l] ?? ''} saveLabel={say(mine ? 'Save' : 'Send as a request')} onSave={text => change({ op: 'shot.notes', shot: shot.id, layer: l, text })} />}
            {last && <small className="muted">{say('last changed by {name}, {time}', { name: say(last.actor), time: when(last.time) })}</small>}
          </details>
        );
      })}
    </section>
  );
}

/** Colour inputs only take six digits. */
const six = (c: string) => (/^#[0-9a-f]{3}$/i.test(c) ? c.replace(/[0-9a-f]/gi, d => d + d) : c);
function ColourField({ label, value, onSave }: { label: string; value: string; onSave: (c: string) => void }) {
  const [c, setC] = useState(value), was = useRef(value);
  if (was.current !== value) { was.current = value; setC(value); }
  // The colour picker reports every step; save once it is closed.
  return <input type="color" aria-label={label} title={label} value={six(c)} onChange={e => setC(e.target.value)} onBlur={() => { if (c !== value) onSave(c); }} />;
}

/** A reference picture at full size, with a note for the agent about it. */
function Picture({ file, setting, onClose }: { file: string; setting: Setting; onClose: () => void }) {
  const { id, say, run, tell, listening } = useSession(), [note, setNote] = useState('');
  const send = async () => {
    if (!note.trim() || !(await run({ type: 'instruct', text: note, picked: `picture ${file} of the setting "${setting.title}" (${setting.id})` }, true))) return;
    tell(say(listening ? 'Your agent has it.' : 'Written down. Tell your agent "go", and it reads everything that is waiting.'));
    onClose();
  };
  return (
    <Dialog title={setting.title} onClose={onClose}>
      <img className="big" src={mediaUrl(id, file)} alt={setting.title} />
      <p className="muted">{file}</p>
      <form className="row" onSubmit={e => { e.preventDefault(); void send(); }}>
        <input autoFocus value={note} aria-label={say('What should change in this picture?')} placeholder={say('What should change in this picture?')} onChange={e => setNote(e.target.value)} />
        <button className="main" disabled={!note.trim()}>{say('To the agent')}</button>
      </form>
    </Dialog>
  );
}

export function SettingCard({ setting, mine, onSave, saveLabel }: { setting: Setting; mine: boolean; onSave?: (s: Setting) => void; saveLabel?: string }) {
  const { id, data, say, change, owners, attempt, source, states, shot } = useSession(), [text, setText] = useState(setting.text ?? ''), [images, setImages] = useState(setting.images), was = useRef(setting), [big, setBig] = useState<string | null>(null);
  if (was.current !== setting) { was.current = setting; setText(setting.text ?? ''); setImages(setting.images); }
  const next: Setting = { ...setting, text: text.trim() || null, images }, changed = next.text !== setting.text || images.join() !== setting.images.join(), undecided = !setting.text && !setting.images.length;
  const add = async (job: () => Promise<{ file: string }>) => { const r = await attempt(job); if (r) setImages(i => [...i, r.file]); };
  const take = data.takes.find(t => t.id === source) ?? data.takes.find(t => t.id === states[shot.id]?.entry.take), cut = take?.cuts.find(c => c.shot === shot.id);
  const save = () => (onSave ? onSave(next) : change({ op: 'setting', setting: next }));
  const things = setting.appliesTo.map(e => data.library.find(a => a.id === e)?.name ?? data.scene.characters.find(c => c.id === e)?.name ?? e);
  return (
    <div className={`setting ${undecided ? 'open' : ''}`}>
      <h4>{setting.title}{undecided && <em className="undecided">{say('undecided')}</em>}</h4>
      {things.length > 0 && things.join() !== setting.title && <small className="muted">{say('Applies to {things}', { things: things.join(', ') })}</small>}
      {undecided && !onSave && <p className="muted">{say('Nobody has decided this yet, so the model invents it.')}</p>}
      <textarea aria-label={`${setting.title}: ${say('Describe')}`} placeholder={say('Describe')} rows={text.length > 160 ? 6 : 3} value={text} onChange={e => setText(e.target.value)} />
      <div className="refs">{images.map(f => <figure key={f}><button className="pic" onClick={() => setBig(f)} title={say('Look at it large')}><img src={mediaUrl(id, f)} alt={setting.title} /></button><button className="quiet" onClick={() => setImages(i => i.filter(x => x !== f))}>{say('Remove')}</button></figure>)}</div>
      {big && <Picture file={big} setting={setting} onClose={() => setBig(null)} />}
      {changed && <Affected change={{ op: 'setting', setting: next }} />}
      <div className="row">
        <label className="button">{say('Add a picture')}<input type="file" accept="image/*" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void add(() => api.picture(id, setting.id, f)); }} /></label>
        {take?.file && cut && data.project.kind !== 'still' && <button onClick={() => add(() => api.grab(id, data.scene.id, take.id, Math.min(cut.out - 0.05, Math.max(cut.in, cut.in + playhead.t - shot.t0)), setting.id))}>{say('Take the current frame')}</button>}
        {(changed || onSave) && <button className="main" onClick={save}>{saveLabel ?? say(mine ? 'Save' : 'Send as a request')}</button>}
        {undecided && !changed && !mine && <button onClick={() => change({ op: 'setting', setting })}>{say('Ask {names} to decide', { names: owners(setting.layer) })}</button>}
      </div>
    </div>
  );
}
