// Versions of the previs of a clip: the list to choose from, one of them alone, and hints about its set.
import { useEffect, useState } from 'react';
import type { ClipVersion } from '../../core/types.ts';
import { newerModels } from '../../core/assets.ts';
import { oddSets, previsAt, versionIn, versionsOf } from '../../core/versions.ts';
import type { Clip } from '../../core/review.ts';
import { api } from './api.ts';
import { Cancel, when } from './bits.tsx';
import { letterOf, seconds, useSession, type Other } from './session.ts';
import type { Say } from './text.ts';

const known = new Map<string, Promise<Omit<Other, 'n'>>>();
/** Other versions of the previs, by the names in `wanted`. A kept version never changes, so it is read once. */
export function useOthers(project: string, scene: string | null, clip: string | null, wanted: string[], versions: ClipVersion[] | undefined, failed: (e: Error) => void): Record<string, Other> {
  const [got, setGot] = useState<Record<string, Other>>({}), need = wanted.flatMap(s => { const n = versionIn(s), v = n !== null && versions?.find(x => x.clip === clip && x.n === n && !x.current); return v && v.file ? [{ s, n: n!, file: `${project}/${scene}/${v.file}` }] : []; }), key = need.map(x => x.file).join();
  useEffect(() => {
    let on = true;
    if (!scene || !clip) return;
    void Promise.all(need.map(async ({ s, n, file }) => {
      if (!known.has(file)) known.set(file, api.previs(project, scene, clip, n).then(({ scene, t0 }) => ({ key: file, scene, t0 })));
      return [s, { n, ...(await known.get(file)!.catch(e => { known.delete(file); throw e; })) }] as const;
    })).then(all => { if (on) setGot(Object.fromEntries(all)); }, e => { if (on) failed(e as Error); });
    return () => { on = false; };
  }, [key]);
  return Object.fromEntries(need.flatMap(x => (got[x.s]?.key === x.file ? [[x.s, got[x.s]]] : [])));
}

const short = (s: string, n = 44) => (s.length > n ? `${s.slice(0, n)}…` : s);
export const versionLine = (v: ClipVersion, say: Say) => `v${v.n}${v.why ? ` · ${short(v.why)}` : v.n === 1 ? ` · ${say('the first one')}` : ''}${v.current ? ` (${say('in use')})` : ''}`;
/** What a version of the previs is called: "Previs", or with its number once there are several. */
export const previsName = (clip: Clip, on: string | null, say: Say) => { const n = on === null || on === 'previs' ? clip.version : versionIn(on); return clip.others.length ? say('Previs v{n}', { n: n ?? 1 }) : say('Previs'); };

/** The list next to the "Previs" button. */
export function VersionPicker({ clip }: { clip: Clip }) {
  const { data, source, setSource, say } = useSession(), all = versionsOf(data, clip.segment.id), n = versionIn(source);
  if (all.length < 2) return null;
  return <select className={`arrow ${source === 'previs' || n !== null ? 'on' : ''}`} aria-label={say('Versions of the previs')} title={say('{n} versions of the previs', { n: all.length })} value={n ?? clip.version} onChange={e => setSource(Number(e.target.value) === clip.version ? 'previs' : previsAt(Number(e.target.value)))}>{[...all].reverse().map(v => <option key={v.n} value={v.n}>{versionLine(v, say)}</option>)}</select>;
}

