// One line per event that matters for "why did the server stop": started, crashed, stopped from outside.
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

export const LOG_FILE = process.env.FILMSET_LOG ?? path.resolve(import.meta.dirname, '..', 'logs', 'server.log');

export function logLine(text: string): void {
  try {
    mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    appendFileSync(LOG_FILE, `${new Date().toISOString()} ${text}\n`);
  } catch { /* a log that cannot be written must not stop the server */ }
}
