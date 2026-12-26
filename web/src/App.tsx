// Holds the open film and one scene of it, and puts the page together.
import { MAIN, inPlainLight } from '../../core/assets.ts';
import { Saving } from './save.tsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Actor, Change, Layer, ProjectData, Shot } from '../../core/types.ts';
import { reuse } from '../../core/reuse.ts';
import { sceneStage, shotStates } from '../../core/status.ts';
import { clipsOf, type Clip } from '../../core/review.ts';
import { todoFor } from '../../core/todo.ts';
import { can, holders } from '../../core/permissions.ts';
import { blankScene, filmWide, layersOf, onServer, type Handle } from '../../core/changes.ts';
import { aboutFilm, type Action } from '../../core/actions.ts';
import { aspectOf, segmentOf, shotAt } from '../../core/evaluate.ts';
import { api, ApiError, mediaUrl, type Film, type OpenScene, type RenderJob } from './api.ts';
import { makeSay, type Lang } from './text.ts';
import { inside, keep, kept, NO_MARK, playhead, SessionContext, useSession, type Cue, type Mark, type Panel, type Peek, type Session, type Source, within } from './session.ts';
import { RequestDialog } from './bits.tsx';
import { ShotPanel } from './shot.tsx';
import { FilmView, NewProject, SceneDialog } from './film.tsx';
import { ProjectView } from './project.tsx';
import { TalkPanel } from './talk.tsx';
import { SceneView } from './scene.tsx';
import { ClipView } from './clip.tsx';
import { DecidePanel, DeliveryPanel, HistoryPanel, LibraryPanel, RedoPanel, TeamPanel } from './panels.tsx';
import { previsAt, versionIn } from '../../core/versions.ts';
import { useOthers } from './versions.tsx';
import { Stage } from './stage.ts';

/** Everything that is not talking or deciding. */
const MORE: [Panel, string, () => React.JSX.Element][] = [
  ['manual', 'Adjust by hand', ShotPanel], ['library', 'People, places, look', LibraryPanel], ['redo', 'Generate and take in', RedoPanel], ['history', 'History', HistoryPanel], ['delivery', 'Delivery', DeliveryPanel], ['team', 'Team', TeamPanel],
];
const NO_SHOT: Shot = { id: '', kind: 'video', t0: 0, t1: 0, desc: '', camera: { fov: 40, pos: { keys: [{ t: 0, v: [0, 1, 5] }] }, look: { keys: [{ t: 0, v: [0, 1, 0] }] } } };
const NO_SCENE: OpenScene['data'] = { scene: blankScene(), takes: [], board: {}, requests: [], comments: [], snapshots: {} };

/** The server cannot draw 3D. When it needs a previs or a picture, an open page draws it frame by frame. */
async function drawFor(job: RenderJob, open: Film) {
  // A page somebody looks at draws fast. One in the background waits a moment, in case such a page takes the job.
  for (let n = 0; ; n++) {
    const c = await api.claim(job.id, !document.hidden);
    if (c.mine) break;
    if (!c.retry || n > 3) return;
    await new Promise(r => setTimeout(r, c.retry));
  }
  let gaveBack = false;
  // It can be for another project than the one on this page.
  const film = open.project.id === job.project ? open : await api.film(job.project), a = job.alone, scene = !a ? (await api.scene(job.project, job.scene)).data.scene : 'asset' in a ? await api.model(job.project, a.asset, a.model, a.version) : (await api.previs(job.project, job.scene, a.clip, a.version)).scene, stage = new Stage(document.createElement('canvas'), f => mediaUrl(job.project, f)), shots = scene.shots.filter(s => job.shots.includes(s.id));
  try {
    const ratio = aspectOf({ project: film.project, scene });
    if (ratio >= 1) stage.setSize(1280, 2 * Math.round(640 / ratio)); else stage.setSize(2 * Math.round(640 * ratio), 1280);
    stage.setScene(a && 'asset' in a && a.plain ? inPlainLight(scene, film.library.find(x => x.id === a.asset)?.models?.find(m => m.id === (a.model ?? MAIN))?.versions.find(v => v.n === a.version)?.size ?? null) : scene);
    await stage.ready();
    const have = new Set(job.have ?? []);
    for (let n = 0; n < job.frames; n++) {
      if (have.has(n)) continue;
      // Went to the background half way: hand the rest to a page that is in front, if there is one.
      if (document.hidden && !gaveBack && !job.have) { gaveBack = true; await api.release(job.id); return; }
      // The spare time at each end stays on the first and last shot, so the clip has no extra cuts.
      const t = job.at ? job.at[n] : job.t0 + n / job.fps + 1e-4, still = shots.length === 1, shot = still ? shots[0] : shots.findLast(s => t >= s.t0) ?? shots[0], time = Math.min(t, scene.duration);
      const stamp = job.at && !job.bare ? `${shot.id} · ${time.toFixed(1)} s` : undefined;
      await api.frame(job.id, n, job.view === 'top' ? await stage.plan(time, shot, job.around) : await stage.picture(time, shot, job.labels, stamp));
    }
    await api.jobDone(job.id);
  } finally { stage.dispose(); }
}

