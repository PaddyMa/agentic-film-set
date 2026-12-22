import { test } from 'node:test';
import assert from 'node:assert/strict';
import { human, load, Play } from './helpers.ts';
import { checkTemplate, deliveryPlan, DELIVERY_TEMPLATES, filmPlan, manifestCsv, safeName } from '../deliver.ts';
import { fileUrl, timelineXml, type MediaInfo } from '../xmeml.ts';
import { Refused } from '../actions.ts';

const [whole, perShot] = DELIVERY_TEMPLATES;
const plan = (tpl = whole, d = load()) => deliveryPlan(d, tpl, '20261221', 'previs/alley-previs.mp4');

test('names are safe everywhere', () => {
  assert.deepEqual(['Seedance 2.6', 'a/b\\c:d*e', '..', 'CON', '小巷 1', '  x__ ', ''].map(safeName), ['Seedance-2-6', 'abcde', 'untitled', 'CON_', '小巷-1', 'x', 'untitled']);
});

test('templates: mistakes are named', () => {
  for (const t of DELIVERY_TEMPLATES) assert.deepEqual(checkTemplate(t), []);
  const bad = (p: object) => checkTemplate({ ...whole, ...p }).length;
  assert.ok(bad({ selects: '../{shot}' }) && bad({ selects: '{shto}' }) && bad({ folder: 'a/b' }) && bad({ selects: '' }) && bad({ mode: 'zip' }) && bad({ handles: 9 }) && bad({ mode: 'shots', selects: '{project}_{scene}' }));
  assert.deepEqual(checkTemplate({ ...whole, alternates: null, previs: null, references: null }), []);
});

test('whole files: originals, renamed by the pattern, one timeline without gaps', () => {
  const p = plan(), v1 = p.clips.filter(c => c.track === 1);
  assert.equal(p.folder, 'alley_20261221');
  assert.deepEqual(p.files.filter(f => f.kind === 'select').map(f => [f.from, f.to]), [[load().takes.find(t => t.id === 'live-happywan-1')!.original, '01_Selects/s01/alley_S01_S1-S9_HappyWan_T01.mp4']]);
  assert.deepEqual(v1.map(c => c.shot), ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9']);
  v1.forEach((c, i) => assert.equal(c.at, i ? v1[i - 1].at + v1[i - 1].out - v1[i - 1].in : 0));
  assert.equal(p.frames, 265);
  assert.equal(new Set(p.files.map(f => f.to.toLowerCase())).size, p.files.length);
  assert.deepEqual([...new Set(p.clips.map(c => c.track))], [1, 2, 3], 'selects, the other live take, previs');
  for (const c of p.clips.filter(c => c.track > 1)) { const s = v1.find(x => x.shot === c.shot)!; assert.ok(c.at === s.at && c.out - c.in <= s.out - s.in); }
  assert.equal(p.files.filter(f => f.to.startsWith('02_Alternates/s01/look-anime/')).length, 6);
});

test('per shot: one file each, with handles that stop at the ends of the take', () => {
  const p = plan(perShot), s = p.files.filter(f => f.kind === 'select');
  assert.equal(s.length, 9);
  assert.equal(s[4].to, '01_Selects/s01/alley_S01_S5_HappyWan_T01.mp4');
  assert.deepEqual([s[0].piece!.in, s[8].piece!.out], [0, 11.042]);
  assert.equal(p.clips.find(c => c.track === 1 && c.shot === 'S5')!.in, 12);
  assert.equal(p.frames, 265);
});

test('a mixed edit, missing originals and unlocked shots', () => {
  const d = load();
  d.board.S5 = { ...d.board.S5, take: 'live-seedance-1', signedBy: null };
  const p = deliveryPlan(d, whole, '20261221', null, f => f.endsWith('.mp4'));
  assert.equal(p.files.filter(f => f.kind === 'select').length, 2);
  assert.ok(p.warnings.some(w => w.startsWith('S5 is not signed yet')) && p.warnings.some(w => w.includes('small copy')));
  assert.deepEqual(p.files.find(f => f.take === 'live-seedance-1')!.from, 'takes/live-seedance-1.mp4');
});

const media = (files: string[]): Record<string, MediaInfo> => Object.fromEntries(files.map(f => [f, { frames: 265, width: 1280, height: 720, audio: f.includes('previs') ? null : { channels: 2, rate: 48000 } }]));

test('timeline XML: every id resolves, sound is tied to picture, alternates are off', () => {
  const d = load(), p = plan(), xml = timelineXml(d.project, p, 'D:\\out put\\alley_20261221', media(p.files.map(f => f.to)));
  const all = (re: RegExp) => [...xml.matchAll(re)].map(m => m[1]);
  const ids = all(/<clipitem id="([^"]+)"/g), defined = all(/<file id="([^"]+)">/g), used = all(/<file id="([^"]+)"\/>/g);
  assert.equal(new Set(ids).size, ids.length);
  for (const r of all(/<linkclipref>([^<]+)</g)) assert.ok(ids.includes(r), r);
  for (const r of used) assert.ok(defined.includes(r), r);
  assert.equal(new Set(defined).size, defined.length);
  assert.equal((xml.match(/<enabled>FALSE<\/enabled>/g) ?? []).length, p.clips.filter(c => c.track > 1).length);
  assert.ok(xml.includes('file://localhost/D:/out%20put/alley_20261221/01_Selects/s01/alley_S01_S1-S9_HappyWan_T01.mp4'));
  // Every opened tag is closed, in order.
  const open: string[] = [];
  for (const [, close, name, self] of xml.matchAll(/<(\/?)([a-zA-Z]+)[^>]*?(\/?)>/g)) { if (self) continue; if (close) assert.equal(open.pop(), name); else open.push(name); }
  assert.deepEqual(open, []);
});

