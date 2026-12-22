// Services that make things: speech for preview dialogue, and clips or pictures when a person wants Film Set itself
// to call a generator (a private API, a model on this computer, ComfyUI). Most people generate with their own
// agent's tools instead; this is for everything else. See docs/PROVIDERS.md.
//
// providers.json in the Film Set folder lists them. It stays on this computer (it is in .gitignore): keys are never
// written into it, only the names of environment variables, like "Bearer ${MY_API_KEY}".
import { spawn } from 'node:child_process';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ROOT } from './store.ts';

export type ProviderKind = 'voice' | 'video' | 'image';
export interface Provider {
  id: string;
  name: string;
  kind: ProviderKind;
  /** windows = the speech built into Windows. command = a program on this computer. http = a service that answers a POST. */
  type: 'windows' | 'command' | 'http';
  /** For command: the program and its arguments. {job} is a JSON file with everything, {out} the file to write; for voice also {text}, {voice}, {rate}. */
  command?: string[];
  url?: string;
  headers?: Record<string, string>;
  /** Voices it offers, for the page to choose from. */
  voices?: string[];
  /** The language of a voice, so that nobody reads English with a Japanese voice: {"Ryan": "en"}. */
  languages?: Record<string, string>;
  /** It costs money. Then it only runs for an approved request, like any other generation. */
  paid?: boolean;
  /** Seconds before it is given up. */
  timeout?: number;
  note?: string;
}

/** What a provider is asked to make. Paths are absolute. */
export type Job =
  | { kind: 'voice'; text: string; voice: string; rate: number; out: string }
  | { kind: 'video' | 'image'; model: string; prompt: string; seconds: number; aspect: [number, number]; previs: string | null; references: { number: number; path: string; use: string }[]; out: string };

const FILE = path.resolve(process.env.FILMSET_PROVIDERS ?? path.join(ROOT, 'providers.json'));
const WINDOWS: Provider = { id: 'windows', name: 'Windows speech (on this computer, free)', kind: 'voice', type: 'windows', note: 'Only the voices installed in Windows. Good enough to hear the rhythm.' };

