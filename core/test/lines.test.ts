// Preview dialogue: when lines are said, whether shots are long enough, and that lines belong to the sound layer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estimate, linesFromText, linesToText, placeLines } from '../lines.ts';
import { applyChange, checkLines, layersOf } from '../changes.ts';
import { changedLayers, fingerprint, snapshotsOf } from '../fingerprint.ts';
import { load } from './helpers.ts';

test('lines: about three words a second, Chinese by characters', () => {
  assert.ok(Math.abs(estimate('Take on Animal Control? What next?') - (6 / 3 + 0.3)) < 0.01);
  assert.ok(Math.abs(estimate('你好，今天吃什么') - (7 / 4.5 + 0.3)) < 0.01);
  assert.throws(() => checkLines([{ who: 'a', text: '' }]), /who.*text/);
  assert.throws(() => checkLines([{ who: 'a', text: 'Hi', at: 3 }]), /t \(scene seconds\)/);
});

test('lines: follow each other, warn when they run past the shot or over each other, and belong to sound', () => {
  const data = load('alley'), shot = data.scene.shots[0], length = shot.t1 - shot.t0;
  const set = (lines: unknown) => applyChange(data, { op: 'shot.set', shot: shot.id, set: { lines } as never });
  assert.deepEqual(layersOf(data, { op: 'shot.set', shot: shot.id, set: { lines: [] } }), ['sound']);
  const fits = set([{ who: 'a', text: 'Hi.' }, { who: 'b', text: 'Hello.' }]);
  const placed = placeLines(fits.scene, {});
  assert.equal(placed.lines.length, 2);
  assert.ok(placed.lines[1].start > placed.lines[0].end, 'the second line waits for the first');
  const long = placeLines(set([{ who: 'a', text: 'word '.repeat(Math.ceil(length * 3) + 6) }]).scene).warnings;
  assert.match(long[0], /past the end of the shot/);
  const over = placeLines(set([{ who: 'a', text: 'One two three four five six.' }, { who: 'b', text: 'Stop.', t: shot.t0 + 0.4 }]).scene).warnings;
  assert.ok(over.some(w => /still speaking/.test(w)), over.join(' | '));
  // Measured lengths win over counting words.
  assert.equal(placeLines(fits.scene, { [`${shot.id}#0`]: 0.5 }).lines[0].end, shot.t0 + 0.2 + 0.5);
  // A take made before the lines changed is out of date for sound only. A take made before the sound layer existed is not.
  const before = fingerprint(data, shot), after = fingerprint(fits, fits.scene.shots[0]);
  assert.deepEqual(changedLayers(after, before.hashes, snapshotsOf({ x: before })), ['sound']);
  const { sound: _s, ...old } = before.hashes;
  assert.deepEqual(changedLayers(before, old as typeof before.hashes, {}), []);
});

test('lines: typed like a script, and they move along when time is put in or a shot moves', () => {
  const people = [{ id: 'mei', name: 'Mei' }, { id: 'wan', name: 'Old Wan' }], lines = linesFromText('Mei: Tea?\n\n@12.5 old wan: Yes: black.\nStranger： Hm.', people);
  assert.deepEqual(lines, [{ who: 'mei', text: 'Tea?' }, { who: 'wan', text: 'Yes: black.', t: 12.5 }, { who: 'Stranger', text: 'Hm.' }]);
  assert.deepEqual(linesFromText(linesToText(lines, w => people.find(p => p.id === w)?.name ?? w), people), lines);
  assert.throws(() => linesFromText('Tea?', people), /Row 1 needs a name/);
  const data = load('alley'), [first, second] = data.scene.shots;
  const said = applyChange(data, { op: 'shot.set', shot: second.id, set: { lines: [{ who: 'a', text: 'Hi.', t: second.t0 + 0.1 }] } });
  const moved = applyChange(said, { op: 'shot.time', shot: first.id, t0: first.t0, t1: first.t1 + 1, ripple: true }), after = moved.scene.shots[1];
  assert.ok(Math.abs(after.lines![0].t! - (after.t0 + 0.1)) < 1e-6);
  assert.deepEqual(changedLayers(fingerprint(moved, after), fingerprint(said, said.scene.shots[1]).hashes, {}).filter(l => l === 'sound'), []);
});

test('lines: a voice-over may run on over the cut and under somebody else, and is typed as (V.O.)', () => {
  const data = load('alley'), shot = data.scene.shots[0], words = 'word '.repeat(Math.ceil((shot.t1 - shot.t0) * 3) + 6);
  const warn = (lines: unknown) => placeLines(applyChange(data, { op: 'shot.set', shot: shot.id, set: { lines } as never }).scene).warnings;
  assert.deepEqual(warn([{ who: 'a', text: words, vo: true }]), []);
  assert.deepEqual(warn([{ who: 'a', text: words, vo: true }, { who: 'b', text: 'Stop.', t: shot.t0 + 0.4 }]), []);
  assert.match(warn([{ who: 'b', text: words }, { who: 'a', text: 'Later.', t: shot.t0, vo: true }])[0], /past the end/, 'the spoken line still has to fit');
  const lines = linesFromText('Mei (V.O.): Tea.\n小梅（旁白）：喝茶。\nMei: Tea?', [{ id: 'mei', name: 'Mei' }]);
  assert.deepEqual(lines, [{ who: 'mei', text: 'Tea.', vo: true }, { who: '小梅', text: '喝茶。', vo: true }, { who: 'mei', text: 'Tea?' }]);
  assert.deepEqual(linesFromText(linesToText(lines, w => w), [{ id: 'mei', name: 'Mei' }]), lines);
  // Marking it is a change of sound, and a line that never was one keeps its fingerprint.
  assert.deepEqual(checkLines([{ who: 'a', text: 'Hi', vo: false }]), [{ who: 'a', text: 'Hi' }]);
});
