// The two speech services Film Set knows by itself: Google Cloud Text-to-Speech (Chirp 3 HD) and Azure Speech.
// The key stays in an environment variable. How many characters were used is counted here, month by month, so that
// nobody runs past the free amount without a person saying so.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Provider } from './providers.ts';

export type Speech = 'google' | 'azure';
export const isSpeech = (type: string): type is Speech => type === 'google' || type === 'azure';
interface Known { name: string; key: string; region?: string; /** Free characters a month, as read on the price pages in December 2026. */ free: number; locales: string[] }
export const SPEECH: Record<Speech, Known> = {
  google: { name: 'Google speech (Chirp 3 HD)', key: 'GOOGLE_TTS_KEY', free: 1_000_000, locales: ['en-US', 'en-GB', 'cmn-CN'] },
  azure: { name: 'Azure speech', key: 'AZURE_SPEECH_KEY', region: 'AZURE_SPEECH_REGION', free: 500_000, locales: ['en-US', 'en-GB', 'zh-CN'] },
};
const keyOf = (p: Provider) => process.env[p.keyFrom ?? SPEECH[p.type as Speech].key];
const regionOf = (p: Provider) => p.region ?? process.env[SPEECH.azure.region!];
/** What is missing before it can speak, in words. */
export const lacks = (p: Provider): string | null => {
  const k = SPEECH[p.type as Speech], name = p.keyFrom ?? k.key;
  if (!keyOf(p)) return `Set the environment variable ${name} to your key, then start Film Set again.`;
  if (p.type === 'azure' && !p.url && !/^[a-z0-9]+$/.test(regionOf(p) ?? '')) return `Set the environment variable ${k.region} to the region of your Azure resource, like eastus, then start Film Set again.`;
  return null;
};
/** Both appear by themselves once their key is there. */
export const fromEnvironment = (): Provider[] => (Object.keys(SPEECH) as Speech[]).filter(t => process.env[SPEECH[t].key]).map(t => ({ id: t, name: SPEECH[t].name, kind: 'voice', type: t }));

const base = (p: Provider) => p.url?.replace(/\/$/, '') ?? (p.type === 'google' ? 'https://texttospeech.googleapis.com' : `https://${regionOf(p)}.tts.speech.microsoft.com`);
const headers = (p: Provider): Record<string, string> => (p.type === 'google' ? { 'x-goog-api-key': keyOf(p)! } : { 'ocp-apim-subscription-key': keyOf(p)!, 'user-agent': 'agentic-film-set' });
const say = async (p: Provider, r: Response) => {
  const text = (await r.text()).slice(0, 400), hint = r.status === 401 || r.status === 403 || /API key not valid/i.test(text) ? ` Is the key in ${p.keyFrom ?? SPEECH[p.type as Speech].key} right, and is the service switched on for it?` : r.status === 429 ? ' Too many at once, or the free amount of this month is used up.' : '';
  return `${p.name} answered ${r.status}.${hint} ${text}`.trim();
};

// ---------- Voices ----------

