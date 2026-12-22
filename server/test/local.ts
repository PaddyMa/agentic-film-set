// Starts the real server on a temporary copy of the demo projects, for tests. Nothing is generated or paid for.
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '../..');

export async function startLocal(port: number, projects: string[]) {
  const dir = mkdtempSync(path.join(tmpdir(), 'filmset-test-')), base = `http://127.0.0.1:${port}`;
  for (const p of projects) for (const d of ['seed', ...['takes', 'refs', 'previs', 'thumbs', 'models'].map(x => `media/${x}`)]) if (existsSync(path.join(ROOT, 'projects', p, d))) cpSync(path.join(ROOT, 'projects', p, d), path.join(dir, p, d), { recursive: true });
  const server = spawn(process.execPath, [path.join(ROOT, 'server/index.ts')], { env: { ...process.env, PORT: String(port), FILMSET_PROJECTS: dir, FILMSET_LOG: path.join(dir, 'server.log') }, stdio: 'ignore' });
  const stop = () => { server.kill(); rmSync(dir, { recursive: true, force: true }); };
  for (let i = 0; i < 150; i++) { if (await fetch(`${base}/api/projects`).then(r => r.ok, () => false)) return { base, dir, stop }; await new Promise(r => setTimeout(r, 100)); }
  stop();
  throw new Error('the server did not start');
}

/** Four colours with cuts where the plan has them, one 3 frames late, and a tone on the sound track. */
export function colourClip(projectDir: string, name: string) {
  const c = (color: string, s: number) => ['-f', 'lavfi', '-i', `color=${color}:s=640x360:r=24:d=${s}`];
  mkdirSync(path.join(projectDir, 'inbox'), { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...c('red', 1.625), ...c('yellow', 0.583), ...c('blue', 0.708), ...c('white', 2.084), '-f', 'lavfi', '-i', 'sine=440:d=5',
    '-filter_complex', '[0][1][2][3]concat=n=4[v]', '-map', '[v]', '-map', '4:a', '-pix_fmt', 'yuv420p', path.join(projectDir, 'inbox', name)]);
}

/** Stands in for the web page: takes every drawing job and sends grey frames. Returns the function that closes it. */
export async function pretendPage(base: string, project: string): Promise<() => void> {
  const abort = new AbortController(), r = await fetch(`${base}/api/projects/${project}/stream`, { signal: abort.signal });
  const jpg = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=gray:s=320x180', '-frames:v', '1', '-f', 'mjpeg', '-pix_fmt', 'yuvj420p', '-']);
  const post = (url: string, body: BodyInit) => fetch(`${base}/api/jobs/${url}`, { method: 'POST', body });
  void (async () => {
    let text = '';
    for await (const chunk of r.body!) {
      text += Buffer.from(chunk).toString();
      const m = /event: render\ndata: (.*)\n\n/.exec(text);
      if (!m) continue;
      text = '';
      const job = JSON.parse(m[1]);
      if (!(await (await post(`${job.id}/claim`, '{}')).json()).mine) continue;
      for (let n = 0; n < job.frames; n++) await post(`${job.id}/frame/${n}`, jpg);
      await post(`${job.id}/done`, '{}');
    }
  })().catch(() => {});
  return () => abort.abort();
}
