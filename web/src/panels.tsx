// The other panels on the right: what to decide, the library, generating, history, delivery, team.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Change, DeliveryTemplate, Event, GenerationRequest, Layer, Request, Role } from '../../core/types.ts';
import { sectionOf, type Group } from '../../core/breakdown.ts';
import { LAYERS, LENDABLE, PROJECT_PERMISSIONS } from '../../core/types.ts';
import { VoiceCast } from './voice.tsx';
import { TERMS } from '../../core/lines.ts';
import { applyChange, undoOf } from '../../core/changes.ts';
import { targetOf } from '../../core/actions.ts';
import { canDecide } from '../../core/todo.ts';
import { holders } from '../../core/permissions.ts';
import { checkTemplate, deliveryPlan, TOKENS } from '../../core/deliver.ts';
import { scenePlan, type Piece as Part } from '../../core/segments.ts';
import { toMake } from '../../core/status.ts';
import { nameShots } from '../../core/review.ts';
import { has3D } from '../../core/evaluate.ts';
import { buildPrompt } from '../../core/prompt.ts';
import { api, type Delivered, type Reference } from './api.ts';
import { seconds, useSession } from './session.ts';
import { Affected, Cancel, ChangeView, when, who, NewAsset } from './bits.tsx';
import { SettingCard } from './shot.tsx';

// ---------- What waits for you ----------

export function DecidePanel() {
  const { waiting, outline, sceneId, openScene, todo, data, actor, say, owners, compare, lookAt, states, run, open, can } = useSession();
  const others = data.requests.filter(r => r.status === 'open' && !canDecide(data, actor, r)), names = (r: Request) => (r.kind === 'change' ? owners(r.layer) : holders(data.project, r.kind === 'playbook' ? 'review' : 'spend').map(n => say(n)).join(', '));
  return (
    <section className="panel">
      {outline.filter(x => x.id !== sceneId && waiting[x.id]).map(x => <button key={x.id} className="elsewhere" onClick={() => openScene(x.id)}><b>{x.id}</b> {x.name}<sup>{waiting[x.id]}</sup></button>)}
      {!todo.length && !Object.keys(waiting).length && <p className="muted">{say('Nothing is waiting for you.')}</p>}
      {todo.map(t => {
        switch (t.kind) {
          case 'request': return <RequestCard key={t.request.id} r={t.request} mine />;
          case 'sign': return (
            <article key={`sign ${t.take.id}`} className="todo">
              <h4>{say('New take for {shots}', { shots: nameShots(data.scene.segments, t.shots) })}</h4><p className="muted">{t.take.model} · {t.take.id} · {say(t.by)}</p>{t.note && t.note !== 'New take' && <p className="quote">{t.note}</p>}
              <div className="row"><button className="main" onClick={() => lookAt(t.shots[0], t.take.id)}>{say('Look at it')}</button>{states[t.shots[0]].take && <button onClick={() => compare(t.shots[0], states[t.shots[0]].take!.id, t.take.id)}>{say('Compare')}</button>}</div>
            </article>);
          case 'cuts': return (
            <article key={`cuts ${t.take.id}`} className="todo">
              <h4>{say('Check the cuts of {take}', { take: t.take.id })}</h4><p className="muted">{say('The machine found them. Look at each one before the take is used.')}</p>
              <button className="main" onClick={() => lookAt(t.take.cuts.find(c => c.shot && states[c.shot].candidate === t.take)!.shot!, t.take.id)}>{say('Look at them')}</button>
            </article>);
          case 'reopened': return (
            <article key={`open ${t.shots[0]}`} className="todo">
              <h4>{say(t.wording ? 'Only the wording changed in {shots}' : '{shots} need a redo', { shots: nameShots(data.scene.segments, t.shots) })}</h4>
              <p className="muted">{[t.changed.map(l => say(l)).join(', '), t.by && say(t.by), t.time && when(t.time)].filter(Boolean).join(' · ')}</p>{t.note && <p className="quote">{t.note}</p>}
              {t.wording && <p className="muted">{say('{name} says the meaning stayed the same. If you agree, the takes count as up to date again.', { name: say(t.by) })}</p>}
              <div className="row"><button onClick={() => lookAt(t.shots[0])}>{say('Look at them')}</button><button onClick={() => open('redo')}>{say('Plan the redo')}</button>{(can('review') || can('sign')) && <button onClick={() => run({ type: 'waive', shots: t.shots })}>{say('Makes no difference')}</button>}</div>
            </article>);
        }
      })}
      {others.length > 0 && <><h3>{say('Waiting for others')}</h3>{others.map(r => <div key={r.id}><RequestCard r={r} /><small className="muted">{say('to {names}', { names: names(r) })}</small></div>)}</>}
    </section>
  );
}