const CHIRP = { female: ['Achernar', 'Aoede', 'Autonoe', 'Callirrhoe', 'Despina', 'Erinome', 'Gacrux', 'Kore', 'Laomedeia', 'Leda', 'Pulcherrima', 'Sulafat', 'Vindemiatrix', 'Zephyr'], male: ['Achird', 'Algenib', 'Algieba', 'Alnilam', 'Charon', 'Enceladus', 'Fenrir', 'Iapetus', 'Orus', 'Puck', 'Rasalgethi', 'Sadachbia', 'Sadaltager', 'Schedar', 'Umbriel', 'Zubenelgenubi'] };
export interface VoiceList { voices: string[]; languages: Record<string, string>; about: Record<string, string>; tones?: Record<string, string[]> }
const two = (locale: string) => { const l = locale.slice(0, locale.indexOf('-')).toLowerCase(); return l === 'cmn' || l === 'yue' ? 'zh' : l; };
const listOf = (rows: { voice: string; locale: string; gender: string; tones?: string[] }[]): VoiceList => ({
  voices: rows.map(r => r.voice), languages: Object.fromEntries(rows.map(r => [r.voice, two(r.locale)])), about: Object.fromEntries(rows.map(r => [r.voice, `${r.gender.toLowerCase()}, ${r.locale}`])),
  ...(rows.some(r => r.tones?.length) ? { tones: Object.fromEntries(rows.filter(r => r.tones?.length).map(r => [r.voice, r.tones!])) } : {}),
});
/** Man and woman in turn, so that people without a voice of their own can be told apart. */
const mixed = <T extends { gender: string }>(rows: T[]): T[] => { const f = rows.filter(r => /^f/i.test(r.gender)), m = rows.filter(r => !/^f/i.test(r.gender)), out: T[] = []; for (let i = 0; i < Math.max(f.length, m.length); i++) { if (f[i]) out.push(f[i]); if (m[i]) out.push(m[i]); } return out; };
/** What is offered while the service cannot be asked. */
const known = (p: Provider, locales: string[]): VoiceList => (p.type === 'google'
  ? listOf(locales.flatMap(l => mixed([...CHIRP.female.map(v => ({ voice: `${l}-Chirp3-HD-${v}`, locale: l, gender: 'female' })), ...CHIRP.male.map(v => ({ voice: `${l}-Chirp3-HD-${v}`, locale: l, gender: 'male' }))])))
  : listOf([['en-US', 'JennyNeural', 'female'], ['en-US', 'GuyNeural', 'male'], ['en-GB', 'SoniaNeural', 'female'], ['en-GB', 'RyanNeural', 'male'], ['zh-CN', 'XiaoxiaoNeural', 'female'], ['zh-CN', 'YunxiNeural', 'male']].filter(([l]) => locales.includes(l)).map(([locale, v, gender]) => ({ voice: `${locale}-${v}`, locale, gender }))));

