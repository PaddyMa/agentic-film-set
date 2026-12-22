// The film as a whole, scene by scene.
import { useDeferredValue, useMemo, useState } from 'react';
import { findScenes, sceneStage, type SceneStage } from '../../core/status.ts';
import type { ShotStatus } from '../../core/types.ts';
import type { SceneLine } from '../../server/store.ts';
import { api, mediaUrl } from './api.ts';
import { clock, useSession } from './session.ts';
import type { Say } from './text.ts';
import { Cancel, Dialog } from './bits.tsx';
import { Begin, Steps } from './begin.tsx';
import { Breakdown } from './breakdown.tsx';

const ORDER: ShotStatus[] = ['locked', 'review', 'generating', 'stale', 'draft'];

/** How far a scene is, as one coloured bar. */
function Bar({ s }: { s: SceneLine }) {
  const { say } = useSession(), parts = ORDER.filter(k => s.status[k]);
  return <span className="bar" title={parts.map(k => `${s.status[k]} ${say(`status:${k}`)}`).join(', ')}>{parts.map(k => <i key={k} className={k} style={{ flexGrow: s.status[k] }} />)}</span>;
}

export function SceneDialog({ line, onClose }: { line?: SceneLine; onClose: () => void }) {
  const { say, run, openScene, outline } = useSession(), order = outline.map(x => x.id), was = line ? order[order.indexOf(line.id) - 1] ?? '' : order.at(-1) ?? '', [after, setAfter] = useState(was), [name, setName] = useState(line?.name ?? ''), [synopsis, setSynopsis] = useState(line?.synopsis ?? ''), [omitted, setOmitted] = useState(line?.omitted ?? false);
  const save = async () => {
    const r = await run(line ? { type: 'sceneSet', scene: line.id, set: { name, synopsis, omitted } } : { type: 'sceneAdd', scene: { name, synopsis } }, true);
    if (!r) return;
    if (after !== was && !(await run({ type: 'sceneMove', scene: line?.id ?? (r.scene as string), after: after || null }, true))) return;
    onClose();
    if (!line) openScene(r.scene as string);
  };
  return (
    <Dialog title={line ? line.id : say('New scene')} onClose={onClose}>
      <form className="fields" onSubmit={e => { e.preventDefault(); if (name.trim()) void save(); }}>
        <label className="field"><span>{say('Name')}</span><input autoFocus value={name} maxLength={80} onChange={e => setName(e.target.value)} /></label>
        <textarea rows={3} value={synopsis} aria-label={say('What happens')} placeholder={say('What happens')} onChange={e => setSynopsis(e.target.value)} />
        {outline.length > (line ? 1 : 0) && <label className="field"><span>{say('Comes after')}</span><select value={after} onChange={e => setAfter(e.target.value)}><option value="">{say('Nothing, it opens the film')}</option>{outline.filter(x => x.id !== line?.id).map(x => <option key={x.id} value={x.id}>{x.id} {x.name}</option>)}</select></label>}
        {line && <label className="check"><input type="checkbox" checked={omitted} onChange={e => setOmitted(e.target.checked)} />{say('Cut from the film, but kept')}</label>}
        <div className="row"><button className="main" disabled={!name.trim()}>{say('Save')}</button><Cancel onClick={onClose} /></div>
      </form>
    </Dialog>
  );
}

/** From this many scenes on, the film opens as a list, with a search and a filter. */
const LONG = 13;
type Which = 'all' | 'waiting' | SceneStage;
const PICKS: Which[] = ['all', 'waiting', 'redo', 'look', 'making', 'finished', 'empty'];
type View = 'pictures' | 'list' | 'breakdown';
const VIEWS: [View, string][] = [['pictures', 'Pictures'], ['list', 'List'], ['breakdown', 'Breakdown']];
/** What was searched for stays while scenes are opened and left again. */
const kept: { words: string; pick: Which; view: View | null } = { words: '', pick: 'all', view: null };

