// The workbench: one generation at a time. Its takes and its previs, what was asked for, its shots,
// and making it again, as a whole or in part. A shot is the smallest thing that can be chosen here.
import { useEffect, useMemo, useState } from 'react';
import type { Layer, Scene, SceneContent, Shot, Take } from '../../core/types.ts';
import { LAYERS } from '../../core/types.ts';
import { cutOf, outOfDate } from '../../core/status.ts';
import { countNotes, noteOn, roughCut, takeNumber, type Clip, type Generation } from '../../core/review.ts';
import { scenePlan } from '../../core/segments.ts';
import { has3D } from '../../core/evaluate.ts';
import { placeLines } from '../../core/lines.ts';
import { fingerprintAll } from '../../core/fingerprint.ts';
import { buildPrompt, shouldShow } from '../../core/prompt.ts';
import { api, mediaUrl } from './api.ts';
import type { PrevisVersion } from '../../server/store.ts';
import { cutTogether, pieceOf, wholeTake, type Piece } from '../../core/edit.ts';
import { Reels, type Reel } from './reels.tsx';
import { previsAt, versionIn, versionsOf } from '../../core/versions.ts';
import { previsName, SetHints, VersionBar, versionLine, VersionPicker, VersionShots } from './versions.tsx';
import { letterOf, seconds, spot, useSession, useUnder, type Other, type Source } from './session.ts';
import { Cancel, Pins, TextEditor, when } from './bits.tsx';
import { Frame } from './pictures.tsx';
import { cover, layersIn, stateName, whyAside, takeName } from './scene.tsx';
import { SaveButton } from './save.tsx';
import { Marker } from './talk.tsx';
import { CutTable, Previs3D } from './views.tsx';

export function ClipView({ clip }: { clip: Clip }) {
  const { chosen, data, other, source } = useSession(), still = data.project.kind === 'still';
  if (versionIn(source) !== null) return <div className="clipview"><Strip open={clip} /><div className="work"><Player clip={clip} />{other && <VersionShots clip={clip} other={other} />}</div></div>;
  return (
    <div className={`clipview ${chosen ? 'one' : ''}`}>
      <Strip open={clip} />
      <div className="work">
        <Player clip={clip} />
        <Directions key={`${clip.segment.id} ${chosen?.id}`} clip={clip} />
      </div>
      {(!still || clip.shots.length > 1) && <Shots clip={clip} />}
      {chosen && clip.shots.length > 1 ? <Swap clip={clip} shot={chosen} /> : <Again clip={clip} />}
    </div>
  );
}

function Strip({ open }: { open: Clip }) {
  const { clips, say, openClip } = useSession();
  return (
    <nav className="strip" aria-label={say('Clips of this scene')}>
      <button className="quiet" onClick={() => openClip(null)}>‹ {say('Whole scene')}</button>
      {clips.map(c => <button key={c.segment.id} className={`s ${c.state}`} aria-current={c === open} ref={c === open ? el => el?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) : undefined} onClick={() => openClip(c.segment.id)}><Frame shot={cover(c, c.shown)} take={c.shown} /><span><b>{c.segment.id}</b><small>{say(stateName(c))}</small></span></button>)}
    </nav>
  );
}

// ---------- The player ----------

