// Hands docs/AGENTS.md to an agent one part at a time. The file is the only place this is written down.
import { readFile } from 'node:fs/promises';

export const TOPICS = ['start', 'breakdown', 'scene', 'models', 'poses', 'example', 'generate', 'assets', 'revise'] as const;

export async function guide(topic: (typeof TOPICS)[number]): Promise<string> {
  const text = (await readFile(new URL('../docs/AGENTS.md', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
  // Parts begin with <!-- topic: name -->.
  const part = text.split(/^<!-- topic: /m).slice(1).find(p => p.startsWith(`${topic} -->`));
  if (!part) throw new Error(`docs/AGENTS.md has no part "${topic}"`);
  return part.slice(part.indexOf('-->') + 3).trim();
}
