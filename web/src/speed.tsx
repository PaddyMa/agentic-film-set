// The speed of a camera as a curve: how fast the picture moves. Pull a point up or down, or let it feel like another shot.
import { useMemo, useRef, useState, type PointerEvent } from 'react';
import type { Shot } from '../../core/types.ts';
import { likeShot, motionOf, withSpeed, type SpeedPoint } from '../../core/motion.ts';
import { useSession } from './session.ts';

const W = 300, H = 90, AT = [0, 0.25, 0.5, 0.75, 1];
export function CameraSpeed({ shot }: { shot: Shot }) {
  const { data: { scene }, aspect, say, change, tell, can } = useSession(), mine = can('edit', { layer: 'camera' });
  const now = useMemo(() => motionOf(scene, shot, aspect), [scene, shot, aspect]), box = useRef<SVGSVGElement>(null), [pull, setPull] = useState<{ i: number; speed: number } | null>(null);
  const others = scene.shots.filter(s => s.id !== shot.id && s.kind === 'video'), [hold, setHold] = useState<'start' | 'end'>('start');
  if (!now || now.peak < 0.1) return null;
  const points: SpeedPoint[] = likeShot(now).map((p, i) => ({ ...p, at: AT[i], speed: pull?.i === i ? pull.speed : p.speed })), top = Math.max(10, now.peak * 1.35, pull ? pull.speed * 1.1 : 0), y = (v: number) => H - (Math.min(v, top) / top) * H;
  const put = (speeds: SpeedPoint[], extend = false) => {
    try {
      const r = withSpeed(scene, shot, aspect, speeds, { hold, extend });
      if (r.runsOut !== undefined) tell(say('At this speed the camera is at the end of its way after {s} s and stands still then.', { s: r.runsOut }), true);
      void change({ op: 'shot.camera', shot: shot.id, camera: r.camera });
    } catch (e) { tell((e as Error).message, true); }
  };
  const speedAt = (e: PointerEvent) => { const r = box.current!.getBoundingClientRect(); return Math.max(0, Math.round((1 - (e.clientY - r.top) / r.height) * top * 10) / 10); };
  const { pace: _p, ...plain } = shot.camera;
  return (
    <div className="speed">
      <p><span>{say('Speed of the picture')}</span> <b className="num">{now.average}</b> <small className="muted">{say('% of the width per second')} · {now.metres} m/s{now.degrees >= 0.5 && ` · ${now.degrees}°/s`}</small></p>
      <svg ref={box} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={say('Speed of the picture')} onPointerMove={e => pull && setPull({ i: pull.i, speed: speedAt(e) })} onPointerUp={() => { if (!pull) return; const speeds = points; setPull(null); put(speeds); }}>
        <polyline points={now.moments.map(m => `${m.at * W},${y(m.picture)}`).join(' ')} />
        {pull && <polyline className="next" points={points.map(p => `${p.at * W},${y(p.speed)}`).join(' ')} />}
      </svg>
      {mine && <div className="grips">{points.map((p, i) => <button key={p.at} style={{ left: `${p.at * 100}%`, top: `${(y(p.speed) / H) * 100}%` }} title={`${p.speed}`} aria-label={say('Speed at {n} %', { n: p.at * 100 })}
        onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); setPull({ i, speed: p.speed }); }} onPointerMove={e => pull?.i === i && setPull({ i, speed: speedAt(e) })} onPointerUp={e => { if (pull?.i !== i) return; e.stopPropagation(); const speeds = points; setPull(null); if (Math.abs(speeds[i].speed - likeShot(now)[i].speed) > 0.05) put(speeds); }}
        onKeyDown={e => { const d = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0; if (d) { e.preventDefault(); put(points.map((q, j) => (j === i ? { ...q, speed: Math.max(0, q.speed + d * Math.max(0.5, top / 40)) } : q))); } }} />)}</div>}
      {mine && <div className="row">
        <button onClick={() => put(likeShot(now, 0.85))}>{say('Slower')}</button><button onClick={() => put(likeShot(now, 1.15), true)}>{say('Faster')}</button>
        {others.length > 0 && <select value="" aria-label={say('Like another shot')} onChange={e => { const m = motionOf(scene, scene.shots.find(s => s.id === e.target.value)!, aspect); if (m) put(likeShot(m), true); }}><option value="">{say('Like another shot')}…</option>{others.map(s => <option key={s.id}>{s.id}</option>)}</select>}
        <select value={hold} aria-label={say('What stays')} onChange={e => setHold(e.target.value as 'start' | 'end')}><option value="start">{say('Keep where it starts')}</option><option value="end">{say('Keep where it arrives')}</option></select>
        {shot.camera.pace && <button className="quiet" onClick={() => change({ op: 'shot.camera', shot: shot.id, camera: plain })}>{say('Without the curve')}</button>}
      </div>}
    </div>
  );
}
