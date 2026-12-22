// Lets Film Set use ComfyUI on this computer. Film Set starts it as a "command" provider, see docs/PROVIDERS.md:
//   node scripts/providers/comfyui.ts {job} {out} my-workflow.json
// The workflow is one saved in ComfyUI with "Export (API)". Put these words where a value should go:
//   {{prompt}} {{previs}} {{ref1}} {{ref2}} … {{seconds}} {{frames@24}} {{seed}}   and for speech {{text}} {{voice}}
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const [jobFile, out, workflowFile] = process.argv.slice(2), base = process.env.COMFYUI_URL ?? 'http://127.0.0.1:8188';
if (!jobFile || !out || !workflowFile) throw new Error('usage: comfyui.ts <job.json> <out> <workflow.json>');
const job = JSON.parse(await readFile(jobFile, 'utf8')), workflow = JSON.parse(await readFile(workflowFile, 'utf8'));

async function ask(url: string, init?: RequestInit): Promise<Response> {
  const r = await fetch(base + url, init).catch(() => { throw new Error(`ComfyUI does not answer at ${base}. Start it, or set COMFYUI_URL.`); });
  if (!r.ok) throw new Error(`ComfyUI answered ${r.status}: ${(await r.text()).slice(0, 400)}`);
  return r;
}

/** Puts a file into ComfyUI's input folder. Its upload address takes any file, whatever the name says. */
async function upload(file: string): Promise<string> {
  const form = new FormData();
  form.append('image', new Blob([await readFile(file)]), path.basename(file));
  form.append('overwrite', 'true');
  const r = await (await ask('/upload/image', { method: 'POST', body: form })).json() as { name: string; subfolder?: string };
  return r.subfolder ? `${r.subfolder}/${r.name}` : r.name;
}

const uploaded = new Map<string, Promise<string>>(), seed = Math.floor(Math.random() * 2 ** 32);
const sent = (file: string) => { if (!uploaded.has(file)) uploaded.set(file, upload(file)); return uploaded.get(file)!; };
async function value(word: string): Promise<string | number> {
  const frames = /^frames@(\d+)$/.exec(word), ref = /^ref(\d+)$/.exec(word);
  if (frames) return Math.round(job.seconds * Number(frames[1]));
  if (word === 'seed') return seed;
  if (word === 'previs') { if (!job.previs) throw new Error('The workflow asks for {{previs}}, but this scene has none.'); return sent(job.previs); }
  if (ref) { const r = job.references?.find((x: { number: number }) => x.number === Number(ref[1])); if (!r) throw new Error(`The workflow asks for {{${word}}}, but there are ${job.references?.length ?? 0} references.`); return sent(r.path); }
  if (['prompt', 'text', 'voice', 'seconds', 'model'].includes(word) && job[word] !== undefined) return job[word];
  throw new Error(`{{${word}}} means nothing for this job.`);
}
async function fill(x: unknown): Promise<unknown> {
  if (Array.isArray(x)) return Promise.all(x.map(fill));
  if (x && typeof x === 'object') return Object.fromEntries(await Promise.all(Object.entries(x).map(async ([k, v]) => [k, await fill(v)])));
  if (typeof x !== 'string') return x;
  // A field that is nothing but the word keeps its type, so numbers stay numbers.
  const whole = /^\{\{([\w@]+)\}\}$/.exec(x);
  if (whole) return value(whole[1]);
  const words = [...x.matchAll(/\{\{([\w@]+)\}\}/g)], values = await Promise.all(words.map(m => value(m[1])));
  let i = 0;
  return x.replace(/\{\{[\w@]+\}\}/g, () => String(values[i++]));
}

const started = await (await ask('/prompt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: await fill(workflow) }) })).json() as { prompt_id: string };
type File = { filename: string; subfolder: string; type: string };
for (;;) {
  const done = (await (await ask(`/history/${started.prompt_id}`)).json() as Record<string, { status?: { status_str?: string; messages?: unknown }; outputs?: Record<string, Record<string, File[]>> }>)[started.prompt_id];
  if (done?.status?.status_str === 'error') throw new Error(`ComfyUI failed: ${JSON.stringify(done.status.messages).slice(-600)}`);
  if (done?.outputs) {
    // Nodes name their results differently (images, gifs, videos, audio). The kind of file decides, and finished work before previews.
    const wanted = job.kind === 'voice' ? /\.(wav|mp3|flac|ogg|opus|m4a)$/i : job.kind === 'image' ? /\.(png|jpe?g|webp)$/i : /\.(mp4|mov|webm|mkv)$/i;
    const files = Object.values(done.outputs).flatMap(o => Object.values(o).filter(Array.isArray).flat()).filter(f => f?.filename && wanted.test(f.filename)), file = files.find(f => f.type === 'output') ?? files[0];
    if (!file) throw new Error(`The workflow finished without a ${job.kind} file. Does it end in a node that saves one?`);
    await writeFile(out, Buffer.from(await (await ask(`/view?${new URLSearchParams({ filename: file.filename, subfolder: file.subfolder ?? '', type: file.type ?? 'output' })}`)).arrayBuffer()));
    break;
  }
  await new Promise(r => setTimeout(r, 1500));
}
