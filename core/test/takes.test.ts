import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import type { Asset, Project, Scene, Setting, Take } from '../types.ts';
import { checkScene } from '../evaluate.ts';

const root = new URL('../../projects/', import.meta.url);

for (const id of ['alley', 'illustrations']) {
  const dir = new URL(`${id}/`, root), read = <T>(f: string): T => JSON.parse(readFileSync(new URL(`seed/${f}`, dir), 'utf8'));
  const inMedia = (f: string) => existsSync(new URL(`media/${f}`, dir)), project = read<Project>('project.json'), scenes = project.scenes.map(s => read<Scene>(`scenes/${s.id}/scene.json`));

  test(`${id}: every take points at real files and shots, in order`, () => {
    const all = new Set<string>();
    for (const s of scenes) for (const t of read<Take[]>(`scenes/${s.id}/takes.json`)) {
      assert.ok(!all.has(t.id), `${t.id} is used twice`); all.add(t.id);
      for (const f of [t.file, t.thumb]) assert.ok(f === null || inMedia(f), `${t.id}: ${f}`);
      t.cuts.forEach((c, i) => {
        assert.ok(c.shot === null || s.shots.some(x => x.id === c.shot), `${t.id}: ${c.shot}`);
        assert.ok(c.out > c.in && (i === 0 || c.in === t.cuts[i - 1].out), `${t.id}: cut ${i}`);
      });
    }
  });

  test(`${id}: scenes are valid, settings and models point at real things`, () => {
    const ids = new Set(read<Asset[]>('library.json').map(a => a.id));
    for (const s of scenes) {
      assert.deepEqual(checkScene(s), []);
      for (const o of [...s.characters, ...s.set, ...s.props]) ids.add(o.id);
      const files = [...s.characters.map(c => c.model?.file), ...s.set.map(x => (x.shape === 'model' ? x.file : undefined))].filter(f => f !== undefined);
      for (const f of files) assert.ok(inMedia(f), f);
    }
    for (const x of read<Setting[]>('settings.json')) {
      for (const e of x.appliesTo) assert.ok(ids.has(e), `${x.id}: ${e}`);
      for (const f of x.images) assert.ok(inMedia(f), f);
    }
  });
}