/** What lies behind the progress bar: shots, where people speak, and the notes on what is in the picture. `beside` = what stands next to it, whose notes show too. */
export function Cells({ clip, pieces, total, beside, main = null, others = {} }: { clip: Clip; pieces: Piece[]; total: number; beside?: string | null; /** What the pieces without a take are: the previs in use, or another version. */ main?: string | null; others?: Record<string, Other> }) {
  const { data, chosen, say } = useSession(), drawn = main ? others[main]?.scene ?? data.scene : data.scene, lines = useMemo(() => placeLines(drawn).lines, [drawn]), takes = new Map(data.takes.map(t => [t.file, t.id]));
  const notes = data.comments.filter(c => !c.resolvedBy), told = [...Object.values(clip.told.shots).flat(), ...clip.others.flatMap(o => o.told)].filter(x => !x.whole);
  /** The time a note on the first frame of a shot has: in its take, in the scene, or in another version. */
  const start = (on: string | null, shot: string, own: number) => { const o = on === null ? undefined : others[on]; return o ? o.t0 + (o.scene.shots.find(s => s.id === shot)?.t0 ?? 0) : on === null || !data.takes.some(t => t.id === on) ? data.scene.shots.find(s => s.id === shot)?.t0 ?? own : cutOf(data.takes.find(t => t.id === on), shot)?.in ?? 0; };
  let at = 0;
  return <>{pieces.map((p, i) => {
    const from = at, n = p.out - p.in, pc = (x: number) => `${Math.min(100, Math.max(0, (x / n) * 100))}%`, take = p.file ? takes.get(p.file) : undefined;
    at += n;
    const on = take ?? main, second = beside !== undefined && beside !== on ? beside : undefined;
    const here = notes.flatMap(c => {
      const about = noteOn(c, clip.version);
      if (about !== on && about !== second) return [];
      if (about === on && c.take) return c.t >= p.in && c.t < p.out ? [{ c, at: c.t - p.in }] : [];
      return p.shot && c.shot === p.shot ? [{ c, at: c.t - start(about, p.shot, p.t0) }] : [];
    });
    return (
      <span key={i} className={`${p.shot ? '' : 'spare'} ${p.shot && p.shot === chosen?.id ? 'on' : ''}`} style={{ left: `${(from / total) * 100}%`, width: `calc(${(n / total) * 100}% - 2px)` }}>
        {p.shot && letterOf(clip, p.shot)}
        {lines.filter(l => l.shot === p.shot).map(l => <u key={l.i} style={{ left: pc(l.start - p.t0), right: `calc(100% - ${pc(l.end - p.t0)})` }} />)}
        {here.map(({ c, at }) => <em key={c.id} style={{ left: `min(calc(100% - 10px), ${pc(at)})` }} title={`${c.by.kind === 'agent' ? 'QC' : say(c.by.name)}: ${c.text}`} />)}
        {p.shot && told.filter(x => x.shot === p.shot && [on, second].includes(noteOn(x, clip.version))).map(x => <em key={x.id} style={{ left: `min(calc(100% - 10px), ${pc(x.t === null ? 0 : x.t - start(x.take ? null : noteOn(x, clip.version), p.shot!, p.t0))})` }} title={`${say(x.by.name)}: ${x.text}`} />)}
      </span>
    );
  })}</>;
}

