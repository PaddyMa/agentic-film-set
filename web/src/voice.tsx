// Preview dialogue in the page: each line plays at its moment while the previs plays. On by default.
// It is for judging rhythm. A video model only gets it when a person decided so.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Asset, PreviewAudio } from '../../core/types.ts';
import { linesFromText, linesToText, TERMS } from '../../core/lines.ts';
import { api, mediaUrl, type ProviderInfo, type Voices } from './api.ts';
import { TextEditor } from './bits.tsx';
import { playhead, useSession } from './session.ts';

/** The recorded lines of the open scene, read again whenever the scene changes. */
export function useVoices() {
  const { id, sceneId, data, attempt, actor, tell, say } = useSession(), [v, setV] = useState<Voices | null>(null), [busy, setBusy] = useState(false);
  const rev = data.scene.rev, has = data.scene.shots.some(s => s.lines?.length);
  useEffect(() => { if (!sceneId || !has) { setV(null); return; } let on = true; api.voices(id, sceneId).then(r => { if (on) setV(r); }, () => {}); return () => { on = false; }; }, [id, sceneId, rev, has]);
  const make = useCallback(async () => {
    if (!sceneId) return;
    setBusy(true);
    const r = await attempt(() => api.makeVoices(id, sceneId, actor));
    setBusy(false);
    if (r) { setV(r); window.dispatchEvent(new Event('voices-made')); tell(say('{n} lines recorded.', { n: r.made })); }
  }, [id, sceneId, actor]);
  return { voices: v, missing: v?.clips.filter(c => !c.file).length ?? 0, busy, make };
}

/** Plays the lines under whatever drives the playhead. `on` = the person wants to hear them; `playing` = time is running. */
export function VoiceTrack({ playing, on, voices }: { playing: boolean; on: boolean; voices: Voices | null }) {
  const { id } = useSession(), pool = useRef(new Map<string, HTMLAudioElement>());
  useEffect(() => () => { pool.current.forEach(a => a.pause()); pool.current.clear(); }, []);
  useEffect(() => {
    const clips = voices?.clips.filter(c => c.file) ?? [];
    const sync = () => {
      const t = playhead.t;
      for (const c of clips) {
        let a = pool.current.get(c.file!);
        const inside = on && playing && t >= c.start && t < c.end;
        if (!a) { if (!inside) continue; a = new Audio(mediaUrl(id, c.file!)); a.preload = 'auto'; pool.current.set(c.file!, a); }
        if (!inside) { if (!a.paused && !clips.some(x => x !== c && x.file === c.file && t >= x.start && t < x.end)) a.pause(); continue; }
        const want = t - c.start;
        if (a.paused || Math.abs(a.currentTime - want) > 0.25) { a.currentTime = want; void a.play().catch(() => {}); }
      }
    };
    sync();
    if (!on || !playing) pool.current.forEach(a => a.pause());
    return playhead.subscribe(sync);
  }, [voices, playing, on, id]);
  return null;
}

/** The lines of one shot, typed as a script: "Mei: Tea?", one per row. */
export function LinesEditor() {
  const { data, shot, say, change, can, tell } = useSession(), mine = can('edit', { layer: 'sound' });
  const people = [...data.library.filter(a => a.kind === 'character'), ...data.scene.characters.filter(c => !data.library.some(a => a.id === c.id))].map(({ id, name }) => ({ id, name }));
  const save = (text: string) => {
    try { change({ op: 'shot.set', shot: shot.id, set: { lines: linesFromText(text, people) } }); } catch (e) { tell((e as Error).message, true); }
  };
  return <TextEditor label={say('Lines, one per row. Mei: Tea? With a tone: Mei (whispering): Tea? A voice-over: Mei (V.O.): Tea.')} value={linesToText(shot.lines, who => people.find(p => p.id === who)?.name ?? who)} saveLabel={say(mine ? 'Save' : 'Send as a request')} rows={Math.max(3, (shot.lines?.length ?? 0) * 2 + 1)} onSave={save} />;
}

const LANGUAGE: Record<string, string> = { en: 'English', zh: '中文', ja: '日本語', ko: '한국어' }, USES: PreviewAudio[] = ['none', 'timbre', 'lipsync'];
const USE_NAME: Record<PreviewAudio, string> = { none: 'Not used', timbre: 'Only the sound of the voices', lipsync: 'Lips follow the finished dialogue' };
const nearly = (u: { used: number; free: number }) => u.used > u.free * 0.8;