function RequestCard({ r, mine }: { r: Request; mine?: boolean }) {
  const { say, run, data, lookAt } = useSession(), role = data.project.roles.find(x => x.id === r.by.role)?.name ?? r.by.role;
  const from = <p className="muted">{who({ actor: r.by.name, kind: r.by.kind, role: r.by.role }, say, role)} · {when(r.time)}</p>, note = r.note && <p className="quote">{r.note}</p>;
  const decide = (accept: boolean, change?: Change) => run({ type: 'decide', request: r.id, accept, ...(change ? { change } : {}) });
  const buttons = (yes: string) => mine && <div className="row"><button className="main" onClick={() => decide(true)}>{say(yes)}</button><button onClick={() => decide(false)}>{say('Decline')}</button></div>;

  if (r.kind === 'playbook') return <article className="todo"><h4>{say('offers a line for the playbook')}</h4>{from}<p className="quote">{r.text}</p>{buttons('Accept')}</article>;
  if (r.kind === 'generation') return (
    <article className="todo">
      <h4>{say('wants to generate {shots}', { shots: r.shots.join(', ') })}</h4>{from}{note}
      <p>{say('{n} seconds with {model}', { n: (r.t1 - r.t0).toFixed(1), model: r.model })} · {say('redo {shots}', { shots: r.redo.join(', ') })}</p>
      <p><b>{say('Estimated cost: {n} {unit}', { n: r.cost, unit: data.project.currency })}</b></p>
      {r.audio && <><p><b>{say(r.audio.use === 'timbre' ? 'The video model gets a sample of these preview voices' : 'The video model gets the finished preview dialogue, for the lips')}</b>: {r.audio.voices.join('; ')}</p><p className="muted">{say(TERMS)}</p></>}
      <details><summary>{say('Read the prompt')}</summary><pre>{r.prompt}</pre></details>
      {buttons('Approve')}
    </article>
  );
  const { change } = r, setting = change.op === 'setting' ? change.setting : null;
  const nothing = setting && JSON.stringify(applyChange(data, change).settings) === JSON.stringify(data.settings);
  return (
    <article className="todo">
      <h4>{say(r.layer)} · {setting?.title ?? targetOf(change)}</h4>{from}{note}
      {'shot' in change && <button className="quiet" onClick={() => lookAt(typeof change.shot === 'string' ? change.shot : change.shot.id)}>{say('Show in the picture')}</button>}
      {mine && setting ? <>
        <p className="muted">{say('Decide here, then accept.')}</p>
        <SettingCard setting={setting} mine onSave={s => decide(true, { op: 'setting', setting: s })} saveLabel={say('Accept')} />
        <button onClick={() => decide(false)}>{say('Decline')}</button>
      </> : <>{!nothing && <><ChangeView change={change} before={r.before} /><Affected change={change} /></>}{buttons('Accept')}</>}
    </article>
  );
}

// ---------- Library ----------

const ALL: [Group | 'look' | 'sound', Layer, string][] = [['look', 'look', 'Look'], ['people', 'styling', 'People'], ['places', 'art', 'Places'], ['things', 'art', 'Props, animals, vehicles and other things'], ['sound', 'sound', 'Voices and sound']];
/** What the whole film shares: how it looks, who is in it, where it plays. */
const ART_JOB = 'Prepare the art for this film. Read the scenes, list every person, place and thing that matters, and write a setting for each one that is still undecided. Then make reference pictures: people from the front, the side and full length on a plain grey background; places as one main view, then the other directions with the main view as reference; animals, vehicles and important props from the front and the side. Put them in the settings and write under each picture which way it looks or what it shows. Ask me before anything costs money.';