function Player({ clip }: { clip: Clip }) {
  const s = useSession(), { data, states, source, setSource, say, pair: [left, right], versions, compare, chosen, other, others: pairs } = s, still = data.project.kind === 'still', [checking, setChecking] = useState(false);
  const swapped = Object.keys(clip.swapped).length > 0, takes = clip.takes.filter(g => g.take.file), take = clip.takes.find(g => g.take.id === source) ?? null, flat = !has3D(data.scene);
  // Back from the previs, the button brings the take that was looked at last.
  const [last, setLast] = useState<string | null>(null);
  useEffect(() => { if (take) setLast(take.take.id); }, [take?.take.id]);
  const near = take ?? takes.find(g => g.take.id === last) ?? takes.find(g => g.take === clip.shown) ?? takes[0], full = (g: Generation) => `${takeName(clip, g.take.id, say)}${clip.chosen && clip.main === g.take ? ` · ${say('main')}` : g.take.void ? ` · ${say('put aside')}` : ''}${countNotes(clip, g.take.id) ? ` · ${say('{n} notes', { n: countNotes(clip, g.take.id) })}` : ''}`;
  const name = (x: string) => (x === 'previs' || versionIn(x) !== null ? previsName(clip, x, say) : takeName(clip, x, say)), listed = versionsOf(data, clip.segment.id);
  // Earlier states of the previs, and the scenes they are drawn from.
  const [olds, setOlds] = useState<PrevisVersion[]>([]), [scenes, setScenes] = useState<Record<string, Scene>>({}), scene = data.scene.id, asking = source === 'side' || !takes.length;
  useEffect(() => { if (!asking) return; let on = true; api.versions(s.id, scene).then(l => { if (on) setOlds(l); }, () => {}); return () => { on = false; }; }, [s.id, scene, data.scene.rev, asking]);
  // What a version was made from is in the list of versions already.
  const early = olds.filter(v => v.clips.includes(clip.segment.id) && !listed.some(x => x.instruction === v.id)), needed = source === 'side' ? [left, right].flatMap(x => (x.startsWith('previs@') && !scenes[x.slice(7)] ? [x.slice(7)] : [])) : [];
  useEffect(() => { for (const v of needed) api.before(s.id, scene, v).then(c => { if (c) setScenes(all => ({ ...all, [v]: { ...(c as SceneContent), id: scene, rev: 0 } })); }, () => {}); }, [needed.join()]);
  const earlier = (v: PrevisVersion) => `${say('Previs until {time}', { time: when(v.time) })}${v.why ? ` · ${v.why.length > 40 ? `${v.why.slice(0, 40)}…` : v.why}` : ''}`;
  /** One side: the whole clip, or only the chosen shot of it. */
  const reel = (x: string): Reel => {
    const t = clip.takes.find(g => g.take.id === x)?.take ?? null, list = chosen ? [chosen] : clip.shots;
    if (versionIn(x) !== null) {
      const was = pairs[x], only = chosen && was?.scene.shots.find(y => y.id === chosen.id);
      let at = clip.t0;
      return { label: name(x), scene: was?.scene, pieces: !was ? [] : (only ? [only] : was.scene.shots).map(q => { const p = pieceOf(was.scene, q, 'previs')!, t0 = data.scene.shots.find(y => y.id === q.id)?.t0 ?? at; at = t0 + q.t1 - q.t0; return { ...p, t0 }; }) };
    }
    if (x.startsWith('previs@')) {
      const was = scenes[x.slice(7)];
      return { label: say('Previs'), scene: was, pieces: !was ? [] : list.flatMap(q => { const o = was.shots.find(y => y.id === q.id), p = o && pieceOf(was, o, 'previs'); return p ? [{ ...p, t0: q.t0 }] : []; }) };
    }
    return { label: name(x), pieces: x === 'previs' ? list.map(q => pieceOf(data.scene, q, 'previs')!) : list.flatMap(q => pieceOf(data.scene, q, t) ?? []) };
  };
  /** Who stands next to whom. */
  const picker = (side: 0 | 1) => <select value={side ? right : left} aria-label={say(side ? 'Right' : 'Left')} onChange={e => compare(chosen?.id ?? null, side ? left : e.target.value, side ? e.target.value : right)}><option value="previs">{listed.length > 1 ? versionLine(listed.find(v => v.current)!, say) : say(early.length ? 'Previs as it is now' : 'Previs')}</option>{[...listed].reverse().filter(v => !v.current).map(v => <option key={v.n} value={previsAt(v.n)}>{versionLine(v, say)}</option>)}{early.map(v => <option key={v.id} value={`previs@${v.id}`}>{earlier(v)}</option>)}{[...takes].reverse().map(g => <option key={g.take.id} value={g.take.id}>{full(g)}</option>)}</select>;
  const reels: Reel[] = source === 'side' ? [{ ...reel(left), head: picker(0) }, { ...reel(right), head: picker(1) }]
    : versionIn(source) !== null ? [{ label: '', scene: other?.scene, pieces: other ? other.scene.shots.map(q => pieceOf(other.scene, q, 'previs')!) : [] }]
    : [{ label: '', pieces: take ? wholeTake(data, take.take) : source === 'picked' ? cutTogether(data, clip.shots, roughCut(data, states)) : clip.shots.map(q => pieceOf(data.scene, q, 'previs')!) }];
  const total = Math.max(0.01, ...reels.map(r => r.pieces.reduce((n, p) => n + p.out - p.in, 0)));
  const side = source === 'side', save = <SaveButton now={{ scene, segment: clip.segment.id, ...(side ? { source: left, beside: right, ...(chosen ? { shot: chosen.id } : {}) } : { source: take ? take.take.id : source === 'picked' || versionIn(source) !== null ? source : 'previs' }) }} title={`${side && chosen ? chosen.id : clip.segment.id} · ${side ? say('Side by side') : take ? takeName(clip, take.take.id, say) : source === 'picked' ? say('As picked') : previsName(clip, source, say)}`} />;
  return (
    <div className="player">
      <div className="cliphead"><h2>{clip.segment.id}{clip.segment.name && ` · ${clip.segment.name}`}</h2>
        <div className="seg">
          <button aria-pressed={source === 'previs' || versionIn(source) !== null} onClick={() => setSource('previs')}>{previsName(clip, versionIn(source) !== null ? source : null, say)}</button><VersionPicker clip={clip} />
          {near && <button aria-pressed={!!take} className={near.take.void ? 'void' : ''} onClick={() => setSource(near.take.id)}>{takeName(clip, near.take.id, say)}</button>}
          {takes.length > 1 && <select className={`arrow ${take ? 'on' : ''}`} aria-label={say('Takes')} title={say('{n} takes', { n: takes.length })} value={near!.take.id} onChange={e => setSource(e.target.value)}>{[...takes].reverse().map(g => <option key={g.take.id} value={g.take.id}>{full(g)}</option>)}</select>}
          {swapped && <button aria-pressed={source === 'picked'} onClick={() => setSource('picked')}>{say('As picked')}</button>}
          {takes.length + early.length + listed.length > 1 && <button aria-pressed={source === 'side'} onClick={() => (versionIn(source) !== null ? compare(null, source, 'previs') : takes.length && source !== 'previs' ? setSource('side') : listed.length > 1 ? compare(chosen?.id ?? null, previsAt(listed.findLast(v => !v.current)!.n), 'previs') : takes.length ? setSource('side') : compare(chosen?.id ?? null, `previs@${early[0].id}`, 'previs'))}>{say('Side by side')}</button>}
        </div>
      </div>
      {source === 'previs' && !flat ? <Previs3D clip={clip} save={save} />
        : <Reels reels={reels} save={save} overlay={source === 'side' ? undefined : <><Pins on={shot => versions(shot)[0]} /><Marker /></>} voices={!take && !other && source !== 'side'}
          bar={<Cells clip={clip} pieces={reels[0].pieces} total={total} main={side && versionIn(left) !== null ? left : versionIn(source) !== null ? source : null} others={pairs} beside={source !== 'side' || right.startsWith('previs@') ? undefined : right === 'previs' ? null : right} />}
          tools={take && !checking && <Verdict clip={clip} g={take} />} />}
      {!take && source !== 'side' && source !== 'picked' && !still && <><VersionBar clip={clip} /><SetHints clip={clip} /></>}
      {take && !still && !checking && <TakeLine clip={clip} g={take} check={() => setChecking(true)} />}
      {take && checking && <CutTable key={take.take.id} take={take.take} spot={() => (spot.file === take.take.file ? spot.time : 0)} onDone={() => setChecking(false)} />}
    </div>
  );
}

