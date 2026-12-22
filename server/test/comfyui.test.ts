// The ComfyUI bridge against a pretend ComfyUI: words filled in, files uploaded, the result fetched. No model runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { ROOT } from './local.ts';

test('ComfyUI: numbers stay numbers, the previs is uploaded, the saved clip wins over the preview', async () => {
  let sent: any = null, polls = 0;
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer);
    const json = (o: unknown) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); };
    if (req.url === '/upload/image') json({ name: /filename="([^"]+)"/.exec(Buffer.concat(chunks).toString('latin1'))![1], subfolder: '', type: 'input' });
    else if (req.url === '/prompt') { sent = JSON.parse(Buffer.concat(chunks).toString()).prompt; json({ prompt_id: 'p1' }); }
    else if (req.url === '/history/p1') json(polls++ ? { p1: { status: { status_str: 'success' }, outputs: { 8: { gifs: [{ filename: 'small.mp4', subfolder: '', type: 'temp' }] }, 9: { gifs: [{ filename: 'a.mp4', subfolder: 'x', type: 'output' }], text: ['done'] } } } } : {});
    else if (req.url?.startsWith('/view?filename=a.mp4&subfolder=x')) res.end('CLIP');
    else { res.statusCode = 404; res.end(req.url); }
  });
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok));
  const dir = mkdtempSync(path.join(tmpdir(), 'filmset-comfy-')), f = (n: string, body: string) => { const p = path.join(dir, n); writeFileSync(p, body); return p; };
  try {
    const job = f('job.json', JSON.stringify({ kind: 'video', prompt: 'A "quiet" street', seconds: 2.5, previs: f('previs.mp4', 'x'), references: [] }));
    const flow = f('flow.json', JSON.stringify({ 1: { class_type: 'T', inputs: { text: 'Film: {{prompt}}', n: '{{frames@24}}', video: '{{previs}}', clip: ['2', 0] } } })), out = path.join(dir, 'out.mp4');
    await promisify(execFile)(process.execPath, [path.join(ROOT, 'scripts/providers/comfyui.ts'), job, out, flow], { env: { ...process.env, COMFYUI_URL: `http://127.0.0.1:${(server.address() as { port: number }).port}` } });
    assert.deepEqual(sent[1].inputs, { text: 'Film: A "quiet" street', n: 60, video: 'previs.mp4', clip: ['2', 0] });
    assert.equal(readFileSync(out, 'utf8'), 'CLIP');
  } finally { server.close(); }
});
