// Local server: the web page, the project files and the API, on this machine only.
import http from 'node:http';
import path from 'node:path';
import { createServer as createVite } from 'vite';
import { api } from './api.ts';
import { ROOT } from './store.ts';
import { available } from './ffmpeg.ts';
import { logLine, noteSilentEnd } from './log.ts';

const PORT = Number(process.env.PORT ?? 5180);
const HOST = '127.0.0.1';
const OWN = [`${HOST}:${PORT}`, `localhost:${PORT}`];

// Whatever ends the server is written to logs/server.log, so that "the server was gone" has a reason.
process.on('uncaughtException', e => { logLine(`crashed: ${e.stack ?? e}`); process.exit(1); });
process.on('unhandledRejection', e => logLine(`a promise failed and nobody caught it: ${(e as Error)?.stack ?? e}`));
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'] as const) process.on(signal, () => { logLine(`stopped from outside (${signal})`); process.exit(0); });
process.on('exit', code => logLine(`exit with code ${code}`));

const server = http.createServer();
const vite = await createVite({ configFile: path.join(ROOT, 'vite.config.ts'), server: { middlewareMode: true, hmr: { server } } });

server.on('request', (req, res) => {
  // Only this machine's own page may talk to the server, not another site open in the browser.
  const { host = '', origin } = req.headers;
  if (!OWN.includes(host) || (origin && !OWN.includes(origin.replace('http://', '')))) { res.writeHead(403).end('forbidden'); return; }
  const url = new URL(req.url ?? '/', `http://${HOST}`);
  if (url.pathname.startsWith('/api/')) void api(req, res, url);
  else vite.middlewares(req, res);
});
server.on('error', e => {
  logLine(`could not start: ${e.message}`);
  console.error((e as NodeJS.ErrnoException).code === 'EADDRINUSE' ? `Port ${PORT} is in use. Is Film Set running already? Open http://localhost:${PORT}. If something else has it, choose another one, see "Problems" in docs/SETUP.md.` : e.message);
  // 2 = do not start again: another copy has the port.
  process.exit(2);
});
server.listen(PORT, HOST, async () => {
  noteSilentEnd();
  logLine(`started on port ${PORT}, process ${process.pid}`);
  console.log(`Open http://localhost:${PORT}`);
  if (!(await available())) console.log('ffmpeg was not found. Exporting and taking in clips will not work until you install it or set FFMPEG_PATH.');
});