export function LibraryPanel() {
  const { data, say, can, change, run, tell, listening, open } = useSession(), { project, library, settings } = data, [adding, setAdding] = useState<Layer | null>(null), [title, setTitle] = useState('');
  const add = async (layer: Layer) => {
    const name = title.trim(), base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || layer;
    let id = base;
    for (let n = 2; settings.some(s => s.id === id) || library.some(a => a.id === id); n++) id = `${base}-${n}`;
    if (await run({ type: 'change', change: { op: 'setting', setting: { id, layer, appliesTo: [], title: name, text: null, images: [] } } }, true)) { setAdding(null); setTitle(''); }
  };
  const prepare = async () => { if (await run({ type: 'instruct', text: say(ART_JOB) }, true)) { tell(say(listening ? 'Your agent has it.' : 'Written down. Tell your agent "go", and it reads everything that is waiting.')); open('talk'); } };
  const undecided = settings.filter(s => s.layer !== 'look' && !s.text && !s.images.length).length;
  return (
    <section className="panel">
      <div className="notice good">
        <p>{say('Your agent can prepare the art: read the scenes, describe every person and place, and make reference pictures. You look at them here and leave notes.')}</p>
        {undecided > 0 && <p className="muted">{say('{n} still undecided.', { n: undecided })}</p>}
        <button className="main" onClick={prepare}>{say('Ask my agent to prepare the art')}</button>
      </div>
      <p className="muted">{say('These hold for every scene. A change shows first how far it reaches.')}</p>
      {ALL.map(([section, layer, name]) => {
        const list = settings.filter(s => sectionOf(s, library) === section), mine = can('edit', { layer });
        return (
          <details key={section} className="layer" open><summary><b>{say(name)}</b><span>{list.length}</span></summary>
            {layer === 'look' && list.length > 1 && <label className="field"><span>{say('Look in use')}</span><select value={project.look} onChange={e => change({ op: 'look', look: e.target.value })}>{list.map(x => <option key={x.id} value={x.id}>{x.title}</option>)}</select></label>}
            {list.map(s => <SettingCard key={s.id} setting={s} mine={mine} />)}
            {mine && (section !== 'look' && section !== 'sound' ? <NewAsset group={section} /> : adding === layer ? <form className="row" onSubmit={e => { e.preventDefault(); if (title.trim()) void add(layer); }}><input autoFocus value={title} maxLength={60} aria-label={say('Name')} placeholder={say('Name')} onChange={e => setTitle(e.target.value)} /><button className="main" disabled={!title.trim()}>{say('Add')}</button><Cancel onClick={() => setAdding(null)} /></form>
              : <button className="quiet" onClick={() => { setAdding(layer); setTitle(''); }}>+ {say('Add')}</button>)}
          </details>
        );
      })}
      {project.kind !== 'still' && <VoiceCast />}
    </section>
  );
}

// ---------- Generating ----------

const HANDLE = 0.5;