// ---------- Choosing ----------

/** Puts a take into the cut for some shots. A take from before a change needs one more word: use it as it is. */
export function usePick(clip: Clip) {
  const { data, can, run, tell, say } = useSession(), prints = useMemo(() => fingerprintAll(data), [data]), sign = can('sign');
  const old = (take: Take, shots: string[]) => Object.fromEntries(shots.map(id => [id, outOfDate(data, prints, take, id)] as const).filter(([, l]) => l.length));
  const pick = async (take: Take, shots: string[], asIs = false) => {
    const back = Object.entries(clip.swapped).filter(([id, t]) => t !== take && shots.includes(id));
    if (!(await run(sign ? { type: 'sign', shots, take: take.id, ...(asIs ? { asIs } : {}) } : { type: 'recommend', shots, take: take.id }))) return;
    if (back.length && shots.length > 1) tell(say('{shots} came from another take before. Now all of it is {take}.', { shots: back.map(([id]) => id).join(', '), take: takeName(clip, take.id, say) }));
  };
  return { sign, may: sign || can('review'), old, pick };
}

function PickButton({ clip, take, shots, label, main }: { clip: Clip; take: Take; shots: string[]; label: string; main?: boolean }) {
  const { say } = useSession(), { sign, may, old, pick } = usePick(clip), [sure, setSure] = useState(false), changed = old(take, shots), layers = [...new Set(Object.values(changed).flat())] as Layer[];
  if (!may) return null;
  if (sign && layers.length && sure) return <span className="sure"><span>{say('{layers} changed after this take was made, in {shots}.', { layers: layers.map(l => say(l)).join(', '), shots: Object.keys(changed).join(', ') })}</span><button className="main" onClick={() => { setSure(false); void pick(take, shots, true); }}>{say('Use it as it is')}</button><Cancel onClick={() => setSure(false)} /></span>;
  return <button className={main ? 'main' : ''} onClick={() => (sign && layers.length ? setSure(true) : void pick(take, shots))}>{label}</button>;
}

