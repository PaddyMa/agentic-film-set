// What a player shows and what a saved video contains: pieces cut from takes and previs, one after another.
import type { ProjectData, Scene, Shot, Take } from './types.ts';
import { has3D, segmentOf } from './evaluate.ts';
import { clipsOf, roughCut, takeNumber } from './review.ts';
import { versionIn } from './versions.ts';
import { cutOf, shotStates, type ShotState } from './status.ts';

/** `file: null` = drawn live from the scene, or a card with `card` written on it. `t0` = scene time at the start of the piece. */
export interface Piece { shot: string | null; file: string | null; in: number; out: number; t0: number; card?: string }

export const PREVIS = 'previs';
export const FRAME = 1 / 24;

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
/** The take each shot of the scene is shown from: the one in use, else the newest that can be used. */
export function sceneCut(data: ProjectData, states: Record<string, ShotState> = shotStates(data), clips = clipsOf(data, states)): Record<string, Take | null> {
  const rough = roughCut(data, states);
  return Object.fromEntries(clips.flatMap(c => c.shots.map(x => [x.id, rough[x.id] ?? (c.shown && cutOf(c.shown, x.id) ? c.shown : null)])));
}

// ---------- A video to keep ----------

/** What is written on the picture. `names` = the name labels of the previs. */
export interface Show { time?: boolean; shot?: boolean; version?: boolean; names?: boolean }
/** `previs`, `previs:2` (another version of it, with `segment`), `picked` (each shot from the take in use), `cut` (the same, and the newest take where nobody chose), or the id of a take. */
export interface SaveWhat {
  /** Left out: the whole film. */
  scene?: string | null;
  segment?: string;
  shot?: string;
  source: string;
  /** A second source next to it, for the same clip or shot. */
  beside?: string;
  show?: Show;
  /** The preview dialogue where the picture is previs. */
  voices?: boolean;
}

/** The pieces of one scene for a saved video. */
export function piecesFor(data: ProjectData, what: Pick<SaveWhat, 'segment' | 'shot' | 'source'>): Piece[] {
  const { scene } = data, g = what.segment ? scene.segments.find(x => x.id === what.segment) : undefined;
  if (what.segment && !g) throw new Error(`${scene.id} has no clip "${what.segment}"`);
  const ids = what.shot ? [what.shot] : g?.shots ?? scene.shots.map(s => s.id), shots = scene.shots.filter(s => ids.includes(s.id));
  if (what.shot && !shots.length) throw new Error(`${scene.id} has no shot "${what.shot}"`);
  if (what.source === PREVIS) return shots.map(s => pieceOf(scene, s, PREVIS)!);
  if (what.source === 'picked') return cutTogether(data, shots, roughCut(data));
  if (what.source === 'cut') return cutTogether(data, shots, sceneCut(data));
  const take = data.takes.find(t => t.id === what.source);
  if (!take) throw new Error(`${scene.id} has no take "${what.source}". Use "previs", "picked", "cut" or the id of a take`);
  if (!take.file) throw new Error(`the picture of ${take.id} was not kept`);
  return what.shot ? shots.flatMap(s => pieceOf(scene, s, take) ?? []) : wholeTake(data, take);
}

/** A run of the video from one place. `from` and `frames` count frames of the video. */
export interface Run { scene: string; kind: 'previs' | 'card' | 'file'; file: string | null; take: string | null; in: number; t0: number; from: number; frames: number; card?: string }
/** What is written while a shot is on screen. */
export interface Caption { from: number; frames: number; shot: string; version: string }

