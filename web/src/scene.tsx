// The whole scene: its rough cut on top, what needs somebody, and one column for each generation.
import { useMemo, useState, useSyncExternalStore } from 'react';
import type { Clip, ClipState, Generation } from '../../core/review.ts';
import { countNotes, takeNumber, roughCut } from '../../core/review.ts';
import { cutOf } from '../../core/status.ts';
import { segmentOf } from '../../core/evaluate.ts';
import { canDecide } from '../../core/todo.ts';
import { renumbering } from '../../core/numbering.ts';
import type { Instruction, Layer, Shot, Take } from '../../core/types.ts';
import { Frame } from './pictures.tsx';
import { cutTogether, pieceOf, sceneCut } from '../../core/edit.ts';
import { Reels } from './reels.tsx';
import { previsName, SetHints } from './versions.tsx';
import { SaveButton } from './save.tsx';
import { keep, kept, playhead, seconds, useSession } from './session.ts';
import { Marker } from './talk.tsx';
import { Pins } from './bits.tsx';
import type { Say } from './text.ts';

export const STATE: Record<ClipState, string> = { none: 'Not made yet', asked: 'Waiting for approval', busy: 'Being made', look: 'Have a look', choose: 'Choose one', redo: 'Redo', picked: 'Picked' };
/** A clip whose takes were all put aside is not "not made yet": it was made, and refused. */
const aside = (c: Clip): Take | undefined => (c.state === 'none' ? c.takes.find(g => g.take.void)?.take : undefined);
export const stateName = (c: Clip) => (aside(c) ? 'Make again' : STATE[c.state]);
export const whyAside = (c: Clip, say: Say): string | null => { const t = aside(c); return t ? say('{take} was put aside: {note}', { take: takeName(c, t.id, say), note: t.void!.note }) : null; };
/** The shot a card shows for its clip: the longest one, of those the take has. */
export const cover = (clip: Clip, take?: Take | null): Shot => [...clip.shots].filter(s => !take || cutOf(take, s.id)).sort((a, b) => b.t1 - b.t0 - (a.t1 - a.t0))[0] ?? clip.shots[0];
export const takeName = (clip: Clip, take: string, say: Say) => say('Take {k}', { k: takeNumber(clip, take) });
export const notesOf = (c: Clip, g: Generation | undefined) => (g ? countNotes(c, g.take.id) : 0);

/** Names of layers, the first few of them when there are many. */
export const layersIn = (list: Layer[], say: Say) => { const all = [...new Set(list)]; return all.length > 4 ? say('{layers} and {n} more', { layers: all.slice(0, 2).map(l => say(l)).join(', '), n: all.length - 2 }) : all.map(l => say(l)).join(', '); };

type View = 'cut' | 'previs' | 'side';
export function SceneView() {
  const s = useSession(), { data, states, say, clips, can, run, outline } = s, still = data.project.kind === 'still', { scene } = data;
  const rough = useMemo(() => roughCut(data, states), [data, states]), pieces = useMemo(() => cutTogether(data, scene.shots, sceneCut(data, states, clips)), [data, states, clips]);
  // The whole scene as rough cut, as previs, or both next to each other, shot by shot.
  const made = clips.some(c => c.takes.some(g => g.take.file && !g.take.void)), [view, setView] = useState<View>(() => kept('scene-view', 'cut') as View), mode = made ? view : 'cut', show = (v: View) => { setView(v); keep('scene-view', v); };
  const previs = useMemo(() => scene.shots.map(x => pieceOf(scene, x, 'previs')!), [scene]), beside = previs.map((p, i) => ({ ...p, out: p.in + pieces[i].out - pieces[i].in })), shown = mode === 'previs' ? previs : pieces;
  const reels = mode === 'side' ? [{ label: say('Previs'), pieces: beside }, { label: say('Rough cut'), pieces }] : [{ label: say(mode === 'previs' ? 'Previs' : 'Rough cut'), pieces: shown }];
  const total = shown.reduce((n, p) => n + p.out - p.in, 0);
  let at = 0;
  const cells = clips.map(c => { const n = shown.filter(p => c.segment.shots.includes(p.shot!)).reduce((a, p) => a + p.out - p.in, 0), from = at; at += n; return <span key={c.segment.id} className={c.state} style={{ left: `${(from / total) * 100}%`, width: `calc(${(n / total) * 100}% - 2px)` }}>{c.segment.id}</span>; });
  return (
    <div className="sceneview">
      {!still && <div className="top2" style={{ '--ar': s.aspect } as React.CSSProperties}>
        <div className="player">
          {made && <div className="cliphead"><h2>{outline.find(x => x.id === scene.id)?.name}</h2><div className="seg">{([['cut', 'Rough cut'], ['previs', 'Previs'], ['side', 'Side by side']] as [View, string][]).map(([v, name]) => <button key={v} aria-pressed={mode === v} onClick={() => show(v)}>{say(name)}</button>)}</div></div>}
          <Reels reels={reels} captions={mode === 'side'} overlay={mode === 'side' ? undefined : <><Pins on={shot => (mode === 'previs' ? null : rough[shot]?.id ?? null)} /><Marker /></>} voices={mode !== 'side'} bar={cells} save={<SaveButton now={{ scene: scene.id, source: mode === 'previs' ? 'previs' : made ? 'cut' : 'previs', ...(mode === 'side' ? { source: 'previs', beside: 'cut' } : {}) }} title={`${scene.id} · ${say(mode === 'side' ? 'Side by side' : mode === 'previs' || !made ? 'Previs' : 'Rough cut')}`} />} />
        </div>
        <Needs />
      </div>}
      {still && <Needs />}
      <SetHints />
      {can('edit', { layer: 'edit' }) && Object.keys(renumbering(scene).shots).length > 0 && <button className="quiet renumber" onClick={() => run({ type: 'renumber' })} title={say('Segments A01, A02…, shots A01a, A01b…, in story order')}>{say('Number the shots in order')}</button>}
      <Columns />
    </div>
  );
}