const address = (project: string, scene: string | null, clip?: string | null) => `?project=${encodeURIComponent(project)}${scene ? `&scene=${encodeURIComponent(scene)}` : ''}${scene && clip ? `&clip=${encodeURIComponent(clip)}` : ''}`;
/** What an open clip shows first: the picks if single shots come from another take, else its take, else the previs. */
const firstSource = (c: Clip | undefined): Source => (!c ? 'previs' : Object.keys(c.swapped).length ? 'picked' : c.shown?.id ?? 'previs');

/** What stands side by side in a clip: what somebody chose, else the take in use on the right and another one, or the previs, on the left. */
function pairOf(clip: Clip | null, sides: [string, string] | null): [string, string] {
  if (!clip) return ['previs', 'previs'];
  const made = clip.takes.filter(g => g.take.file), others = made.filter(g => !g.take.void), known = (x: string | undefined) => x?.startsWith('previs') || made.some(g => g.take.id === x);
  const right = known(sides?.[1]) ? sides![1] : clip.shown?.id ?? (others[0] ?? made[0])?.take.id ?? 'previs';
  return [known(sides?.[0]) ? sides![0] : others.find(g => g.take.id !== right)?.take.id ?? 'previs', right];
}

export function App({ id, first, projects }: { id: string; first: string | null; projects: { id: string; name: string }[] }) {
  const [film, setFilm] = useState<Film | null>(null), [part, setPart] = useState<OpenScene | null>(null), [sceneId, setSceneId] = useState<string | null | undefined>(first ?? undefined), [problem, setProblem] = useState(''), [listening, setListening] = useState(false), [waiting, setWaiting] = useState<Record<string, number>>({});
  const [lang, setLang] = useState<Lang>(kept('lang', navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en') === 'zh' ? 'zh' : 'en'), [roleId, setRole] = useState(kept('role', 'solo')), [creating, setCreating] = useState(false), [managing, setManaging] = useState(false);
  const [looking, setLooking] = useState<string | null>(null), [cue, setCue] = useState<Cue>({ shot: '', t: 0, n: 0 }), [clipId, setClipId] = useState<string | null>(new URLSearchParams(location.search).get('clip')), [chosenId, setChosen] = useState<string | null>(null), [src, setSource] = useState<Source | null>(null), [marks, setMarks] = useState<Record<string, boolean>>({}), [wanted, want] = useState<string[] | null>(null), [panel, open] = useState<Panel>('talk'), [picked, pick] = useState<Handle | null>(null), [mark, setMark] = useState<Mark>(NO_MARK), [peek, setPeek] = useState<Peek | null>(null);
  const [sides, setSides] = useState<[string, string] | null>(null), [asking, setAsking] = useState<{ change: Change; layer: Layer } | null>(null), [message, setMessage] = useState<{ text: string; bad: boolean; n: number } | null>(null);
  const now = useRef({ film, part, sceneId, roleId }), turn = useRef(0), menu = useRef<HTMLDetailsElement>(null), say = useMemo(() => makeSay(lang), [lang]);
  now.current.sceneId = sceneId; now.current.roleId = roleId;

  /** Reads the film again, and the open scene unless the change was in another one. */
  const reload = useCallback(async (only?: string | null) => {
    const n = ++turn.current;
    try {
      // The open scene is asked for at the same time, if it is clear which one it is.
      const was = now.current.film, open = now.current.sceneId, early = open && was?.project.scenes.some(s => s.id === open) && !(only && only !== open && now.current.part?.data.scene.id === open) ? api.scene(id, open).catch(() => null) : null;
      const f = reuse(was, await api.film(id)), wanted = now.current.sceneId === undefined ? (f.project.scenes.length === 1 ? f.project.scenes[0].id : null) : now.current.sceneId, there = wanted && f.project.scenes.some(s => s.id === wanted) ? wanted : null;
      const old = now.current.part, same = only && only !== there && old?.data.scene.id === there;
      // What did not change stays the same object, so it is neither worked out nor drawn again.
      const p = !there ? null : same ? old : reuse(old, (there === open && (await early)) || (await api.scene(id, there)));
      // Two loads can finish out of order.
      if (n !== turn.current) return;
      now.current.film = f; now.current.part = p;
      setFilm(f); setPart(p); setSceneId(there); setListening(f.listening); setProblem('');
      const role = f.project.roles.find(r => r.id === now.current.roleId) ?? f.project.roles[0];
      api.waiting(id, role.id).then(setWaiting, () => {});
    } catch (e) {
      if (n !== turn.current) return;
      setProblem((e as Error).message);
      // Deleted while it was open.
      if (e instanceof ApiError && e.status === 404) { now.current.film = null; setFilm(null); }
    }
  }, [id]);
  useEffect(() => {
    void reload();
    return api.listen(id, { change: scene => { void reload(scene); }, listening: setListening, render: job => { if (now.current.film) drawFor(job, now.current.film).catch(e => console.error('Drawing for the server failed:', e)); } });
  }, [id, reload]);
  useEffect(() => { if (now.current.film) void reload(); }, [roleId, reload]);

  const tell = useCallback((text: string, bad = false) => setMessage({ text, bad, n: Date.now() }), []);
  useEffect(() => { if (!message) return; const t = setTimeout(() => setMessage(null), message.bad ? 9000 : 5000); return () => clearTimeout(t); }, [message]);
  useEffect(() => { document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en'; keep('lang', lang); }, [lang]);
  useEffect(() => { document.title = film ? `${film.project.name} · Agentic Film Set` : 'Agentic Film Set'; }, [film]);
  useEffect(() => { if (sceneId !== undefined) history.replaceState(null, '', address(id, sceneId, clipId)); }, [id, sceneId, clipId]);

  const data = useMemo<ProjectData | null>(() => film && { project: film.project, library: film.library, settings: film.settings, instructions: film.instructions, playbook: film.playbook, ...(part?.data ?? NO_SCENE) }, [film, part]), states = useMemo(() => (data ? shotStates(data) : null), [data]);
  const role = film?.project.roles.find(r => r.id === roleId) ?? film?.project.roles[0];
  const actor = useMemo<Actor>(() => ({ kind: 'human', name: role?.name ?? '', role: role?.id ?? '' }), [role?.id, role?.name]);
  const todo = useMemo(() => (data && states ? todoFor(data, actor, states) : []), [data, states, actor]);
  const shots = data?.scene.shots ?? [], shot = shots.find(s => s.id === cue.shot) ?? shots.find(s => data!.scene.segments.find(g => g.id === clipId)?.shots.includes(s.id)) ?? shots[0] ?? NO_SHOT;
  const clips = useMemo(() => (data && states ? clipsOf(data, states) : []), [data, states]), clip = clips.find(c => c.segment.id === clipId) ?? null, chosen = clip?.shots.find(s => s.id === chosenId) ?? null;
  const source: Source = src && (src === 'previs' || !!clip?.others.some(o => previsAt(o.n) === src) || src === 'side' || (src === 'picked' && clip && Object.keys(clip.swapped).length > 0) || clip?.takes.some(g => g.take.id === src && g.take.file)) ? src : firstSource(clip ?? undefined);

  const pair = pairOf(clip, sides), failed = useCallback((e: Error) => setMessage({ text: e.message, bad: true, n: Date.now() }), []), others = useOthers(id, sceneId ?? null, clip?.segment.id ?? null, [source, ...(source === 'side' ? pair : [])], data?.versions, failed), other = others[source] ?? null;
  const versions = (id: string | null): (string | null)[] => {
    const take = (x: string) => (x === 'previs' ? null : x);
    if (source === 'side') return pair.filter(x => !x.startsWith('previs@')).map(take);
    if (source !== 'picked') return [take(source)];
    return [(id ? clip?.swapped[id] ?? clip?.main : clip?.main)?.id ?? null];
  };

  // Tells the server where this person is, so "this one" means something to their agent.
  useEffect(() => {
    if (!actor.role) return;
    let told = '';
    const report = () => {
      if (document.hidden) return;
      const under = other ? shotAt(other.scene, inside(other, playhead.t)).id : shots.length ? shotAt(data!.scene, within(clip, playhead.t)).id : null, at = { actor, scene: sceneId ?? null, clip: clip?.segment.id ?? null, take: clip && clip.takes.some(g => g.take.id === source) ? source : null, chosen: chosen?.id ?? null, shot: chosen?.id ?? under, t: Math.round((playhead.t + (other?.t0 ?? 0)) * 100) / 100, ...(other ? { version: other.n } : {}), picked: !picked ? null : picked.what === 'entity' ? picked.id : `${picked.what} of ${picked.shot}` }, key = JSON.stringify(at);
      if (key !== told) { told = key; api.looking(id, at).catch(() => { told = ''; }); }
    };
    report();
    const timer = setInterval(report, 1500);
    return () => clearInterval(timer);
  }, [id, actor, data, sceneId, clip, source, chosen, picked, other]);

  if (!film || !data || !states || !role) return <main className="blank">{problem ? <><p>{say('The project could not be opened.')} {problem}</p><button onClick={() => reload()}>{say('Try again')}</button><button onClick={() => { location.search = ''; }}>{say('Open another project')}</button></> : <p>{say('Reading the project…')}</p>}</main>;

  const attempt = async <T,>(job: () => Promise<T>): Promise<T | null> => {
    try { return await job(); } catch (e) {
      if (e instanceof ApiError && e.status === 409) { await reload(); tell(say('Someone else changed this first. Here is the latest version, try again.'), true); }
      else tell(e instanceof ApiError ? e.message : e instanceof TypeError ? say('The server is not answering. Start it again in a terminal: {command}. What you wrote is kept.', { command: `cd "${now.current.film?.root ?? '.'}"; npm start` }) : (e as Error).message, true);
      return null;
    }
  };
  const run: Session['run'] = (action: Action, film = false) => attempt(async () => {
    const at = film ? null : now.current.sceneId ?? null, wide = aboutFilm(action) || (action.type === 'change' && filmWide(action.change)), rev = wide || !at ? now.current.film!.project.rev : now.current.part!.data.scene.rev;
    const r = await api.act(id, at, rev, actor, action);
    await reload();
    return r;
  });
  const allowed: Session['can'] = (p, scope) => can(data.project, actor, p, scope).ok;
  const go: Session['go'] = (shotId, t, into) => { setCue(c => ({ shot: shotId, t: t ?? shots.find(s => s.id === shotId)?.t0 ?? 0, n: c.n + 1, into })); };
  const show: Session['setSource'] = to => { setSource(to); if (versionIn(to) !== null) { setChosen(null); pick(null); setMark(NO_MARK); setPeek(null); } };
  const openScene: Session['openScene'] = (scene, shotId = '', t = 0) => {
    setManaging(false);
    if (scene !== sceneId) { now.current.sceneId = scene; setSceneId(scene); setPart(null); now.current.part = null; pick(null); setPeek(null); setMark(NO_MARK); setMarks({}); want(null); setClipId(null); void reload(); }
    else if (!shotId) setClipId(null);
    setChosen(null); setSource(null);
    setCue(c => ({ shot: shotId, t, n: c.n + 1 }));
  };
  const openClip: Session['openClip'] = (to, at, shotId) => {
    const c = clips.find(x => x.segment.id === to);
    if (to !== clipId) setSides(null);
    setClipId(c ? c.segment.id : null); setChosen(at && versionIn(at) !== null ? null : shotId ?? null); setSource(at ?? null); setMark(NO_MARK); setPeek(null);
    if (c) go(shotId ?? c.shots[0].id);
  };
  const lookAt: Session['lookAt'] = (shotId, at) => {
    const g = segmentOf(data.scene, shotId);
    if (!g) return;
    if (g.id !== clip?.segment.id) openClip(g.id, at, shotId); else { if (at) show(at); go(shotId); }
  };
  const verdicts = data.instructions.filter(x => ['asking', 'done'].includes(x.state) && x.by.role === role.id).length, total = Object.values(waiting).reduce((a, b) => a + b, 0), loading = !!sceneId && !part;

  const session: Session = {
    id, data, models: film.models, ffmpeg: film.ffmpeg, root: film.root, outline: film.outline, events: part?.events ?? [], originals: part?.originals ?? [], listening, waiting,
    states, todo, actor, role, say, can: allowed, run, attempt, tell, reload, sceneId: sceneId ?? null, openScene, aspect: aspectOf(data), url: f => mediaUrl(id, f),
    shot, picked, pick, go, cue: cue.shot && (shots.some(s => s.id === cue.shot) || other?.scene.shots.some(s => s.id === cue.shot)) ? cue : { shot: shot.id, t: shot.t0, n: cue.n }, clips, clip, openClip, chosen, choose: s => { setChosen(s); if (s) go(s); }, source, setSource: show, other, others, lookAt, marks, setMarks, wanted, want, open, sides, pair, versions, mark, setMark, peek, setPeek, looking, setLooking,
    owners: l => holders(data.project, 'approve', l).map(n => say(n)).join(', ') || say('nobody'),
    change: async change => {
      let layers: Layer[];
      try { layers = change.op === 'share.take' ? ['art', 'styling'] : onServer(change) ? (await api.preview(id, data.scene.id, change)).layers : layersOf(data, change); } catch (e) { tell((e as Error).message, true); return; }
      if (layers.every(layer => allowed('edit', { layer }))) await run({ type: 'change', change }); else setAsking({ change, layer: layers[0] });
    },
    compare: (s, a, b) => { if (s) lookAt(s, 'side'); else setSource('side'); setSides([a, b]); },
  };
  const more = MORE.find(([p]) => p === panel), Side = panel === 'talk' ? TalkPanel : panel === 'decide' ? DecidePanel : more![2];
  return (
    <SessionContext value={session}>
      <div className={`app ${data.project.kind} ${aspectOf(data) < 1 ? 'tall' : ''}`} style={{ '--ar': aspectOf(data), '--shape': aspectOf(data) } as React.CSSProperties}>
        <header className="top">
          <button className={`film ${sceneId ? '' : 'on'}`} title={say('The whole film')} onClick={() => openScene(null)}>{data.project.name}</button>
          <Scenes />
          <span className="space" />
          <select aria-label={say('Project')} value={id} onChange={e => { if (e.target.value) location.search = address(e.target.value, null); else setCreating(true); }}>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}<option value="">+ {say('New project')}…</option></select>
          <label title={say('No password: this is a local prototype, and roles are for trying things out.')}><span>{say('Working as')}</span> <select aria-label={say('Working as')} value={role.id} onChange={e => { setRole(e.target.value); keep('role', e.target.value); }}>{data.project.roles.map(r => <option key={r.id} value={r.id}>{say(r.name)}</option>)}</select></label>
          <details className="menu" ref={menu} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) menu.current!.open = false; }}><summary>{say('More')}</summary><div>{<button aria-pressed={managing && !sceneId} onClick={() => { openScene(null); setManaging(true); menu.current!.open = false; }}>{say('Manage project')}</button>}{MORE.map(([p, name]) => <button key={p} aria-pressed={panel === p} onClick={() => { open(p); menu.current!.open = false; }}>{say(name)}</button>)}</div></details>
          <button className="quiet" onClick={() => setLang(l => (l === 'en' ? 'zh' : 'en'))} aria-label={say('Language')}>{lang === 'en' ? '中文' : 'English'}</button>
        </header>
        <main>
          {!film.ffmpeg && <p className="warn bar">{say('ffmpeg was not found, so taking in clips and delivering will not work. See the README.')}</p>}
          {!sceneId ? managing ? <ProjectView onClose={() => setManaging(false)} /> : <FilmView onManage={() => setManaging(true)} /> : loading ? <p className="blank">{say('Reading the project…')}</p>
            : !shots.length ? <div className="empty-film"><h2>{data.project.scenes.find(s => s.id === sceneId)?.name}</h2><p>{data.project.scenes.find(s => s.id === sceneId)?.synopsis}</p><p>{say('Nothing is here yet. Tell your agent on the right what happens in this scene, and it builds the previs and the shots.')}</p></div>
              : clip ? <ClipView key={clip.segment.id} clip={clip} /> : <SceneView key={sceneId} />}
        </main>
        <aside>
          <div className="tabs" role="tablist">
            <button role="tab" aria-selected={panel === 'talk'} onClick={() => open('talk')}>{say('Notes')}{verdicts > 0 && <sup>{verdicts}</sup>}</button>
            <button role="tab" aria-selected={panel === 'decide'} onClick={() => open('decide')}>{say('For you to decide')}{total > 0 && <sup>{total}</sup>}</button>
            {more && <><span className="space" /><button role="tab" aria-selected>{say(more[1])}</button><button className="quiet" aria-label={say('Close')} title={say('Close')} onClick={() => open('talk')}>×</button></>}
          </div>
          <Side />
        </aside>
        {data.project.notice && <footer>{data.project.notice}</footer>}
        {creating && <NewProject say={say} onClose={() => setCreating(false)} />}
        {asking && <RequestDialog {...asking} onClose={() => setAsking(null)} onSent={() => setAsking(null)} />}
        <Saving />
        {message && <div key={message.n} className={`toast ${message.bad ? 'bad' : ''}`} role={message.bad ? 'alert' : 'status'}>{message.text}<button className="quiet" onClick={() => setMessage(null)}>{say('Close')}</button></div>}
      </div>
    </SessionContext>
  );
}

