// The whole film on one page: the story on the left, the people, places and things on the right.
// It shows the project itself, so it never falls behind. Before anybody agreed, it shows the agent's plan in the same form.
import { useEffect, useMemo, useState } from 'react';
import type { Asset, Instruction, Plan, PlannedThing, Setting } from '../../core/types.ts';
import { byType, groupOf, looksOf, TYPES, plannedIn, plannedThing, type ClipParts, type Group, type Looks } from '../../core/breakdown.ts';
import type { SceneLine } from '../../server/store.ts';
import { api, mediaUrl } from './api.ts';
import { thumbUrl } from './pictures.tsx';
import { clock, seconds, useSession } from './session.ts';
import { SettingCard } from './shot.tsx';
import { STATE } from './scene.tsx';
import { Card, useAsk, type About } from './talk.tsx';
import { Cancel, NewAsset, TypeField } from './bits.tsx';
import { workOf, type Work, type WorkState } from '../../core/assets.ts';
import { Models, PlanButtons, WORK, WorkMark } from './assets.tsx';
import { ShareDialog, SharedFrom, useSharing } from './share.tsx';
import type { Sharing } from './api.ts';

const isAbout = (x: Instruction, a: About) => (a.asset ? x.asset === a.asset : a.planned ? x.planned === a.planned : x.scene === a.scene && (a.shot ? x.shot === a.shot && !!x.whole === !!a.whole : !x.shot));

interface Row { key: string; label: string; name: string; synopsis: string; place?: string; has: string[]; absent: string[]; seconds: number; clips: number; shots: number; guess: boolean; script?: string; line?: SceneLine; about: About }
interface Thing { key: string; group: Group; name: string; type?: string; text: string; picture?: string; scenes: string[]; asset?: Asset; work?: Work; looks?: Looks; planned?: PlannedThing; about: About }
const GROUPS: [Group, string][] = [['people', 'People'], ['places', 'Places'], ['things', 'Things']];
const two = (n: number) => `s${String(n).padStart(2, '0')}`;

/** The story and its people, from the film or from a plan. */
function useSheet(plan?: Plan): { rows: Row[]; things: Thing[] } {
  const { data: { library, settings, project, instructions }, outline } = useSession();
  return useMemo(() => {
    if (plan) return {
      rows: plan.scenes.map((s, i) => ({ key: two(i + 1), label: two(i + 1), name: s.name, synopsis: s.synopsis, place: s.place && `places ${s.place}`, has: [...(s.people ?? []).map(n => `people ${n}`), ...(s.things ?? []).map(n => `things ${n}`)], absent: [], seconds: s.seconds, clips: s.clips, shots: 0, guess: true, script: s.script, about: { planned: `${two(i + 1)} ${s.name}` } })),
      things: GROUPS.flatMap(([group]) => (plan[group] ?? []).map(plannedThing).map(x => ({ key: `${group} ${x.name}`, group, name: x.name, type: x.type, text: x.text ?? '', scenes: plannedIn(plan, group, x).map(two), planned: x, about: { planned: x.name } }))),
    };
    const shown = outline.filter(s => !s.omitted);
    return {
      rows: shown.map(s => ({ key: s.id, label: s.id, name: s.name, synopsis: s.synopsis ?? '', place: s.parts.place, has: s.parts.has, absent: s.parts.absent, seconds: s.shots ? s.seconds : s.parts.guess?.seconds ?? 0, clips: s.shots ? s.segments : s.parts.guess?.clips ?? 0, shots: s.shots, guess: !s.shots, line: s, about: { scene: s.id } })),
      things: library.map(a => {
        const scenes = shown.filter(s => s.parts.has.includes(a.id) || s.parts.place === a.id).map(s => s.id), looks = looksOf(settings, a.id, scenes, project.look), all = [...looks.always, ...looks.some];
        return { key: a.id, group: groupOf(a), name: a.name, type: a.type, text: looks.always.map(s => s.text).filter(Boolean).join(' '), picture: all.find(s => s.images.length)?.images[0], scenes, asset: a, work: workOf(a, settings, instructions), looks, about: { asset: a.id } };
      }),
    };
  }, [plan, library, settings, instructions, outline, project.look]);
}

