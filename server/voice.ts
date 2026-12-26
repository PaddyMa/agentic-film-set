// Preview dialogue: every line spoken by its character's voice, so the previs can be heard and its rhythm judged.
// It is made for the previs and kept in media/voice/. It only goes to a video model when a person decided so (PreviewAudio).
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { rename, rm, stat } from 'node:fs/promises';
import type { Actor, PreviewAudio, ProjectData } from '../core/types.ts';
import { lineKey, placeLines, type PlacedLine } from '../core/lines.ts';
import { can } from '../core/permissions.ts';
import { Refused } from '../core/actions.ts';
import * as ff from './ffmpeg.ts';
import * as store from './store.ts';
import { make, pitched, provider, providers, wouldUse, type Provider } from './providers.ts';
import { safeJoin } from './paths.ts';

export interface VoiceClip extends PlacedLine { file: string | null; voice: string | null }

const exists = (p: string) => stat(p).then(() => true, () => false);
const media = (id: string, f: string) => safeJoin(path.join(store.projectDir(id), 'media'), ...f.split('/'));
const lengths = new Map<string, number>();

/** Roughly the language of a text, by its script. */
const languageOf = (text: string) => (/[\u3040-\u30ff]/.test(text) ? 'ja' : /[\uac00-\ud7af]/.test(text) ? 'ko' : /[\u3400-\u9fff]/.test(text) ? 'zh' : 'en');

/** The voice each person speaks with. People without one get the provider's voices in turn, so they still differ. */
function voiceOf(data: ProjectData, who: string, first: Provider, all: Provider[], order: string[], lang: string): { p: Provider; voice: string; rate: number } {
  const set = data.library.find(a => a.id === who)?.voice, own = set?.voice ? set : undefined, p = own?.provider ? all.find(x => x.id === own.provider) : first;
  if (own && p) return { p, voice: own.voice, rate: own.rate ?? 1 };
  const spoken = first.voices?.filter(v => first.languages?.[v] === lang) ?? [], list = spoken.length ? spoken : first.voices?.length ? first.voices : [''];
  return { p: first, voice: list[order.indexOf(who) % list.length], rate: 1 };
}

type Speaker = ReturnType<typeof voiceOf>;
/** Where a recording is kept: the same words by the same voice in the same way are one file. */
const fileFor = (v: Speaker, text: string, tone?: string) => `voice/${v.p.id}-${createHash('sha1').update(JSON.stringify([v.p.id, v.voice, v.rate, text, ...(tone ? [tone] : [])])).digest('hex').slice(0, 16)}.wav`;
/** Refuses when these lines cost money and nobody who may spend asked for them. */
async function mayRecord(data: ProjectData, actor: Actor | null, lines: { v: Speaker; text: string; tone?: string }[]): Promise<{ paid: boolean; over: string | null }> {
  const by = new Map<string, typeof lines>();
  for (const l of lines) by.set(l.v.p.id, [...(by.get(l.v.p.id) ?? []), l]);
  let paid = false, over: string | null = null;
  for (const list of by.values()) {
    const p = list[0].v.p, u = await wouldUse(p, list.map(l => ({ text: l.text, voice: l.v.voice, rate: l.v.rate, tone: l.tone })));
    if (p.paid) { paid = true; over ??= `${p.name} costs money.`; }
    else if (u?.over) { paid = true; over ??= `${p.name}: ${u.used} of ${u.free} free characters are used this month, these lines need ${u.need} more. After that the service charges money or stops.`; }
  }
  return { paid, over: paid && !(actor?.kind === 'human' && can(data.project, actor, 'spend').ok) ? over : null };
}

async function record(v: Speaker, text: string, to: string, tone?: string) {
  const raw = `${to}.${randomUUID().slice(0, 8)}.raw.wav`;
  try {
    await make(v.p, { kind: 'voice', text, voice: v.voice, rate: v.rate, ...(tone ? { tone } : {}), out: raw });
    await ff.tidyVoice(raw, `${raw}.wav`, v.p.type === 'windows' ? pitched(v.voice)[1] : 1);
    await rename(`${raw}.wav`, to);
  } finally { await Promise.all([rm(raw, { force: true }), rm(`${raw}.wav`, { force: true })]); }
}