function Verdict({ clip, g }: { clip: Clip; g: Generation }) {
  const { say, states, run, can } = useSession(), t = g.take, own = g.shots.filter(id => clip.segment.shots.includes(id)), full = own.length === clip.shots.length, mine = own.filter(id => states[id].entry.take === t.id && states[id].status === 'locked');
  if (t.void) return <><span className="muted">{say('Put aside by {name}: {why}', { name: say(t.void.by), why: t.void.note })}</span>{(can('review') || can('sign')) && <button onClick={() => run({ type: 'restore', take: t.id })}>{say('Bring back')}</button>}</>;
  if (full && clip.main === t && mine.length + Object.keys(clip.swapped).length >= own.length) return <span className="state picked">{say('Main take')}</span>;
  if (!full && mine.length === own.length) return <span className="state picked">{say('Used for {shots}', { shots: own.join(', ') })}</span>;
  return <PickButton clip={clip} take={t} shots={own} label={full ? say(can('sign') ? 'Make this the main take' : 'Put it forward as the main take') : say('Use it for {shots}', { shots: own.join(', ') })} />;
}

/** Where a take comes from, and the rarer things one can do with it. */
function TakeLine({ clip, g, check }: { clip: Clip; g: Generation; check: () => void }) {
  const { say, can, run, data, states } = useSession(), t = g.take, [aside, setAside] = useState(false), [why, setWhy] = useState(''), signed = clip.segment.shots.some(id => states[id].entry.take === t.id && states[id].entry.signedBy), planned = useMemo(() => Object.entries(shouldShow(data, g.shots)).filter(([, p]) => p.length), [data.scene, t]);
  return (
    <div className="takeline">
      <small className="muted">{[t.model ?? say('model not recorded'), t.via, t.cost ? `${t.cost} ${data.project.currency}` : null, t.duration ? seconds(t.duration) : null, t.time ? when(t.time) : null, clip.others.length ? say('from previs v{n}', { n: t.previs ?? 1 }) : null, t.patches && clip.takes.some(x => x.take.id === t.patches) ? say('repairs {take}', { take: takeName(clip, t.patches, say) }) : null].filter(Boolean).join(' · ')}</small>
      <span className="space" />
      <details className="menu"><summary>{say('More')}</summary><div>
        {can('review') && <button onClick={check} title={say('Optional. Exact cuts are a job for the editor, later.')}>{say('Check cuts')}</button>}
        {(can('review') || can('sign')) && !t.void && !signed && <button onClick={e => { setAside(true); e.currentTarget.closest('details')!.open = false; }}>{say('Put aside')}</button>}
        {planned.length > 0 && <details><summary>{say('Who should be in it')}</summary>{planned.map(([id, people]) => <small key={id}>{id}: {people.join(', ')}</small>)}</details>}
        <small className="muted">{t.id}{t.audio && <><br />{say(t.audio.use === 'timbre' ? 'Made with samples of these voices' : 'Made with the finished preview dialogue')}: {t.audio.voices.join('; ')}</>}{t.note && <><br />{t.note}</>}</small>
      </div></details>
      {aside && <form className="row" onSubmit={async e => { e.preventDefault(); if (why.trim() && (await run({ type: 'void', take: t.id, note: why }))) { setAside(false); setWhy(''); } }}>
        <input autoFocus value={why} aria-label={say('Why?')} placeholder={say('Why? So nobody tries it again for the same reason')} onChange={e => setWhy(e.target.value)} /><button className="main" disabled={!why.trim()}>{say('Put aside')}</button><Cancel onClick={() => setAside(false)} /></form>}
    </div>
  );
}

// ---------- What was asked for ----------

