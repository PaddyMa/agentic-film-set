// The project as a thing one looks after: its name and shape, its scenes, a new version of the script, and deleting.
import { useEffect, useRef, useState } from 'react';
import type { Actor } from '../../core/types.ts';
import type { DeletedProject, DeletedScene, SceneLine } from '../../server/store.ts';
import { findScenes } from '../../core/status.ts';
import { api } from './api.ts';
import { clock, useSession } from './session.ts';
import type { Say } from './text.ts';
import { Cancel, Dialog, when } from './bits.tsx';
import { SceneDialog, SHAPES } from './film.tsx';

const RATES = [24, 25, 30, 48, 50, 60];

export function ProjectView({ onClose }: { onClose: () => void }) {
  const { data, say, can } = useSession();
  return (
    <div className="begin project">
      <div className="row"><h2>{say('Manage project')}</h2><span className="space" /><button onClick={onClose}>{say('Back to the film')}</button></div>
      <Properties key={data.project.rev} />
      <SceneList />
      <NewScript />
      {can('manage') && <Remove />}
    </div>
  );
}

function Properties() {
  const { data, say, run, can, outline, tell } = useSession(), { project } = data, mine = can('manage'), made = outline.some(x => x.takes), now = project.aspect.join(':'), shapes = SHAPES.some(([, a]) => a.join(':') === now) ? SHAPES : [[now, project.aspect] as (typeof SHAPES)[number], ...SHAPES];
  const [name, setName] = useState(project.name), [notice, setNotice] = useState(project.notice ?? ''), [shape, setShape] = useState(now), [fps, setFps] = useState(project.fps), [currency, setCurrency] = useState(project.currency);
  // Only what is different is sent, so nothing else is written over.
  const set = { ...(name.trim() !== project.name ? { name } : {}), ...(notice.trim() !== (project.notice ?? '') ? { notice } : {}), ...(shape !== now ? { aspect: shapes.find(([, a]) => a.join(':') === shape)![1] } : {}), ...(fps !== project.fps ? { fps } : {}), ...(currency.trim() !== project.currency ? { currency } : {}) };
  return (
    <section><div><h3>{say('Properties')}</h3>
      <form className="fields" onSubmit={async e => { e.preventDefault(); if (await run({ type: 'film', set }, true)) tell(say('Saved.')); }}>
        <fieldset disabled={!mine}>
          <label className="field"><span>{say('Name')}</span><input value={name} maxLength={80} onChange={e => setName(e.target.value)} /></label>
          <label className="field"><span>{say('Picture shape')}</span><select value={shape} disabled={made} onChange={e => setShape(e.target.value)}>{shapes.map(([n, a]) => <option key={n} value={a.join(':')}>{n}</option>)}</select>{made && <small className="muted">{say('Stays as it is: clips were made in this shape.')}</small>}</label>
          {project.kind === 'video' && <label className="field"><span>{say('Frames per second')}</span><select value={fps} onChange={e => setFps(Number(e.target.value))}>{RATES.map(n => <option key={n}>{n}</option>)}</select><small className="muted">{say('For new previs and for the timeline of the editor.')}</small></label>}
          <label className="field"><span>{say('Costs are counted in')}</span><input value={currency} maxLength={20} onChange={e => setCurrency(e.target.value)} /></label>
          <label className="field"><span>{say('Notice')}</span><textarea rows={2} value={notice} maxLength={600} placeholder={say('Notice on every page and in every delivery')} onChange={e => setNotice(e.target.value)} /></label>
        </fieldset>
        <div className="row"><button className="main" disabled={!mine || !Object.keys(set).length || !name.trim() || !currency.trim()}>{say('Save')}</button>{!mine && <span className="muted">{say('Your role cannot change these.')}</span>}</div>
      </form>
    </div></section>
  );
}