export function RedoPanel() {
  const { data, states, models, say, id, actor, attempt, tell, lookAt, can, shot, wanted, want, clip } = useSession(), [every, setEvery] = useState(false), [model, setModel] = useState(models[0]?.id ?? ''), profile = models.find(m => m.id === model) ?? models[0], still = data.project.kind === 'still';
  // With a clip open: that clip. The rest is one click away.
  const asked = every ? null : wanted ?? clip?.segment.shots ?? null, stale = asked ?? toMake(states), plan = useMemo(() => scenePlan(data.scene, stale, profile), [data.scene, stale.join(), profile]);
  const waiting = data.requests.filter((r): r is GenerationRequest => r.kind === 'generation' && (r.status === 'accepted' || r.status === 'open')), busy = new Set(waiting.flatMap(r => r.redo));
  const parts: Part[] = still ? stale.map(s => ({ shots: [s], redo: [s], t0: 0, t1: 1, tooLong: false, tooShort: false })) : plan.segments, todo = parts.filter(p => !p.redo.some(s => busy.has(s)));
  const [box, setBox] = useState<{ path: string; files: string[] } | null>(null), [file, setFile] = useState(''), [request, setRequest] = useState(''), [first, setFirst] = useState(''), [taking, setTaking] = useState(false);
  const look = async () => { const b = await attempt(() => api.inbox(id)); if (b) { const files = b.files.filter(x => /\.(png|jpe?g|webp)$/i.test(x) === still); setBox({ ...b, files }); setFile(f => (files.includes(f) ? f : files[0] ?? '')); } };
  useEffect(() => { void look(); }, [id]);
  // A clip from outside is usually a whole one: the clip that is open, or the one of the shot in the player.
  const whole = still ? [] : data.scene.segments.filter(g => g.shots.length > 1), mine = clip?.segment.id ?? data.scene.segments.find(g => g.shots.includes(shot.id))?.id, shows = (first.startsWith('clip:') ? whole.some(g => `clip:${g.id}` === first) : data.scene.shots.some(s => s.id === first)) ? first : (whole.some(g => g.id === mine) ? `clip:${mine}` : shot.id), shown = whole.find(g => `clip:${g.id}` === shows)?.shots ?? [shows];
  const accepted = waiting.filter(r => r.status === 'accepted');
  useEffect(() => { setRequest(r => (accepted.some(x => x.id === r) ? r : accepted[0]?.id ?? '')); }, [accepted.map(r => r.id).join()]);
  const take = async () => {
    setTaking(true);
    const r = await attempt(() => api.register(id, data.scene.id, actor, file, request || null, request ? undefined : shown));
    setTaking(false);
    if (!r) return;
    tell([say('Taken in as {take}. Now check the cuts.', { take: r.take }), ...r.warnings].join(' '));
    const target = accepted.find(x => x.id === request)?.redo[0] ?? r.cuts.find(c => c.shot)?.shot;
    if (target) lookAt(target, r.take);
  };
  return (
    <section className="panel">
      {asked && <p>{say('Only {shots}.', { shots: nameShots(data.scene.segments, asked) })} <button className="quiet" onClick={() => { want(null); setEvery(true); }}>{say('Show everything that needs it')}</button></p>}
      {!todo.length && !waiting.length && <p className="muted">{say('Nothing needs a redo.')}</p>}
      {todo.length > 0 && !still && <>
        <label className="field"><span>{say('Model')}</span><select value={profile.id} onChange={e => setModel(e.target.value)}>{models.map(m => <option key={m.id} value={m.id}>{m.name} ({m.minSeconds}–{m.maxSeconds} s)</option>)}</select></label>
        <p className="muted">{say('One generation has to be at least {n} s long, so short shots are made together with their neighbours.', { n: profile.minSeconds })}</p>
      </>}
      {asked && todo.length > 0 && !asked.some(s => toMake(states).includes(s)) && <p className="muted">{say('Nothing in it needs a redo. This makes it again anyway.')}</p>}
      {todo.map(p => <Piece key={p.shots.join()} part={p} model={profile.id} />)}
      {plan.couldMerge.map(m => <p key={m.a} className="muted">{say('These two could be made as one, {n} s longer.', { n: m.extraSeconds })}</p>)}
      {waiting.map(r => <article key={r.id} className="todo"><h4>{nameShots(data.scene.segments, r.shots)}</h4><p className="muted">{say(r.status === 'open' ? 'Waiting for approval' : 'Approved, waiting for the clip')} · {r.model} · {r.cost} {data.project.currency}</p></article>)}

      {(can('review') || accepted.length > 0) && <>
        <h3>{say('Take in a clip')}</h3>
        <p className="muted">{say('Put the file in this folder, then pick it here.')}</p>
        {box && <code className="path">{box.path}</code>}
        {box && !box.files.length ? <p className="muted">{say('No clips in the folder.')}</p> : <div className="fields">
          <label className="field"><span>{say('Files')}</span><select value={file} onChange={e => setFile(e.target.value)}>{box?.files.map(f => <option key={f}>{f}</option>)}</select></label>
          <label className="field"><span>{say('For')}</span><select value={request} onChange={e => setRequest(e.target.value)}>{accepted.map(r => <option key={r.id} value={r.id}>{nameShots(data.scene.segments, r.shots)}</option>)}<option value="">{say('not for a request')}</option></select></label>
          {!request && <label className="field"><span>{say('Shows')}</span><select value={shows} onChange={e => setFirst(e.target.value)}>{whole.map(g => <option key={g.id} value={`clip:${g.id}`}>{say('{clip} whole clip', { clip: g.id })}</option>)}{data.scene.shots.map(s => <option key={s.id}>{s.id}</option>)}</select></label>}
        </div>}
        <div className="row"><button onClick={look}>{say('Refresh')}</button><button className="main" disabled={!file || taking} onClick={take}>{say(taking ? 'Taking it in…' : 'Take in a clip')}</button></div>
      </>}
    </section>
  );
}

