// Talking to agents: write what you want, point at the picture, and judge what was done.
import { useEffect, useMemo, useState } from 'react';
import type { Comment, Instruction, SceneContent } from '../../core/types.ts';
import { findEntity } from '../../core/changes.ts';
import { countNotes, noteOn, type Clip } from '../../core/review.ts';
import { cutOf } from '../../core/status.ts';
import { takeName } from './scene.tsx';
import { previsAt, versionIn } from '../../core/versions.ts';
import { previsName } from './versions.tsx';
import { api } from './api.ts';
import { clock, NO_MARK, playhead, usePlayhead, useSession, useUnder, within, type Box, type Other } from './session.ts';
import { when } from './bits.tsx';

const round = (n: number) => Math.round(n * 1000) / 1000;

/** Lies over the picture. While marking, a drag circles an area, a click marks a spot. */
export function Marker() {
  const { mark, setMark, say } = useSession(), shot = useUnder(), [from, setFrom] = useState<[number, number] | null>(null), [to, setTo] = useState<[number, number] | null>(null);
  const at = (e: React.PointerEvent): [number, number] => { const r = e.currentTarget.getBoundingClientRect(), c = (n: number) => Math.min(1, Math.max(0, n)); return [c((e.clientX - r.left) / r.width), c((e.clientY - r.top) / r.height)]; };
  const box = (a: [number, number], b: [number, number]): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])].map(round) as Box;
  const done = (e: React.PointerEvent) => {
    if (!from) return;
    let b = box(from, at(e));
    if (b[2] < 0.02 || b[3] < 0.02) b = [Math.min(0.92, Math.max(0, from[0] - 0.04)), Math.min(0.9, Math.max(0, from[1] - 0.05)), 0.08, 0.1].map(round) as Box;
    setFrom(null); setTo(null);
    setMark({ on: false, box: b, shot: shot.id, t: round(playhead.t) });
  };
  const shown = from && to ? box(from, to) : mark.shot === shot.id ? mark.box : null;
  return (
    <div className={`marker ${mark.on ? 'on' : ''}`} onPointerDown={mark.on ? e => { e.currentTarget.setPointerCapture(e.pointerId); setFrom(at(e)); setTo(at(e)); } : undefined} onPointerMove={from ? e => setTo(at(e)) : undefined} onPointerUp={done}>
      {mark.on && !from && <p className="hint">{say('Drag around what you mean, or click a spot.')}</p>}
      {shown && <i className="area" style={{ left: `${shown[0] * 100}%`, top: `${shown[1] * 100}%`, width: `${shown[2] * 100}%`, height: `${shown[3] * 100}%` }} />}
    </div>
  );
}

