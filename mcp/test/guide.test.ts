// The examples in docs/AGENTS.md have to work when an agent copies them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Change, ProjectData } from '../../core/types.ts';
import { modelFrom } from '../../core/changes.ts';
import { contentFrom } from '../../core/assets.ts';
import { CLIPS, JOINTS } from '../../core/poses.ts';
import { COLORS, WEAR } from '../../core/wear.ts';
import { agent, blank, human, Play } from '../../core/test/helpers.ts';
import { guide, TOPICS } from '../guide.ts';

/** The server puts in what lies in files. Here it comes from the scene. */
const stored = (d: ProjectData, c: Change): Change => (c.op === 'model.version' ? { ...c, content: modelFrom(d, contentFrom(d.scene)), file: 'sets/x.json' } : c.op === 'use' ? { ...c, content: modelFrom(d, contentFrom(d.scene)) } : c);
const examples = async (topic: (typeof TOPICS)[number]): Promise<Change[][]> => [...(await guide(topic)).matchAll(/^```json\n([\s\S]*?)^```/gm)].map(m => JSON.parse(m[1]));

test('every part of the guide is there', async () => { for (const t of TOPICS) assert.ok((await guide(t)).length > 500, t); });

test('the examples build a scene, one block after the other', async () => {
  const p = new Play(blank()), solo = human('solo'), blocks = [(await examples('breakdown'))[1], ...(await examples('scene')), ...(await examples('models')), ...(await examples('poses')), ...(await examples('assets')), ...(await examples('revise'))], used = new Set<string>();
  assert.ok(blocks.length >= 6);
  for (const block of blocks) for (const change of block) { used.add(change.op); p.do(solo, { type: 'change', change: stored(p.data, change) }); }
  assert.deepEqual(p.data.scene.shots.map(s => s.id), ['S1', 'S2', 'S3']);
  for (const op of ['asset', 'setting', 'environment', 'add', 'remove', 'entity', 'pose', 'duration', 'segments', 'segment.set', 'segment.notes', 'shot.add', 'shot.remove', 'shot.set', 'shot.time', 'shot.camera', 'shot.notes', 'picture.version', 'model.version', 'use', 'settle']) assert.ok(used.has(op), `no example for ${op}`);
});

test('the film edits in the guide are whole, and of a kind that edit_film takes', async () => {
  const found = [...(await guide('revise')).matchAll(/`(\{"type":.*?\})`/g)].map(m => JSON.parse(m[1]) as { type: string });
  assert.deepEqual([...new Set(found.map(x => x.type))].sort(), ['film', 'sceneSet']);
});

test('the breakdown in the guide can be proposed, and makes the film', async () => {
  const p = new Play({ ...blank(), project: { ...blank().project, scenes: [] } }), solo = human('solo'), [plan] = await examples('breakdown') as unknown as [object];
  const { plan: id } = p.do(agent('solo'), { type: 'plan', ...plan } as never);
  p.do(solo, { type: 'agree', plan: id as string, build: 'none' });
  assert.deepEqual([p.data.project.scenes.length, p.data.library.length, p.data.instructions.length], [2, 5, 0]);
});

test('the whole scene in one go', async () => {
  const p = new Play(blank()), [[change]] = await examples('example');
  p.do(human('director'), { type: 'change', change });
  assert.equal(p.data.scene.characters.length, 3);
});

test('the guide names everything a figure can wear, and every solid', async () => {
  const text = await guide('models');
  for (const name of [...Object.keys(WEAR), ...Object.keys(COLORS), 'box', 'cylinder', 'capsule', 'sphere', 'torus', 'lathe', 'extrude', 'tube', 'blob']) assert.ok(text.includes(`\`${name}\``), name);
});

test('the guide names every clip and every joint', async () => {
  const text = await guide('poses');
  for (const name of [...Object.keys(CLIPS), ...JOINTS]) assert.ok(text.includes(`\`${name}\``), name);
});
