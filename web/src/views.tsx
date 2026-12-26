// The 3D previs of a clip, where things can be picked and moved, and the table of cuts of a take.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Cut, Take } from '../../core/types.ts';
import { dragChange, findEntity } from '../../core/changes.ts';
import { shotAt } from '../../core/evaluate.ts';
import type { Clip } from '../../core/review.ts';
import { Stage, type View } from './stage.ts';
import { pieceOf } from '../../core/edit.ts';
import { Bar } from './reels.tsx';
import { clock, playhead, typing, usePlayhead, useSession, useUnder } from './session.ts';
import { Cells } from './clip.tsx';
import { Pins } from './bits.tsx';
import { Marker } from './talk.tsx';
import { useVoices, VoiceBar, VoiceTrack } from './voice.tsx';

const Over = () => <><Pins on={() => null} /><Marker /></>;

export function Previs3D({ clip, save }: { clip: Clip; save?: ReactNode }) {
  const s = useSession(), shot = useUnder(), { data, cue, picked, pick, say, change, owners, aspect, peek, setPeek } = s, { project } = data, scene = peek?.scene ?? data.scene;
  const canvas = useRef<HTMLCanvasElement>(null), stage = useRef<Stage>(null), t = useRef(cue.t);
  const [view, setView] = useState<View>('shot'), [playing, setPlaying] = useState(false), still = project.kind === 'still';
  const voices = useVoices(), [hear, setHear] = useState(true);
  const latest = useRef(s);
  latest.current = s;
  const now = usePlayhead();

  const range = [clip.t0, clip.t0 + clip.seconds], pieces = useMemo(() => clip.shots.map(q => ({ ...pieceOf(data.scene, q, 'previs')!, file: null, in: q.t0, out: q.t1 })), [clip, data.scene]);
  const draw = (time: number) => {
    t.current = time;
    playhead.set(time);
    const { shot: own, peek, data: d } = latest.current, all = (peek?.scene ?? d.scene).shots;
    stage.current?.render(time, still ? all.find(x => x.id === own.id) ?? own : undefined);
  };

  useEffect(() => playhead.onHold(() => setPlaying(false)), []);
  useEffect(() => {
    const st = (stage.current = new Stage(canvas.current!, s.url, true));
    st.setSize(Math.round(aspect >= 1 ? 1280 : 1000 * aspect), Math.round(aspect >= 1 ? 1280 / aspect : 1000));
    st.setScene(latest.current.data.scene);
    st.onPick = h => { setPlaying(false); latest.current.pick(h); };
    st.onMove = async (h, d) => {
      latest.current.setPeek(null);
      const c = dragChange(latest.current.data, h, d, t.current);
      if (c) await latest.current.change(c);
      // Refused, or sent as a request: everything goes back to where it was.
      if (stage.current !== st) return;
      st.setScene(latest.current.data.scene);
      draw(t.current);
    };
    return () => { stage.current = null; st.dispose(); };
  }, []);
  useEffect(() => { stage.current?.setScene(scene); draw(t.current); }, [scene]);
  useEffect(() => { draw(Math.min(Math.max(cue.t, 0), scene.duration)); }, [cue.n, cue.shot]);
  useEffect(() => { stage.current?.select(picked); }, [picked, scene]);
  useEffect(() => { stage.current?.setView(view); }, [view]);
  useEffect(() => { if (view === 'free') stage.current?.frame(); }, [view, shot.id]);

  useEffect(() => {
    if (!playing) return;
    let raf = 0, last = performance.now();
    const step = (at: number) => {
      const next = t.current + Math.min(0.1, (at - last) / 1000);
      last = at;
      draw(next >= range[1] - 0.001 || next < range[0] ? range[0] : next);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, range[0], range[1]]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (e.key === ' ') setPlaying(p => !p); else if (e.key === 'Escape') latest.current.pick(null);
      else if (by) { setPlaying(false); draw(Math.min(range[1] - 0.001, Math.max(range[0], t.current + by / project.fps))); } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [scene, project.fps, range[0], range[1]]);

  const label = useMemo(() => {
    if (!picked) return null;
    if (picked.what !== 'entity') return { name: say(picked.what === 'camera' ? 'Camera of {shot}' : 'Look-at point of {shot}', { shot: picked.shot }), layer: 'camera' as const };
    try { const { entity } = findEntity(scene, picked.id); return { name: 'name' in entity ? entity.name : entity.id, layer: entity.layer }; } catch { return null; }
  }, [picked, scene, say]);

  return (
    <>
      <div className="screens n1"><figure>
        <div className="screen"><div className="picture" style={{ '--ar': aspect } as React.CSSProperties}>
          <canvas ref={canvas} />
          {view === 'shot' && <Over />}
          {peek && <button className="peek" onClick={() => setPeek(null)}>{say('This is how it was before. Click to go back.')}</button>}
        </div></div>
        {(label || view === 'free') && <figcaption>
          {label ? <><b>{label.name}</b> · {say(label.layer)} · {s.can('edit', { layer: label.layer }) ? say('yours') : say('Decided by {names}', { names: owners(label.layer) })} <button className="quiet" onClick={() => pick(null)}>{say('Deselect')}</button></>
            : say('Click something to pick it, then drag the arrows. Drag anywhere else to look around.')}
        </figcaption>}
      </figure></div>
      {!still && <Bar total={clip.seconds} value={Math.min(clip.seconds, Math.max(0, now - clip.t0))} onSeek={u => { setPlaying(false); draw(Math.min(range[1] - 0.001, clip.t0 + u)); }}><Cells clip={clip} pieces={pieces} total={clip.seconds} /></Bar>}
      <div className="transport">
        {!still && <><button className="play main" onClick={() => setPlaying(p => !p)}>{say(playing ? 'Pause' : 'Play')}</button>
        <span className="num">{clock(Math.max(0, now - clip.t0))} / {clock(clip.seconds)}</span></>}
        {shot.options && <div className="seg" aria-label={say('Setup')}>{shot.options.map(o => <button key={o.id} title={o.name} aria-pressed={o.id === shot.option} onClick={() => { if (o.id !== shot.option) void change({ op: 'shot.option', shot: shot.id, option: o.id }); }}>{o.id} · {o.name}</button>)}</div>}
        <span className="space" />
        {view === 'free' && <button onClick={() => { pick({ what: 'camera', shot: still ? shot.id : shotAt(scene, t.current).id }); }}>{say('Pick the camera')}</button>}
        <div className="seg"><button aria-pressed={view === 'shot'} onClick={() => setView('shot')}>{say('Shot camera')}</button><button aria-pressed={view === 'free'} onClick={() => { setView('free'); s.setMark({ ...s.mark, on: false }); }}>{say('Free view')}</button></div>
        {!still && save}
      </div>
      {!still && <><VoiceTrack playing={playing} on={hear} voices={voices.voices} /><VoiceBar on={hear} set={setHear} v={voices} shots={clip.segment.shots} /></>}
    </>
  );
}

/** Where each shot sits in the clip. A person has to confirm this before the take can be signed. */
export function CutTable({ take, spot, onDone }: { take: Take; spot: () => number; onDone: () => void }) {
  const { say, run, data, go } = useSession(), [cuts, setCuts] = useState<Cut[]>(take.cuts);
  /** Moves a boundary. A piece that touched it follows. */
  const set = (i: number, side: 'in' | 'out', v: number) => setCuts(cs => {
    const old = cs[i][side], other = side === 'in' ? 'out' : 'in';
    return cs.map((c, j) => (j === i ? { ...c, [side]: v } : j === (side === 'in' ? i - 1 : i + 1) && c[other] === old ? { ...c, [other]: v } : c));
  });
  const here = () => Math.round(spot() * 1000) / 1000, jump = (c: Cut, at: number) => { if (c.shot) { const s = data.scene.shots.find(x => x.id === c.shot)!; go(c.shot, s.t0 + at - c.in); } };
  return (
    <div className="cuts">
      <p>{say('Where each shot starts and ends in this clip. Click a time to look at it.')}</p>
      <table><thead><tr><th>{say('Shot')}</th><th>{say('From')}</th><th>{say('To')}</th></tr></thead><tbody>
        {cuts.map((c, i) => (
          <tr key={i}>
            <td><select value={c.shot ?? ''} aria-label={say('Shot')} onChange={e => setCuts(cs => cs.map((x, j) => (j === i ? { ...x, shot: e.target.value || null } : x)))}>
              <option value="">{say('extra piece')}</option>{data.scene.shots.map(s => <option key={s.id}>{s.id}</option>)}
            </select></td>
            {(['in', 'out'] as const).map(side => (
              <td key={side}><button className="quiet num" onClick={() => jump(c, side === 'in' ? c.in : c.out - 0.042)}>{c[side].toFixed(3)}</button>{' '}
                <button onClick={() => set(i, side, here())}>{say('Set from here')}</button></td>
            ))}
          </tr>
        ))}
      </tbody></table>
      <div className="row"><button className="main" onClick={async () => { if (await run({ type: 'confirmCuts', take: take.id, cuts })) onDone(); }}>{say('These cuts are right')}</button><button className="quiet" onClick={onDone}>{say('Cancel')}</button></div>
    </div>
  );
}

