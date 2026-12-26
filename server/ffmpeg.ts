// Everything that needs ffmpeg: looking at clips, finding cuts, small copies, thumbnails, cutting pieces.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import type { Jump } from '../core/cuts.ts';
import type { MediaInfo } from '../core/xmeml.ts';

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const FFPROBE = process.env.FFPROBE_PATH || (FFMPEG === 'ffmpeg' ? 'ffprobe' : path.join(path.dirname(FFMPEG), `ffprobe${path.extname(FFMPEG)}`));

function exec(cmd: string, args: string[], limitMs = 300_000, opts: { cwd?: string; signal?: AbortSignal } = {}): Promise<string> {
  return new Promise((ok, no) => {
    const p = spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], ...opts });
    let out = '', err = '';
    const timer = setTimeout(() => p.kill(), limitMs);
    p.stdout.on('data', d => (out += d));
    p.stderr.on('data', d => (err = (err + d).slice(-4000)));
    p.on('error', e => { clearTimeout(timer); no((e as NodeJS.ErrnoException).code === 'ENOENT' ? new Error('ffmpeg was not found. Install it, or set FFMPEG_PATH to the program file.') : e); });
    p.on('close', code => { clearTimeout(timer); code === 0 ? ok(out) : no(new Error(`ffmpeg failed: ${err.trim().split('\n').slice(-3).join(' ')}`)); });
  });
}
const ffmpeg = (...args: string[]) => exec(FFMPEG, ['-hide_banner', '-v', 'error', '-y', ...args]);

export const available = () => exec(FFMPEG, ['-version'], 5000).then(() => true, () => false);

export interface Probe { duration: number | null; width: number; height: number; audio: MediaInfo['audio']; fps: number | null }

const rate = (s: string | undefined) => { const [a, b] = (s ?? '').split('/').map(Number), n = a / (b || 1); return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) / 1000 : null; };

