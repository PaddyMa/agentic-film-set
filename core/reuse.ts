// The same content keeps the same object. What was worked out for a shot stays valid as long as
// the objects it was worked out from are the same ones, so a file or an answer that is read again
// is matched with what was there before: only what really changed is new.

/** `now`, with every part of it that equals `old` replaced by the old object. */
export function reuse<T>(old: unknown, now: T): T {
  if (old === now || typeof now !== 'object' || now === null || typeof old !== 'object' || old === null) return now;
  if (Array.isArray(now)) {
    if (!Array.isArray(old)) return now;
    // Items with an id are matched by it, so one new item in front does not make all the others new.
    const byId = new Map<unknown, unknown>(), idOf = (x: unknown) => (x && typeof x === 'object' ? (x as { id?: unknown }).id : undefined);
    for (const x of old) { const id = idOf(x); if (id !== undefined) byId.set(id, x); }
    let same = old.length === now.length;
    for (let i = 0; i < now.length; i++) {
      const id = idOf(now[i]);
      now[i] = reuse(id !== undefined ? byId.get(id) : old[i], now[i]);
      if (now[i] !== old[i]) same = false;
    }
    return same ? (old as T) : now;
  }
  if (Array.isArray(old)) return now;
  const a = old as Record<string, unknown>, b = now as Record<string, unknown>, keys = Object.keys(b);
  let same = Object.keys(a).length === keys.length;
  for (const k of keys) {
    b[k] = reuse(a[k], b[k]);
    if (b[k] !== a[k] || !(k in a)) same = false;
  }
  return same ? (old as T) : now;
}
