// What has to be made: how far a person, a place or a thing is, the versions of its pictures and models,
// putting one to use, comparing two, and settling.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Approval, Asset, Model, ModelVersion, PictureVersion, Scene, Setting } from '../../core/types.ts';
import { inPlainLight, MAIN, pictureNow, picturesOf, WORK, type Work, type WorkState } from '../../core/assets.ts';
import { api, mediaUrl } from './api.ts';
import { Dialog, when } from './bits.tsx';
import { useSession } from './session.ts';
import { Stage, type View } from './stage.ts';

export { WORK };
export const WorkMark = ({ state }: { state: WorkState }) => { const { say } = useSession(); return <em className={`howfar ${state}`}>{say(`work:${state}`)}</em>; };

/** "Do this first" and "later", for the person who plans the work. */
export function PlanButtons({ asset, work }: { asset: Asset; work: Work }) {
  const { say, change } = useSession();
  return <div className="row plan">
    <button className={work.first ? 'on' : 'quiet'} aria-pressed={!!work.first} onClick={() => change({ op: 'asset.mark', asset: asset.id, first: !work.first })}>{say('Do this first')}</button>
    <button className={asset.parked ? 'on' : 'quiet'} aria-pressed={!!asset.parked} title={say('It stays in the list and nobody works on it for now')} onClick={() => change({ op: 'asset.mark', asset: asset.id, parked: !asset.parked })}>{say('Leave for later')}</button>
  </div>;
}

function Settled({ a }: { a: Approval }) {
  const { say } = useSession();
  return <small className="settled" title={a.via ? say('Written down by {name}', { name: a.via }) : ''}>{say('Settled by {name}, {time}', { name: say(a.by), time: when(a.time) })}{a.words && ` · “${a.words}”`}{a.source && a.source !== 'page' && ` (${a.source})`}</small>;
}
/** The row of buttons under the version in use. */
function SettleButton({ settled, onSettle }: { settled?: Approval; onSettle: (approval: { words?: string } | null) => void }) {
  const { say } = useSession();
  return settled ? <button className="quiet" title={say('Agents can change it again')} onClick={() => onSettle(null)}>{say('Open it again')}</button>
    : <button className="main" title={say('This is the one. Agents can no longer change it, only offer another version.')} onClick={() => onSettle({})}>{say('Settle')}</button>;
}

const facts = (v: PictureVersion | ModelVersion, say: ReturnType<typeof useSession>['say'], unit: string) => [v.by && `${say(v.by)}, ${when(v.time)}`, v.madeFrom && say('made from {what}', { what: v.madeFrom }), v.cost ? `${v.cost} ${unit}` : null, v.task && say('job {id}', { id: v.task })].filter(Boolean).join(' · ');

function VersionRow({ v, now, picture, unit, children }: { v: PictureVersion | ModelVersion; now: boolean; picture: ReactNode; unit: string; children: ReactNode }) {
  const { say } = useSession();
  return (
    <div className={`version ${now ? 'now' : ''}`}>
      {picture}
      <div><p><b>v{v.n}</b>{now && <em className="inuse">{say('in use')}</em>} {v.why}</p><small className="muted">{facts(v, say, unit)}</small>
        {v.settled && <Settled a={v.settled} />}
        <div className="row">{children}</div></div>
    </div>
  );
}

/** Every version of the design pictures of one setting. */
export function PictureVersions({ setting }: { setting: Setting }) {
  const { id, data, say, change, can } = useSession(), all = picturesOf(setting), now = pictureNow(setting), [pair, setPair] = useState<[number, number] | null>(null), layer = setting.layer, unit = data.project.currency;
  if (!now) return null;
  const settle = (approval: { words?: string } | null) => change({ op: 'settle', setting: setting.id, version: now.n, approval }), mine = can('approve', { layer });
  if (all.length < 2 && !now.settled) return mine ? <div className="row"><SettleButton onSettle={settle} /></div> : null;
  return (
    <details className="versions" open={!now.settled || all.at(-1)!.n > now.n}><summary>{say('{n} versions', { n: all.length })}</summary>
      {[...all].reverse().map(v => <VersionRow key={v.n} v={v} now={v === now} unit={unit} picture={v.images[0] ? <img src={mediaUrl(id, v.images[0])} alt="" loading="lazy" /> : <i className="nopic" />}>
        {v !== now && <button onClick={() => change({ op: 'picture.use', setting: setting.id, version: v.n })}>{say('Use this version')}</button>}
        {v !== now && <button className="quiet" onClick={() => setPair([v.n, now.n])}>{say('Compare')}</button>}
        {v === now && mine && <SettleButton settled={now.settled} onSettle={settle} />}
        {v.prompt && <details className="prompt"><summary>{say('Prompt')}</summary><pre>{v.prompt}</pre></details>}
      </VersionRow>)}
      {pair && <ComparePictures setting={setting} pair={pair} set={setPair} />}
    </details>
  );
}