function Piece({ part, model }: { part: Part; model: string }) {
  const { data, id, say, attempt, run, can, tell } = useSession(), still = data.project.kind === 'still', [ref, setRef] = useState<Reference | null>(null), [busy, setBusy] = useState(false), [cost, setCost] = useState('');
  const t0 = still ? 0 : Math.max(0, part.t0 - HANDLE), t1 = still ? 1 : Math.min(data.scene.duration, part.t1 + HANDLE), built = useMemo(() => buildPrompt(data, part.shots, t0, t1, ref?.previs?.file, ref?.audio ? { use: ref.audio.forTheRequest.use, who: ref.audio.files.map(f => f.who) } : undefined), [data, part, ref]), along = part.shots.filter(s => !part.redo.includes(s));
  const amount = Number(cost), ok = cost.trim() !== '' && Number.isFinite(amount) && amount >= 0;
  return (
    <article className="todo">
      <h4>{nameShots(data.scene.segments, part.shots)}{!still && ` · ${say('one generation, {s}', { s: seconds(part.t1 - part.t0) })}`}</h4>
      <p>{say('redo {shots}', { shots: nameShots(data.scene.segments, part.redo) })}{along.length > 0 && <> · {say('{shots} ride along and keep their old take', { shots: along.join(', ') })}</>}{!still && <> · {say('plus {n} s spare at each end', { n: HANDLE })}</>}</p>
      {(part.tooLong || part.tooShort) && <p className="warn">{say(part.tooLong ? 'Too long for this model' : 'Too short for this model')}</p>}
      {built.undecided.length > 0 && <p className="warn">{say('Nobody has designed: {things}. The model will invent it.', { things: built.undecided.join(', ') })}</p>}
      <details><summary>{say('Prompt')}</summary><pre>{built.text}</pre><button onClick={() => navigator.clipboard.writeText(built.text).then(() => tell(say('Copied')))}>{say('Copy')}</button></details>
      <button disabled={busy} onClick={async () => { setBusy(true); setRef(await attempt(() => api.reference(id, data.scene.id, part.shots))); setBusy(false); }}>{say(busy ? 'Drawing the previs…' : 'Export previs and prompt')}</button>
      {ref?.previs && <code className="path">{ref.previs.path}</code>}
      {ref?.audio?.files.map(f => <code key={f.path} className="path">{f.path}</code>)}
      <div className="row"><label className="field"><span>{say('Estimated cost')}</span><input type="number" min={0} value={cost} onChange={e => setCost(e.target.value)} /><em>{data.project.currency}</em></label>
        <button className="main" disabled={!ok || part.tooLong || part.tooShort} title={ok ? '' : say('No price is known here. Look it up where you generate.')} onClick={() => run({ type: 'requestGeneration', shots: part.shots, redo: part.redo, t0, t1, model, prompt: built.text, refs: built.refs.map(r => r.file), cost: amount, ...(ref?.audio ? { audio: ref.audio.forTheRequest } : {}) })}>{say(can('spend') ? 'Generate (approved by you)' : 'Ask for approval')}</button></div>
      <p className="muted">{say('Usually an agent does this part. You can also do it by hand.')}</p>
    </article>
  );
}

// ---------- History ----------

export function HistoryPanel() {
  const { events, data, say, change } = useSession(), [kind, setKind] = useState('');
  const list = events.map((e, i) => ({ e, i })).filter(x => !kind || x.e.kind === kind).reverse();
  const undo = (e: Event) => {
    if ((e.type !== 'change' && e.type !== 'accept') || !e.after || typeof e.after !== 'object' || !('op' in e.after)) return null;
    try { const back = undoOf(e.after as Change, e.before); if (!back) return null; const next = applyChange(data, back); return JSON.stringify([next.scene, next.settings, next.project.look]) === JSON.stringify([data.scene, data.settings, data.project.look]) ? null : back; } catch { return null; }
  };
  return (
    <section className="panel">
      <div className="seg">{[['', 'Everyone'], ['human', 'Persons'], ['agent', 'Agents']].map(([k, name]) => <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{say(name)}</button>)}</div>
      {!list.length && <p className="muted">{say('Nothing yet.')}</p>}
      <ol className="history">{list.map(({ e, i }) => {
        const role = data.project.roles.find(r => r.id === e.role)?.name ?? e.role, isChange = !!e.after && typeof e.after === 'object' && 'op' in e.after, back = undo(e);
        return (
          <li key={i} className={e.kind}>
            <p><time>{when(e.time)}</time> <b>{who(e, say, role)}</b> {say(`did:${e.type}`)} <span>{e.target}</span></p>
            {e.note && <p className="quote">{e.note}</p>}
            {(isChange || e.after !== null || e.before !== null) && <details><summary>{say('Details')}</summary>
              {isChange ? <ChangeView change={e.after as Change} before={e.before} /> : <pre>{JSON.stringify(e.before === null ? e.after : { before: e.before, after: e.after }, null, 1)}</pre>}
              {back && <button onClick={() => change(back)}>{say('Undo')}</button>}
            </details>}
          </li>
        );
      })}</ol>
    </section>
  );
}

// ---------- Delivery ----------

const PATTERNS = [['folder', 'Folder'], ['selects', 'Selects'], ['alternates', 'Other takes'], ['references', 'References'], ['previs', 'Previs']] as const;