const WRITTEN = LAYERS.filter(l => l !== 'edit');
function Directions({ clip }: { clip: Clip }) {
  const { data, say, chosen, change, can, id, source, tell } = useSession(), [writing, setWriting] = useState<'clip' | 'shot' | null>(null), { scene } = data;
  const name = (who: string) => data.library.find(a => a.id === who)?.name ?? scene.characters.find(c => c.id === who)?.name ?? who;
  const end = clip.t0 + clip.seconds, built = useMemo(() => buildPrompt(data, clip.segment.shots, clip.t0, end), [data, clip]), lines = (chosen ? [chosen] : clip.shots).flatMap(q => (q.lines ?? []).map((l, i) => ({ q, l, i })));
  const take = clip.takes.find(g => g.take.id === source)?.take, notes = clip.segment.notes ?? {}, own = chosen?.notes ?? {};
  const written = (n: Partial<Record<Layer, string>>) => WRITTEN.filter(l => n[l]).map(l => <p key={l}><small>{say(l)}</small> {n[l]}</p>);
  const editors = (n: Partial<Record<Layer, string>>, save: (l: Layer, text: string) => void) => <div className="editors">{WRITTEN.map(l => <div key={l}><small>{say(l)}</small><TextEditor label={say(l)} value={n[l] ?? ''} rows={2} saveLabel={say(can('edit', { layer: l }) ? 'Save' : 'Send as a request')} onSave={text => save(l, text)} /></div>)}</div>;
  const head = (title: string, which: 'clip' | 'shot') => <h3>{title}<button className="quiet" onClick={() => setWriting(w => (w === which ? null : which))}>{say(writing === which ? 'Done writing' : 'Edit')}</button></h3>;
  return (
    <div className="directions">
      {chosen && <section>{head(say('Only in {shot}', { shot: chosen.id }), 'shot')}<p>{chosen.desc}</p>{writing === 'shot' ? editors(own, (layer, text) => change({ op: 'shot.notes', shot: chosen.id, layer, text })) : written(own)}</section>}
      <section>{head(say('For the whole clip'), 'clip')}
        {writing === 'clip' ? editors(notes, (layer, text) => change({ op: 'segment.notes', segment: clip.segment.id, layer, text })) : Object.keys(notes).length ? written(notes) : <p className="muted">{say('Nothing written for the whole clip yet. What holds for every shot belongs here, once.')}</p>}</section>
      {lines.length > 0 && <section><h3>{say('Dialogue')}</h3>{lines.map(({ q, l, i }) => <p key={`${q.id} ${i}`} className="line"><small>{letterOf(clip, q.id)}</small> <b>{name(l.who)}{l.vo && ' (V.O.)'}</b> {l.text}</p>)}</section>}
      {!chosen && clip.shots.some(q => q.desc) && <details><summary>{say('What happens, shot by shot')}</summary>{clip.shots.map(q => <p key={q.id} className="line"><small>{letterOf(clip, q.id)}</small> {q.desc}</p>)}</details>}
      {built.refs.length > 0 && <details><summary>{say('References')} ({built.refs.length})</summary><div className="refs">{built.refs.map(r => <img key={r.file} src={mediaUrl(id, r.file)} alt={r.use} title={r.use} loading="lazy" />)}</div></details>}
      <details><summary>{say(take?.prompt ? 'The prompt this take was made with' : 'Full prompt, as it stands now')}</summary><pre>{take?.prompt ?? built.text}</pre><button className="quiet" onClick={() => navigator.clipboard.writeText(take?.prompt ?? built.text).then(() => tell(say('Copied')))}>{say('Copy')}</button></details>
    </div>
  );
}

// ---------- The shots ----------