function ComparePictures({ setting, pair, set }: { setting: Setting; pair: [number, number]; set: (p: [number, number] | null) => void }) {
  const { id, say } = useSession(), all = picturesOf(setting), of = (n: number) => all.find(v => v.n === n)!, names = [...new Set(pair.flatMap(n => of(n).images.map((f, i) => of(n).views?.[f] ?? String(i + 1))))], [view, setView] = useState(names[0]);
  const file = (n: number) => { const v = of(n); return v.images.find((f, i) => (v.views?.[f] ?? String(i + 1)) === view); };
  return (
    <Dialog title={setting.title} onClose={() => set(null)}>
      {names.length > 1 && <div className="chips">{names.map(n => <button key={n} className={`chip ${n === view ? 'on' : ''}`} aria-pressed={n === view} onClick={() => setView(n)}>{n}</button>)}</div>}
      <div className="pairs">{([0, 1] as const).map(i => <figure key={i}><select value={pair[i]} aria-label={say(i ? 'Right' : 'Left')} onChange={e => set(i ? [pair[0], Number(e.target.value)] : [Number(e.target.value), pair[1]])}>{all.map(v => <option key={v.n} value={v.n}>v{v.n}{v.why && ` · ${v.why.slice(0, 40)}`}</option>)}</select>{file(pair[i]) ? <img src={mediaUrl(id, file(pair[i])!)} alt={`v${pair[i]}`} /> : <p className="empty">{say('This version has no such view.')}</p>}</figure>)}</div>
    </Dialog>
  );
}

const size = (v: ModelVersion) => (v.size ? `${v.size.map(n => n.toFixed(n < 10 ? 2 : 1)).join(' × ')} m` : '');

/** The 3D models of a place or a thing, with all their versions. */
export function Models({ asset }: { asset: Asset }) {
  const { data, say, change, can, outline } = useSession(), [open, setOpen] = useState<{ model: Model; n: number } | null>(null), mine = can('approve', { layer: 'art' });
  if (!asset.models?.length) return null;
  const where = (m: string, n: number) => outline.filter(s => s.uses?.some(u => u.asset === asset.id && u.model === m && u.version === n)).map(s => s.id);
  return <>{asset.models.map(m => <details key={m.id} className="versions" open><summary>{say('3D model')}{m.id !== MAIN && ` · ${m.name ?? m.id}`} <span className="muted">{say('{n} versions', { n: m.versions.length })}</span></summary>
    {[...m.versions].reverse().map(v => { const now = v.n === m.current, stands = where(m.id, v.n); return <VersionRow key={v.n} v={v} now={now} unit={data.project.currency} picture={<button className="pic" title={say('Look at it in 3D')} onClick={() => setOpen({ model: m, n: v.n })}><ModelPicture asset={asset.id} model={m.id} v={v} /></button>}>
      <small className="muted">{size(v)}{stands.length > 0 && ` · ${say('stands in {scenes}', { scenes: stands.join(', ') })}`}</small>
      <button className="quiet" onClick={() => setOpen({ model: m, n: v.n })}>{say('Look at it in 3D')}</button>
      {!now && <button onClick={() => change({ op: 'model.use', asset: asset.id, model: m.id, version: v.n })}>{say('Use this version')}</button>}
      {now && mine && <SettleButton settled={v.settled} onSettle={approval => change({ op: 'settle', asset: asset.id, model: m.id, version: v.n, approval })} />}
    </VersionRow>; })}
  </details>)}
  {open && <ModelDialog asset={asset} model={data.library.find(a => a.id === asset.id)?.models?.find(m => m.id === open.model.id) ?? open.model} n={open.n} set={n => setOpen({ ...open, n })} onClose={() => setOpen(null)} />}</>;
}

// A model version never changes, so its scene and its picture are made once.
const scenes = new Map<string, Promise<Scene>>(), pictures = new Map<string, Promise<string>>();
const sceneOf = (project: string, asset: string, model: string, v: ModelVersion) => { const key = `${project}/${v.file}`; if (!scenes.has(key)) scenes.set(key, api.model(project, asset, model, v.n).catch(e => { scenes.delete(key); throw e; })); return scenes.get(key)!; };
let line: Promise<unknown> = Promise.resolve();
function ModelPicture({ asset, model, v }: { asset: string; model: string; v: ModelVersion }) {
  const { id, url } = useSession(), key = `${id}/${v.file}`, [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let on = true;
    if (!pictures.has(key)) {
      const made = line.then(async () => { const scene = inPlainLight(await sceneOf(id, asset, model, v), v.size), stage = new Stage(document.createElement('canvas'), url); try { stage.setSize(320, 180); stage.setScene(scene); await stage.ready(); return URL.createObjectURL(await stage.picture(0.5, scene.shots[0], false)); } finally { stage.dispose(); } });
      line = made.catch(() => {}); pictures.set(key, made); made.catch(() => pictures.delete(key));
    }
    pictures.get(key)!.then(s => { if (on) setSrc(s); }, e => console.error('Drawing a model failed:', e));
    return () => { on = false; };
  }, [key]);
  return src ? <img src={src} alt="" /> : <i className="nopic" />;
}