test('file addresses', () => {
  assert.equal(fileUrl('D:\\片子\\a b#1.mp4'), 'file://localhost/D:/%E7%89%87%E5%AD%90/a%20b%231.mp4');
  assert.equal(fileUrl('/Users/me/a.mp4'), 'file://localhost/Users/me/a.mp4');
});

test('manifest: one row per use, safe in a spreadsheet', () => {
  const d = load();
  d.takes[0].model = '=cmd|x, "y"';
  const p = deliveryPlan(d, whole, '20261221', null), csv = manifestCsv([d], p);
  assert.ok(csv.startsWith('\ufefffile,'));
  assert.ok(csv.includes(`"'=cmd|x, ""y"""`));
  assert.ok(csv.trim().split('\r\n').length > p.clips.length);
});

test('several scenes: one timeline in story order, every file once', () => {
  const a = load(), other = load(), b = { ...other, scene: { ...other.scene, id: 's02' }, takes: other.takes.map(t => ({ ...t, file: t.file?.replace('s01', 's02') ?? null, original: t.original?.replace('s01', 's02') ?? null })) }, p = filmPlan([a, b], whole, '20261221', () => null), v1 = p.clips.filter(c => c.track === 1);
  assert.deepEqual([...new Set(v1.map(c => c.scene))], ['s01', 's02']);
  v1.forEach((c, i) => assert.equal(c.at, i ? v1[i - 1].at + v1[i - 1].out - v1[i - 1].in : 0));
  assert.equal(p.frames, v1.reduce((n, c) => n + c.out - c.in, 0));
  assert.equal(new Set(p.files.map(f => f.to.toLowerCase())).size, p.files.length);
  for (const c of p.clips) assert.ok(p.files.some(f => f.to === c.file), c.file);
});

test('only the DIT desk sets naming and delivers', () => {
  const p = new Play(), mine = { ...whole, id: 'ann', name: 'Ann', selects: 'SELECTS/{shot}_{take}' };
  assert.throws(() => p.do(human('editor'), { type: 'setTemplate', template: mine }), Refused);
  p.do(human('dit'), { type: 'setTemplate', template: mine });
  p.do(human('dit'), { type: 'useTemplate', template: 'ann' });
  assert.equal(p.data.project.template, 'ann');
  assert.throws(() => p.do(human('dit'), { type: 'setTemplate', template: { ...mine, selects: '../x' } }), /dotted/);
});

test('the timeline takes the take put forward where none is signed, and carries notes as markers', () => {
  const d = load(), first = d.takes[0], other = d.takes[1];
  d.board.S2 = { ...d.board.S2, take: null, signedBy: null, candidate: { take: other.id, by: 'claude', note: '' } };
  const cut = other.cuts.find(c => c.shot === 'S2')!;
  d.comments = [
    { id: 'c1', time: '', by: { kind: 'agent', name: 'claude', role: 'solo' }, shot: 'S2', take: other.id, layer: null, t: cut.in + 0.5, x: null, y: null, text: 'Hands merge with the bin.', resolvedBy: null },
    { id: 'c2', time: '', by: { kind: 'human', name: 'Ann', role: 'solo' }, shot: 'S1', layer: null, t: d.scene.shots[0].t0, x: null, y: null, text: 'Hold longer.', resolvedBy: null },
  ];
  const p = deliveryPlan(d, whole, '20261221', null), s2 = p.clips.find(c => c.track === 1 && c.shot === 'S2')!;
  assert.equal(s2.take, other.id);
  assert.notEqual(first.id, other.id);
  const qc = p.markers.find(m => m.kind === 'qc')!;
  assert.equal(qc.at, s2.at + 12);
  assert.ok(p.markers.some(m => m.kind === 'note' && m.at === 0 && m.name.includes('Ann')));
  const xml = timelineXml(d.project, p, 'D:/out', media(p.files.map(f => f.to)));
  assert.match(xml, /<marker><name>QC · claude<\/name><comment>Hands merge with the bin.<\/comment><in>\d+<\/in><out>-1<\/out><\/marker>/);
});
