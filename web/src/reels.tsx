// Plays one or two edits in step. An edit is a list of pieces cut from different clips.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ProjectData, Scene, Shot, Take } from '../../core/types.ts';
import { cutOf } from '../../core/status.ts';
import { has3D, segmentOf, shotAt } from '../../core/evaluate.ts';
import { mediaUrl } from './api.ts';
import { Stage } from './stage.ts';
import { clock, playhead, spot, typing, useSession } from './session.ts';
import { useVoices, VoiceBar, VoiceTrack } from './voice.tsx';

/** `file: null` = drawn live from the scene, or a card with `card` written on it. `t0` = scene time at the start of the piece. */
export interface Piece { shot: string | null; file: string | null; in: number; out: number; t0: number; card?: string }
/** `head` = what stands above the picture, such as a list to choose what it shows. */
export interface Reel { label: string; pieces: Piece[]; head?: ReactNode; /** Drawn from this scene instead of the one that is open: an earlier version of it. */ scene?: Scene }

const PREVIS = 'previs';
export const FRAME = 1 / 24;
/** Aim a little inside a frame. Exactly on its start, browsers often show the one before. */
const NUDGE = 0.01;

/** One shot, cut from a take or from the previs. null = that take does not show it. */
export const pieceOf = (scene: Scene, shot: Shot, take: Take | null | typeof PREVIS): Piece | null => {
  if (take === PREVIS) {
    if (shot.previs) return { shot: shot.id, file: shot.previs, in: 0, out: shot.t1 - shot.t0, t0: shot.t0 };
    const g = segmentOf(scene, shot.id), start = g?.previs ? scene.shots.find(s => s.id === g.shots[0])!.t0 : 0;
    if (g?.previs) return { shot: shot.id, file: g.previs, in: shot.t0 - start, out: shot.t1 - start, t0: shot.t0 };
    // A scene in words only plays as cards, at the length of each shot.
    return { shot: shot.id, file: null, in: shot.t0, out: shot.t1, t0: shot.t0, ...(has3D(scene) ? {} : { card: shot.desc }) };
  }
  const cut = cutOf(take, shot.id);
  return take?.file && cut ? { shot: shot.id, file: take.file, in: cut.in, out: cut.out, t0: shot.t0 } : null;
};

/** A whole take as it came back, spare length included. */
export function wholeTake(data: ProjectData, take: Take): Piece[] {
  if (!take.file) return [];
  const end = take.duration ?? Math.max(...take.cuts.map(c => c.out)), first = take.cuts[0]?.in ?? 0, last = take.cuts.at(-1)?.out ?? end;
  const spare = (a: number, b: number): Piece[] => (b - a > FRAME / 2 ? [{ shot: null, file: take.file, in: a, out: b, t0: take.t0 }] : []);
  return [...spare(0, first), ...take.cuts.map(c => ({ shot: c.shot, file: take.file, in: c.in, out: c.out, t0: data.scene.shots.find(s => s.id === c.shot)?.t0 ?? take.t0 })), ...spare(last, end)];
}
/** Shots one after another, each from its own take, and from the previs where there is none. */
export const cutTogether = (data: ProjectData, shots: Shot[], from: Record<string, Take | null>): Piece[] => shots.map(s => pieceOf(data.scene, s, from[s.id] ?? null) ?? pieceOf(data.scene, s, PREVIS)!);

const length = (r: Reel) => r.pieces.reduce((n, p) => n + p.out - p.in, 0);
function locate(pieces: Piece[], u: number): { i: number; time: number } {
  let left = u;
  for (let i = 0; i < pieces.length; i++) {
    const n = pieces[i].out - pieces[i].in;
    if (left < n - 1e-4) return { i, time: pieces[i].in + left };
    left -= n;
  }
  const last = pieces.length - 1;
  return { i: last, time: last < 0 ? 0 : Math.max(pieces[last].in, pieces[last].out - FRAME) };
}
const isPicture = (f: string) => /\.(jpe?g|png|webp)$/i.test(f);