export function Breakdown({ plan }: { plan?: Plan }) {
  const { say, data, run, tell, listening, can, setLooking } = useSession(), { rows, things } = useSheet(plan), [open, setOpen] = useState<string | null>(null), [only, setOnly] = useState<string | null>(null), [state, setState] = useState<WorkState | ''>(''), [taking, setTaking] = useState(false), sharing = useSharing(!plan);
  const still = data.project.kind === 'still', thing = things.find(x => x.key === only), row = rows.find(x => x.key === open), names = new Map(things.map(x => [x.key, x.name]));
  const shown = thing ? rows.filter(r => thing.scenes.includes(r.label)) : rows, total = rows.reduce((n, r) => n + r.seconds, 0), bare = plan ? 0 : rows.filter(r => !r.line!.parts.written).length;
  // The note box beside the page is about the scene that is open here.
  const here = row?.label ?? null;
  useEffect(() => { setLooking(here); return () => setLooking(null); }, [here]);
  const needed = (x: Thing) => (!state || x.work?.state === state) && inRow(x), count = (w: WorkState) => things.filter(x => x.work?.state === w && inRow(x)).length;
  const inRow = (x: Thing) => !row || row.has.includes(x.key) || row.place === x.key;
  const fill = async () => { if (await run({ type: 'instruct', text: say('Fill in the breakdown. Read the script in the material and write for every scene what it asks for: the text of the script, the people and the things (guide "breakdown"). Change nothing else.') }, true)) tell(say(listening ? 'Your agent has it.' : 'Written down. Tell your agent "go", and it reads everything that is waiting.')); };
  const jump = (label: string) => { setOnly(null); setOpen(label); requestAnimationFrame(() => document.getElementById(`row-${label}`)?.scrollIntoView({ block: 'nearest' })); };
  return (
    <div className="sheet">
      <p className="sum muted">{[say('{n} scenes', { n: rows.length }), still || !total ? null : `${rows.some(r => r.guess) ? say('about') : ''} ${clock(total)}`.trim(), ...GROUPS.map(([g, name]) => { const n = things.filter(x => x.group === g).length; return n ? `${say(name)} ${n}` : null; })].filter(Boolean).join(' · ')}
        {bare > 0 && can('comment', { layer: 'blocking' }) && <> · <span>{say('{n} scenes without the text of the script.', { n: bare })}</span> <button className="quiet" onClick={fill}>{say('Ask my agent to fill it in')}</button></>}</p>
      <div className="story">
        {thing && <p className="only"><span>{say('Only the scenes with {name}', { name: thing.name })}</span><button className="quiet" onClick={() => setOnly(null)}>{say('Show all')}</button></p>}
        {!shown.length && <p className="muted">{say('No scene fits.')}</p>}
        {shown.map(r => <SceneRow key={r.key} row={r} open={open === r.key} names={names} onOpen={() => setOpen(o => (o === r.key ? null : r.key))} onThing={k => setOnly(o => (o === k ? null : k))} only={only} />)}
      </div>
      <div className="cast">
        {row && <p className="only"><span>{say('What {scene} needs', { scene: row.label })}</span><button className="quiet" onClick={() => setOpen(null)}>{say('Show all')}</button></p>}
        {!plan && things.length > 0 && <select className="filter" value={state} aria-label={say('Show')} onChange={e => setState(e.target.value as WorkState | '')}><option value="">{say('Everything that has to be made')}</option>{WORK.map(w => <option key={w} value={w}>{say(`work:${w}`)} ({count(w)})</option>)}</select>}
        {GROUPS.map(([g, name]) => {
          const list = things.filter(x => x.group === g && needed(x)).sort((a, b) => Number(!!b.work?.first) - Number(!!a.work?.first) || byType(a.type, b.type)), more = !plan && !row && !state && can('edit', { layer: g === 'people' ? 'styling' : 'art' });
          return (list.length > 0 || more) && <section key={g}><h3>{say(name)} <span className="muted">{list.length}</span></h3>{list.map(x => <ThingRow key={x.key} thing={x} sharing={sharing} open={only === x.key} missing={!!row?.absent.includes(x.key)} onOpen={() => setOnly(o => (o === x.key ? null : x.key))} onScene={jump} rows={rows} />)}{more && <NewAsset group={g} />}</section>;
        })}
        {!plan && can('edit', { layer: 'art' }) && !row && !state && <button className="quiet" onClick={() => setTaking(true)}>+ {say('From another project')}…</button>}
        {taking && <ShareDialog onClose={() => setTaking(false)} />}
        {state && !things.some(needed) && <p className="muted">{say('Nothing here is in this state.')}</p>}
        {!things.length && <p className="muted">{say('No people, places or things yet.')}</p>}
        {plan && plan.missing.length > 0 && <section className="missing"><h3>{say('Missing')}</h3>{plan.missing.map(m => <p key={m}>{m}</p>)}</section>}
      </div>
    </div>
  );
}