/** Joins what belongs together and counts in whole frames, so that a long film does not drift. */
export function planVideo(scenes: { data: ProjectData; pieces: Piece[]; /** What the previs is called in the picture. */ previs?: string }[], fps: number): { runs: Run[]; captions: Caption[]; frames: number } {
  const runs: Run[] = [], captions: Caption[] = [];
  let seconds = 0;
  for (const { data, pieces, previs = 'Previs' } of scenes) {
    const clips = clipsOf(data), several = scenes.length > 1;
    for (const p of pieces) {
      const from = Math.round(seconds * fps); seconds += p.out - p.in;
      const frames = Math.round(seconds * fps) - from, take = p.file ? data.takes.find(t => t.file === p.file) ?? null : null, last = runs.at(-1);
      if (frames <= 0) continue;
      const kind = p.card !== undefined ? 'card' : p.file ? 'file' : 'previs';
      const goesOn = last && last.scene === data.scene.id && last.kind === kind && kind !== 'card' && last.file === p.file && Math.abs(last.in + last.frames / fps - p.in) < 1.5 / fps;
      if (goesOn) last.frames += frames; else runs.push({ scene: data.scene.id, kind, file: p.file, take: take?.id ?? null, in: p.in, t0: p.t0, from, frames, ...(p.card !== undefined ? { card: `${p.shot ?? ''}\n${p.card}` } : {}) });
      const clip = take && clips.find(c => c.takes.some(g => g.take === take));
      captions.push({ from, frames, shot: [several ? data.scene.id : '', p.shot ?? ''].filter(Boolean).join(' '), version: take ? (clip ? `Take ${takeNumber(clip, take.id)}` : take.id) : previs });
    }
  }
  return { runs, captions, frames: Math.round(seconds * fps) };
}

const two = (n: number) => String(n).padStart(2, '0');
/** Hours:minutes:seconds:frames, the way an editor reads it. */
export const timecode = (frame: number, fps: number) => { const f = Math.round(fps), s = Math.floor(frame / f); return `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}:${two(frame % f)}`; };

/** The writing on the picture as a subtitle file (ASS), which ffmpeg draws. null = nothing to write. */
export function captionFile(plan: ReturnType<typeof planVideo>, show: Show, fps: number, [w, h]: [number, number]): string | null {
  const cards = plan.runs.filter(r => r.kind === 'card');
  if (!show.time && !show.shot && !show.version && !cards.length) return null;
  // ASS counts in hundredths. A hair early at the start and the end keeps every line on its own frame.
  const at = (frame: number) => { const c = Math.max(0, Math.round((frame / fps) * 100 - 1)); return `${Math.floor(c / 360000)}:${two(Math.floor(c / 6000) % 60)}:${two(Math.floor(c / 100) % 60)}.${two(c % 100)}`; };
  const clean = (s: string) => s.replace(/[{}]/g, '').replace(/\\/g, '/').replace(/\r?\n/g, '\\N'), size = Math.round(Math.min(w, h) / 24), edge = Math.round(size * 0.8);
  const line = (style: string, from: number, frames: number, text: string) => `Dialogue: 0,${at(from)},${at(from + frames)},${style},,0,0,0,,${clean(text)}`;
  const style = (name: string, n: number, align: number, box = true) => `Style: ${name},Arial,${n},&H00FFFFFF,&H00FFFFFF,&H70000000,&H70000000,0,0,0,0,100,100,0,0,${box ? 3 : 1},${box ? Math.round(n / 5) : 0},0,${align},${edge},${edge},${edge},1`;
  const out = [
    '[Script Info]', 'ScriptType: v4.00+', `PlayResX: ${w}`, `PlayResY: ${h}`, 'WrapStyle: 0', 'ScaledBorderAndShadow: yes', '',
    '[V4+ Styles]', 'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    style('Shot', size, 7), style('Time', size, 9), style('Card', Math.round(size * 1.3), 5, false), '',
    '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];
  for (const r of cards) out.push(line('Card', r.from, r.frames, r.card ?? ''));
  if (show.shot || show.version) for (const c of plan.captions) { const text = [show.shot ? c.shot : '', show.version ? c.version : ''].filter(Boolean).join(' · '); if (text) out.push(line('Shot', c.from, c.frames, text)); }
  if (show.time) for (let f = 0; f < plan.frames; f++) out.push(line('Time', f, 1, timecode(f, fps)));
  return out.join('\n');
}

/** A file name that says what is inside. */
export function videoName(project: string, what: SaveWhat, data: ProjectData | null): string {
  const label = (source: string) => {
    if (versionIn(source)) return `previs-v${versionIn(source)}`;
    if (source === PREVIS || source.startsWith('previs@')) return 'previs';
    if (source === 'picked' || source === 'cut') return 'cut';
    const clip = data && clipsOf(data).find(c => c.takes.some(g => g.take.id === source));
    return clip ? `take${takeNumber(clip, source)}` : source;
  };
  return [project, what.scene ?? 'film', what.shot ?? what.segment, label(what.source), what.beside && `vs_${label(what.beside)}`].filter(Boolean).join('_').replace(/[<>:"/\\|?*\u0000-\u001f\s]+/g, '-');
}