/** Notes and instructions on two levels: on the whole clip, and on single shots. With no clip open: on the scene and the film. */
export function TalkPanel() {
  const { data, outline, sceneId, listening, say, clip, chosen, versions, setSource, choose } = useSession(), { scene } = data;
  type Item = { scene?: string | null; time: string; whole: boolean; shot: string | null; el: React.JSX.Element };
  /** With a clip open: only what was said about the take in the player, or about the previs. */
  const seen = (x: { shot: string | null; whole?: true; take?: string; version?: number }) => versions(x.whole ? null : x.shot).includes(noteOn(x, clip?.version));
  const mine = (x: Instruction) => (clip ? x.scene === sceneId && !!x.shot && (clip.segment.shots.includes(x.shot) || clip.others.some(o => o.told.includes(x))) && seen(x) : sceneId ? x.scene === null || (x.scene === sceneId && !x.shot) : true);
  const over = (x: Instruction) => x.state === 'kept' || x.state === 'undone', closed = data.instructions.filter(x => over(x) && mine(x)).reverse();
  const items: Item[] = [
    ...data.instructions.filter(x => !over(x) && mine(x)).map(x => ({ time: x.time, whole: sceneId ? !!x.whole || !x.shot : !x.scene, shot: x.shot, scene: x.scene, el: <Card key={x.id} x={x} /> })),
    ...(clip ? [...clip.notes.whole, ...Object.values(clip.notes.shots).flat(), ...clip.others.flatMap(o => o.notes)].filter(seen).map(c => ({ time: c.time, whole: !!c.whole, shot: c.shot, el: <Note key={c.id} c={c} /> })) : []),
  ].sort((a, b) => (a.time < b.time ? 1 : -1));
  const whole = items.filter(x => x.whole), order = scene.shots.map(s => s.id), single = items.filter(x => !x.whole).sort((a, b) => Number(b.shot === chosen?.id) - Number(a.shot === chosen?.id) || order.indexOf(a.shot!) - order.indexOf(b.shot!));
  // Over the whole film there can be hundreds: what belongs to a scene is folded away under it, in film order.
  const byScene = sceneId ? [] : outline.map(s => [s.id, items.filter(x => x.scene === s.id)] as const).filter(([, list]) => list.length);
  const shown = clip ? [...new Set([...versions(null), ...clip.shots.flatMap(s => versions(s.id))])] : [], named = (on: string | null) => (!clip ? say('Previs') : on === null || versionIn(on) !== null ? previsName(clip, on, say) : takeName(clip, on, say));
  const elsewhere = clip ? [null, ...clip.others.map(o => previsAt(o.n)), ...[...clip.takes].reverse().filter(g => g.take.file).map(g => g.take.id)].filter(on => !shown.includes(on) && countNotes(clip, on) > 0) : [];
  return (
    <>
      <section className="panel talk">
        <h3>{clip ? `${say('{clip}, whole clip', { clip: clip.segment.id })} · ${versions(null).map(named).join(' / ')}` : sceneId ? say('The whole scene') : say('The whole film')}</h3>
        {whole.length ? whole.map(x => x.el) : <p className="muted">{clip ? say('No notes on the whole clip.') : say('Say what you want, and your agent does it. Open a clip to talk about that clip or one of its shots.')}</p>}
        {!sceneId && byScene.map(([id, list]) => <details key={id} className="byscene" open={byScene.length < 4}><summary><b>{id}</b> {outline.find(x => x.id === id)?.name}<sup>{list.length}</sup></summary>{list.map(x => x.el)}</details>)}
        {sceneId && single.length > 0 && <><h3>{say('Single shots')}</h3>{single.map(x => x.el)}</>}
        {elsewhere.length > 0 && <p className="muted elsewhere">{say('Other notes on this clip:')} {elsewhere.map(on => <button key={on ?? 'previs'} className="quiet" onClick={() => setSource(on ?? 'previs')}>{named(on)} ({countNotes(clip!, on)})</button>)}</p>}
        {closed.length > 0 && <details><summary>{say('Finished ({n})', { n: closed.length })}</summary>{closed.slice(0, 30).map(x => <Card key={x.id} x={x} />)}</details>}
      </section>
      <Composer />
      <div className="ear"><i className={listening ? 'on' : ''} />{say(listening ? 'An agent is listening.' : 'No agent is listening. Tell yours in its own window: "go".')}</div>
    </>
  );
}

/** What a note is about. One of: a scene, with a clip or shot in it; a person, place or thing; a line of the plan. */
export interface About { scene?: string; shot?: string; whole?: boolean; asset?: string; planned?: string }
/** Tells the agent something about a scene, a person, a thing or a line of the plan. */
export function useAsk() {
  const { id, actor, attempt, reload, tell, listening, say, run } = useSession();
  return async ({ scene, ...about }: About, text: string): Promise<boolean> => {
    const action = { type: 'instruct' as const, text, ...about }, r = scene ? await attempt(() => api.act(id, scene, 0, actor, action)) : await run(action, true);
    if (!r) return false;
    if (scene) await reload();
    tell(say(listening ? 'Your agent has it.' : 'Written down. Tell your agent "go", and it reads everything that is waiting.'));
    return true;
  };
}

/** What is being written survives a reload and a server that went away. */
function useDraft(key: string): [string, (t: string) => void] {
  const [text, set] = useState(() => { try { return localStorage.getItem(key) ?? ''; } catch { return ''; } });
  return [text, t => { set(t); try { if (t) localStorage.setItem(key, t); else localStorage.removeItem(key); } catch { /* private window */ } }];
}