/** Below the picture: which version this is, why it was made, and what can be done with it. */
export function VersionBar({ clip }: { clip: Clip }) {
  const { data, source, setSource, say, run, tell } = useSession(), all = versionsOf(data, clip.segment.id), n = versionIn(source) ?? clip.version, v = all.find(x => x.n === n)!, now = all.find(x => x.current)!, [why, setWhy] = useState<string | null>(null);
  const longer = Math.round((v.seconds - now.seconds) * 10) / 10, last = data.scene.segments.at(-1)?.id === clip.segment.id, other = v.shots.join() !== now.shots.join();
  const use = async () => { const r = await run({ type: 'previsUse', clip: clip.segment.id, version: v.n }); if (!r) return; setSource('previs'); const renamed = Object.entries((r.renamed ?? {}) as Record<string, string>); if (renamed.length) tell(say('Some shots got new names, because theirs are taken in this scene: {names}', { names: renamed.map(([a, b]) => `${a} → ${b}`).join(', ') })); };
  const start = async () => { if (why?.trim() && (await run({ type: 'previsNew', clips: [clip.segment.id], why }))) { setWhy(null); tell(say('What was there is kept as version {n}.', { n: clip.version })); } };
  return (
    <div className="takeline version">
      <small className="muted">{[all.length > 1 ? `v${v.n}${v.current ? ` ${say('in use')}` : ''}` : null, v.why, v.by && `${say(v.by)}, ${when(v.time)}`, v.from && say('from {scene}', { scene: v.from }), v.with?.length ? say('together with {clips}', { clips: v.with.join(', ') }) : null, !v.current && seconds(v.seconds)].filter(Boolean).join(' · ')}</small>
      <span className="space" />
      {v.current ? why === null && <button className="quiet" title={say('Keeps the previs as it is now, and you go on in the next version')} onClick={() => setWhy('')}>{say('New version')}</button> : <button className="main" onClick={use}>{say('Use this version')}</button>}
      {!v.current && other && <p className="warn">{say('It has other shots than the one in use: {there} instead of {here}. Takes stay with the shots they were made for.', { there: v.shots.join(', '), here: now.shots.join(', ') })}</p>}
      {!v.current && !last && Math.abs(longer) >= 0.1 && <p className="muted">{say(longer > 0 ? 'It is {n} s longer. The clips after it move.' : 'It is {n} s shorter. The clips after it move.', { n: Math.abs(longer) })}</p>}
      {why !== null && <form className="row" onSubmit={e => { e.preventDefault(); void start(); }}><input autoFocus value={why} maxLength={300} aria-label={say('What do you want to try?')} placeholder={say('What do you want to try?')} onChange={e => setWhy(e.target.value)} /><button className="main" disabled={!why.trim()}>{say('Start')}</button><Cancel onClick={() => setWhy(null)} /></form>}
    </div>
  );
}

/** What happens in another version, shot by shot. */
export function VersionShots({ clip, other }: { clip: Clip; other: Other }) {
  const { say, go, data } = useSession(), name = (who: string) => data.library.find(a => a.id === who)?.name ?? other.scene.characters.find(c => c.id === who)?.name ?? who;
  return (
    <div className="directions">
      <section><h3>{say('Shots of version {n}', { n: other.n })}</h3>{other.scene.shots.map(q => <div key={q.id} className="line"><button className="quiet" onClick={() => go(q.id, undefined, 0)}><b>{letterOf(clip, q.id)}</b></button> <span className="num muted">{seconds(q.t1 - q.t0)}</span> {q.desc}{(q.lines ?? []).map((l, i) => <p key={i} className="line"><b>{name(l.who)}</b> {l.text}</p>)}</div>)}</section>
      <p className="muted">{say('Notes written here belong to this version. To change it, put it to use first.')}</p>
    </div>
  );
}

/** Hints, never a must: clips with another set than the rest, and models of which there is a newer version. */
export function SetHints({ clip }: { clip?: Clip }) {
  const { data, say, change, clips } = useSession(), { scene, library } = data, odd = oddSets(scene).filter(id => !clip || id === clip.segment.id), several = clips.length > 1;
  // What the whole scene shares is said on the page of the scene, unless there is only this clip.
  const newer = newerModels(scene, library).filter(x => (clip ? x.clip === clip.segment.id || (!x.clip && !clip.segment.world) : true));
  if (!odd.length && !newer.length) return null;
  return (
    <div className="hints">
      {several && odd.map(id => <p key={id}><span>{say('{clip} has another set than the rest of the scene.', { clip: id })}</span> <button className="quiet" onClick={() => change({ op: 'set.share', clip: id })}>{say('Use it for the whole scene')}</button></p>)}
      {newer.map(x => <p key={`${x.asset} ${x.as} ${x.clip}`}><span>{say('{name}: version {now} is in use in the library, version {have} stands here.', { name: x.name, now: x.now, have: x.have })}{x.clip && ` (${x.clip})`}</span> <button className="quiet" title={say('What this scene changed for itself stays as it is')} onClick={() => change({ op: 'use', asset: x.asset, model: x.model, version: x.now, ...(x.as ? { as: x.as } : {}), ...(x.clip ? { clip: x.clip } : {}) })}>{say('Take version {n}', { n: x.now })}</button></p>)}
    </div>
  );
}