export function DeliveryPanel() {
  const { data, id, say, can, run, actor, attempt, originals, tell, sceneId, outline } = useSession(), { project } = data, mine = can('organize'), [whole, setWhole] = useState(true);
  const [chosen, setChosen] = useState(project.template), saved = project.templates.find(t => t.id === chosen) ?? project.templates[0], [tpl, setTpl] = useState(saved), [busy, setBusy] = useState(false), [out, setOut] = useState<Delivered | null>(null), ready = useRef<HTMLDivElement>(null);
  useEffect(() => setTpl(saved), [saved]);
  useEffect(() => { ready.current?.scrollIntoView({ block: 'end' }); }, [out]);
  const changed = JSON.stringify(tpl) !== JSON.stringify(saved), problems = checkTemplate(tpl), set = (p: Partial<DeliveryTemplate>) => setTpl(t => ({ ...t, ...p }));
  const plan = useMemo(() => {
    if (problems.length) return null;
    const d = new Date(), date = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    try { return deliveryPlan(data, tpl, date, has3D(data.scene) ? 'scene.mp4' : null, f => originals.includes(f)); } catch { return null; }
  }, [data, tpl, originals]);
  const copy = async () => {
    let n = 2;
    while (project.templates.some(t => t.id === `${saved.id}-${n}`)) n++;
    const template = { ...tpl, id: `${saved.id}-${n}`, name: `${saved.name} ${n}`.slice(0, 60) };
    if (await run({ type: 'setTemplate', template })) setChosen(template.id);
  };
  const files = plan?.files ?? [], groups = (['select', 'alternate', 'previs', 'reference'] as const).map(k => files.filter(f => f.kind === k)).filter(g => g.length);
  return (
    <section className="panel">
      <p>{say('How files are named and filed for the edit.')}{!mine && <> {say('Only {names} can do this.', { names: holders(project, 'organize').map(n => say(n)).join(', ') })}</>}</p>
      <label className="field"><span>{say('Template')}</span><select value={saved.id} onChange={e => setChosen(e.target.value)}>{project.templates.map(t => <option key={t.id} value={t.id}>{say(t.name)}{t.id === project.template ? ` (${say('used by default')})` : ''}</option>)}</select></label>
      {mine && <div className="row">{saved.id !== project.template && <button onClick={() => run({ type: 'useTemplate', template: saved.id })}>{say('Use by default')}</button>}<button onClick={copy}>{say('New from this one')}</button></div>}
      <fieldset disabled={!mine} className="fields">
        <label className="field"><span>{say('Name')}</span><input value={tpl.name} onChange={e => set({ name: e.target.value })} /></label>
        <label className="field"><span>{say('Files')}</span><select value={tpl.mode} onChange={e => set({ mode: e.target.value as DeliveryTemplate['mode'], ...(e.target.value === 'shots' && !tpl.selects.includes('{shot}') ? { selects: tpl.selects.replace('{shots}', '{shot}') } : {}) })}><option value="whole">{say('Keep files whole')}</option><option value="shots">{say('One file per shot')}</option></select></label>
        {tpl.mode === 'shots' && <label className="field"><span>{say('Spare length at each end')}</span><input type="number" min={0} max={5} step={0.1} value={tpl.handles} onChange={e => set({ handles: Number(e.target.value) })} /><em>s</em></label>}
        {PATTERNS.map(([k, name]) => (
          <div key={k} className="pattern"><label><span>{say(name)}</span><input value={tpl[k] ?? ''} disabled={tpl[k] === null} spellCheck={false} onChange={e => set({ [k]: e.target.value })} /></label>
            {k !== 'folder' && k !== 'selects' && <label className="check"><input type="checkbox" checked={tpl[k] === null} onChange={e => set({ [k]: e.target.checked ? null : saved[k] ?? project.templates[0][k] ?? `${name}/{project}` })} />{say('leave out')}</label>}</div>
        ))}
        <p className="muted">{say('You can use')}: {TOKENS.map(t => <code key={t}>{`{${t}}`}</code>)}</p>
        {problems.map(p => <p key={p} className="warn">{p}</p>)}
        {changed && <div className="row"><button className="main" disabled={problems.length > 0} onClick={async () => { if (await run({ type: 'setTemplate', template: tpl })) tell(say('Saved.')); }}>{say('Save template')}</button><button className="quiet" onClick={() => setTpl(saved)}>{say('Cancel')}</button></div>}
      </fieldset>
      {outline.length > 1 && sceneId && <div className="seg"><button aria-pressed={whole} onClick={() => setWhole(true)}>{say('The whole film')}</button><button aria-pressed={!whole} onClick={() => setWhole(false)}>{say('Only this scene')}</button></div>}
      {plan && files.length > 0 && <>
        <h3>{say(outline.length > 1 ? 'What you get, for this scene' : 'What you get')}</h3>
        <p>{plan.clips.length ? say('{n} files, {s} on the timeline', { n: files.length, s: seconds(plan.frames / project.fps, 2) }) : say('Pictures only, no timeline.')}</p>
        <div className="tree"><b>{plan.folder}/</b>{groups.map(g => <ul key={g[0].kind}>{g.slice(0, 4).map(f => <li key={f.to}>{f.to}</li>)}{g.length > 4 && <li className="muted">{say('and {n} more', { n: g.length - 4 })}</li>}</ul>)}</div>
        {plan.warnings.map(w => <p key={w} className="warn">{w}</p>)}
      </>}
      {mine && <button className="main" disabled={busy || changed || problems.length > 0} onClick={async () => { setBusy(true); setOut(await attempt(() => api.deliver(id, actor, saved.id, whole || !sceneId ? undefined : [sceneId]))); setBusy(false); }}>{say(busy ? 'Building…' : 'Build the package')}</button>}
      {out && <div className="notice good" ref={ready}><p><b>{say('Package ready')}</b></p><code className="path">{out.xml ?? out.path}</code>
        {out.xml && <p>{say('In Premiere Pro: File > Import. In DaVinci Resolve: File > Import > Timeline. Choose the .xml file.')} {say('Alternates and previs sit on the tracks above, switched off.')}</p>}
        <button onClick={() => attempt(() => api.reveal(id, out.path))}>{say('Show the folder')}</button></div>}
    </section>
  );
}