/** The scenes in the top bar: as tabs while they fit, as a list in a long film. The dot says how far a scene is. */
function Scenes() {
  const { data, outline, sceneId, openScene, waiting, say, can } = useSession(), [adding, setAdding] = useState(false), at = outline.findIndex(x => x.id === sceneId);
  const dot = (x: (typeof outline)[number]) => ({ redo: 'redo', look: 'look', finished: 'picked', making: 'none', empty: 'none' })[sceneStage(x)];
  if (!outline.length) return null;
  return (
    <nav className="scenetabs" aria-label={say('Scenes')}>
      {outline.length <= 6 ? outline.map(x => <button key={x.id} aria-current={x.id === sceneId} className={x.omitted ? 'omitted' : ''} onClick={() => openScene(x.id)}><i className={`dot ${dot(x)}`} />{x.id} {x.name}{waiting[x.id] > 0 && <sup>{waiting[x.id]}</sup>}</button>)
        : <><button className="quiet" disabled={at < 1} aria-label={say('Earlier')} onClick={() => openScene(outline[at - 1].id)}>‹</button>
          <select aria-label={say('Scenes')} value={sceneId ?? ''} onChange={e => openScene(e.target.value || null)}><option value="">{say('{n} scenes', { n: outline.length })}</option>{outline.map(x => <option key={x.id} value={x.id}>{x.id} {x.name}{waiting[x.id] ? ` (${waiting[x.id]})` : ''}</option>)}</select>
          <button className="quiet" disabled={at < 0 || at >= outline.length - 1} aria-label={say('Later')} onClick={() => openScene(outline[at + 1].id)}>›</button></>}
      {can('edit', { layer: 'blocking' }) && data.project.scenes.length <= 6 && <button className="quiet" title={say('New scene')} aria-label={say('New scene')} onClick={() => setAdding(true)}>+</button>}
      {adding && <SceneDialog onClose={() => setAdding(false)} />}
    </nav>
  );
}
