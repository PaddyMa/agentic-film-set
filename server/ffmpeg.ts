// Everything that needs ffmpeg: looking at clips, finding cuts, small copies, thumbnails, cutting pieces.
import { spawn } from 'node:child_process';
import path from 'node:path';
import type { Jump } from '../core/cuts.ts';
import type { MediaInfo } from '../core/xmeml.ts';

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const FFPROBE = process.env.FFPROBE_PATH || (FFMPEG === 'ffmpeg' ? 'ffprobe' : path.join(path.dirname(FFMPEG), `ffprobe${path.extname(FFMPEG)}`));

function exec(cmd: string, args: string[], limitMs = 300_000): Promise<string> {
  return new Promise((ok, no) => {
    const p = spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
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

/** Puts sound files at their moments onto one track of `seconds`, and that track under a video. For preview dialogue. */
export async function withVoices(video: string, clips: { file: string; at: number }[], seconds: number, to: string): Promise<void> {
  if (!clips.length) { await ffmpeg('-i', video, '-c', 'copy', to); return; }
  const inputs = clips.flatMap(c => ['-i', c.file]);
  const delays = clips.map((c, i) => `[${i + 1}:a]aresample=48000,adelay=${Math.max(0, Math.round(c.at * 1000))}:all=1[a${i}]`).join(';');
  const mix = `${delays};${clips.map((_c, i) => `[a${i}]`).join('')}amix=inputs=${clips.length}:normalize=0,apad=whole_dur=${seconds.toFixed(3)},atrim=0:${seconds.toFixed(3)}[voice]`;
  await ffmpeg('-i', video, ...inputs, '-filter_complex', mix, '-map', '0:v', '-map', '[voice]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-shortest', to);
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
