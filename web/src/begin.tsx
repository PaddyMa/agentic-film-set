// A film that has no scene yet: the person brings what they have, an agent proposes the scenes, the person agrees.
import { useEffect, useRef, useState } from 'react';
import type { Material, Plan } from '../../core/types.ts';
import { api } from './api.ts';
import { useSession } from './session.ts';
import { SceneDialog } from './film.tsx';
import { Breakdown } from './breakdown.tsx';

const KINDS: Record<Material['kind'], string> = { script: 'Script', picture: 'Picture', video: 'Video', sound: 'Sound', model: '3D model', folder: 'Folder', other: 'File' };
const SKIP = /^(\.|thumbs\.db$|desktop\.ini$)/i, MANY = 500;

export function Begin() {
  const { data } = useSession();
  return data.project.start?.plan ? <Proposed plan={data.project.start.plan} /> : <div className="begin"><Collect /></div>;
}

function Collect() {
  const { id, data, say, run, attempt, tell, listening, can, root } = useSession(), start = data.project.start, material = start?.material ?? [], mine = can('manage');
  const [wishes, setWishes] = useState(start?.wishes ?? ''), [over, setOver] = useState(false), [busy, setBusy] = useState(''), [typing, setTyping] = useState<string | null>(null), [adding, setAdding] = useState(false), input = useRef<HTMLInputElement>(null);
  const ready = material.length > 0 || !!wishes.trim(), asked = data.instructions.find(x => x.id === start?.asked), taken = !!asked && asked.state !== 'waiting';
  useEffect(() => { setWishes(w => w || start?.wishes || ''); }, [start?.wishes]);
  const save = () => (wishes === (start?.wishes ?? '') ? Promise.resolve({}) : run({ type: 'start', wishes }, true));

  const bring = async (single: File[], folders: { name: string; files: { at: string; file: File }[] }[]) => {
    const all = [...single.filter(f => !SKIP.test(f.name)).map(file => ({ at: file.name, file })), ...folders.flatMap(f => f.files)];
    if (!all.length) return;
    if (all.length > MANY) { tell(say('More than {n} files. Point to the folder instead: then it is read where it is.', { n: MANY }), true); return; }
    const add: { name: string; file: string }[] = [], roots = new Map<string, string>();
    await attempt(async () => {
      for (const [i, { at, file }] of all.entries()) {
        setBusy(say('Copying {i} of {n}…', { i: i + 1, n: all.length }));
        const saved = await api.material(id, at, file);
        const folder = folders.find(f => f.files.some(x => x.file === file));
        // The server may have stored it under a tidier name.
        if (folder) roots.set(folder.name, saved.file.split('/')[0]); else add.push({ name: file.name, file: saved.file });
      }
    });
    add.push(...folders.flatMap(f => (roots.has(f.name) ? [{ name: say('{name}, {n} files', { name: f.name, n: f.files.length }), file: roots.get(f.name)! }] : [])));
    setBusy('');
    if (add.length) await run({ type: 'start', add }, true);
  };
  const drop = async (e: React.DragEvent) => {
    e.preventDefault(); setOver(false);
    if (busy || !mine) return;
    const entries = [...e.dataTransfer.items].flatMap(i => i.webkitGetAsEntry() ?? []), single: File[] = [], folders: { name: string; files: { at: string; file: File }[] }[] = [];
    setBusy(say('Reading…'));
    try {
      for (const x of entries) {
        if (x.isFile) single.push(await new Promise<File>((ok, no) => (x as FileSystemFileEntry).file(ok, no)));
        else folders.push({ name: x.name, files: await inside(x as FileSystemDirectoryEntry, x.name) });
      }
    } finally { setBusy(''); }
    await bring(single, folders);
  };
  const point = async () => {
    setBusy(say('Choose a folder in the window that opens. It may be behind this one.'));
    try { const { path } = await api.folder(id, say('Choose the folder with your material')); setBusy(''); if (path) await run({ type: 'start', add: [{ name: '', path }] }, true); }
    catch (e) { setBusy(''); setTyping(''); tell((e as Error).message, true); }
  };
  const command = [say('Set up the film "{name}" in Agentic Film Set ({folder}).', { name: data.project.name, folder: root }), say('Read docs/SETUP.md there and connect the film-set MCP server if you do not have its tools.'), say('Then call guide, and get_instructions for project "{id}": my material and wishes are in it.', { id }), say('Show me a breakdown in the page before you build. Do not spend any money.')].join('\n');
  const hand = async (copy: boolean) => {
    if (copy) await navigator.clipboard.writeText(command).catch(() => tell(say('The browser did not let me copy. Mark the text and copy it yourself.'), true));
    const r = await run({ type: 'start', wishes, begin: say('Read my material and wishes, then break it down in the page: the scenes, and the people, places and things in them. Build nothing before I agree, and do not spend any money.') }, true);
    if (r && copy) tell(say('Copied. Paste it into your agent.'));
  };
  return (
    <>
      <h2>{say('Start with what you have')}</h2>
      <p className="muted">{say('A script is enough. Pictures, previs and finished clips help too. You can also start with one sentence.')}</p>
      <section><i>1</i><div><h3>{say('Your material')}</h3>
        <div className={`drop ${over ? 'over' : ''}`} onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}>
          <p>{busy || say('Drop files or a folder here')}</p>
          <div className="row"><button disabled={!!busy || !mine} onClick={() => input.current?.click()}>{say('Choose files')}</button><button disabled={!!busy || !mine} onClick={point}>{say('Point to a folder on this computer')}</button></div>
          <input ref={input} type="file" multiple hidden onChange={e => { const list = [...e.target.files ?? []]; e.target.value = ''; void bring(list, []); }} />
        </div>
        {typing !== null && <form className="row path" onSubmit={async e => { e.preventDefault(); if (typing.trim() && (await run({ type: 'start', add: [{ name: '', path: typing.trim() }] }, true))) setTyping(null); }}><input autoFocus value={typing} aria-label={say('Path of the folder')} placeholder={say('Path of the folder')} onChange={e => setTyping(e.target.value)} /><button className="main" disabled={!typing.trim()}>{say('Add')}</button></form>}
        {material.length > 0 && <ul>{material.map(m => <li key={m.id}><b>{say(KINDS[m.kind])}</b><span title={m.path ?? m.name}>{m.path ?? m.name}</span><small className="muted">{say(m.file ? 'copied' : 'read where it is')}</small><button className="quiet" disabled={!mine} aria-label={say('Remove')} title={say(m.file ? 'Removes the copy in the project. Your own file stays.' : 'Takes it off the list. Your folder stays as it is.')} onClick={() => run({ type: 'start', remove: m.id }, true)}>×</button></li>)}</ul>}
        {typing === null && mine && <button className="quiet small" onClick={() => setTyping('')}>{say('or type a path')}</button>}
      </div></section>
      <section><i>2</i><div><h3>{say('Anything your agent should know')} <span className="muted">{say('optional')}</span></h3>
        <textarea rows={3} value={wishes} maxLength={8000} disabled={!mine} aria-label={say('Anything your agent should know')} placeholder={say('For example: live action, cold and quiet. Only the first scene for now.')} onChange={e => setWishes(e.target.value)} onBlur={save} /></div></section>
      <section><i>3</i><div><h3>{say('Hand it to your agent')}</h3>
        {listening && !taken ? <div className="row"><button className="main" disabled={!ready || !mine || !!busy} onClick={() => hand(false)}>{say('Start')}</button><span className="muted">{say('An agent is listening. It starts right away.')}</span></div>
          : <div className="cmd"><pre>{command}</pre><div className="row"><span className="muted">{say('Paste it into Claude Code, Codex or another agent')}</span><span className="space" /><button className="main" disabled={!ready || !mine || !!busy} title={ready ? '' : say('Add a file, a folder or one sentence first.')} onClick={() => hand(true)}>{say('Copy')}</button></div></div>}
        {asked && <p className="muted ear"><i className={taken || listening ? 'on' : ''} />{say(taken ? 'Your agent is reading. This page moves on by itself.' : 'Waiting for your agent. This page moves on by itself.')}</p>}
      </div></section>
      {can('edit', { layer: 'blocking' }) && <p className="muted byhand">{say('No material, or no agent?')} <button className="quiet" onClick={() => setAdding(true)}>{say('Add the first scene yourself')}</button></p>}
      {adding && <SceneDialog onClose={() => setAdding(false)} />}
    </>
  );
}