function SceneList() {
  const { id, data, say, run, attempt, reload, actor, can, outline, openScene, tell } = useSession(), still = data.project.kind === 'still', mine = can('edit', { layer: 'blocking' }), manage = can('manage');
  const [words, setWords] = useState(''), [editing, setEditing] = useState<SceneLine | null>(null), [adding, setAdding] = useState(false), [going, setGoing] = useState<SceneLine | null>(null), [gone, setGone] = useState<DeletedScene[]>([]);
  useEffect(() => { let on = true; api.deletedScenes(id).then(x => { if (on) setGone(x); }, () => {}); return () => { on = false; }; }, [id, data.project.scenes]);
  const shown = findScenes(outline, words), cut = (x: SceneLine) => run({ type: 'sceneSet', scene: x.id, set: { omitted: !x.omitted } }, true);
  const back = async (x: DeletedScene) => { const r = await attempt(() => api.restoreScene(id, actor, x.key)); if (r) { await reload(); tell(say('{id} is back in the film.', { id: r.scene })); } };
  return (
    <section><div><h3>{say('Scenes')}</h3>
      <div className="row">{outline.length > 12 && <input type="search" value={words} aria-label={say('Find a scene')} placeholder={say('Find a scene')} onChange={e => setWords(e.target.value)} />}{mine && <button onClick={() => setAdding(true)}>+ {say('New scene')}</button>}</div>
      <ul className="scenelist">{shown.map(x => (
        <li key={x.id} className={x.omitted ? 'omitted' : ''}>
          <button className="quiet" title={say('Open')} onClick={() => openScene(x.id)}><b>{x.id}</b> {x.name}</button>
          <small className="muted num">{[say('{n} shots', { n: x.shots }), still ? null : clock(x.seconds), x.omitted ? say('cut') : null].filter(Boolean).join(' · ')}</small>
          <span className="row">{mine && <><button className="quiet" onClick={() => setEditing(x)}>{say('Edit')}</button><button className="quiet" title={say(x.omitted ? 'Counts as part of the film again.' : 'Stays here with everything in it, but is not part of the film.')} onClick={() => cut(x)}>{say(x.omitted ? 'Put back in' : 'Cut')}</button></>}{manage && <button className="quiet danger" onClick={() => setGoing(x)}>{say('Delete')}</button>}</span>
        </li>))}</ul>
      {gone.length > 0 && <details><summary>{say('Deleted scenes')} <span className="num">{gone.length}</span></summary><ul className="scenelist">{gone.map(x => <li key={x.key}><span><b>{x.scene}</b> {x.name}</span><small className="muted">{when(x.time)} · {say(x.by)}</small><span className="row">{manage && <button className="quiet" onClick={() => back(x)}>{say('Bring back')}</button>}</span></li>)}</ul></details>}
      {editing && <SceneDialog line={editing} onClose={() => setEditing(null)} />}
      {adding && <SceneDialog onClose={() => setAdding(false)} />}
      {going && <Dialog title={say('Delete {id}?', { id: `${going.id} ${going.name}` })} onClose={() => setGoing(null)}>
        <p>{say('The scene leaves the film with its previs, takes, notes and open requests. It is kept under "Deleted scenes", so you can bring it back. The clip files stay in the media folder.')}</p>
        {!going.omitted && <p className="muted">{say('If you only want to try the film without it, cut it instead.')}</p>}
        <div className="row"><button className="main danger" onClick={async () => { const x = going; if (await run({ type: 'sceneRemove', scene: x.id }, true)) { setGoing(null); tell(say('{id} was deleted.', { id: x.id })); } }}>{say('Delete scene')}</button>{mine && !going.omitted && <button onClick={async () => { if (await cut(going)) setGoing(null); }}>{say('Cut')}</button>}<Cancel onClick={() => setGoing(null)} /></div>
      </Dialog>}
    </div></section>
  );
}