const lists = new Map<string, Promise<VoiceList>>();
export function voicesOf(p: Provider): Promise<VoiceList> {
  const locales = p.locales ?? SPEECH[p.type as Speech].locales, k = `${p.id}|${base(p)}|${locales}`;
  let list = lists.get(k);
  if (!list) lists.set(k, (list = ask(p, locales).catch(() => { setTimeout(() => lists.delete(k), 60_000).unref(); return known(p, locales); })));
  return list;
}
async function ask(p: Provider, locales: string[]): Promise<VoiceList> {
  const r = await fetch(`${base(p)}${p.type === 'google' ? '/v1/voices' : '/cognitiveservices/voices/list'}`, { headers: headers(p), signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error(await say(p, r));
  if (p.type === 'google') {
    const { voices } = await r.json() as { voices: { name: string; languageCodes: string[]; ssmlGender: string }[] };
    return listOf(locales.flatMap(l => mixed(voices.filter(v => v.languageCodes.includes(l) && /-Chirp3-HD-/.test(v.name)).map(v => ({ voice: v.name, locale: l, gender: v.ssmlGender })))));
  }
  const all = await r.json() as { ShortName: string; Locale: string; Gender: string; StyleList?: string[]; Status?: string }[];
  // Voices with a colon in the name are the HD ones, which are priced apart.
  return listOf(locales.flatMap(l => mixed(all.filter(v => v.Locale === l && !v.ShortName.includes(':') && v.Status !== 'Deprecated').map(v => ({ voice: v.ShortName, locale: l, gender: v.Gender, tones: v.StyleList })))));
}

// ---------- Speaking ----------

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** What stands between the <voice> tags, which is what Azure counts. */
function inside(text: string, rate: number, tone: string | undefined, tones: string[]): string {
  const style = tone && tones.find(t => t.toLowerCase() === tone.toLowerCase()), paced = rate === 1 ? xml(text) : `<prosody rate="${Math.round((rate - 1) * 100)}%">${xml(text)}</prosody>`;
  return style ? `<mstts:express-as style="${xml(style)}">${paced}</mstts:express-as>` : paced;
}
export interface Spoken { text: string; voice: string; rate: number; tone?: string }
/** The characters a line is billed as: Azure counts the markup, and a Chinese character as two. */
export function characters(p: Provider, l: Spoken, tones: string[] = []): number {
  if (p.type === 'google') return [...l.text].length;
  return [...inside(l.text, l.rate, l.tone, tones)].reduce((n, c) => n + (/\p{Script=Han}/u.test(c) ? 2 : 1), 0);
}
export async function speak(p: Provider, l: Spoken, timeout: number): Promise<Buffer> {
  const missing = lacks(p); if (missing) throw new Error(`${p.name} is not ready. ${missing}`);
  if (!l.voice) throw new Error(`${p.name} needs a voice`);
  const tones = (await voicesOf(p)).tones?.[l.voice] ?? [], locale = l.voice.split('-').slice(0, 2).join('-'), until = Date.now() + timeout * 1000;
  const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="https://www.w3.org/2001/mstts" xml:lang="${xml(locale)}"><voice name="${xml(l.voice)}">${inside(l.text, l.rate, l.tone, tones)}</voice></speak>`;
  for (let n = 0; ; n++) {
    const r = p.type === 'google'
      ? await fetch(`${base(p)}/v1/text:synthesize`, { method: 'POST', headers: { ...headers(p), 'content-type': 'application/json' }, body: JSON.stringify({ input: { text: l.text }, voice: { languageCode: locale, name: l.voice }, audioConfig: { audioEncoding: 'LINEAR16', sampleRateHertz: 24000, ...(l.rate === 1 ? {} : { speakingRate: Math.max(0.25, Math.min(2, l.rate)) }) } }), signal: AbortSignal.timeout(timeout * 1000) })
      : await fetch(`${base(p)}/cognitiveservices/v1`, { method: 'POST', headers: { ...headers(p), 'content-type': 'application/ssml+xml', 'x-microsoft-outputformat': 'riff-24khz-16bit-mono-pcm' }, body: ssml, signal: AbortSignal.timeout(timeout * 1000) });
    // The free tier of Azure takes 20 lines a minute: wait for a place.
    const wait = Math.max(1, Math.min(30, Number(r.headers.get('retry-after')) || 4 * 2 ** n)) * 1000;
    if (r.status === 429 && n < 4 && Date.now() + wait < until) { await r.body?.cancel(); await new Promise(ok => setTimeout(ok, wait)); continue; }
    if (!r.ok) throw new Error(await say(p, r));
    if (p.type === 'azure') return Buffer.from(await r.arrayBuffer());
    const { audioContent } = await r.json() as { audioContent?: string };
    if (!audioContent) throw new Error(`${p.name} answered without sound`);
    return Buffer.from(audioContent, 'base64');
  }
}

// ---------- What was used ----------

export interface Usage { month: string; used: number; free: number }
type Book = Record<string, Record<string, number>>;
let writing: Promise<unknown> = Promise.resolve();
const month = () => new Date().toISOString().slice(0, 7);
const bookAt = (dir: string) => path.join(dir, 'voice-usage.json');
const book = async (dir: string): Promise<Book> => { try { return JSON.parse(await readFile(bookAt(dir), 'utf8')) as Book; } catch { return {}; } };
/** Only what this Film Set sent. The console of the service has the true number. */
export async function usageOf(p: Provider, dir: string): Promise<Usage> { await writing; return { month: month(), used: (await book(dir))[month()]?.[p.id] ?? 0, free: p.freeCharacters ?? SPEECH[p.type as Speech].free }; }
export function count(p: Provider, dir: string, n: number): Promise<unknown> {
  return (writing = writing.catch(() => {}).then(async () => { const b = await book(dir), m = (b[month()] ??= {}); m[p.id] = (m[p.id] ?? 0) + n; await writeFile(bookAt(dir), JSON.stringify(b, null, 1)); }));
}
