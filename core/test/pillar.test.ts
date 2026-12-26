// People in the previs of a clip are plain stand-ins. What they do is said in words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Change } from '../types.ts';
import { actedOut, buildPrompt, colorWord } from '../prompt.ts';
import { blank, human, Play } from './helpers.ts';

const camera = { fov: 40, pos: { keys: [{ t: 0, v: [0, 1.6, 6] }] }, look: { keys: [{ t: 0, v: [0, 1, 0] }] } };
function scene(kind: 'video' | 'still' = 'video') {
  const p = new Play(blank(kind)), add = (change: object) => p.do(human('solo'), { type: 'change', change: change as Change });
  const person = (id: string, name: string, x: number, more: object) => add({ op: 'add', kind: 'characters', item: { id, name, path: [{ t: 0, v: [x, 0, 0] }], ...more } });
  return { p, add, person, shot: () => add({ op: 'shot.add', shot: { id: 'S1', t0: 0, t1: 4, desc: 'They argue.', camera } }) };
}

test('a stand-in wears nothing else', () => {
  const { p, add, person } = scene();
  person('mei', 'Mei', 0, { attach: ['pillar'] });
  assert.throws(() => person('bob', 'Bob', 1, { attach: ['pillar', 'coat'] }), /"pillar" is a plain stand-in.*"coat"/);
  assert.throws(() => add({ op: 'entity', id: 'mei', set: { attach: ['crown', 'pillar'] } }), /"pillar".*"crown"/);
  assert.equal(p.data.scene.characters.length, 1);
});

test('the prompt says who the stand-ins are, by colour, and that they are people', () => {
  const { p, person, shot } = scene();
  person('mei', 'Mei', -1, { attach: ['pillar'], colors: { body: '#a8323a' } });
  person('guest', 'Guest', 0, { attach: ['pillar'], colors: { body: '#3f6fb5' } });
  person('cook', 'Cook', 1, { attach: ['pillar'], colors: { body: '#2f5fa5' } });
  shot();
  const text = buildPrompt(p.data, ['S1'], 0, 4, 'previs.mp4').text;
  // Two blue ones: the colour would not tell them apart.
  assert.match(text, /stand-ins for real people: Mei \(red\), Guest, Cook\. .*a face, arms, legs and clothes/);
  assert.doesNotMatch(buildPrompt(p.data, ['S1'], 0, 4).text, /pillar/);
  assert.deepEqual(actedOut(p.data, ['S1']), {});
});

test('gestures a video model would copy are named, unless they are meant or the picture stands still', () => {
  const { p, add, person, shot } = scene();
  person('mei', 'Mei', -1, { actions: [{ t0: 0, clip: 'sit' }, { t0: 2, clip: 'wave' }, { t0: 5, clip: 'bow' }] });
  person('guest', 'Guest', 1, { attach: ['pillar'], actions: [{ t0: 0, clip: 'talk' }] });
  shot();
  assert.deepEqual(actedOut(p.data, ['S1']), { Mei: ['wave'] });
  add({ op: 'entity', id: 'mei', set: { copy: 'exact' } });
  assert.deepEqual(actedOut(p.data, ['S1']), {});
  assert.deepEqual(actedOut({ ...p.data, project: { ...p.data.project, kind: 'still' } }, ['S1']), {});
});

test('a colour in one word', () => {
  assert.deepEqual(['#a8323a', '#3f6fb5', '#d8a92a', '#3c8a4a', '#7a4a2a', '#8d8f92', '#f4f4f2', '#141518', '#7a4aa8', '#e08a2a'].map(colorWord), ['red', 'blue', 'yellow', 'green', 'brown', 'grey', 'white', 'black', 'purple', 'orange']);
});