// ---------- Team ----------

export function TeamPanel() {
  const { data, role: me, say, can, run } = useSession(), { project } = data, manage = can('manage'), [chosen, setChosen] = useState(me.id), saved = project.roles.find(r => r.id === chosen) ?? me, [draft, setDraft] = useState<Role>(saved);
  useEffect(() => setDraft(saved), [saved]);
  const toggle = (l: Layer, p: 'comment' | 'edit' | 'approve') => setDraft(d => { const has = d.layers[l] ?? []; return { ...d, layers: { ...d.layers, [l]: has.includes(p) ? has.filter(x => x !== p) : [...has, p] } }; });
  const changed = JSON.stringify(draft) !== JSON.stringify(saved);
  const add = async () => { let n = 1; while (project.roles.some(r => r.id === `role-${n}`)) n++; if (await run({ type: 'setRole', role: { id: `role-${n}`, name: `${say('New role')} ${n}`, layers: Object.fromEntries(LAYERS.map(l => [l, ['view', 'comment']])), project: [] } })) setChosen(`role-${n}`); };
  const [line, setLine] = useState('');
  return (
    <section className="panel">
      <p>{say('Who decides what. A role is any mix of permissions.')}</p>
      <label className="field"><span>{say('Role')}</span><select value={saved.id} onChange={e => setChosen(e.target.value)}>{project.roles.map(r => <option key={r.id} value={r.id}>{say(r.name)}</option>)}</select></label>
      <fieldset disabled={!manage}>
        {manage && <label className="field"><span>{say('Name')}</span><input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>}
        <table className="rights"><thead><tr><th>{say('Layers')}</th>{(['comment', 'edit it', 'approve'] as const).map(p => <th key={p}>{say(p)}</th>)}</tr></thead>
          <tbody>{LAYERS.map(l => <tr key={l}><th>{say(l)}</th>{(['comment', 'edit', 'approve'] as const).map(p => <td key={p}><input type="checkbox" aria-label={`${say(l)}: ${say(p === 'edit' ? 'edit it' : p)}`} checked={!!draft.layers[l]?.includes(p)} onChange={() => toggle(l, p)} /></td>)}</tr>)}</tbody></table>
        <div className="row checks">{PROJECT_PERMISSIONS.map(p => <label key={p} className="check"><input type="checkbox" checked={draft.project.includes(p)} onChange={() => setDraft(d => ({ ...d, project: d.project.includes(p) ? d.project.filter(x => x !== p) : [...d.project, p] }))} />{say(p)}</label>)}</div>
      </fieldset>
      {manage && <div className="row">{changed && <button className="main" onClick={() => run({ type: 'setRole', role: draft })}>{say('Save')}</button>}<button onClick={add}>{say('Add a role')}</button>{saved.id !== me.id && saved.id !== 'solo' && <button onClick={async () => { if (await run({ type: 'removeRole', role: saved.id })) setChosen(me.id); }}>{say('Remove this role')}</button>}</div>}

      <h3>{say('Lent to agents')}</h3>
      <p className="muted">{say('An agent has the rights of its role to look, comment and edit. Anything more has to be lent, with limits. Signing is never lent.')}</p>
      <Loans />

      <h3>{say('Playbook')}</h3>
      <p className="muted">{say('What agents read before they write a prompt.')}</p>
      <pre className="playbook">{data.playbook}</pre>
      <form className="row" onSubmit={async e => { e.preventDefault(); if (line.trim() && (await run({ type: 'playbook', text: line }))) setLine(''); }}><input value={line} aria-label={say('Add a line')} placeholder={say(can('review') ? 'Add a line' : 'Suggest a line')} onChange={e => setLine(e.target.value)} /><button disabled={!line.trim()}>{say('Add')}</button></form>
    </section>
  );
}