function Composer() {
  const s = useSession(), { say, run, sceneId, picked, pick, mark, setMark, data, clip, chosen, choose, source, versions, tell, id, other, others } = s, [text, setText] = useDraft(`filmset.draft.${id}`), [film, setFilm] = useState(false), [busy, setBusy] = useState(false), under = useUnder(), still = data.project.kind === 'still';
  // Over the whole film: a note is for the film or for one scene, first of all the one that is open in the breakdown.
  const [to, setTo] = useState<string | null>(s.looking), ask = useAsk(), plan = data.project.start?.plan;
  useEffect(() => setTo(s.looking), [s.looking]);
  const scenes: { key: string; name: string; about: About }[] = sceneId ? [] : s.outline.length ? s.outline.filter(x => !x.omitted).map(x => ({ key: x.id, name: `${x.id} ${x.name}`, about: { scene: x.id } }))
    : (plan?.scenes ?? []).map((x, i) => { const key = `s${String(i + 1).padStart(2, '0')}`; return { key, name: `${key} ${x.name}`, about: { planned: `${key} ${x.name}` } }; });
  const target = scenes.find(x => x.key === to);
  // A note is about the shot in the picture, and follows it, until a shot or the whole clip is chosen.
  const [all, setAll] = useState(false), here = clip?.segment.id;
  useEffect(() => setAll(false), [here]);
  useEffect(() => { if (chosen) setAll(false); }, [chosen?.id]);
  // An area lies on the shot that was in the picture when it was drawn.
  const area = mark.box, shot = area ? data.scene.shots.find(x => x.id === mark.shot) ?? under : chosen ?? under, about = !sceneId || (film && !clip) ? 'film' : !clip && !area ? 'scene' : 'clip', single = clip ? !all : !!area;
  const thing = !picked ? null : picked.what === 'entity' ? picked.id : `${picked.what} of ${picked.shot}`;
  const name = useMemo(() => { if (!picked || picked.what !== 'entity') return thing; try { const { entity } = findEntity(data.scene, picked.id); return 'name' in entity ? entity.name : entity.id; } catch { return null; } }, [picked, data.scene, thing]);
  // It belongs to what is in the picture: that take, or the previs. Side by side: the one that is chosen, first the right one.
  const [side, setSide] = useState<0 | 1>(1), both = versions(single ? shot.id : null), on = !clip ? null : both[side] !== undefined ? both[side] : both[0], take = clip?.takes.find(g => g.take.id === on)?.take, called = (x: string | null) => (!clip ? say('Previs') : x === null || versionIn(x) !== null ? previsName(clip, x, say) : takeName(clip, x, say));
  // On another version of the previs: its number, and the times it had when it was kept.
  const there = on === null ? undefined : others[on], alone = !!other, twin = there?.scene.shots.find(x => x.id === shot.id) ?? there?.scene.shots[0];
  const send = async (note: boolean) => {
    if (!text.trim() || busy) return;
    setBusy(true);
    if (target) { if (await ask(target.about, text)) setText(''); setBusy(false); return; }
    // The time and the shot must agree: a chosen shot the playhead has left counts from its start.
    const inside = area ? mark.t : shot.id === under.id ? Math.max(shot.t0, alone ? within0(other) : within(clip, playhead.t)) : shot.t0, t = round(!there ? inside : there.t0 + (alone ? inside : Math.min(twin!.t1 - 0.01, twin!.t0 + inside - shot.t0))), version = on !== null && versionIn(on) !== null ? { version: versionIn(on)! } : {}, point = area ? { x: round(area[0] + area[2] / 2), y: round(area[1] + area[3] / 2) } : { x: null, y: null }, cut = take && cutOf(take, shot.id);
    const about1 = there ? twin!.id : shot.id, r = await run(note ? { type: 'comment', shot: about1, ...(single ? {} : { whole: true }), ...(take ? { take: take.id, t: cut ? round(Math.min(cut.out - 0.01, cut.in + Math.max(0, inside - shot.t0))) : 0 } : { t, ...version }), layer: null, ...point, text }
      : about !== 'clip' ? { type: 'instruct', text } : { type: 'instruct', text, shot: about1, t, ...(single ? {} : { whole: true }), ...(take ? { take: take.id } : version), ...(area ? { box: area } : {}), ...(thing && name ? { picked: thing } : {}) }, about === 'film' && !note);
    setBusy(false);
    if (!r) return;
    setText(''); setMark(NO_MARK);
    if (!note && !s.listening) tell(say('Written down. Tell your agent "go", and it reads everything that is waiting.'));
  };
  const chip = (label: string, on: boolean, click: () => void, title = '') => <button type="button" title={title} className={`chip ${on ? 'on' : ''}`} aria-pressed={on} onClick={click}>{label}</button>;
  return (
    <form className="composer" onSubmit={e => { e.preventDefault(); void send(false); }}>
      <div className="chips">
        {clip ? <>{chip(shot.id, !all, () => (all ? setAll(false) : choose(null)), chosen ? '' : say('The shot in the picture. Click a shot below the picture to stay on it.'))}{(other?.scene ?? clip).shots.length > 1 && chip(say('{clip} whole clip', { clip: clip.segment.id }), all, () => { choose(null); setAll(true); })}</>
          : sceneId ? <>{chip(area ? shot.id : say('Whole scene'), !film, () => setFilm(false))}{chip(say('The whole film'), film && !area, () => setFilm(true))}</> : <>
            {scenes.length > 0 && <select className={`chip ${target ? 'on' : ''}`} value={target?.key ?? ''} aria-label={say('The note is for this scene')} title={say('The note is for this scene')} onChange={e => setTo(e.target.value || null)}><option value="">{say('One scene…')}</option>{scenes.map(x => <option key={x.key} value={x.key}>{x.name}</option>)}</select>}
            {chip(say('The whole film'), !target, () => setTo(null))}</>}
        {source === 'side' && clip && both.length > 1 && both[0] !== both[1] && both.map((x, i) => <span key={i}>{chip(called(x), side === i, () => setSide(i as 0 | 1), say('The note is about this one.'))}</span>)}
        {about === 'clip' && name && <span className="chip">{name}<button type="button" aria-label={say('Deselect')} onClick={() => pick(null)}>×</button></span>}
        {sceneId && data.scene.shots.length > 0 && source !== 'side' && (area ? <span className="chip">{say('marked area')}<button type="button" aria-label={say('Remove')} onClick={() => setMark(NO_MARK)}>×</button></span> : <button type="button" className="chip add" aria-pressed={mark.on} onClick={() => setMark({ ...mark, on: !mark.on })}>{say('Mark an area')}</button>)}
      </div>
      <textarea rows={3} value={text} aria-label={say('What should change?')} placeholder={say('What should change?')} onChange={e => { if (!text) playhead.hold(); setText(e.target.value); }}
        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(false); } }} />
      <div className="row"><button className="main" disabled={!text.trim() || busy}>{say('To the agent')}</button><button type="button" disabled={!text.trim() || busy || about !== 'clip'} title={about === 'clip' ? '' : say('Notes for people sit on a clip. Open one first.')} onClick={() => send(true)}>{say('Note for people')}</button>
        <span className="space" />{clip && <small className="muted num">{called(on)}{!still && <Moment t0={other ? 0 : clip.t0} seconds={other?.scene.duration ?? clip.seconds} />}</small>}</div>
    </form>
  );
}
/** The second of the clip a note will point at. */
function Moment({ t0, seconds }: { t0: number; seconds: number }) { const { say } = useSession(), t = usePlayhead(); return <> · {say('at {t}', { t: clock(Math.min(seconds, Math.max(0, t - t0))) })}</>; }
const within0 = (o: Other) => within(null, Math.min(o.scene.duration - 0.01, playhead.t));