/**
 * Every line of a scene with its moment and, where it exists, its recorded preview voice.
 * With `make`, the missing ones are recorded first. Recordings are kept by text and voice, so only new lines cost time.
 */
export async function sceneVoices(id: string, scene: string, actor: Actor | null, opts: { make?: boolean; provider?: string } = {}): Promise<{ clips: VoiceClip[]; warnings: string[]; provider: string | null; paid: boolean; made: number }> {
  const data = await store.load(id, scene), all = data.scene.shots.flatMap(s => s.lines ?? []);
  if (!all.length) return { clips: [], warnings: [], provider: null, paid: false, made: 0 };
  let p: Provider | null = null;
  try { p = await provider(opts.provider, 'voice'); } catch (e) { if (opts.make) throw e; }
  const speakers = (await providers()).filter(x => x.kind === 'voice');
  const order = [...new Set(all.map(l => l.who))], durations: Record<string, number> = {}, files: Record<string, { file: string; voice: string }> = {};
  const wanted: { key: string; text: string; tone?: string; v: ReturnType<typeof voiceOf>; file: string; full: string }[] = [];
  if (p) for (const s of data.scene.shots) for (const [i, l] of (s.lines ?? []).entries()) {
    const v = voiceOf(data, l.who, p, speakers, order, languageOf(all.find(x => x.who === l.who)!.text));
    const file = fileFor(v, l.text, l.tone);
    wanted.push({ key: lineKey(s.id, i), text: l.text, tone: l.tone, v, file, full: media(id, file) });
  }
  const there = await Promise.all(wanted.map(w => exists(w.full))), missing = [...new Map(wanted.filter((_w, i) => !there[i]).map(w => [w.full, w])).values()], { paid, over } = await mayRecord(data, actor, missing);
  if (opts.make) {
    // Money for voices is not counted against a lent budget, so a person has to press the button.
    if (over) throw new Refused(`${over} A person who may spend records these lines in the page.`);
    const queue = [...missing];
    await Promise.all(Array.from({ length: 4 }, async () => { for (let w = queue.shift(); w; w = queue.shift()) await record(w.v, w.text, w.full, w.tone); }));
  }
  for (const [i, w] of wanted.entries()) if (there[i] || opts.make) {
    if (!lengths.has(w.full)) lengths.set(w.full, await ff.soundLength(w.full));
    durations[w.key] = lengths.get(w.full)!;
    files[w.key] = { file: w.file, voice: w.v.voice };
  }
  const placed = placeLines(data.scene, durations);
  return { clips: placed.lines.map(l => ({ ...l, file: files[lineKey(l.shot, l.i)]?.file ?? null, voice: files[lineKey(l.shot, l.i)]?.voice ?? null })), warnings: placed.warnings, provider: p?.id ?? null, paid, made: opts.make ? missing.length : 0 };
}

/** How long the recorded lines are, by lineKey. */
export const lengthsOf = async (id: string, scene: string): Promise<Record<string, number>> => Object.fromEntries((await sceneVoices(id, scene, null)).clips.filter(c => c.measured).map(c => [lineKey(c.shot, c.i), c.end - c.start]));

/** The recorded lines heard between two moments of a scene, with `at` = seconds after the first one. */
export async function voicesFor(id: string, scene: string, t0: number, t1: number): Promise<{ file: string; at: number }[]> {
  const { clips } = await sceneVoices(id, scene, null);
  return clips.filter(c => c.file && c.end > t0 && c.start < t1).map(c => ({ file: media(id, c.file!), at: c.start - t0 }));
}

/** A previs video with the preview voices under it. `t0` = the scene time the video starts at. */
export async function addVoices(id: string, scene: string, video: string, t0: number, t1: number, to: string): Promise<{ lines: number }> {
  const use = await voicesFor(id, scene, t0, t1);
  await ff.withVoices(video, use, t1 - t0, to);
  return { lines: use.length };
}

// ---------- Hearing a voice, and sound for a video model ----------