/** Which clip is playing: changes only when the clip does. */
const usePlaying = () => { const { clips } = useSession(); return useSyncExternalStore(playhead.subscribe, () => clips.findLast(c => playhead.t >= c.t0 - 1e-4)?.segment.id ?? ''); };

function Columns() {
  const { data, clips, say, openClip } = useSession(), still = data.project.kind === 'still', playing = usePlaying(), many = clips.length > 12;
  return (
    <div className={`cols ${still ? 'stills' : ''}`} style={{ '--n': clips.length } as React.CSSProperties}>
      {clips.map(c => {
        const main = c.chosen ? c.main : null, takes = c.takes.filter(g => g.take.file).sort((a, b) => Number(b.take === c.shown) - Number(a.take === c.shown) || Number(!!a.take.void) - Number(!!b.take.void)), shown = many ? takes.slice(0, 1) : takes.slice(0, 4);
        return (
          <section key={c.segment.id} className={`col ${c.state} ${!still && playing === c.segment.id ? 'playing' : ''}`}>
            <button className="colhead" onClick={() => openClip(c.segment.id)}>
              <span className="line"><b>{c.segment.id}</b>{!still && <span className="num">{seconds(c.seconds)}</span>}</span>
              <span className="name">{c.segment.name}</span>
              <span className="state">{say(stateName(c))}{Object.keys(c.swapped).length > 0 && c.main && ` · ${say('{n} swapped', { n: Object.keys(c.swapped).length })}`}</span>
            </button>
            {shown.map(g => {
              const n = notesOf(c, g), part = g.shots.length < c.shots.length;
              return (
                <button key={g.take.id} className={`tcard ${g.take === main ? 'picked' : ''} ${g.take.void ? 'void' : ''}`} onClick={() => openClip(c.segment.id, g.take.id)}>
                  <Frame shot={cover(c, g.take)} take={g.take} />
                  {n > 0 && <span className="n">{say('{n} notes', { n })}</span>}
                  <small>{takeName(c, g.take.id, say)}{g.take === main ? ` · ${say('main')}` : g.take.void ? ` · ${say('put aside')}` : ''}{part && ` · ${say('only {shots}', { shots: g.shots.join(', ') })}`}</small>
                </button>
              );
            })}
            {takes.length > shown.length && <button className="quiet" onClick={() => openClip(c.segment.id)}>{say('and {n} more', { n: takes.length - shown.length })}</button>}
            <button className="tcard previscard" onClick={() => openClip(c.segment.id, 'previs')}><Frame shot={cover(c)} take={null} />{countNotes(c, null) > 0 && <span className="n">{say('{n} notes', { n: countNotes(c, null) })}</span>}<small>{previsName(c, null, say)}</small></button>
          </section>
        );
      })}
    </div>
  );
}