/** The files of a folder, each with its place below the folder. */
async function inside(dir: FileSystemDirectoryEntry, at: string): Promise<{ at: string; file: File }[]> {
  const reader = dir.createReader(), out: { at: string; file: File }[] = [];
  // A browser hands out a folder in portions.
  for (;;) {
    const part = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no));
    if (!part.length) return out;
    for (const e of part) {
      if (SKIP.test(e.name)) continue;
      if (e.isFile) out.push({ at: `${at}/${e.name}`, file: await new Promise<File>((ok, no) => (e as FileSystemFileEntry).file(ok, no)) }); else out.push(...await inside(e as FileSystemDirectoryEntry, `${at}/${e.name}`));
      if (out.length > MANY) return out;
    }
  }
}

/** How far a new film is. */
export function Steps() {
  const { data, say, outline } = useSession(), plan = data.project.start?.plan, first = outline.find(x => !x.omitted);
  if (!plan) return null;
  const steps: [string, boolean][] = [['Material read', true], [plan.agreed ? 'Breakdown' : 'Breakdown, waiting for you', !!plan.agreed], ['First scene divided into shots', !!first?.shots], ['First previs', !!first?.cast.length]], at = steps.findIndex(([, done]) => !done);
  return <div className="steps">{steps.map(([name, done], i) => <span key={name} className={done ? 'done' : i === at ? 'now' : ''}>{done ? '✓ ' : i === at ? '● ' : ''}{say(name)}</span>)}</div>;
}