function Shots({ clip }: { clip: Clip }) {
  const { data, say, chosen, choose, source, states, versions } = useSession(), under = useUnder(), still = data.project.kind === 'still', rough = useMemo(() => roughCut(data, states), [data, states]), viewed = clip.takes.find(g => g.take.id === source)?.take;
  const { marked, toggle } = useMarks(clip);
  return (
    <div className="shots" style={{ '--n': clip.shots.length } as React.CSSProperties}>
      {clip.shots.map(q => {
        const n = [...new Set(versions(q.id))].reduce((sum, on) => sum + countNotes(clip, on, q.id), 0), from = clip.swapped[q.id], on = marked.includes(q.id), take = source === 'previs' ? null : viewed && viewed !== clip.main && cutOf(viewed, q.id) ? viewed : rough[q.id] ?? viewed ?? clip.shown;
        return (
          <div key={q.id} className={`shotcard ${q === chosen ? 'on' : ''} ${q === under ? 'under' : ''}`}>
            <button className="pic" aria-pressed={q === chosen} onClick={() => choose(q === chosen ? null : q.id)} title={q.desc}>
              <Frame shot={q} take={take} />{n > 0 && <span className="n">{say('{n} notes', { n })}</span>}{from && <span className="from">{say('from take {k}', { k: takeNumber(clip, from.id) })}</span>}</button>
            <button className={`mark ${on ? 'on' : ''}`} aria-pressed={on} title={say(on ? 'Marked to be made again. Click to unmark.' : 'Mark it to be made again')} onClick={() => toggle(q.id)}>{say('redo')}</button>
            <span className="line"><b>{q.id}</b>{!still && <span className="num">{seconds(q.t1 - q.t0)}</span>}</span>
          </div>
        );
      })}
    </div>
  );
}

/** The chosen shot in the previs and in every take, next to each other. */
function Swap({ clip, shot }: { clip: Clip; shot: Shot }) {
  const { data, say, states, choose, lookAt } = useSession(), rough = roughCut(data, states)[shot.id], { marked, toggle } = useMarks(clip), takes = clip.takes.filter(g => g.take.file && !g.take.void && cutOf(g.take, shot.id)).reverse(), signed = states[shot.id].status === 'locked';
  return (
    <div className="swap">
      <div className="opt"><button className="pic" onClick={() => lookAt(shot.id, 'previs')}><Frame shot={shot} take={null} /></button><span className="row muted">{say('Previs')}</span></div>
      {takes.map(({ take }) => (
        <div key={take.id} className={`opt ${rough === take ? 'current' : ''}`}>
          <button className="pic" title={say('Look at it')} onClick={() => lookAt(shot.id, take.id)}><Frame shot={shot} take={take} /></button>
          <span className="row"><span>{takeName(clip, take.id, say)}{clip.chosen && take === clip.main && ` · ${say('main')}`}</span><span className="space" />{rough === take && signed ? <span className="state picked">{say('used for {shot}', { shot: shot.id })}</span> : <PickButton clip={clip} take={take} shots={[shot.id]} label={say('Use this one')} />}</span>
        </div>
      ))}
      <div className="swaptext">
        <p className="muted">{takes.length > 1 && clip.main ? say('The rest of {clip} stays on {take}. The rough cut plays it this way, and the editor gets both files.', { clip: clip.segment.id, take: takeName(clip, clip.main.id, say).toLowerCase() }) : takes.length ? say('Picture and sound are taken together. Once there is another take, this shot can come from it.') : say(clip.takes.some(g => g.take.void) ? 'Every take of this shot was put aside.' : 'This shot has not been made yet.')}</p>
        <div className="row"><button aria-pressed={marked.includes(shot.id)} onClick={() => toggle(shot.id)}>{say(marked.includes(shot.id) ? 'Marked to be made again' : 'Make this shot again')}</button><button className="quiet" onClick={() => choose(null)}>{say('Back to the whole clip')}</button></div>
      </div>
    </div>
  );
}

// ---------- Making it again ----------

/** The system marks what changed or has a person's note. A click marks or unmarks by hand. */
function useMarks(clip: Clip) {
  const { marks, setMarks } = useSession(), marked = clip.segment.shots.filter(id => marks[id] ?? clip.redo.includes(id));
  return { marked, all: () => setMarks({ ...marks, ...Object.fromEntries(clip.segment.shots.map(id => [id, true])) }), toggle: (id: string) => setMarks({ ...marks, [id]: !marked.includes(id) }), clear: () => setMarks(Object.fromEntries(Object.entries(marks).filter(([id]) => !clip.segment.shots.includes(id)))) };
}

