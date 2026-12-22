// One picture of a shot: a frame of a take, or its previs. Used on every card.
import { useEffect, useState } from 'react';
import type { Shot, Take } from '../../core/types.ts';
import { cutOf } from '../../core/status.ts';
import { has3D, segmentOf } from '../../core/evaluate.ts';
import { mediaUrl } from './api.ts';
import { Stage } from './stage.ts';
import { useSession } from './session.ts';

export function Frame({ shot, take }: { shot: Shot; take: Take | null }) {
  const { id, sceneId } = useSession();
  if (!take?.file || !cutOf(take, shot.id) || !sceneId) return <Previs shot={shot} />;
  return <div className="thumb"><img src={thumbUrl(id, sceneId, take.id, shot.id)} alt="" loading="lazy" /></div>;
}

const isClip = (f: string) => !/\.(jpe?g|png|webp)$/i.test(f);
function Previs({ shot }: { shot: Shot }) {
  const { id, data: { scene } } = useSession(), g = segmentOf(scene, shot.id), file = shot.previs ?? g?.previs, start = shot.previs ? shot.t0 : scene.shots.find(s => s.id === g?.shots[0])?.t0 ?? 0;
  if (file) return <div className="thumb previs">{isClip(file) ? <video src={`${mediaUrl(id, file)}#t=${((shot.t0 + shot.t1) / 2 - start).toFixed(2)}`} preload="metadata" muted playsInline tabIndex={-1} /> : <img src={mediaUrl(id, file)} alt="" loading="lazy" />}</div>;
  return has3D(scene) ? <Drawn shot={shot} /> : <div className="thumb words"><span>{shot.desc}</span></div>;
}

// Pictures of a 3D previs are drawn here, one after another on one hidden stage, and kept until the scene changes.
const drawn = new Map<string, string>();
let queue: Promise<void> = Promise.resolve(), stage: { of: string; stage: Stage } | null = null;
function Drawn({ shot }: { shot: Shot }) {
  const { id, sceneId, data: { scene }, url, aspect } = useSession(), place = `${id}/${sceneId}/${shot.id}`, key = `${place}@${scene.rev}`, [src, setSrc] = useState(drawn.get(key));
  useEffect(() => {
    if (drawn.has(key)) { setSrc(drawn.get(key)); return; }
    let on = true;
    queue = queue.then(async () => {
      if (!on || drawn.has(key)) return;
      const of = `${id}/${sceneId}@${scene.rev}`;
      if (stage?.of !== of) {
        const s = stage?.of.startsWith(`${id}/`) ? stage.stage : new Stage(document.createElement('canvas'), url);
        if (s !== stage?.stage) stage?.stage.dispose();
        s.setSize(aspect >= 1 ? 400 : 2 * Math.round(200 * aspect), aspect >= 1 ? 2 * Math.round(200 / aspect) : 400);
        s.setScene(scene);
        stage = { of, stage: s };
        await s.ready();
      }
      const jpg = await stage.stage.picture((shot.t0 + shot.t1) / 2, shot, false);
      for (const [k, u] of drawn) if (k.startsWith(`${place}@`)) { drawn.delete(k); URL.revokeObjectURL(u); }
      drawn.set(key, URL.createObjectURL(jpg));
    }).catch(e => console.error('Drawing a previs picture failed:', e)).then(() => { if (on && drawn.has(key)) setSrc(drawn.get(key)); });
    return () => { on = false; };
  }, [key]);
  return <div className="thumb previs">{src && <img src={src} alt="" />}</div>;
}

/** The small picture of a shot in a take. */
export const thumbUrl = (id: string, scene: string, take: string, shot: string) => `/api/projects/${encodeURIComponent(id)}/scenes/${encodeURIComponent(scene)}/thumb?take=${encodeURIComponent(take)}&shot=${encodeURIComponent(shot)}`;