function SceneRow({ row, open, names, only, onOpen, onThing }: { row: Row; open: boolean; names: Map<string, string>; only: string | null; onOpen: () => void; onThing: (key: string) => void }) {
  const { say, data } = useSession(), still = data.project.kind === 'still', chip = (k: string) => names.has(k) && <button key={k} className={`chip ${only === k ? 'on' : ''} ${row.absent.includes(k) ? 'gone' : ''}`} aria-pressed={only === k} onClick={() => onThing(k)}>{names.get(k)}</button>;
  const size = [still || !row.seconds ? null : row.guess ? say('about {t}', { t: clock(row.seconds) }) : clock(row.seconds), still || !row.clips ? null : say('{n} clips', { n: row.clips }), row.shots ? say('{n} shots', { n: row.shots }) : row.guess && still && row.clips ? say('{n} pictures', { n: row.clips }) : null].filter(Boolean).join(' · ');
  return (
    <article id={`row-${row.label}`} className={open ? 'open' : ''}>
      <button className="head" aria-expanded={open} onClick={onOpen}><b>{row.label}</b><span className="name">{row.name}</span><small className="muted num">{size || say('not divided yet')}</small></button>
      {row.synopsis && <p className="muted">{row.synopsis}</p>}
      <div className="chips">{row.place && chip(row.place)}{row.has.map(chip)}</div>
      {open && <Inside row={row} names={names} />}
      <Notes about={row.about} />
    </article>
  );
}

/** The script of a scene, and its clips and shots. */
function Inside({ row, names }: { row: Row; names: Map<string, string> }) {
  const { id, say, attempt, openScene, data: { project, scene: { rev } }, outline, can } = useSession(), [got, setGot] = useState<{ script: string; clips: ClipParts[] } | null>(null), still = project.kind === 'still', scene = row.line?.id;
  useEffect(() => { let on = true; if (scene) void attempt(() => api.breakdown(id, scene)).then(r => { if (on && r) setGot(r); }); return () => { on = false; }; }, [id, scene, outline, rev]);
  const script = row.script ?? got?.script ?? '', ask = useAsk();
  return (
    <div className="inside">
      {row.absent.length > 0 && <p className="warn">{say('In the script, but not in the scene yet: {things}', { things: row.absent.map(x => names.get(x) ?? x).join(', ') })}</p>}
      {script && <details open={!row.shots}><summary>{say('Script')}</summary><p className="script">{script}</p></details>}
      {got?.clips.map(c => (
        <section key={c.id} className="cliprow">
          <h4>{c.id}{c.name ? ` · ${c.name}` : ''} <small className="muted">{[still ? null : seconds(c.seconds), say(STATE[c.state])].filter(Boolean).join(' · ')}</small></h4>
          {c.shots.length > 1 && <Notes about={{ scene, shot: c.shots[0].id, whole: true }} label={say('Note on the clip')} />}
          {c.shots.map(s => <div key={s.id} className="shotrow">
            {s.take ? <img src={thumbUrl(id, scene!, s.take, s.id)} alt="" loading="lazy" /> : <span />}
            <div><button className="quiet" onClick={() => openScene(scene!, s.id)}>{s.id}</button> {s.desc}<small className="muted">{[still ? null : seconds(s.seconds), s.has.map(x => names.get(x)).filter(Boolean).join(', '), s.lines ? say(s.lines === 1 ? '1 line of dialogue' : '{k} lines of dialogue', { k: s.lines }) : null].filter(Boolean).join(' · ')}</small><Notes about={{ scene, shot: s.id }} /></div>
          </div>)}
        </section>
      ))}
      {scene && <div className="row">
        <button onClick={() => openScene(scene)}>{say('Open the scene')}</button>
        {!row.shots && can('comment', { layer: 'blocking' }) && <button className="main" onClick={() => ask({ scene }, say('Divide this scene into clips and shots, in words: what happens, who is in it, who says what. Then show me the result in the breakdown before you build the previs. Do not spend any money.'))}>{say('Ask my agent to divide it into clips and shots')}</button>}
      </div>}
    </div>
  );
}