/** What waits, clip by clip, in story order. Requests that belong to no clip come last. */
function Needs() {
  const s = useSession(), { data, clips, say, openClip, open, actor, todo, states, outline, sceneId, waiting, openScene } = s, still = data.project.kind === 'still';
  const answered = (c: Clip): Instruction | undefined => data.instructions.findLast(x => x.scene === sceneId && ['asking', 'done'].includes(x.state) && x.by.role === actor.role && !!x.shot && segmentOf(data.scene, x.shot)?.id === c.segment.id);
  const noted = (c: Clip) => notesOf(c, c.takes.find(g => g.take === c.shown));
  const text = (c: Clip): string | null => {
    const n = noted(c), usable = c.takes.filter(g => g.take.file && !g.take.void).length;
    switch (c.state) {
      case 'asked': case 'busy': { const r = data.requests.find(r => r.kind === 'generation' && r.status === 'open' && r.redo.some(id => c.segment.shots.includes(id))); return r?.kind === 'generation' ? `${say('Wants to generate {s} s with {model}, about {cost} {unit}.', { s: (r.t1 - r.t0).toFixed(1), model: r.model, cost: r.cost, unit: data.project.currency })}${canDecide(data, actor, r) ? '' : ` ${say('Waiting for approval')}.`}` : say('Approved, waiting for the clip.'); }
      case 'redo': return c.changed.length && c.changed.every(id => states[id].entry.reopened?.wording) ? say('Only the wording changed since it was made. If you agree, say it makes no difference.') : c.changed.length ? say('{n} of {m} shots changed since it was made: {layers}. Make them again, or say it makes no difference.', { n: c.changed.length, m: c.shots.length, layers: layersIn(c.changed.flatMap(id => states[id].changed), say) }) : say('{n} of its shots have notes. Make the clip again, or only those shots.', { n: c.redo.length });
      case 'choose': return say('{n} takes. Choose the main one; single shots can come from another.', { n: usable });
      case 'look': return (c.main ? say('One take was put forward.') : usable > 1 ? say('{n} takes came back.', { n: usable }) : say('One take came back.')) + (n ? ` ${say('{n} notes on it.', { n })}` : '') + ` ${say('Nobody has picked it yet.')}`;
      default: return whyAside(c, say);
    }
  };
  const rows = clips.flatMap(c => { const t = text(c); return t ? [{ c, t }] : []; }), picked = clips.filter(c => c.state === 'picked'), none = clips.filter(c => c.state === 'none' && !aside(c)), left = picked.reduce((n, c) => n + noted(c), 0);
  const asks = clips.flatMap(c => { const x = answered(c); return x ? [{ c, x }] : []; }), loose = todo.filter(t => t.kind === 'request' && t.request.kind !== 'generation').length, elsewhere = outline.filter(x => x.id !== sceneId && waiting[x.id]);
  const names = (list: Clip[]) => list.length > 3 ? `${list[0].segment.id}–${list.at(-1)!.segment.id}` : list.map(c => c.segment.id).join(', ');
  return (
    <div className="needs">
      <h3>{say('Needs you')}</h3>
      {asks.map(({ c, x }) => <div key={x.id}><b>{c.segment.id}</b><span>{say(x.state === 'asking' ? 'Your agent asks: {text}' : 'Your agent says it is done: {text}', { text: (x.replies.at(-1)?.text ?? x.text).slice(0, 140) })}</span><button onClick={() => { openClip(c.segment.id); open('talk'); }}>{say('Open')}</button></div>)}
      {rows.map(({ c, t }) => <div key={c.segment.id} className={c.state}><b>{c.segment.id}</b><span>{t}</span><button onClick={() => { openClip(c.segment.id); if (c.state === 'asked' || c.state === 'busy') open('decide'); }}>{say('Open')}</button></div>)}
      {loose > 0 && <div><b>{loose}</b><span>{say('Requests from others about single layers.')}</span><button onClick={() => open('decide')}>{say('Open')}</button></div>}
      {none.length > 0 && <div className="rest"><b>{names(none)}</b><span>{say('Not made yet.')} {!still && say('The previs stands in for it.')}</span></div>}
      {picked.length > 0 && <div className="rest"><b>{names(picked)}</b><span>{say('Picked.')} {left > 0 && say('{n} notes left for the editor.', { n: left })}</span></div>}
      {elsewhere.length > 0 && <div className="rest"><b>{say('Other scenes')}</b><span>{elsewhere.slice(0, 8).map(x => <button key={x.id} className="quiet" onClick={() => openScene(x.id)}>{x.id} ({waiting[x.id]})</button>)}{elsewhere.length > 8 && <button className="quiet" onClick={() => openScene(null)}>{say('{n} more', { n: elsewhere.length - 8 })}</button>}</span></div>}
    </div>
  );
}