function Loans() {
  const { data, say, can, run, role: me } = useSession(), { project, scene } = data, now = new Date().toISOString();
  const mine = LENDABLE.filter(p => (p === 'approve' ? LAYERS.some(layer => can('approve', { layer })) : can(p))), layers = LAYERS.filter(layer => can('approve', { layer }));
  const [permission, setPermission] = useState<string>(''), use = mine.find(p => p === permission) ?? mine[0], [to, setTo] = useState(me.id === 'solo' ? 'solo' : 'gensup'), [on, setOn] = useState<Layer[]>([]), [shots, setShots] = useState<string[]>([]), [max, setMax] = useState('100'), [until, setUntil] = useState('');
  const name = (r: string) => say(project.roles.find(x => x.id === r)?.name ?? r), flip = <T,>(a: T[], v: T) => (a.includes(v) ? a.filter(x => x !== v) : [...a, v]);
  return (
    <>
      {!project.delegations.length && <p className="muted">{say('Nothing is lent.')}</p>}
      {project.delegations.map(d => {
        const over = d.revoked ? say('taken back') : d.expires && d.expires <= now ? say('expired') : null;
        return (
          <article key={d.id} className={`todo ${over ? 'over' : ''}`}>
            <h4>{say(d.permission)}{d.layers.length > 0 && ` · ${d.layers.map(l => say(l)).join(', ')}`} → {name(d.role)}</h4>
            <p className="muted">{[d.within.length ? d.within.join(', ') : say('the whole film'), d.maxCost !== null && say('{a} of {b} used', { a: d.spent, b: `${d.maxCost} ${project.currency}` }), d.expires ? when(d.expires) : say('no end date'), say('lent by {name}', { name: say(d.grantedBy) }), over].filter(Boolean).join(' · ')}</p>
            {!over && (can('manage') || (d.permission === 'approve' ? d.layers.every(layer => can('approve', { layer })) : can(d.permission))) && <button onClick={() => run({ type: 'revoke', delegation: d.id })}>{say('Take back')}</button>}
          </article>
        );
      })}
      {!use ? <p className="muted">{say('You have nothing to lend.')}</p> : (
        <details><summary>{say('Lend a permission')}</summary><div className="fields">
          <label className="field"><span>{say('Permission')}</span><select value={use} onChange={e => setPermission(e.target.value)}>{mine.map(p => <option key={p} value={p}>{say(p)}</option>)}</select></label>
          <label className="field"><span>{say('Agents working for')}</span><select value={to} onChange={e => setTo(e.target.value)}>{project.roles.filter(r => r.id !== 'solo' || me.id === 'solo').map(r => <option key={r.id} value={r.id}>{r.id === me.id ? say('My own agent') : say(r.name)}</option>)}</select></label>
          {use === 'approve' && <div className="row checks">{layers.map(l => <label key={l} className="check"><input type="checkbox" checked={on.includes(l)} onChange={() => setOn(flip(on, l))} />{say(l)}</label>)}</div>}
          {use === 'spend' && <label className="field"><span>{say('Limit')}</span><input type="number" min={1} value={max} onChange={e => setMax(e.target.value)} /><em>{project.currency}</em></label>}
          <div className="row checks"><span>{say('Only in')}</span>{scene.id && <label className="check"><input type="checkbox" checked={shots.includes(scene.id)} onChange={() => setShots(flip(shots, scene.id))} />{scene.id}</label>}{scene.shots.map(s => <label key={s.id} className="check"><input type="checkbox" checked={shots.includes(`${scene.id}/${s.id}`)} onChange={() => setShots(flip(shots, `${scene.id}/${s.id}`))} />{s.id}</label>)}</div>
          <label className="field"><span>{say('Until')}</span><input type="datetime-local" value={until} onChange={e => setUntil(e.target.value)} /></label>
          <button className="main" onClick={() => run({ type: 'lend', role: to, permission: use, layers: use === 'approve' ? on.filter(l => layers.includes(l)) : [], within: shots, maxCost: use === 'spend' ? Number(max) : null, expires: until ? new Date(until).toISOString() : null })}>{say('Lend')}</button>
        </div></details>
      )}
    </>
  );
}