/** The preview voice of each person, and what a video model may get of them. */
export function VoiceCast() {
  const { id, data, say, can, change, attempt, actor, run } = useSession(), [list, setList] = useState<ProviderInfo[]>([]), [busy, setBusy] = useState<string | null>(null), sound = useRef<HTMLAudioElement | null>(null), people = data.library.filter(a => a.kind === 'character');
  const load = () => api.providers(id).then(r => setList(r.filter(p => p.kind === 'voice')), () => {});
  useEffect(() => { void load(); window.addEventListener('voices-made', load); return () => { window.removeEventListener('voices-made', load); sound.current?.pause(); }; }, [id]);
  if (!people.length || !list.length) return null;
  const key = (p: string, v: string) => `${p}/${v}`, use = data.project.previewAudio ?? 'none', better = list.some(p => p.type !== 'windows');
  const hear = async (a: Asset) => {
    setBusy(a.id); sound.current?.pause();
    const r = await attempt(() => api.tryVoice(id, actor, '', '', a.id));
    setBusy(null);
    if (r) { sound.current = new Audio(mediaUrl(id, r.file)); void sound.current.play().catch(() => {}); void load(); }
  };
  return (
    <details className="layer"><summary><b>{say('Preview voices')}</b><span>{people.length}</span></summary>
      <p className="muted">{say('Preview dialogue, for judging rhythm.')}</p>
      {list.map(p => p.lacks ? <p key={p.id} className="warn">{say('{name} is not ready yet: its key is missing. Ask your agent, or see docs/VOICES.md.', { name: p.name })}</p> : p.usage && <p key={p.id} className={nearly(p.usage) ? 'warn' : 'muted'}>{say('{name}: {used} of {free} free characters used this month, counted here', { name: p.name, used: p.usage.used.toLocaleString('en-US'), free: p.usage.free.toLocaleString('en-US') })}</p>)}
      {!better && <p className="muted">{say('Only the voices of Windows are here. Google and Azure offer better ones, free up to a monthly amount. Ask your agent to help you set one up.')}</p>}
      {people.map(a => (
        <div key={a.id} className="field cast"><span>{a.name}</span>
          <select aria-label={a.name} disabled={!can('edit', { layer: 'styling' })} value={a.voice?.voice ? key(a.voice.provider ?? list[0].id, a.voice.voice) : ''} onChange={e => { const [provider, ...v] = e.target.value.split('/'), { voice: old, ...rest } = a, sample = old?.sample ? { sample: old.sample } : {}; change({ op: 'asset', asset: v.length ? { ...rest, voice: { provider, voice: v.join('/'), ...(old?.rate ? { rate: old.rate } : {}), ...sample } } : old?.sample ? { ...rest, voice: { voice: '', ...sample } } : rest }); }}>
            <option value="">{say('any voice')}</option>
            {list.flatMap(p => [...new Set((p.voices ?? []).map(v => p.languages?.[v] ?? ''))].map(l => <optgroup key={`${p.id} ${l}`} label={`${p.name}${l ? ` · ${LANGUAGE[l] ?? l}` : ''}`}>{(p.voices ?? []).filter(v => (p.languages?.[v] ?? '') === l).map(v => <option key={v} value={key(p.id, v)}>{p.about?.[v] ? `${v.replace(/^[a-z]{2,3}-[A-Z]{2}-(Chirp3-HD-)?/, '').replace(/Neural$/, '')} · ${p.about[v]}` : v}</option>)}</optgroup>))}
          </select>
          <button disabled={busy !== null} onClick={() => hear(a)} aria-label={say('Hear {name}', { name: a.name })}>{busy === a.id ? '…' : say('Hear it')}</button></div>
      ))}
      <label className="field"><span>{say('For the video model')}</span><select value={use} disabled={!can('manage')} onChange={e => run({ type: 'film', set: { previewAudio: e.target.value as PreviewAudio } }, true)}>{USES.map(u => <option key={u} value={u}>{say(USE_NAME[u])}</option>)}</select></label>
      <p className="muted">{say(TERMS)}</p>
    </details>
  );
}

/** The switch, the button that records missing lines, and what the timing check found. */
export function VoiceBar({ on, set, v, shots }: { on: boolean; set: (on: boolean) => void; v: ReturnType<typeof useVoices>; /** Only problems of these shots. */ shots?: string[] }) {
  const { say, data } = useSession();
  if (!data.scene.shots.some(s => s.lines?.length && (!shots || shots.includes(s.id)))) return null;
  const warnings = (v.voices?.warnings ?? []).filter(w => !shots || shots.some(id => w.startsWith(`${id}:`)));
  return (
    <div className="voicebar">
      <button aria-pressed={on} onClick={() => set(!on)} title={say('Preview dialogue, for judging rhythm.')}>{say('Preview voices')}</button>
      {v.missing > 0 && <button disabled={v.busy} onClick={v.make}>{v.busy ? say('Recording…') : say(v.voices?.paid ? 'Record {n} missing lines with {name}, paid' : 'Record {n} missing lines', { n: v.missing, name: v.voices?.provider ?? '' })}</button>}
      {warnings.length > 0 ? <details><summary className="warn">{say('{n} timing problems', { n: warnings.length })}</summary>{warnings.map(w => <p key={w} className="warn">{w}</p>)}</details> : v.voices && <span className="muted">{say('The lines fit their shots.')}</span>}
    </div>
  );
}