/** `voices` = play the preview dialogue where the picture is previs or a card. Takes have their own sound. `bar` = what lies behind the progress bar. */
export function Reels({ reels, overlay, tools, voices, bar: under, captions }: { reels: Reel[]; overlay?: ReactNode; tools?: ReactNode; voices?: boolean; bar?: ReactNode; captions?: boolean }) {
  const { id, data, cue, say, aspect, url } = useSession(), { kind } = data.project, still = kind === 'still';
  const [playing, setPlaying] = useState(false), [sound, setSound] = useState(true), [loop, setLoop] = useState(true);
  const u = useRef(0), bar = useRef<HTMLInputElement>(null), count = useRef<HTMLSpanElement>(null);
  const videos = useRef(new Map<string, HTMLVideoElement>()), previs = useRef(new Map<number, HTMLCanvasElement>());
  const key = JSON.stringify(reels.map(r => r.pieces)), total = Math.max(0.01, ...reels.map(length));
  const files = useMemo(() => reels.map(r => [...new Set(r.pieces.flatMap(p => p.file ?? []))]), [key]);
  const drawn = useMemo(() => reels.map(r => r.pieces.some(p => !p.file && p.card === undefined)), [key]);
  /** The side one hears: the first with a take in it, since a previs has no sound of its own. */
  const ear = Math.max(0, reels.findIndex(r => r.pieces.some(p => p.file && !isPicture(p.file) && !/previs/.test(p.file))));
  const [cards, setCards] = useState<(string | null)[]>([]);
  const lines = useVoices(), [hear, setHear] = useState(true), [onTake, setOnTake] = useState(false);
  const latest = useRef({ reels, playing, loop });
  latest.current = { reels, playing, loop };

  // Jump when something is picked on the timeline or the board. When only the picture changes, say from take to previs, stay at the same moment.
  const jumped = useRef(-1);
  useEffect(() => {
    const asked = jumped.current !== cue.n, to = asked || !data.scene.shots.length ? cue : { shot: shotAt(data.scene, playhead.t + 1e-3).id, t: playhead.t };
    jumped.current = cue.n;
    const { pieces } = reels[0] ?? { pieces: [] }, i = pieces.findIndex(p => p.shot === to.shot);
    if (i < 0) { u.current = 0; return; }
    const p = pieces[i];
    u.current = pieces.slice(0, i).reduce((n, q) => n + q.out - q.in, 0) + Math.min(Math.max(0, to.t - p.t0), p.out - p.in - FRAME);
  }, [cue.n, key]);

  // Live previs: one 3D view for each side that needs it.
  // A canvas gives its 3D context only once, so a view stays as long as its canvas does.
  const stages = useRef(new Map<HTMLCanvasElement, Stage>());
  useEffect(() => {
    const all = stages.current, there = new Set(previs.current.values());
    for (const [c, s] of all) if (!there.has(c)) { s.dispose(); all.delete(c); }
    for (const [side, c] of previs.current) { const s = all.get(c) ?? new Stage(c, url); all.set(c, s); s.setSize(Math.round(aspect >= 1 ? 960 : 960 * aspect), Math.round(aspect >= 1 ? 960 / aspect : 960)); s.setScene(reels[side]?.scene ?? data.scene); }
  }, [data.scene, drawn.join(), reels[0]?.scene, reels[1]?.scene]);
  useEffect(() => () => { stages.current.forEach(s => s.dispose()); stages.current.clear(); }, []);

  useEffect(() => {
    let raf = 0, last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000), { reels, playing, loop } = latest.current;
      last = now;
      let ready = true;
      reels.forEach((r, side) => {
        const { i, time } = locate(r.pieces, u.current), piece = r.pieces[i], next = r.pieces[i + 1];
        const canvas = previs.current.get(side);
        if (canvas) canvas.hidden = !piece || !!piece.file || piece.card !== undefined;
        if (canvas && piece && !piece.file && piece.card === undefined) stages.current.get(canvas)?.render(time, (r.scene ?? data.scene).shots.find(s => s.id === piece.shot));
        const card = piece?.card !== undefined ? `${piece.shot ?? ''}\n${piece.card}` : null;
        setCards(c => (c[side] === card ? c : Object.assign([...c], { [side]: card })));
        for (const file of files[side] ?? []) {
          const v = videos.current.get(`${side}:${file}`);
          if (!v) continue;
          const on = piece?.file === file, want = (on ? time : next?.file === file ? next.in : v.currentTime - NUDGE) + NUDGE;
          v.style.visibility = on ? 'visible' : 'hidden';
          const off = Math.abs(v.currentTime - want), moving = on && playing;
          if (!v.seeking && !(on && v.ended) && off > (moving ? 0.12 : 0.004)) v.currentTime = want;
          if (moving) { if (v.readyState < 2 || v.seeking) ready = false; if (v.paused && !v.ended) v.play().catch(() => {}); } else if (!v.paused) v.pause();
        }
        if (side === 0 && piece) {
          const take = !!piece.file && !isPicture(piece.file) && !/previs/.test(piece.file);
          setOnTake(o => (o === take ? o : take));
          // A piece can be longer than its shot. The playhead stays in the shot one sees.
          const own = piece.shot && data.scene.shots.find(s => s.id === piece.shot);
          if (piece.shot) playhead.set(own ? Math.min(own.t1 - 0.001, piece.t0 + time - piece.in) : piece.t0 + time - piece.in);
          Object.assign(spot, { shot: piece.shot, file: piece.file, time });
        }
      });
      if (playing && ready) {
        u.current += dt;
        if (u.current >= total) { u.current = loop ? 0 : total - FRAME; if (!loop) setPlaying(false); }
      }
      if (bar.current) { bar.current.value = String(u.current); bar.current.parentElement!.style.setProperty('--at', String(u.current / total)); }
      if (count.current) count.current.textContent = `${clock(u.current)} / ${clock(total)}`;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [key, total, data.scene]);

  useEffect(() => playhead.onHold(() => setPlaying(false)), []);
  const step = (n: number) => { setPlaying(false); u.current = Math.min(total - FRAME, Math.max(0, u.current + n * FRAME)); };
  useEffect(() => {
    if (still) return;
    const key = (e: KeyboardEvent) => {
      if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === ' ') setPlaying(p => !p); else if (e.key === 'ArrowLeft') step(-1); else if (e.key === 'ArrowRight') step(1); else return;
      e.preventDefault();
    };
    const hide = () => { if (document.hidden) setPlaying(false); };
    window.addEventListener('keydown', key); document.addEventListener('visibilitychange', hide);
    return () => { window.removeEventListener('keydown', key); document.removeEventListener('visibilitychange', hide); };
  }, [still, total]);

  return (
    <>
      <div className={`screens n${reels.length}`}>
        {reels.map((r, side) => (
          <figure key={side}>
            {r.head && <div className="head">{r.head}</div>}
            <div className="screen">
              <div className="picture" style={{ '--ar': aspect } as React.CSSProperties}>
                {files[side].map(f => isPicture(f)
                  ? <img key={f} src={mediaUrl(id, f)} alt={r.label} />
                  : <video key={f} src={mediaUrl(id, f)} preload="auto" playsInline disablePictureInPicture muted={!sound || side !== ear}
                      ref={v => { const k = `${side}:${f}`; if (v) videos.current.set(k, v); else videos.current.delete(k); }} />)}
                {drawn[side] && <canvas ref={c => { if (c) previs.current.set(side, c); else previs.current.delete(side); }} />}
                {cards[side] && <div className="card-shot"><b>{cards[side]!.split('\n')[0]}</b><p>{cards[side]!.split('\n').slice(1).join('\n')}</p></div>}
                {!r.pieces.length && <p className="empty">{say('No picture for this shot.')}</p>}
                {side === 0 && overlay}
              </div>
            </div>
            {captions && <figcaption>{r.label}</figcaption>}
          </figure>
        ))}
      </div>
      {!still && <Bar total={total} input={bar} onSeek={v => { setPlaying(false); u.current = Math.min(v, total - FRAME); }}>{under}</Bar>}
      <div className="transport">
        {!still && <>
          <button className="play main" onClick={() => setPlaying(p => !p)} title={say('Space')}>{say(playing ? 'Pause' : 'Play')}</button>
          <span className="num" ref={count} />
          <button className="quiet" onClick={() => step(-1)} title="←" aria-label={say('One frame back')}>‹</button>
          <button className="quiet" onClick={() => step(1)} title="→" aria-label={say('One frame on')}>›</button>
          <button className="quiet" aria-pressed={loop} onClick={() => setLoop(l => !l)}>{say('Loop')}</button>
          <button className="quiet" aria-pressed={sound} onClick={() => setSound(s => !s)}>{say('Sound')}</button>
        </>}
        <span className="space" />
        {tools}
      </div>
      {voices && !still && <><VoiceTrack playing={playing && !onTake} on={hear} voices={lines.voices} /><VoiceBar on={hear} set={setHear} v={lines} /></>}
    </>
  );
}

/** The progress bar. What it stands for lies under it (`children`); `--at` on it says how far the playhead is, from 0 to 1. */
export function Bar({ total, input, value, onSeek, children }: { total: number; input?: React.RefObject<HTMLInputElement | null>; value?: number; onSeek: (u: number) => void; children?: ReactNode }) {
  const { say } = useSession();
  return (
    <div className={`tl ${children ? '' : 'plain'}`} style={value === undefined ? undefined : { '--at': value / total } as React.CSSProperties}>
      {children}<i className="needle" />
      <input ref={input} type="range" min={0} max={total} step="any" {...(value === undefined ? { defaultValue: 0 } : { value })} aria-label={say('Time')} onChange={e => onSeek(Number(e.target.value))} />
    </div>
  );
}