type Voices = Pick<Provider, 'voices' | 'languages'>;
let windowsVoices: Promise<Voices> | null = null;
/** Every provider: the ones in providers.json, and Windows speech on Windows. */
export async function providers(): Promise<Provider[]> {
  let own: Provider[] = [];
  try { own = JSON.parse(await readFile(FILE, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`providers.json is not valid: ${(e as Error).message}`); }
  if (!Array.isArray(own)) throw new Error('providers.json is a list of providers, see docs/PROVIDERS.md');
  for (const p of own) checkProvider(p);
  const builtIn = process.platform === 'win32' && !own.some(p => p.id === 'windows') ? [{ ...WINDOWS, ...(await (windowsVoices ??= listWindowsVoices())) }] : [];
  // Your own come first: whoever set one up wants it used.
  return [...own, ...builtIn];
}

function checkProvider(p: Provider) {
  const where = `providers.json, "${p?.id ?? '?'}"`;
  if (!p || !/^[a-z0-9-]{1,40}$/.test(p.id)) throw new Error(`${where}: an id of small letters, digits and dashes`);
  if (!['voice', 'video', 'image'].includes(p.kind)) throw new Error(`${where}: kind is voice, video or image`);
  if (p.type === 'command' && !(Array.isArray(p.command) && p.command.length && p.command.every(a => typeof a === 'string'))) throw new Error(`${where}: command is a list like ["piper", "--model", "en_GB.onnx", "--output_file", "{out}"]`);
  if (p.type === 'http' && !(typeof p.url === 'string' && /^https?:\/\//.test(p.url))) throw new Error(`${where}: url starts with http:// or https://`);
  if (!['windows', 'command', 'http'].includes(p.type)) throw new Error(`${where}: type is command or http`);
}

export async function provider(id: string | undefined, kind: ProviderKind): Promise<Provider> {
  const all = (await providers()).filter(p => p.kind === kind), p = id ? all.find(x => x.id === id) : all[0];
  if (!p) throw new Error(id ? `There is no ${kind} provider "${id}". Known: ${all.map(x => x.id).join(', ') || 'none'}. Add it to providers.json, see docs/PROVIDERS.md.` : `There is no ${kind} provider. Add one to providers.json, see docs/PROVIDERS.md.`);
  return p;
}

/** ${NAME} in headers and arguments comes from the environment, so keys never sit in a file. */
const env = (s: string) => s.replace(/\$\{(\w+)\}/g, (_m, k: string) => { const v = process.env[k]; if (v === undefined) throw new Error(`The environment variable ${k} is not set.`); return v; });

function run(cmd: string, args: string[], timeout: number, input?: string): Promise<string> {
  return new Promise((ok, no) => {
    const child = spawn(cmd, args, { windowsHide: true }), out: Buffer[] = [], err: Buffer[] = [];
    const timer = setTimeout(() => { child.kill(); no(new Error(`${path.basename(cmd)} took longer than ${timeout} s`)); }, timeout * 1000);
    child.stdout.on('data', d => out.push(d)); child.stderr.on('data', d => err.push(d));
    child.on('error', e => { clearTimeout(timer); no(new Error(`${cmd} could not be started: ${e.message}`)); });
    child.on('close', code => { clearTimeout(timer); code === 0 ? ok(Buffer.concat(out).toString('utf8')) : no(new Error(`${path.basename(cmd)} failed: ${Buffer.concat(err).toString('utf8').trim().slice(-400) || `exit code ${code}`}`)); });
    if (input !== undefined) child.stdin.end(input); else child.stdin.end();
  });
}

const PS = ['-NoProfile', '-NonInteractive', '-Command'];
/** Windows brings one or two voices per language. Each is offered deeper and higher too, so a table of people can be told apart. */
export const PITCH: Record<string, number> = { '': 1, ' (deep)': 0.85, ' (high)': 1.16 };
export const pitched = (voice: string): [name: string, pitch: number] => { const s = Object.keys(PITCH).find(k => k && voice.endsWith(k)) ?? ''; return [s ? voice.slice(0, -s.length) : voice, PITCH[s]]; };
async function listWindowsVoices(): Promise<Voices> {
  try {
    const rows = (await run('powershell.exe', [...PS, 'Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | % { $_.VoiceInfo.Name + "|" + $_.VoiceInfo.Culture.TwoLetterISOLanguageName }'], 20)).split(/\r?\n/).map(s => s.trim().split('|')).filter(r => r.length === 2);
    const all = Object.keys(PITCH).flatMap(k => rows.map(([name, lang]) => [`${name}${k}`, lang]));
    return { voices: all.map(([v]) => v), languages: Object.fromEntries(all) };
  } catch { return { voices: [] }; }
}

/** Makes what the job asks for, at job.out. */
export async function make(p: Provider, job: Job): Promise<void> {
  await mkdir(path.dirname(job.out), { recursive: true });
  const timeout = p.timeout ?? (job.kind === 'voice' ? 60 : 1800);
  if (p.type === 'windows') {
    if (job.kind !== 'voice') throw new Error('Windows speech only makes voices');
    // The text goes in through stdin, as JSON, so nothing in it can be read as a command.
    const script = '$j = [Console]::In.ReadToEnd() | ConvertFrom-Json; Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; if ($j.voice) { $s.SelectVoice($j.voice) }; $s.Rate = [int]$j.rate; $s.SetOutputToWaveFile($j.out); $s.Speak($j.text); $s.Dispose()';
    await run('powershell.exe', [...PS, script], timeout, JSON.stringify({ text: job.text, voice: pitched(job.voice)[0], out: job.out, rate: Math.round(Math.max(-10, Math.min(10, (job.rate - 1) * 10))) }));
  } else if (p.type === 'command') {
    const file = `${job.out}.job.json`;
    await writeFile(file, JSON.stringify(job, null, 1));
    try {
      const fill = (a: string) => env(a).replaceAll('{job}', file).replaceAll('{out}', job.out).replaceAll('{text}', job.kind === 'voice' ? job.text : '').replaceAll('{voice}', job.kind === 'voice' ? job.voice : '').replaceAll('{rate}', job.kind === 'voice' ? String(job.rate) : '');
      const [cmd, ...args] = p.command!.map(fill);
      await run(cmd, args, timeout, job.kind === 'voice' ? job.text : undefined);
    } finally { await rm(file, { force: true }); }
  } else {
    const r = await fetch(env(p.url!), { method: 'POST', headers: { 'content-type': 'application/json', ...Object.fromEntries(Object.entries(p.headers ?? {}).map(([k, v]) => [k, env(v)])) }, body: JSON.stringify({ ...job, out: undefined }), signal: AbortSignal.timeout(timeout * 1000) });
    if (!r.ok) throw new Error(`${p.name} answered ${r.status}: ${(await r.text()).slice(0, 300)}`);
    const type = r.headers.get('content-type') ?? '';
    if (type.includes('json')) {
      const body = await r.json() as { url?: string; path?: string; error?: string };
      if (body.error) throw new Error(`${p.name}: ${body.error}`);
      if (body.url) { const f = await fetch(body.url); if (!f.ok) throw new Error(`${p.name}: the file at its address answered ${f.status}`); await writeFile(job.out, Buffer.from(await f.arrayBuffer())); }
      else if (body.path) await writeFile(job.out, await readFile(body.path));
      else throw new Error(`${p.name} answered without the file: send the file itself, or {"url": ...} or {"path": ...}`);
    } else await writeFile(job.out, Buffer.from(await r.arrayBuffer()));
  }
  const s = await stat(job.out).catch(() => null);
  if (!s?.size) throw new Error(`${p.name} finished but wrote nothing to ${job.out}`);
}