/** Hands a new version of the script, or a few words about what changed, to an agent. */
function NewScript() {
  const { id, say, run, attempt, tell, can, listening } = useSession(), [file, setFile] = useState<File | null>(null), [words, setWords] = useState(''), [busy, setBusy] = useState(false), [over, setOver] = useState(false), input = useRef<HTMLInputElement>(null), manage = can('manage');
  const hand = async () => {
    setBusy(true);
    try {
      let name = '';
      if (file) {
        const saved = await attempt(() => api.material(id, file.name, file));
        if (!saved || !(await run({ type: 'start', add: [{ name: saved.file, file: saved.file }] }, true))) return;
        name = saved.file;
      }
      const text = [say('The script has changed.'), name ? say('The new version is {file}, in the material of this project.', { file: name }) : '', words.trim(), say('Read guide "revise". Compare it with the scenes, and tell me scene by scene what you would change and which clips would have to be made again. Change nothing before I agree.')].filter(Boolean).join('\n');
      if (await run({ type: 'instruct', text }, true)) { setFile(null); setWords(''); tell(say(listening ? 'Your agent has it.' : 'It is on the list. Say "go" to your agent.')); }
    } finally { setBusy(false); }
  };
  return (
    <section><div><h3>{say('The script has changed?')}</h3>
      <p className="muted">{say('Give your agent the new version or say what is different. It tells you which scenes are touched before it changes anything.')}</p>
      {manage && <div className={`drop slim ${over ? 'over' : ''}`} onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={e => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) setFile(f); }}>
        <div className="row"><span>{file ? file.name : say('Drop the new script here')}</span><button onClick={() => input.current?.click()}>{say('Choose a file')}</button>{file && <button className="quiet" onClick={() => setFile(null)}>{say('Remove')}</button>}</div>
        <input ref={input} type="file" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) setFile(f); }} />
      </div>}
      <textarea rows={3} value={words} maxLength={8000} aria-label={say('What is different')} placeholder={say('For example: scene 4 now plays at night, and the brother is gone from the whole film.')} onChange={e => setWords(e.target.value)} />
      <div className="row"><button className="main" disabled={busy || (!file && !words.trim())} onClick={hand}>{say('Hand it to your agent')}</button></div>
    </div></section>
  );
}

function Remove() {
  const { id, data, actor, say } = useSession(), [asking, setAsking] = useState(false), [typed, setTyped] = useState(''), [problem, setProblem] = useState(''), [busy, setBusy] = useState(false);
  const remove = async () => {
    setBusy(true); setProblem('');
    try { await api.remove(id, actor, typed); location.search = ''; } catch (e) { setProblem((e as Error).message); setBusy(false); }
  };
  return (
    <section><div><h3>{say('Delete project')}</h3>
      <p className="muted">{say('The whole project folder moves to the deleted projects, where you can bring it back. Your own files outside of it are not touched.')}</p>
      <div className="row"><button className="danger" onClick={() => setAsking(true)}>{say('Delete project')}…</button></div>
      <DeletedProjects say={say} actor={actor} />
      {asking && <Dialog title={say('Delete {id}?', { id: data.project.name })} onClose={() => { setAsking(false); setTyped(''); setProblem(''); }}>
        <p>{say('Everybody who has it open loses it, and agents can no longer work on it.')}</p>
        <form className="fields" onSubmit={e => { e.preventDefault(); if (typed.trim() === data.project.name && !busy) void remove(); }}>
          <label className="field stack"><span>{say('Type its name to go on: {name}', { name: data.project.name })}</span><input autoFocus value={typed} onChange={e => setTyped(e.target.value)} /></label>
          {problem && <p className="warn">{problem}</p>}
          <div className="row"><button className="main danger" disabled={busy || typed.trim() !== data.project.name}>{say('Delete project')}</button><Cancel onClick={() => setAsking(false)} /></div>
        </form>
      </Dialog>}
    </div></section>
  );
}

/** Also shown where no project is open. */
export function DeletedProjects({ say, actor }: { say: Say; actor: Actor }) {
  const [list, setList] = useState<DeletedProject[]>([]), [problem, setProblem] = useState('');
  useEffect(() => { api.deleted().then(setList, () => {}); }, []);
  if (!list.length) return null;
  return (
    <details><summary>{say('Deleted projects')} <span className="num">{list.length}</span></summary>
      <ul className="scenelist">{list.map(x => <li key={x.key}><span title={x.path}>{x.name}</span><small className="muted">{say('{n} scenes', { n: x.scenes })}{x.time && ` · ${when(x.time)}`}</small><span className="row"><button className="quiet" onClick={() => api.restore(x.key, actor).then(r => { location.search = `?project=${r.id}`; }, e => setProblem((e as Error).message))}>{say('Bring back')}</button></span></li>)}</ul>
      {problem && <p className="warn">{problem}</p>}
      <p className="muted">{say('They still take up space. To free it, delete their folders here: {path}', { path: list[0].path.replace(/[\\/][^\\/]+$/, '') })}</p>
    </details>
  );
}
