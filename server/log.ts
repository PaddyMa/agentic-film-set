// One line per event that matters for "why did the server stop": started, crashed, stopped from outside.
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const LOG_FILE = process.env.FILMSET_LOG ?? path.resolve(import.meta.dirname, '..', 'logs', 'server.log');

export function logLine(text: string): void {
  try {
    mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    appendFileSync(LOG_FILE, `${new Date().toISOString()} ${text}\n`);
  } catch { /* a log that cannot be written must not stop the server */ }
}

/** A server that is killed, or whose window is closed, cannot write why. The next start says at least that it happened. */
export function noteSilentEnd(): void {
  try {
    const last = readFileSync(LOG_FILE, 'utf8').trimEnd().split('\n').at(-1)!, m = /^(\S+) started on port \d+, process (\d+)/.exec(last);
    if (!m) return;
    try { process.kill(Number(m[2]), 0); } catch { logLine(`the run started at ${m[1]} ended without a word: its window or the program that started it was closed, it was killed, or the computer went down`); }
  } catch { /* no log yet */ }
}
