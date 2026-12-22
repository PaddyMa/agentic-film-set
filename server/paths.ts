import path from 'node:path';

/** Joins user-supplied parts onto a root folder and refuses anything that lands outside it. */
export function safeJoin(root: string, ...parts: string[]): string {
  const base = path.resolve(root);
  if (parts.some(p => p.includes('\0') || path.isAbsolute(p) || /^[a-z]:/i.test(p))) throw new Error('path not allowed');
  const full = path.resolve(base, ...parts);
  if (full !== base && !full.startsWith(base + path.sep)) throw new Error('path not allowed');
  return full;
}
