// "Download": saves what the player shows as an MP4, wherever the person wants it.
// The server puts it together; this page draws the previs parts and then writes the file.
import { useRef, useState, useSyncExternalStore } from 'react';
import type { SaveWhat, Show } from '../../core/edit.ts';
import { has3D } from '../../core/evaluate.ts';
import { api, saveUrl } from './api.ts';
import { keep, kept, useSession } from './session.ts';

interface Running { project: string; job: string; name: string; done: number; total: number; stopped?: boolean }
/** Outside React, so it goes on while the person opens another clip. */
let running: Running | null = null;
const listeners = new Set<() => void>(), set = (r: Running | null) => { running = r; listeners.forEach(f => f()); };
export const useSaving = () => useSyncExternalStore(f => { listeners.add(f); return () => { listeners.delete(f); }; }, () => running);

type Handle = { createWritable: () => Promise<WritableStream>; remove?: () => Promise<void> };
type Picker = (o: object) => Promise<Handle>;
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

/** Returns the name of the file, or null when the person stopped it. */
async function save(project: string, what: SaveWhat): Promise<string | null> {
  const { job, name } = await api.save(project, what), pick = (window as { showSaveFilePicker?: Picker }).showSaveFilePicker;
  let to: Handle | null = null;
  // Not every browser can ask where to save. Then the file goes to the download folder.
  if (pick) try { to = await pick({ suggestedName: name, types: [{ description: 'MP4', accept: { 'video/mp4': ['.mp4'] } }] }); }
    catch (e) { if ((e as Error).name === 'AbortError') { await api.endSave(project, job); return null; } }
  set({ project, job, name, done: 0, total: 0 });
  try {
    for (;;) {
      const s = await api.saveState(project, job);
      if (running?.stopped) { await to?.remove?.().catch(() => {}); return null; }
      if (s.state === 'failed') { await to?.remove?.().catch(() => {}); throw new Error(s.error); }
      if (s.state === 'done') break;
      set({ project, job, name, done: s.done, total: s.total });
      await wait(400);
    }
    if (to) { const r = await fetch(saveUrl(project, job)); if (!r.ok || !r.body) throw new Error(`The server answered ${r.status}.`); await r.body.pipeTo(await to.createWritable() as WritableStream<Uint8Array>); }
    else { const a = document.createElement('a'); a.href = saveUrl(project, job); a.download = name; a.click(); }
    return name;
  } finally {
    set(null);
    // Without a picker the browser still reads the file by itself. The server clears it away later.
    if (to) void api.endSave(project, job).catch(() => {});
  }
}

/** How far it is, at the bottom of the page. */
export function Saving() {
  const { say } = useSession(), r = useSaving();
  if (!r) return null;
  return <div className="toast saving" role="status"><span>{say('Making {name}', { name: r.name })}</span><progress max={r.total || 1} value={r.total ? r.done : undefined} /><button className="quiet" disabled={r.stopped} onClick={() => { set({ ...r, stopped: true }); void api.endSave(r.project, r.job).catch(() => {}); }}>{say('Cancel')}</button></div>;
}

const SHOW: [keyof Show, string][] = [['time', 'Time'], ['shot', 'Shot numbers'], ['version', 'Which take or previs'], ['names', 'Name labels in the previs']];

/** The button in the player. `now` = what it shows, `title` = what that is called. */
export function SaveButton({ now, title }: { now: Omit<SaveWhat, 'show'>; title: string }) {
  const { id, data, say, outline, clips, attempt, tell, ffmpeg, sceneId } = useSession(), box = useRef<HTMLDetailsElement>(null), busy = useSaving();
  const [which, setWhich] = useState('now'), [show, setShow] = useState<Show>(() => { try { return JSON.parse(kept('save-show', '{}')); } catch { return {}; } }), [voices, setVoices] = useState(true);
  const made = clips.some(c => c.takes.some(g => g.take.file && !g.take.void)), filmMade = outline.some(x => x.takes), scenes = outline.filter(x => !x.omitted && x.shots).length;
  const options: [string, string, SaveWhat][] = [['now', title, now],
    ...(now.segment ? [...(made ? [['scene-cut', say('The whole scene, rough cut'), { scene: sceneId, source: 'cut' }] as [string, string, SaveWhat]] : []), ['scene-previs', say('The whole scene, previs'), { scene: sceneId, source: 'previs' }] as [string, string, SaveWhat]] : []),
    ...(scenes > 1 ? [...(filmMade ? [['film-cut', say('The whole film, rough cut'), { source: 'cut' }] as [string, string, SaveWhat]] : []), ['film-previs', say('The whole film, previs'), { source: 'previs' }] as [string, string, SaveWhat]] : [])];
  const chosen = options.find(o => o[0] === which) ?? options[0], what = chosen[2], drawn = what.source.startsWith('previs') || what.source === 'cut' || what.source === 'picked' || what.beside !== undefined;
  const go = () => { box.current!.open = false; void attempt(async () => { const name = await save(id, { ...what, show, voices }); if (name) tell(say('{name} is saved.', { name })); }); };
  return (
    <details className="menu save" ref={box} onBlur={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) box.current!.open = false; }}>
      <summary title={say('Save as an MP4, to share or keep')}>{say('Download')}</summary>
      <div>
        <label className="field"><span>{say('What')}</span><select value={chosen[0]} onChange={e => setWhich(e.target.value)}>{options.map(([k, name]) => <option key={k} value={k}>{name}</option>)}</select></label>
        <b>{say('Write on the picture')}</b>
        {SHOW.filter(([k]) => k !== 'names' || (drawn && has3D(data.scene))).map(([k, name]) => { const on = k === 'names' ? show.names !== false : !!show[k]; return <label key={k} className="check"><input type="checkbox" checked={on} onChange={() => { const next = { ...show, [k]: !on }; setShow(next); keep('save-show', JSON.stringify(next)); }} />{say(name)}</label>; })}
        {drawn && <label className="check"><input type="checkbox" checked={voices} onChange={() => setVoices(v => !v)} />{say('Preview voices where the picture is previs')}</label>}
        {drawn && <small className="muted">{say('This page draws the previs, so keep it open and in front.')}</small>}
        <button className="main" disabled={!!busy || !ffmpeg} onClick={go}>{say(busy ? 'Another one is being made' : 'Save as MP4')}</button>
      </div>
    </details>
  );
}