/** Every scene, as a card or in a long film as a row. */
export function FilmView({ onManage }: { onManage: () => void }) {
  const { waiting, id, data, outline, openScene, say, can, run, attempt, actor, reload } = useSession(), still = data.project.kind === 'still', [editing, setEditing] = useState<SceneLine | null>(null), mine = can('edit', { layer: 'blocking' });
  const long = outline.length >= LONG, [words, setWords] = useState(kept.words), [pick, setPick] = useState(kept.pick), [view, setView] = useState<View>(kept.view ?? (outline.every(x => !x.shots) ? 'breakdown' : long ? 'list' : 'pictures')), cards = view === 'pictures', [adding, setAdding] = useState(false), typed = useDeferredValue(words);
  kept.words = words; kept.pick = pick;
  const fits = (x: SceneLine, p: Which) => p === 'all' || (p === 'waiting' ? waiting[x.id] > 0 : !x.omitted && !x.counting && sceneStage(x) === p);
  const found = useMemo(() => (long ? findScenes(outline, typed) : outline), [outline, typed, long]), picks = PICKS.map(p => [p, found.filter(x => fits(x, p)).length] as const), now = long && picks.some(([p, n]) => p === pick && n) ? pick : 'all', shown = found.filter(x => fits(x, now));
  const total = outline.filter(x => !x.omitted), counting = outline.filter(x => x.counting).length;
  const move = (i: number, by: -1 | 1) => run({ type: 'sceneMove', scene: outline[i].id, after: outline[by < 0 ? i - 2 : i + 1]?.id ?? null }, true);
  if (!outline.length) return <Begin />;
  return (
    <div className={`scenes ${cards ? '' : 'rows'} ${view}`}>
      {data.project.start?.plan && !outline.some(x => x.shots) && <div className="filmhead"><Steps /></div>}
      <div className="filmhead title"><h2>{data.project.name}</h2><div className="views" role="group" aria-label={say('View')}>{VIEWS.map(([v, name]) => <button key={v} aria-pressed={view === v} onClick={() => { kept.view = v; setView(v); }}>{say(name)}</button>)}</div>{can('manage') && <button className="quiet" onClick={onManage}>{say('Manage project')}</button>}
        {long && <small className="num">{[say('{n} scenes', { n: total.length }), still ? null : clock(total.reduce((n, x) => n + x.seconds, 0)), counting ? say('{n} still being counted', { n: counting }) : null].filter(Boolean).join(' · ')}</small>}
        <span className="space" />{long && mine && <button onClick={() => setAdding(true)}>+ {say('New scene')}</button>}{adding && <SceneDialog onClose={() => setAdding(false)} />}</div>
      {view === 'breakdown' && <Breakdown />}
      {long && view !== 'breakdown' && <div className="filmhead find">
        <input type="search" value={words} aria-label={say('Find a scene')} placeholder={say('Find a scene')} onChange={e => setWords(e.target.value)} />
        <div className="chips">{picks.map(([p, n]) => (p === 'all' || n > 0) && <button key={p} className={`chip ${p === now ? 'on' : ''}`} aria-pressed={p === now} onClick={() => setPick(p)}>{say(`stage:${p}`)} <span className="num">{n}</span></button>)}</div>
      </div>}
      {!shown.length && view !== 'breakdown' && <p className="muted filmhead">{say('No scene fits.')}</p>}
      {mine && outline.some((x, i) => x.id !== `s${String(i + 1).padStart(2, '0')}`) && <div className="filmhead"><p className="muted">{say('The scene numbers no longer follow the film.')}</p><button onClick={async () => { const r = await attempt(() => api.renumberScenes(id, actor)); if (r) await reload(); }}>{say('Number the scenes in film order')}</button></div>}
      {view === 'list' && shown.map(x => (
        <article key={x.id} className={x.omitted ? 'omitted' : ''}>
          <button className="cover" title={x.synopsis} onClick={() => openScene(x.id)}><div className="thumb">{x.thumb && <img src={mediaUrl(id, x.thumb)} alt="" loading="lazy" />}</div>
            <span className="name"><b>{x.id}</b> {x.name}</span><span className="what">{x.synopsis}</span><span className="num">{say('{n} shots', { n: x.shots })}</span><span className="num">{still ? '' : clock(x.seconds)}</span><Bar s={x} />{waiting[x.id] > 0 ? <sup title={say('For you to decide')}>{waiting[x.id]}</sup> : <i />}</button>
          {mine && <button className="quiet" onClick={() => setEditing(x)}>{say('Edit')}</button>}
        </article>
      ))}
      {cards && shown.map(x => [x, outline.indexOf(x)] as const).map(([x, i]) => (
        <article key={x.id} className={x.omitted ? 'omitted' : ''}>
          <button className="cover" onClick={() => openScene(x.id)}><div className="thumb">{x.thumb && <img src={mediaUrl(id, x.thumb)} alt="" loading="lazy" />}</div><h3>{x.id} · {x.name}</h3><Bar s={x} />
            <small className="num">{[say('{n} shots', { n: x.shots }), still ? null : clock(x.seconds), x.cost ? `${x.cost} ${data.project.currency}` : null, x.omitted ? say('cut') : null].filter(Boolean).join(' · ')}</small>
            {x.synopsis && <p>{x.synopsis}</p>}</button>
          {mine && <div className="row"><button className="quiet" onClick={() => setEditing(x)}>{say('Edit')}</button><button className="quiet" disabled={!i} aria-label={say('Earlier')} title={say('Earlier')} onClick={() => move(i, -1)}>←</button><button className="quiet" disabled={i === outline.length - 1} aria-label={say('Later')} title={say('Later')} onClick={() => move(i, 1)}>→</button></div>}
        </article>
      ))}
      {editing && <SceneDialog line={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

export const SHAPES: [string, [number, number]][] = [['16:9', [16, 9]], ['9:16', [9, 16]], ['2.39:1', [2.39, 1]], ['4:3', [4, 3]], ['3:4', [3, 4]], ['1:1', [1, 1]]];
export function NewProject({ say, onClose }: { say: Say; onClose: () => void }) {
  return <Dialog title={say('New project')} onClose={onClose}><ProjectForm say={say} onClose={onClose} /></Dialog>;
}
export function ProjectForm({ say, onClose }: { say: Say; onClose?: () => void }) {
  const [problem, setProblem] = useState(''), [name, setName] = useState(''), [kind, setKind] = useState<'video' | 'still'>('video'), [shape, setShape] = useState('16:9'), [fps, setFps] = useState(24);
  const make = () => api.create({ name, kind, aspect: SHAPES.find(([n]) => n === shape)![1], fps }).then(r => { location.search = `?project=${r.id}`; }, e => setProblem((e as Error).message));
  return (
      <form className="fields" onSubmit={e => { e.preventDefault(); if (name.trim()) void make(); }}>
        <label className="field"><span>{say('Name')}</span><input autoFocus value={name} maxLength={80} onChange={e => setName(e.target.value)} /></label>
        <label className="field"><span>{say('Kind')}</span><select value={kind} onChange={e => setKind(e.target.value as 'video')}><option value="video">{say('Film')}</option><option value="still">{say('Illustrations')}</option></select></label>
        <label className="field"><span>{say('Picture shape')}</span><select value={shape} onChange={e => setShape(e.target.value)}>{SHAPES.map(([n]) => <option key={n}>{n}</option>)}</select></label>
        {kind === 'video' && <label className="field"><span>{say('Frames per second')}</span><select value={fps} onChange={e => setFps(Number(e.target.value))}>{[24, 25, 30].map(n => <option key={n}>{n}</option>)}</select></label>}
        <div className="row"><button className="main" disabled={!name.trim()}>{say('Start')}</button>{onClose && <button type="button" className="quiet" onClick={onClose}>{say('Cancel')}</button>}</div>
        {problem && <p className="warn">{problem}</p>}
      </form>
  );
}
