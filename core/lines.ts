// When each line of dialogue is said, and whether the shots are long enough for it.
// The cheapest check of rhythm there is: before anything is generated, hear the previs with its lines.
import type { Line, Scene } from './types.ts';

export interface PlacedLine { shot: string; i: number; who: string; text: string; start: number; end: number; /** The length comes from a recorded preview voice, not from counting words. */ measured: boolean }

/** About three words a second in English, four and a half characters in Chinese or Japanese, plus a breath. */
export function estimate(text: string): number {
  const cjk = (text.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g) ?? []).length, words = text.replace(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g, ' ').split(/\s+/).filter(w => /\w/.test(w)).length;
  return Math.round((words / 3 + cjk / 4.5 + 0.3) * 100) / 100;
}
/** Lines as a person types them, one per row: "Name: words", with "@12.5" in front when a line starts at a set moment. */
export const linesToText = (lines: Line[] | undefined, nameOf: (who: string) => string): string =>
  (lines ?? []).map(l => `${l.t === undefined ? '' : `@${l.t} `}${nameOf(l.who)}: ${l.text}`).join('\n');
/** `people` = who is known, so that a typed name finds its id. Someone unknown keeps the name as typed. */
export function linesFromText(text: string, people: { id: string; name: string }[]): Line[] {
  return text.split(/\r?\n/).filter(row => row.trim()).map((row, i) => {
    const m = /^\s*(?:@(\d+(?:\.\d+)?)\s+)?([^:：]{1,60})[:：]\s*(.+)$/.exec(row);
    if (!m) throw new Error(`Row ${i + 1} needs a name and a colon: Mei: Tea?`);
    const who = m[2].trim(), known = people.find(p => p.id === who) ?? people.find(p => p.name.toLowerCase() === who.toLowerCase());
    return { who: known?.id ?? who, text: m[3].trim(), ...(m[1] === undefined ? {} : { t: Number(m[1]) }) };
  });
}
export const lineKey = (shot: string, i: number) => `${shot}#${i}`;

const LEAD = 0.2, BREATH = 0.25;

/** `durations` = measured lengths by lineKey. Lines without a `t` follow the line before them in the shot. */
export function placeLines(scene: Scene, durations: Record<string, number> = {}): { lines: PlacedLine[]; warnings: string[] } {
  const lines: PlacedLine[] = [], warnings: string[] = [], r = (n: number) => Math.round(n * 10) / 10;
  for (const shot of scene.shots) {
    if (!shot.lines?.length) continue;
    let cursor = shot.t0 + LEAD;
    const own: PlacedLine[] = [];
    shot.lines.forEach((l, i) => {
      const d = durations[lineKey(shot.id, i)], start = l.t ?? cursor, end = start + (d ?? estimate(l.text));
      const prev = own.at(-1);
      if (prev && start < prev.end - 0.05 && prev.who !== l.who) warnings.push(`${shot.id}: "${l.text.slice(0, 30)}" starts while ${prev.who} is still speaking.`);
      own.push({ shot: shot.id, i, who: l.who, text: l.text, start, end, measured: d !== undefined });
      cursor = end + BREATH;
    });
    const last = own.at(-1)!, length = shot.t1 - shot.t0, over = last.end - shot.t1;
    if (over > 0.05) warnings.push(`${shot.id}: the lines run ${r(over)} s past the end of the shot (they need ${r(last.end - shot.t0)} s, the shot is ${r(length)} s). Make the shot longer or cut words.`);
    const quiet = shot.t1 - last.end;
    if (quiet > Math.max(1.5, length * 0.4)) warnings.push(`${shot.id}: ${r(quiet)} s with nothing said after the last line. Is the pause meant, or can the shot be shorter?`);
    lines.push(...own);
  }
  return { lines, warnings };
}