export async function probe(file: string): Promise<Probe> {
  const raw = JSON.parse(await exec(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration,format_name:stream=codec_type,width,height,channels,sample_rate,r_frame_rate', '-of', 'json', file], 30_000));
  const v = raw.streams?.find((s: { codec_type: string }) => s.codec_type === 'video'), a = raw.streams?.find((s: { codec_type: string }) => s.codec_type === 'audio');
  if (!v) throw new Error('there is no picture in this file');
  const seconds = Number(raw.format?.duration), picture = /image2|_pipe/.test(raw.format?.format_name ?? '');
  return { duration: picture || !Number.isFinite(seconds) ? null : Math.round(seconds * 1000) / 1000, width: v.width, height: v.height, fps: rate(v.r_frame_rate), audio: a ? { channels: a.channels, rate: Number(a.sample_rate) } : null };
}

/** Every moment where the picture jumps. */
export async function jumps(file: string): Promise<Jump[]> {
  const out = await exec(FFMPEG, ['-hide_banner', '-v', 'error', '-i', file, '-vf', "scale=480:-2,select='gt(scene,0.035)',metadata=print:file=-", '-an', '-f', 'null', '-']);
  return [...out.matchAll(/pts_time:([\d.]+)[\s\S]*?scene_score=([\d.]+)/g)].map(m => ({ t: Math.round(Number(m[1]) * 1000) / 1000, score: Number(m[2]) }));
}

/** Makes the longer side at most `n`, for wide and for upright pictures. Sizes stay even. */
const fit = (n: number, grow = false) => { const side = (x: string) => (grow ? String(n) : `trunc(min(${n},${x})/2)*2`); return `scale=w='if(gte(iw,ih),${side('iw')},-2)':h='if(gte(iw,ih),-2,${side('ih')})'`; };

/** A small copy for the page. Keeps the "made with AI" label some generators put in the file. */
export const webCopy = (from: string, to: string) =>
  ffmpeg('-i', from, '-vf', fit(1280), '-c:v', 'libx264', '-preset', 'fast', '-crf', '24', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-map_metadata', '0', '-movflags', '+faststart+use_metadata_tags', to);

/** One frame, or a picture made smaller. */
export const still = (from: string, to: string, at: number | null, width: number) =>
  ffmpeg(...(at === null ? [] : ['-ss', String(at)]), '-i', from, '-frames:v', '1', '-vf', `scale='min(${width},iw)':-2`, '-pix_fmt', 'yuvj420p', '-q:v', '3', to);

/** The middle frame of each piece, side by side. */
export async function sheet(from: string, to: string, times: number[]): Promise<void> {
  if (!times.length) return;
  const pick = times.map(t => `lt(prev_pts*TB,${t.toFixed(3)})*gte(pts*TB,${t.toFixed(3)})`).join('+'), cols = Math.min(4, times.length);
  await ffmpeg('-i', from, '-vf', `select='${pick}',scale=480:-2,tile=${cols}x${Math.ceil(times.length / cols)}`, '-frames:v', '1', '-fps_mode', 'passthrough', '-pix_fmt', 'yuvj420p', '-q:v', '4', to);
}

export const framesToVideo = (pattern: string, fps: number, to: string) =>
  ffmpeg('-framerate', String(fps), '-i', pattern, '-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', to);

/** Cuts out a piece on exact frames. Re-encodes, at high quality. */
export const piece = (from: string, to: string, start: number, end: number, fps: number) =>
  ffmpeg('-ss', start.toFixed(4), '-i', from, '-t', (end - start).toFixed(4), '-r', String(fps), '-c:v', 'libx264', '-preset', 'medium', '-crf', '14', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '256k', to);

/** Numbered pictures side by side in one. */
export const tile = (pattern: string, count: number, to: string) => { const cols = count < 4 ? count : count < 10 ? Math.ceil(Math.sqrt(count)) : 4; return ffmpeg('-i', pattern, '-vf', `${fit(count === 1 ? 1280 : count < 5 ? 800 : 560, true)},tile=${cols}x${Math.ceil(count / cols)}`, '-frames:v', '1', '-pix_fmt', 'yuvj420p', '-q:v', '4', to); };

export interface Cell { file: string; label?: string }
const escaped = (s: string) => s.replace(/[{}]/g, '').replace(/\\/g, '/').replace(/\r?\n/g, ' ');
/** Pictures in rows, each with its name in the corner, for somebody to compare. `grid` = lines at every tenth, to read sizes off. `dir` = a folder for the lettering. */
export async function board(rows: Cell[][], to: string, dir: string, opts: { cell: [number, number]; grid?: boolean }): Promise<void> {
  const cols = Math.max(...rows.map(r => r.length)), [w, h] = opts.cell, cells = rows.flatMap(r => [...r, ...Array.from({ length: cols - r.length }, () => null)]), files = cells.flatMap(c => (c ? [c] : []));
  let n = 0;
  const lines = cells.map((c, i) => (c ? `[${n++}:v]scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=0x17181a,setsar=1,format=yuv444p${opts.grid ? `,drawgrid=w=iw/10:h=ih/10:t=1:c=white@0.35` : ''}[c${i}]` : `color=c=0x17181a:s=${w}x${h}:d=1,format=yuv444p,setsar=1[c${i}]`));
  const place = cells.map((_c, i) => `${(i % cols) * w}_${Math.floor(i / cols) * h}`).join('|'), joined = cells.length > 1 ? `${cells.map((_c, i) => `[c${i}]`).join('')}xstack=inputs=${cells.length}:layout=${place}[all]` : '[c0]null[all]', write = cells.some(c => c?.label) && (await canWrite());
  if (write) {
    const size = Math.max(14, Math.round(Math.min(w, h) / 18)), W = w * cols, H = h * rows.length;
    await writeFile(path.join(dir, 'names.ass'), ['[Script Info]', 'ScriptType: v4.00+', `PlayResX: ${W}`, `PlayResY: ${H}`, '', '[V4+ Styles]', 'Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding', `Style: Name,Arial,${size},&H00FFFFFF,&H70000000,&H70000000,3,${Math.round(size / 5)},0,7,0,0,0,1`, '', '[Events]', 'Format: Layer, Start, End, Style, Text',
      ...cells.flatMap((c, i) => (c?.label ? [`Dialogue: 0,0:00:00.00,0:01:00.00,Name,{\\pos(${(i % cols) * w + Math.round(size * 0.6)},${Math.floor(i / cols) * h + Math.round(size * 0.5)})}${escaped(c.label)}`] : []))].join('\n'));
  }
  await exec(FFMPEG, ['-hide_banner', '-v', 'error', '-y', ...files.flatMap(c => ['-i', c.file]), '-filter_complex', `${lines.join(';')};${joined}${write ? ';[all]ass=names.ass[out]' : ''}`, '-map', write ? '[out]' : '[all]', '-frames:v', '1', '-pix_fmt', 'yuvj420p', '-q:v', '3', to], 60_000, { cwd: dir });
}
/** Two pictures from the same camera, cut to the same frame: `a` and `b` alone and one over the other. Both show the same height. */
export async function sameFrame(a: string, b: string, dir: string, height = 720): Promise<{ a: string; b: string; over: string; size: [number, number] }> {
  const [p, q] = await Promise.all([probe(a), probe(b)]), even = (n: number) => Math.round(n / 2) * 2, w = even(height * Math.min(p.width / p.height, q.width / q.height)), out = { a: path.join(dir, 'a.png'), b: path.join(dir, 'b.png'), over: path.join(dir, 'over.png'), size: [w, height] as [number, number] };
  const cut = `scale=-2:${height},scale='max(iw,${w})':${height},crop=${w}:${height},setsar=1,format=rgb24`;
  await ffmpeg('-i', a, '-i', b, '-filter_complex', `[0:v]${cut},split[a][a2];[1:v]${cut},split[b][b2];[a2][b2]blend=all_mode=average[o]`, '-map', '[a]', '-frames:v', '1', out.a, '-map', '[b]', '-frames:v', '1', out.b, '-map', '[o]', '-frames:v', '1', out.over);
  return out;
}

/** Puts sound files at their moments onto one track of `seconds`, and that track under a video. For preview dialogue. */
export async function withVoices(video: string, clips: { file: string; at: number }[], seconds: number, to: string): Promise<void> {
  if (!clips.length) { await ffmpeg('-i', video, '-c', 'copy', to); return; }
  const inputs = clips.flatMap(c => ['-i', c.file]);
  const delays = clips.map((c, i) => `[${i + 1}:a]aresample=48000,adelay=${Math.max(0, Math.round(c.at * 1000))}:all=1[a${i}]`).join(';');
  const mix = `${delays};${clips.map((_c, i) => `[a${i}]`).join('')}amix=inputs=${clips.length}:normalize=0,apad=whole_dur=${seconds.toFixed(3)},atrim=0:${seconds.toFixed(3)}[voice]`;
  await ffmpeg('-i', video, ...inputs, '-filter_complex', mix, '-map', '0:v', '-map', '[voice]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-shortest', to);
}

// ---------- A video to keep ----------

/** Can this ffmpeg write text on a picture? Some builds come without it. */
let writes: Promise<boolean> | null = null;
export const canWrite = () => (writes ??= exec(FFMPEG, ['-hide_banner', '-filters'], 10_000).then(s => /^\s*\S+\s+ass\s/m.test(s), () => false));

/** Longer than any shot needs, for films of two hours. */
const LONG = 2 * 3600_000;
export interface RunInput { from: string | null; in: number; frames: number; fps: number; size: [number, number]; /** A sound file, `own` for the sound of the clip, null for silence. */ sound: string | 'own' | null; /** 0 = as good as it came, because it is encoded once more. */ last: boolean }
/** One run of a longer video, with exactly this many frames, this size and one track of sound. */
export async function run(r: RunInput, to: string, signal?: AbortSignal): Promise<void> {
  const [w, h] = r.size, seconds = (r.frames / r.fps).toFixed(5), picture = !!r.from && /\.(jpe?g|png|webp)$/i.test(r.from);
  const input = !r.from ? ['-f', 'lavfi', '-i', `color=c=0x17181a:s=${w}x${h}:r=${r.fps}`] : picture ? ['-loop', '1', '-i', r.from] : [...(r.in > 0 ? ['-ss', r.in.toFixed(4)] : []), '-i', r.from];
  const sound = r.sound === 'own' ? [] : r.sound ? ['-i', r.sound] : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo'];
  await exec(FFMPEG, ['-hide_banner', '-v', 'error', '-y', ...input, ...sound, '-map', '0:v:0', '-map', r.sound === 'own' ? '0:a:0' : '1:a:0',
    '-vf', `fps=${r.fps},scale=${w}:${h}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1,tpad=stop_mode=clone:stop=-1`, '-af', 'aresample=48000:async=1:first_pts=0,aformat=channel_layouts=stereo,apad',
    '-frames:v', String(r.frames), '-t', seconds, '-c:v', 'libx264', '-preset', r.last ? 'fast' : 'veryfast', '-crf', r.last ? '18' : '12', '-pix_fmt', 'yuv420p', '-video_track_timescale', '24000', '-c:a', 'pcm_s16le', to], LONG, { signal });
}
/** Puts runs one after another. `beside` = a second row of runs shown to the right. `captions` = an ASS file next to them, by name. */
export async function join(dir: string, runs: string[], to: string, opts: { beside?: string[]; captions?: string; ear?: 0 | 1; signal?: AbortSignal } = {}): Promise<void> {
  const list = async (name: string, files: string[]) => { await writeFile(path.join(dir, name), files.map(f => `file '${f}'`).join('\n')); return ['-f', 'concat', '-safe', '0', '-i', name]; };
  const inputs = [...(await list('a.txt', runs)), ...(opts.beside ? await list('b.txt', opts.beside) : [])], write = opts.captions ? `ass=${opts.captions}` : null;
  const picture = opts.beside ? ['-filter_complex', `[0:v][1:v]hstack${write ? `,${write}` : ''}[v]`, '-map', '[v]'] : [...(write ? ['-vf', write] : []), '-map', '0:v'];
  await exec(FFMPEG, ['-hide_banner', '-v', 'error', '-y', ...inputs, ...picture, '-map', `${opts.ear ?? 0}:a`, ...(opts.beside || write ? ['-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p'] : ['-c:v', 'copy']), '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', to], LONG, { cwd: dir, signal: opts.signal });
}
/** Sounds at their moments on one track of `seconds`. */
export async function track(clips: { file: string; at: number }[], seconds: number, to: string): Promise<void> {
  const parts = clips.map((c, i) => `[${i}:a]aresample=48000,${c.at < 0 ? `atrim=start=${(-c.at).toFixed(3)},asetpts=PTS-STARTPTS,` : ''}adelay=${Math.max(0, Math.round(c.at * 1000))}:all=1[a${i}]`).join(';');
  await ffmpeg(...clips.flatMap(c => ['-i', c.file]), '-filter_complex', `${parts};${clips.map((_c, i) => `[a${i}]`).join('')}amix=inputs=${clips.length}:normalize=0,apad=whole_dur=${seconds.toFixed(3)},atrim=0:${seconds.toFixed(3)}[v]`, '-map', '[v]', to);
}

/** A spoken line without the silence around it, so its length is the length of the words. `pitch` 0.85 = deeper, 1.15 = higher, at the same speed. */
export async function tidyVoice(from: string, to: string, pitch = 1): Promise<void> {
  const cut = 'silenceremove=start_periods=1:start_threshold=-45dB', shift = pitch === 1 ? '' : `aresample=48000,asetrate=${Math.round(48000 * pitch)},atempo=${(1 / pitch).toFixed(4)},`;
  await ffmpeg('-i', from, '-af', `${shift}${cut},areverse,${cut},areverse,aresample=48000`, '-ac', '1', to);
}

/** Seconds of a sound file. */
export async function soundLength(file: string): Promise<number> {
  const n = Number((await exec(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], 30_000)).trim());
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${path.basename(file)} has no sound`);
  return Math.round(n * 1000) / 1000;
}
