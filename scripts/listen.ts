// Prints one line for everything an agent should wake up for: instructions written in the page, and answers to its requests.
//   node scripts/listen.ts [project] [role]
// Without a project it listens to all of them. It first prints what is already waiting. It ends when the server stops.
import type { Event, FilmData } from '../core/types.ts';

const base = (process.env.FILMSET_URL ?? 'http://127.0.0.1:5180').replace(/\/$/, ''), [only, role] = process.argv.slice(2);
const get = async <T>(path: string): Promise<T> => { const r = await fetch(`${base}/api/projects${path}`); if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? `The server answered ${r.status}.`); return r.json() as Promise<T>; };
const line = (s: string) => console.log(s.replace(/\s+/g, ' ').slice(0, 600));

async function listen(id: string) {
  const told = new Set<string>();
  let next = (await get<{ next: number }>(`/${id}`)).next, busy = false, again = false;
  const check = async () => {
    // Many changes can arrive at once. One look afterwards is enough.
    if (busy) { again = true; return; }
    busy = true;
    try {
      const { instructions } = await get<FilmData>(`/${id}`);
      for (const x of instructions) {
        // A reply makes it a new line.
        const key = `${x.id} ${x.replies.length}`;
        if (x.state !== 'waiting' || told.has(key) || (role && x.by.role !== role)) continue;
        told.add(key);
        const where = [id, x.scene, x.shot, x.t !== null && x.shot ? `${x.t.toFixed(1)} s` : ''].filter(Boolean).join(' / ');
        line(`INSTRUCTION ${x.id} from ${x.by.name} on ${where}${x.box ? ' (with an area marked in the picture)' : ''}: ${x.replies.length ? `reply: ${x.replies.at(-1)!.text}` : x.text} | Take it up with get_instructions.`);
      }
      const log = await get<{ next: number; events: Event[] }>(`/${id}/events?from=${next}`);
      next = log.next;
      for (const e of log.events) {
        if (e.kind !== 'human' || !['accept', 'decline', 'spend'].includes(e.type)) continue;
        line(`ANSWER ${e.actor} ${e.type === 'spend' ? 'approved the cost of' : e.type === 'accept' ? 'accepted' : 'declined'} ${[id, e.scene, e.target].filter(Boolean).join(' / ')}${e.note ? `: ${e.note}` : ''} | See get_request.`);
      }
    } finally { busy = false; if (again) { again = false; await check(); } }
  };
  const stream = await fetch(`${base}/api/projects/${id}/stream?as=listener`);
  await check();
  let text = '';
  for await (const chunk of stream.body!) {
    text += Buffer.from(chunk).toString();
    const parts = text.split('\n\n');
    text = parts.pop()!;
    if (parts.some(p => p.startsWith('event: change'))) await check().catch(e => line(`Listener: ${(e as Error).message}`));
  }
}

try {
  const ids = only ? [only] : (await get<{ id: string }[]>('')).map(p => p.id);
  await Promise.race(ids.map(listen));
  line('LISTENER ENDED: the project server stopped. Start it again with "npm run dev", then start the listener again.');
} catch (e) {
  line(`LISTENER ENDED: ${e instanceof TypeError ? `no project server at ${base}, or it stopped. Start it with "npm run dev", then start the listener again.` : (e as Error).message}`);
}
process.exit(0);
