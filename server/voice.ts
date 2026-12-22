// Preview dialogue: every line spoken by its character's voice, so the previs can be heard and its rhythm judged.
// It is made for the previs only: kept in media/voice/, labelled as preview, never a reference for a video model.
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { rename, rm, stat } from 'node:fs/promises';
import type { Actor, ProjectData } from '../core/types.ts';
import { lineKey, placeLines, type PlacedLine } from '../core/lines.ts';
import { can } from '../core/permissions.ts';
import { Refused } from '../core/actions.ts';
import * as ff from './ffmpeg.ts';
import * as store from './store.ts';
import { make, pitched, provider, providers, type Provider } from './providers.ts';
import { safeJoin } from './paths.ts';

export interface VoiceClip extends PlacedLine { file: string | null; voice: string | null }

const exists = (p: string) => stat(p).then(() => true, () => false);
const media = (id: string, f: string) => safeJoin(path.join(store.projectDir(id), 'media'), ...f.split('/'));
const lengths = new Map<string, number>();

/** Roughly the language of a text, by its script. */
const languageOf = (text: string) => (/[\u3040-\u30ff]/.test(text) ? 'ja' : /[\uac00-\ud7af]/.test(text) ? 'ko' : /[\u3400-\u9fff]/.test(text) ? 'zh' : 'en');

/** The voice each person speaks with. People without one get the provider's voices in turn, so they still differ. */
function voiceOf(data: ProjectData, who: string, first: Provider, all: Provider[], order: string[], lang: string): { p: Provider; voice: string; rate: number } {
  const own = data.library.find(a => a.id === who)?.voice, p = own?.provider ? all.find(x => x.id === own.provider) : first;
  if (own && p) return { p, voice: own.voice, rate: own.rate ?? 1 };
  const spoken = first.voices?.filter(v => first.languages?.[v] === lang) ?? [], list = spoken.length ? spoken : first.voices?.length ? first.voices : [''];
  return { p: first, voice: list[order.indexOf(who) % list.length], rate: 1 };
}

async function record(v: ReturnType<typeof voiceOf>, text: string, to: string) {
  const raw = `${to}.${randomUUID().slice(0, 8)}.raw.wav`;
  try {
    await make(v.p, { kind: 'voice', text, voice: v.voice, rate: v.rate, out: raw });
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
  const wanted: { key: string; text: string; v: ReturnType<typeof voiceOf>; file: string; full: string }[] = [];
  if (p) for (const s of data.scene.shots) for (const [i, l] of (s.lines ?? []).entries()) {
    const v = voiceOf(data, l.who, p, speakers, order, languageOf(all.find(x => x.who === l.who)!.text));
    const file = `voice/${v.p.id}-${createHash('sha1').update(JSON.stringify([v.p.id, v.voice, v.rate, l.text])).digest('hex').slice(0, 16)}.wav`;
    wanted.push({ key: lineKey(s.id, i), text: l.text, v, file, full: media(id, file) });
  }
  const there = await Promise.all(wanted.map(w => exists(w.full))), missing = [...new Map(wanted.filter((_w, i) => !there[i]).map(w => [w.full, w])).values()], paid = missing.some(w => w.v.p.paid);
  if (opts.make) {
    // Money for voices is not counted against a lent budget, so a person has to press the button.
    if (paid && !(actor?.kind === 'human' && can(data.project, actor, 'spend').ok)) throw new Refused(`${missing.find(w => w.v.p.paid)!.v.p.name} costs money. A person who may spend records these lines in the page.`);
    const queue = [...missing];
    await Promise.all(Array.from({ length: 4 }, async () => { for (let w = queue.shift(); w; w = queue.shift()) await record(w.v, w.text, w.full); }));
  }
  for (const [i, w] of wanted.entries()) if (there[i] || opts.make) {
    if (!lengths.has(w.full)) lengths.set(w.full, await ff.soundLength(w.full));
    durations[w.key] = lengths.get(w.full)!;
    files[w.key] = { file: w.file, voice: w.v.voice };
  }
  const placed = placeLines(data.scene, durations);
  return { clips: placed.lines.map(l => ({ ...l, file: files[lineKey(l.shot, l.i)]?.file ?? null, voice: files[lineKey(l.shot, l.i)]?.voice ?? null })), warnings: placed.warnings, provider: p?.id ?? null, paid, made: opts.make ? missing.length : 0 };
}

/** A previs video with the preview voices under it. `t0` = the scene time the video starts at. */
export async function addVoices(id: string, scene: string, video: string, t0: number, t1: number, to: string): Promise<{ lines: number }> {
  const { clips } = await sceneVoices(id, scene, null), use = clips.filter(c => c.file && c.end > t0 && c.start < t1);
  await ff.withVoices(video, use.map(c => ({ file: media(id, c.file!), at: c.start - t0 })), t1 - t0, to);
  return { lines: use.length };
}
