// What a download shows, piece by piece: takes, previs, rough cuts, and the words written on the picture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captionFile, piecesFor, planVideo, timecode, videoName } from '../edit.ts';
import { load } from './helpers.ts';

const data = load('alley'), sum = (ps: { in: number; out: number }[]) => ps.reduce((n, p) => n + p.out - p.in, 0);

test('the previs of a scene is as long as the scene, of one shot as long as the shot', () => {
  assert.ok(Math.abs(sum(piecesFor(data, { source: 'previs' })) - data.scene.duration) < 1e-6);
  const s = data.scene.shots[2];
  assert.ok(Math.abs(sum(piecesFor(data, { source: 'previs', shot: s.id })) - (s.t1 - s.t0)) < 1e-6);
  assert.throws(() => piecesFor(data, { source: 'previs', shot: 'nope' }), /no shot "nope"/);
});

test('frames are counted over the whole film, so odd lengths do not add up to a drift', () => {
  const pieces = Array.from({ length: 300 }, (_, i) => ({ shot: 'S1', file: null, in: i * 1.01, out: (i + 1) * 1.01, t0: 0 }));
  const plan = planVideo([{ data, pieces }], 24);
  assert.equal(plan.frames, Math.round(300 * 1.01 * 24));
  assert.equal(plan.runs.reduce((n, r) => n + r.frames, 0), plan.frames);
  assert.equal(plan.runs.length, 1, 'pieces that go on from each other are drawn in one go');
});

test('time codes, and what is written while a shot is on screen', () => {
  assert.equal(timecode(24 * 61 + 5, 24), '00:01:01:05');
  const plan = planVideo([{ data, pieces: piecesFor(data, { source: 'cut' }) }], 24);
  assert.equal(captionFile(plan, {}, 24, [1280, 720]), null, 'nothing to write, nothing to draw');
  const text = captionFile(plan, { shot: true, version: true, time: true }, 24, [1280, 720])!;
  assert.match(text, new RegExp(`${data.scene.shots[0].id} · Take \\d`));
  assert.equal(text.match(/^Dialogue: .*,Time,/gm)!.length, plan.frames);
});

test('file names say what is inside and have no signs a disk refuses', () => {
  const g = data.scene.segments[0].id, a = videoName('my film', { scene: 's01', segment: g, source: 'previs' }, data);
  assert.match(a, /\.mp4$|previs$/); assert.doesNotMatch(a, /[\\/:*?"<>|\s]/);
  assert.notEqual(a, videoName('my film', { scene: 's01', segment: g, source: 'picked' }, data));
});