/** Notes on one line of the breakdown: how many there are, what was said, and a place to write. */
function Notes({ about, label }: { about: About; label?: string }) {
  const { say, data } = useSession(), [on, setOn] = useState(false), [text, setText] = useState(''), ask = useAsk(), list = data.instructions.filter(x => !['kept', 'undone'].includes(x.state) && isAbout(x, about)), answered = list.some(x => x.state === 'done' || x.state === 'asking');
  const send = async () => { if (text.trim() && (await ask(about, text))) setText(''); };
  return (
    <div className={`notes ${on ? 'on' : ''}`}>
      <button className="quiet" aria-expanded={on} onClick={() => setOn(o => !o)}>{label ?? say('Note')}{list.length > 0 && <sup className={answered ? 'answered' : ''}>{list.length}</sup>}</button>
      {on && <>{list.map(x => <Card key={x.id} x={x} />)}
        <form className="row" onSubmit={e => { e.preventDefault(); void send(); }}><input autoFocus value={text} aria-label={say('What should change?')} placeholder={say('What should change?')} onChange={e => setText(e.target.value)} /><button className="main" disabled={!text.trim()}>{say('To the agent')}</button><Cancel onClick={() => { setText(''); setOn(false); }} /></form></>}
    </div>
  );
}

function ThingRow({ thing: x, sharing, open, missing, rows, onOpen, onScene }: { thing: Thing; sharing: Sharing; open: boolean; missing: boolean; rows: Row[]; onOpen: () => void; onScene: (label: string) => void }) {
  const { id, say, can, change } = useSession(), layer = x.group === 'people' ? 'styling' as const : 'art' as const, { looks, planned } = x, bare = !!looks && !x.text && !x.picture && !looks.some.some(s => s.text), mine = can('edit', { layer });
  const where = x.scenes.length > 6 ? say('in {n} scenes', { n: x.scenes.length }) : x.scenes.join(', ') || say('in no scene');
  const titled = (s: Setting) => s.title.startsWith(`${x.name}, `) ? s.title.slice(x.name.length + 2) : s.title;
  return (
    <article className={open ? 'open' : ''}>
      <button className="head" aria-expanded={open} onClick={onOpen}>
        {x.asset && (x.picture ? <img src={mediaUrl(id, x.picture)} alt="" loading="lazy" /> : <i className="nopic" title={say('No picture yet')} />)}
        <span><b>{x.name}</b>{x.type && <em className="type">{(TYPES as readonly string[]).includes(x.type) ? say(`type:${x.type}`) : x.type}</em>}{x.work && <WorkMark state={x.work.state} />}{x.work?.first && <em className="first">{say('first')}</em>}{bare && <em className="undecided">{say('undecided')}</em>}{missing && <em className="undecided">{say('not in the scene yet')}</em>}<small className="muted">{where}</small></span>
      </button>
      {x.asset?.linked && <SharedFrom asset={x.asset} sharing={sharing} open={open} mine={mine} />}
      {!open && x.text && <p className="muted text">{x.text}</p>}
      {open && x.scenes.length > 0 && <div className="chips">{x.scenes.map(s => <button key={s} className="chip" title={rows.find(r => r.label === s)?.name} onClick={() => onScene(s)}>{s}</button>)}</div>}
      {open && x.asset && x.group === 'things' && can('edit', { layer: x.asset.kind === 'character' ? 'styling' : 'art' }) && <TypeField value={x.type ?? ''} onChange={type => change({ op: 'asset', asset: { ...x.asset!, type } })} />}
      {planned && <>{open && x.text && <p>{x.text}</p>}{planned.looks?.map(l => <p key={l.name} className="look"><b>{l.name}</b> <small className="muted">{l.scenes.map(two).join(', ')}</small>{l.text && ` ${l.text}`}</p>)}</>}
      {looks && !open && looks.some.length > 0 && <p className="muted look">{looks.some.map(s => `${titled(s)} (${s.scenes!.join(', ')})`).join(' · ')}</p>}
      {looks && looks.open.length > 0 && <p className="warn">{say('No look chosen for {scenes}', { scenes: looks.open.join(', ') })}</p>}
      {looks && looks.twice.length > 0 && <p className="warn">{say('Two looks at once in {scenes}', { scenes: looks.twice.join(', ') })}</p>}
      {looks && open && <>
        {looks.some.length > 0 && looks.always.length > 0 && <h4>{say('In the whole film')}</h4>}
        {looks.always.map(s => <SettingCard key={s.id} setting={s} mine={mine} />)}
        {looks.some.length > 0 && <h4>{say('Looks')}</h4>}
        {looks.some.map(s => <SettingCard key={s.id} setting={s} mine={mine} scenes={rows.map(r => r.label).filter(l => x.scenes.includes(l) || s.scenes!.includes(l))} />)}
        {mine && <NewLook thing={x} layer={layer} />}
        {x.asset && <Models asset={x.asset} />}
        {x.asset && x.work && mine && <PlanButtons asset={x.asset} work={x.work} />}
      </>}
      <Notes about={x.about} />
    </article>
  );
}