const SAMPLE: Record<string, string> = {
  en: 'The light is going, and we still have a long way to walk. Stay close to me, and tell me what you see.',
  zh: '天快黑了，我们还有很长的路要走。跟紧我，把你看见的都告诉我。',
  ja: 'もうすぐ日が暮れる。まだ長い道のりだ。離れないで、見えたものを教えてくれ。',
  ko: '곧 해가 져요. 아직 갈 길이 멀어요. 제 곁에 있으면서 보이는 것을 말해 주세요.',
};
async function spoken(id: string, data: ProjectData, actor: Actor | null, v: Speaker, text: string, tone?: string) {
  const file = fileFor(v, text, tone), full = media(id, file);
  if (!(await exists(full))) {
    const { over } = await mayRecord(data, actor, [{ v, text, tone }]);
    if (over) throw new Refused(`${over} A person who may spend can do this in the page.`);
    await record(v, text, full, tone);
  }
  return { file, path: full };
}
/** A short sample of a voice, to choose by ear. `who` = the voice this person has. */
export async function tryVoice(id: string, actor: Actor, o: { provider?: string; voice?: string; text?: string; rate?: number; tone?: string; who?: string }) {
  const data = await store.load(id, null), first = await provider(o.provider, 'voice'), all = (await providers()).filter(p => p.kind === 'voice');
  const v: Speaker = o.who ? voiceOf(data, o.who, first, all, [o.who], 'en') : { p: first, voice: o.voice ?? first.voices?.[0] ?? '', rate: Math.max(0.5, Math.min(2, o.rate ?? 1)) };
  const text = o.text?.trim().slice(0, 300) || SAMPLE[v.p.languages?.[v.voice] ?? 'en'] || SAMPLE.en;
  return { ...(await spoken(id, data, actor, v, text, o.tone?.trim() || undefined)), provider: v.p.id, voice: v.voice, text };
}

export interface SoundFor { use: Exclude<PreviewAudio, 'none'>; who: string[]; voices: string[]; files: { number: number; who: string; file: string; path: string }[] }
/** The sound that goes to a video model with a piece: a sample of everybody who speaks in it, or its finished dialogue. */
export async function soundFor(id: string, scene: string, shots: string[], t0: number, t1: number, use: Exclude<PreviewAudio, 'none'>, to: string): Promise<SoundFor | null> {
  const data = await store.load(id, scene), lines = data.scene.shots.filter(s => shots.includes(s.id)).flatMap(s => s.lines ?? []), who = [...new Set(lines.map(l => l.who))];
  if (!lines.length) return null;
  const name = (w: string) => data.library.find(a => a.id === w)?.name ?? data.scene.characters.find(c => c.id === w)?.name ?? w, all = (await providers()).filter(p => p.kind === 'voice'), order = [...new Set(data.scene.shots.flatMap(s => s.lines ?? []).map(l => l.who))];
  const first = await provider(undefined, 'voice').catch(() => null), voice = (w: string) => { if (!first) throw new Error('there is no speech provider on this computer, see docs/PROVIDERS.md'); return voiceOf(data, w, first, all, order, languageOf(lines.find(l => l.who === w)!.text)); };
  if (use === 'timbre') {
    const files = await Promise.all(who.map(async (w, i) => {
      const own = data.library.find(a => a.id === w)?.voice?.sample;
      if (own) { if (!(await exists(media(id, own)))) throw new Error(`the voice sample of ${name(w)}, ${own}, is missing`); return { number: i + 1, who: name(w), file: own, path: media(id, own), from: 'own recording' }; }
      const v = voice(w), s = await spoken(id, data, null, v, SAMPLE[languageOf(lines.find(l => l.who === w)!.text)]);
      return { number: i + 1, who: name(w), ...s, from: `${v.p.id}, ${v.voice}` };
    }));
    return { use, who: who.map(name), voices: files.map(f => `${f.who}: ${f.from}`), files: files.map(({ from: _f, ...f }) => f) };
  }
  const { clips } = await sceneVoices(id, scene, null), own = clips.filter(c => shots.includes(c.shot)), missing = own.filter(c => !c.file);
  if (missing.length) throw new Error(`${missing.length} lines of this clip are not recorded yet. Record them with record_voices, let the person hear them, then export again.`);
  await ff.track(own.map(c => ({ file: media(id, c.file!), at: Math.max(0, c.start - t0) })), t1 - t0, to);
  return { use, who: who.map(name), voices: who.map(w => { const v = voice(w); return `${name(w)}: ${v.p.id}, ${v.voice}`; }), files: [{ number: 1, who: who.map(name).join(', '), file: path.relative(store.projectDir(id), to).split(path.sep).join('/'), path: to }] };
}
