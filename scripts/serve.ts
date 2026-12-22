// npm start: runs the server and starts it again when it falls over. Stop it with Ctrl+C.
// Run it in a terminal window of its own. A server started by an agent's tool is stopped when that tool or session ends.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { logLine, LOG_FILE } from '../server/log.ts';

const entry = path.resolve(import.meta.dirname, '..', 'server', 'index.ts');
let starts: number[] = [], stopping = false;

function start() {
  const child = spawn(process.execPath, [entry], { stdio: 'inherit', env: process.env });
  child.on('exit', (code, signal) => {
    if (stopping) return;
    if ((code === 0 || code === 2) && !signal) { process.exit(code); return; }
    // Three falls in a minute means something is wrong that starting again will not fix.
    const now = Date.now();
    starts = [...starts.filter(t => now - t < 60_000), now];
    if (starts.length >= 3) {
      logLine('watchdog: fell over three times in a minute, gave up');
      console.error(`The server keeps stopping. The reason is in ${LOG_FILE}`);
      process.exit(1);
    }
    logLine(`watchdog: server ended (${signal ?? `code ${code}`}), starting it again`);
    console.error('The server stopped. Starting it again…');
    setTimeout(start, 1000);
  });
  for (const s of ['SIGINT', 'SIGTERM'] as const) process.once(s, () => { stopping = true; child.kill(s); setTimeout(() => process.exit(0), 3000).unref(); });
}
start();