/** Where something points: a clip and a second of it, a shot, a scene. */
function Place({ scene, shot, t, whole, take, about, version }: { scene: string | null; shot: string | null; t: number | null; whole?: boolean; take?: string; about?: string; version?: number }) {
  const { sceneId, openScene, lookAt, go, choose, say, data, clips, clip, openClip, setSource } = useSession(), still = data.project.kind === 'still';
  if (!scene) return <span className="place">{about ? data.library.find(a => a.id === about)?.name ?? about : say('The whole film')}</span>;
  const here = scene === sceneId, old = here && shot && !take ? clips.find(x => x.others.some(o => o.n === (version ?? 1)) && data.versions!.some(v => v.clip === x.segment.id && v.n === (version ?? 1) && v.shots.includes(shot))) : undefined;
  if (old) return <button className="quiet place" onClick={() => { if (old.segment.id !== clip?.segment.id) openClip(old.segment.id, previsAt(version ?? 1)); else setSource(previsAt(version ?? 1)); go(shot!, undefined, 0); }}>{[whole ? (clip ? say('whole clip') : old.segment.id) : shot, previsName(old, previsAt(version ?? 1), say)].join(' · ')}</button>;
  const c = here && shot ? clips.find(x => x.segment.shots.includes(shot)) : undefined, sec = c && t !== null && !still ? clock(Math.max(0, t - c.t0)) : null;
  if (here && shot && !c) return <span className="place">{shot}</span>;
  const label = c ? [whole ? (clip ? say('whole clip') : c.segment.id) : shot, take && c.takes.some(g => g.take.id === take) ? takeName(c, take, say) : previsName(c, null, say), sec].filter(Boolean).join(' · ') : [scene, shot].filter(Boolean).join(' · ');
  return <button className="quiet place" onClick={() => { if (!here) { openScene(scene, shot ?? undefined, t ?? undefined); return; } if (!c || !shot) return; lookAt(shot, take && c.takes.some(g => g.take.id === take && g.take.file) ? take : 'previs'); choose(whole ? null : shot); go(shot, t ?? undefined); }}>{label}</button>;
}