/** A model alone: turn it around, look through its check cameras, and lay the design picture over it. */
function ModelDialog({ asset, model, n, set, onClose }: { asset: Asset; model: Model; n: number; set: (n: number) => void; onClose: () => void }) {
  const { id, data, say, url, aspect } = useSession(), canvas = useRef<HTMLCanvasElement>(null), stage = useRef<Stage | null>(null), v = model.versions.find(x => x.n === n)!, before = model.versions.find(x => x.n === n - 1);
  const [scene, setScene] = useState<Scene | null>(null), [camera, setCamera] = useState<string | null>(null), [over, setOver] = useState(0), [problem, setProblem] = useState(''), [ratio, setRatio] = useState(aspect), [own, setOwn] = useState(false);
  useEffect(() => { const s = (stage.current = new Stage(canvas.current!, url, true)); return () => { stage.current = null; s.dispose(); }; }, []);
  useEffect(() => { let on = true; sceneOf(id, asset.id, model.id, v).then(s => { if (on) { setScene(s); setCamera(c => (c && s.shots.some(x => x.desc === c) ? c : s.shots[0].desc)); } }, e => { if (on) setProblem((e as Error).message); }); return () => { on = false; }; }, [v.file]);
  const shot = scene?.shots.find(s => s.desc === camera), free = camera === null;
  const picture = !shot ? undefined : data.settings.filter(s => s.appliesTo.includes(asset.id)).flatMap(s => s.images.filter(f => s.views?.[f] === shot.desc))[0];
  useEffect(() => { if (!picture) setRatio(aspect); }, [picture, aspect]);
  useEffect(() => {
    const s = stage.current;
    if (!s || !scene) return;
    s.setSize(Math.round(ratio >= 1 ? 1100 : 1100 * ratio), Math.round(ratio >= 1 ? 1100 / ratio : 1100));
    s.setScene(own ? scene : inPlainLight(scene, v.size));
    s.setView(free ? 'free' : 'shot' satisfies View);
    s.render(shot ? shot.t0 + 0.5 : 0.5, shot ?? scene.shots[0]);
    if (free) s.frameAll(v.size);
  }, [scene, shot, free, ratio, own]);
  const more = before?.size && v.size ? v.size.map((x, i) => Math.round((x - before.size![i]) * 100) / 100) : null;
  return (
    <Dialog title={`${asset.name}${model.id === MAIN ? '' : ` · ${model.name ?? model.id}`}`} onClose={onClose}>
      <div className="row"><select value={n} aria-label={say('Version')} onChange={e => set(Number(e.target.value))}>{[...model.versions].reverse().map(x => <option key={x.n} value={x.n}>v{x.n}{x.why && ` · ${x.why.slice(0, 50)}`}{x.n === model.current ? ` (${say('in use')})` : ''}</option>)}</select>
        <span className="muted num">{size(v)}{more?.some(x => Math.abs(x) >= 0.01) && ` (${say('against v{n}', { n: before!.n })}: ${more.map(x => (x > 0 ? `+${x}` : x)).join(' / ')} m)`}</span></div>
      <div className="modelview" style={{ aspectRatio: ratio, width: `min(100%, ${66 * ratio}vh)` }}><canvas ref={canvas} />{picture && over > 0 && <img src={mediaUrl(id, picture)} alt="" style={{ opacity: over }} />}</div>
      {problem && <p className="warn">{problem}</p>}
      <div className="row"><div className="chips">{scene?.shots.map(s => <button key={s.id} className={`chip ${s === shot ? 'on' : ''}`} aria-pressed={s === shot} onClick={() => setCamera(s.desc)}>{s.desc === 'overview' ? say('Overview') : s.desc}</button>)}<button className={`chip ${free ? 'on' : ''}`} aria-pressed={free} onClick={() => setCamera(null)}>{say('Free view')}</button></div>
        <label className="over"><input type="checkbox" checked={own} onChange={e => setOwn(e.target.checked)} /> {say('In its own light')}</label>
        {picture && <label className="over">{say('Lay the design picture over it')} <input type="range" min={0} max={1} step={0.05} value={over} onChange={e => setOver(Number(e.target.value))} /><img hidden src={mediaUrl(id, picture)} alt="" onLoad={e => setRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)} /></label>}</div>
      {!free && !picture && scene && scene.shots[0].desc !== 'overview' && <p className="muted">{say('No design picture has this name, so the two cannot be laid over each other.')}</p>}
      <div className="row"><button onClick={onClose}>{say('Close')}</button></div>
    </Dialog>
  );
}
