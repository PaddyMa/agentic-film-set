// One library for two projects: taking people, places and things over from another one, and hearing what is newer there.
import { useEffect, useMemo, useState } from 'react';
import type { Asset } from '../../core/types.ts';
import type { News } from '../../core/share.ts';
import { api, type Shareable, type Sharing } from './api.ts';
import { Cancel, Dialog } from './bits.tsx';
import { useSession } from './session.ts';

const NONE: Sharing = { from: [], news: [] };
/** What is newer in the projects this one takes from. Asked again whenever something was taken over. */
export function useSharing(on: boolean): Sharing {
  const { id, data: { library, settings } } = useSession(), [sharing, set] = useState(NONE), some = library.some(a => a.linked);
  useEffect(() => { if (!on || !some) { set(NONE); return; } let here = true; api.sharing(id).then(s => { if (here) set(s); }, () => {}); return () => { here = false; }; }, [id, on, some, library, settings]);
  return sharing;
}

/** Where an entry is from, what is newer there, and the two ways on: take it, or go on alone. */
export function SharedFrom({ asset, sharing, open, mine }: { asset: Asset; sharing: Sharing; open: boolean; mine: boolean }) {
  const { say, change } = useSession(), from = asset.linked!.project, there = sharing.from.find(f => f.project === from), news = sharing.news.filter(n => n.asset === asset.id), gone = news.some(n => n.what === 'gone') || there?.name === null;
  const line = (n: News) => (n.what === 'about' ? say('name or grey figure') : `${n.what === 'model' ? say('3D model') : say('pictures')}${n.title && n.title !== asset.name ? ` “${n.title}”` : ''}${n.have && n.now && n.have !== n.now ? ` v${n.have} → v${n.now}` : ''}${n.why ? `: ${n.why}` : ''}`);
  if (!open && (!news.length || gone)) return null;
  return (
    <div className="hints">
      {open && <p><span>{say('From the project {name}', { name: there?.name ?? from })}{gone && ` (${say('it is no longer there')})`}</span> {mine && <button className="quiet" title={say('Everything stays as it is, and nothing newer is announced any more')} onClick={() => change({ op: 'share.own', assets: [asset.id] })}>{say('Cut the tie')}</button>}</p>}
      {!gone && news.length > 0 && <p><span>{say('Newer there: {what}', { what: news.map(line).join('; ') })}</span> {mine && <button className="quiet" title={say('What was set here stays, and the older version stays beside it')} onClick={() => change({ op: 'share.take', from, assets: [asset.id] })}>{say('Take it over')}</button>}</p>}
    </div>
  );
}

const KIND: Record<string, string> = { character: 'People', place: 'Places', prop: 'Things' };
export function ShareDialog({ onClose }: { onClose: () => void }) {
  const { id, say, change, attempt, data } = useSession(), [projects, setProjects] = useState<{ id: string; name: string }[]>([]), [from, setFrom] = useState(''), [there, setThere] = useState<Shareable | null>(null), [on, setOn] = useState<Set<string>>(new Set()), [find, setFind] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { void attempt(api.projects).then(p => p && setProjects(p.filter(x => x.id !== id))); }, []);
  useEffect(() => { setThere(null); setOn(new Set()); if (!from) return; let here = true; void attempt(() => api.shareable(id, from)).then(s => { if (here && s) setThere(s); }); return () => { here = false; }; }, [from]);
  const list = useMemo(() => (there?.entries ?? []).filter(e => e.here !== 'linked' && `${e.name} ${e.id}`.toLowerCase().includes(find.trim().toLowerCase())), [there, find]), put = (ids: string[], add: boolean) => setOn(o => { const n = new Set(o); for (const x of ids) if (add) n.add(x); else n.delete(x); return n; });
  const only = there?.entries.filter(e => on.has(e.id)).flatMap(e => e.onlyInScenes ?? []) ?? [];
  const take = async () => { setBusy(true); await change({ op: 'share.take', from, assets: [...on] }); setBusy(false); onClose(); };
  return (
    <Dialog title={say('Take over from another project')} onClose={onClose}>
      <p className="muted">{say('People, places and things come with the pictures and models in use there. This project remembers which version it took, and only tells you when there is a newer one.')}</p>
      <select autoFocus value={from} aria-label={say('Project')} onChange={e => setFrom(e.target.value)}><option value="">{say('Choose a project')}…</option>{projects.map(p => <option key={p.id} value={p.id}>{p.name}{projects.some(q => q !== p && q.name === p.name) ? ` (${p.id})` : ''}</option>)}</select>
      {there && <><div className="row"><input value={find} aria-label={say('Search')} placeholder={say('Search')} onChange={e => setFind(e.target.value)} /><button className="quiet" onClick={() => put(list.map(e => e.id), !list.every(e => on.has(e.id)))}>{list.length > 0 && list.every(e => on.has(e.id)) ? say('None of these') : say('All of these')}</button></div>
        <div className="takelist">{Object.entries(KIND).map(([k, name]) => { const some = list.filter(e => e.kind === k); return some.length > 0 && <fieldset key={k}><legend>{say(name)} <span className="muted">{some.length}</span></legend>{some.map(e => <label key={e.id}><input type="checkbox" checked={on.has(e.id)} onChange={x => put([e.id], x.target.checked)} /> <span>{e.name} <small className="muted">{[e.pictures && say('{n} pictures', { n: e.pictures }), e.models && say('3D model'), e.here === 'own' && say('is here already, both are joined')].filter(Boolean).join(' · ')}</small></span></label>)}</fieldset>; })}
          {!list.length && <p className="muted">{say('Nothing more to take over.')}</p>}</div>
        {only.length > 0 && <p className="muted">{say('Looks that hold only in some scenes there stay behind, because the scenes here are others: {names}. Your agent can bring them if you say for which scenes.', { names: only.slice(0, 8).map(o => o.title).join(', ') + (only.length > 8 ? '…' : '') })}</p>}</>}
      <div className="row"><button className="main" disabled={!on.size || busy || !data.project} onClick={take}>{busy ? say('Taking over…') : say('Take over ({n})', { n: on.size })}</button><Cancel onClick={onClose} /></div>
    </Dialog>
  );
}