function Again({ clip }: { clip: Clip }) {
  const { data, say, models, states, run, tell, listening, open, want, can } = useSession(), { marked, clear, all: markAll } = useMarks(clip), still = data.project.kind === 'still', model = models[0], made = clip.takes.some(g => g.take.file && !g.take.void);
  const plan = useMemo(() => (still || !model ? null : scenePlan(data.scene, marked, model)), [data.scene, marked.join(), model]), pieces = plan?.segments ?? [], all = marked.length === clip.shots.length, whole = model && !still ? scenePlan(data.scene, clip.segment.shots, model).segments : [];
  const len = (p: { t0: number; t1: number }) => seconds(p.t1 - p.t0), along = pieces.flatMap(p => p.shots.filter(id => !p.redo.includes(id))), list = (ids: string[]) => ids.join(', ');
  if (clip.state === 'asked') return <div className="again"><p>{say('This clip was asked for. Nothing is made before somebody approves it.')}</p><button onClick={() => open('decide')}>{say('Open')}</button></div>;
  if (clip.state === 'busy') return <div className="again"><p>{say('This clip is approved and being made. The take shows up here.')}</p><button onClick={() => open('decide')}>{say('Open')}</button></div>;
  if (made && !marked.length) return <div className="again quietly"><p className="muted">{clip.shots.length > 1 && say('To make some of it again, mark the shots. A note on a shot marks it by itself.')}</p><button className="quiet" onClick={markAll}>{say('Whole clip again')}</button></div>;
  const send = async (shots: string[]) => {
    const part = shots.length < clip.shots.length, text = part ? say('Make only these shots of {clip} again: {shots}. The rest keeps its take. Read the notes on the whole clip and on these shots first, and show me the cost before you generate.', { clip: clip.segment.id, shots: list(shots) }) : say(made ? 'Make {clip} again as a whole. Read the notes on it and on its shots first, and show me the cost before you generate.' : 'Make {clip}. Read the notes on it and on its shots first, and show me the cost before you generate.', { clip: clip.segment.id });
    if (!(await run({ type: 'instruct', shot: shots[0], whole: true, ...(clip.shown ? { take: clip.shown.id } : {}), text }))) return;
    tell(say(listening ? 'Your agent has it.' : 'Written down. Tell your agent "go", and it reads everything that is waiting.'));
    clear(); open('talk');
  };
  const byHand = (shots: string[]) => { want(shots); open('redo'); }, long = whole.some(p => p.tooLong), changed = clip.changed;
  return (
    <div className="again">
      <div className="text">
        {!made ? <p>{whyAside(clip, say) ?? say('Not made yet.')} {long && <span className="warn">{say('It is longer than {model} can make: {n} s at most. It has to be divided first.', { model: model.name, n: model.maxSeconds })}</span>}</p>
          : all ? <p><b>{say('All of it is marked.')}</b> {say('One generation, {s}.', { s: seconds(clip.seconds) })}</p>
          : <p><b>{say('Only the marked shots:')}</b> {still ? list(marked) : pieces.map(p => `${p.shots.length > 1 ? `${p.shots[0]}–${p.shots.at(-1)}` : p.shots[0]}, ${len(p)}`).join(' · ')}</p>}
        {along.length > 0 && <p className="muted">{say(along.length > 1 ? '{model} makes at least {n} s, so {shots} come along and keep their old pictures.' : '{model} makes at least {n} s, so {shots} comes along and keeps its old picture.', { model: model.name, n: model.minSeconds, shots: list(along) })}</p>}
        {changed.length > 0 && <p className="muted">{say('Changed since the take was made: {shots}.', { shots: [...Map.groupBy(changed, id => layersIn(states[id].changed, say))].map(([l, ids]) => `${ids.length === clip.shots.length && ids.length > 1 ? say('every shot') : list(ids)} (${l})`).join(', ') })}{(can('review') || can('sign')) && <> <button className="quiet" onClick={() => run({ type: 'waive', shots: changed.filter(id => states[id].status === 'stale') })}>{say('Makes no difference')}</button></>}</p>}
      </div>
      <button className="quiet" onClick={() => byHand(made && !all ? marked : clip.segment.shots)} title={say('Export the previs and the prompt, ask for approval, take in the clip')}>{say('Do it myself')}</button>
      {made && !all && <button onClick={() => send(marked)}>{say('Only these shots')}</button>}
      <button className="main" disabled={long} onClick={() => send(clip.segment.shots)}>{still ? say(made ? 'Whole clip again' : 'Have it made') : say(made ? 'Whole clip again, {s}' : 'Have it made, {s}', { s: seconds(clip.seconds) })}</button>
    </div>
  );
}