/** A costume or a state that only holds in some scenes. */
function NewLook({ thing: x, layer }: { thing: Thing; layer: 'styling' | 'art' }) {
  const { say, change, data } = useSession(), [name, setName] = useState<string | null>(null), looks = x.looks!, first = !looks.always.length && !looks.some.length;
  const add = async (title: string, scenes?: string[]) => {
    let n = 1; while (data.settings.some(s => s.id === `${x.key.toLowerCase().slice(0, 28)}-look-${n}`)) n++;
    await change({ op: 'setting', setting: { id: `${x.key.toLowerCase().replaceAll('_', '-').slice(0, 28)}-look-${n}`, layer, appliesTo: [x.key], ...(scenes ? { scenes } : {}), title, text: null, images: [] } });
    setName(null);
  };
  if (first) return <button className="quiet" onClick={() => add(x.name)}>+ {say('Describe')}</button>;
  if (!x.scenes.length) return null;
  if (name === null) return <button className="quiet" title={say('A costume or a state that only holds in some scenes')} onClick={() => setName('')}>+ {say('Look for some scenes')}</button>;
  return <form className="row" onSubmit={e => { e.preventDefault(); if (name.trim()) void add(`${x.name}, ${name.trim()}`.slice(0, 80), looks.open.length ? looks.open : looks.some.length ? [x.scenes.at(-1)!] : x.scenes); }}><input autoFocus value={name} maxLength={50} aria-label={say('Name of the look')} placeholder={say('Travelling coat, wounded…')} onChange={e => setName(e.target.value)} /><button className="main" disabled={!name.trim()}>{say('Add')}</button><Cancel onClick={() => setName(null)} /></form>;
}