function Note({ c }: { c: Comment }) {
  const { say, run, sceneId, data } = useSession(), cut = c.take ? cutOf(data.takes.find(t => t.id === c.take), c.shot) : undefined, start = data.scene.shots.find(s => s.id === c.shot)?.t0 ?? 0;
  return <article className={`note ${c.by.kind}`}><p className="meta"><b>{c.by.kind === 'agent' ? `QC · ${c.by.name}` : say(c.by.name)}</b><Place scene={sceneId} shot={c.shot} t={cut ? start + Math.max(0, c.t - cut.in) : c.t} whole={c.whole} take={c.take} version={c.version} /></p><p className="words">{c.text}</p><button className="quiet" onClick={() => run({ type: 'resolve', comment: c.id })}>{say('Done')}</button></article>;
}

export function Card({ x }: { x: Instruction }) {
  const s = useSession(), { id, say, run, actor, attempt, reload, tell, sceneId, data, peek, setPeek, lookAt, clip, can } = s, [more, setMore] = useState(false), [text, setText] = useState('');
  const mine = actor.role === x.by.role || can('manage'), made = x.did.filter(d => !d.request), asked = x.did.filter(d => d.request), over = x.state === 'kept' || x.state === 'undone', redo = [...new Set(made.flatMap(d => d.shots.map(q => (d.scene === sceneId ? q : `${d.scene}/${q}`))))];
  const undo = async () => {
    const r = await attempt(() => api.undo(id, actor, x.id));
    if (!r) return;
    setPeek(null);
    await reload();
    if (r.kept.length) tell(say('Not taken back, because it was changed again since: {things}', { things: [...new Set(r.kept)].join(', ') }), !r.undone);
  };
  const before = async () => {
    if (peek?.instruction === x.id) { setPeek(null); return; }
    const was = await attempt(() => api.before(id, sceneId!, x.id));
    if (was) { setPeek({ instruction: x.id, scene: { ...data.scene, ...(was as SceneContent) } }); const first = x.shot ?? made.flatMap(d => (d.scene === sceneId ? d.shots : []))[0] ?? clip?.shots[0].id ?? data.scene.shots[0]?.id; if (first) lookAt(first, 'previs'); setPeek({ instruction: x.id, scene: { ...data.scene, ...(was as SceneContent) } }); }
  };
  const reply = async () => { if (text.trim() && (await run({ type: 'reply', instruction: x.id, text }, true))) { setText(''); setMore(false); } };
  return (
    <article className={`say ${x.state}`}>
      <p className="meta"><b>{say(x.by.name)}</b> <Place scene={x.scene} shot={x.shot} t={x.t} whole={x.whole} take={x.take} version={x.version} about={x.asset ?? x.planned} /> <time>{when(x.time)}</time></p>
      <p className="words">{x.text}</p>
      {x.replies.map((r, i) => <p key={i} className={`words ${r.by.kind}`}><b>{r.by.kind === 'agent' ? r.by.name : say(r.by.name)}</b> {r.text}</p>)}
      {made.length > 0 && <p className="did">{say('{n} changes', { n: made.length })}{redo.length > 0 && <> · {say('redo {shots}', { shots: redo.join(', ') })}</>}</p>}
      {asked.length > 0 && <p className="did">{say('{n} waiting for others', { n: asked.length })}</p>}
      <div className="row"><span className={`state ${x.state}`}>{say(`told:${x.state}`)}</span><span className="space" />
        {made.some(d => d.scene === sceneId) && !over && <button aria-pressed={peek?.instruction === x.id} onClick={before}>{say('Before')}</button>}
        {!over && <button onClick={() => setMore(m => !m)}>{say('Reply')}</button>}
        {mine && !over && made.length > 0 && <button onClick={undo}>{say('Take back')}</button>}
        {mine && x.state === 'done' && <button className="main" onClick={() => { setPeek(null); void run({ type: 'keep', instruction: x.id }, true); }}>{say(made.length ? 'Keep' : 'All right')}</button>}
      </div>
      {more && <form className="row" onSubmit={e => { e.preventDefault(); void reply(); }}><input autoFocus value={text} aria-label={say('Reply')} placeholder={say('Say more')} onChange={e => setText(e.target.value)} /><button className="main" disabled={!text.trim()}>{say('Send')}</button></form>}
    </article>
  );
}