/** The breakdown an agent proposes. The person says how far to go on. */
function Proposed({ plan }: { plan: Plan }) {
  const { say, run, can } = useSession(), [busy, setBusy] = useState(false), all = plan.scenes.length;
  const agree = async (build: 'none' | 'first' | 'all') => {
    setBusy(true);
    await run({ type: 'agree', plan: plan.id, build, text: build === 'none' ? undefined : build === 'first' ? say('The breakdown is good. Divide the first scene, "{name}", into clips and shots, then build its people, place and previs. Show it to me before you go on with the next one. Do not spend any money.', { name: plan.scenes[0].name }) : say('The breakdown is good. Divide all scenes into clips and shots, then build people, places and the previs, one scene after the other. Do not spend any money.') }, true);
    setBusy(false);
  };
  return (
    <div className="scenes rows breakdown">
      <div className="filmhead"><h2>{say('Your agent broke it down')}</h2></div>
      <div className="filmhead"><Steps /></div>
      {can('edit', { layer: 'blocking' }) && <div className="filmhead agree">
        <button className="main" disabled={busy} onClick={() => agree(all > 1 ? 'first' : 'all')}>{say(all > 1 ? 'Good, go on with scene 1' : 'Good, go on')}</button>
        <button disabled={busy} onClick={() => agree('none')}>{say('Good, but stop here for now')}</button>
        {all > 1 && <button disabled={busy} onClick={() => agree('all')}>{say('All {n} scenes, down to the shots', { n: all })}</button>}
        <span className="muted">{say('or leave a note where something should be different')}</span></div>}
      <Breakdown plan={plan} />
    </div>
  );
}
