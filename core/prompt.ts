// Builds the prompt for a redo from what each department decided. Nobody edits the prompt itself:
// to change it, change the layer it came from.
import type { Layer, ModelProfile, ProjectData, Setting, Shot } from './types.ts';
import { aspectOf, has3D, segmentOf, shapeOf } from './evaluate.ts';
import { visibleIn } from './visibility.ts';
import { sceneShot, settingsFor } from './fingerprint.ts';

export interface PromptRef { file: string; use: string; ignore: string }
export interface BuiltPrompt {
  text: string;
  refs: PromptRef[];
  /** Things in these shots nobody has designed yet. The model will invent them. */
  undecided: string[];
}

const s1 = (n: number) => n.toFixed(1);

/** What each department has not said about a shot. A model fills every gap by itself, so an empty one should be meant. */
export function unsaid(data: ProjectData, shotIds: string[]): Record<string, Layer[]> {
  const { scene } = data, three = has3D(scene);
  return Object.fromEntries(shotIds.map(id => {
    const s = sceneShot(scene, id), seen = visibleIn(scene, s, aspectOf(data)), clip = segmentOf(scene, id)?.notes;
    // The previs shows framing and movement. It does not show light on skin, sound or clothes.
    const layers = (['camera', 'blocking', 'lighting', 'art', 'styling', 'sound'] as const).filter(l => !s.notes?.[l] && !clip?.[l] && !(three && (l === 'camera' || l === 'blocking')) && !settingsFor(data, l, seen).some(x => x.text || x.images.length) && !(l === 'sound' && (s.lines?.length || s.kind === 'still')));
    return [id, layers as Layer[]] as const;
  }).filter(([, l]) => l.length));
}
/** The people each shot should show, by name, to compare with a finished clip. */
export const shouldShow = (data: ProjectData, shotIds: string[]): Record<string, string[]> => Object.fromEntries(shotIds.map(id => {
  const seen = visibleIn(data.scene, sceneShot(data.scene, id), aspectOf(data));
  return [id, data.scene.characters.filter(c => seen.has(c.id) && c.rig !== 'object').map(c => c.name)];
}));
/** Which models take this, and what it would cost. */
export const modelsFor = (models: ModelProfile[], seconds: number, prompt: string, references: number) => models.map(m => {
  const problems = [seconds < m.minSeconds && `too short: at least ${m.minSeconds} s`, seconds > m.maxSeconds && `too long: at most ${m.maxSeconds} s`, m.maxPrompt && prompt.length > m.maxPrompt && `the prompt has ${prompt.length} characters, it takes ${m.maxPrompt}: shorten it, keep who, eyes, light and dialogue`, m.maxReferences && references > m.maxReferences && `${references} reference files, it takes ${m.maxReferences}`].filter(Boolean) as string[];
  return { model: m.id, name: m.name, ...(problems.length ? { problems } : {}), ...(m.costPerSecond ? { estimatedCost: Math.round(m.costPerSecond * seconds * 100) / 100 } : {}) };
});

export function buildPrompt(data: ProjectData, shotIds: string[], t0: number, t1: number, previsFile?: string): BuiltPrompt {
  const { project, scene } = data, shots = shotIds.map(id => sceneShot(scene, id));
  const seen = new Set(shots.flatMap(s => [...visibleIn(scene, s, aspectOf(data))]));
  const active = (layer: Layer) => settingsFor(data, layer, seen);

  const refs: PromptRef[] = [];
  if (previsFile) refs.push({
    file: previsFile,
    use: 'camera, framing, cut points, and where everyone stands, faces and moves',
    ignore: 'how anything looks: grey shapes and white name labels are placeholders',
  });
  // A picture of a place is all background: the model has to build the room from it, not throw it away.
  const isPlace = (s: Setting) => s.layer === 'art' && s.appliesTo.some(id => id === scene.place || data.library.some(a => a.id === id && a.kind === 'place'));
  const line = (s: Setting) => {
    const cited = s.images.map(file => {
      const view = s.views?.[file];
      refs.push(isPlace(s)
        ? { file, use: `the room of ${s.title}${view ? `, view "${view}"` : ''}: walls, furniture, materials and light`, ignore: 'its framing and any people in it' }
        : { file, use: `how ${s.title} looks${view ? `, "${view}"` : ''}`, ignore: 'pose, framing, background and any text' });
      return `see reference ${refs.length}${view ? `: ${view}` : ''}`;
    });
    return `- ${s.title}: ${[s.text, cited.length && `(${cited.join(', ')})`].filter(Boolean).join(' ')}`;
  };
  const undecided = [...active('art'), ...active('styling')].filter(s => !s.text && !s.images.length).map(s => s.title);
  const decided = (layer: Layer) => active(layer).filter(s => s.text || s.images.length).map(line);
  const notes = (s: Shot) => (['camera', 'blocking', 'lighting', 'art', 'styling', 'sound', 'look'] as const).map(l => s.notes?.[l]).filter(Boolean).join(' ');
  // Who says what. Names as the film knows them, so they match the voices and the name labels in the previs.
  const name = (who: string) => data.library.find(a => a.id === who)?.name ?? scene.characters.find(c => c.id === who)?.name ?? who;
  const named = (id: string) => (scene.characters.some(c => c.id === id) || data.library.some(a => a.id === id) ? name(id) : `the ${id.replace(/[-_]/g, ' ')}`);
  // Where eyes go is what a video model gets wrong first, so the previs says it in words too.
  const eyes = (s: Shot) => {
    const seen = visibleIn(scene, s, aspectOf(data)), rows = scene.characters.filter(c => seen.has(c.id)).flatMap(c => {
      const list = c.gaze ?? [], from = list.findLastIndex(g => g.t <= s.t0 + 0.05), at = [...new Set(list.filter((g, i) => i >= from && g.t < s.t1 - 0.2).map(g => g.at))].filter(x => x !== null);
      return at.length ? [`${name(c.id)} looks at ${at.map(named).join(', then at ')}.`] : [];
    });
    return rows.length ? ` Eyes: ${rows.join(' ')}` : '';
  };
  // A description that already quotes a line says it once.
  const said = (s: Shot) => { const rest = (s.lines ?? []).filter(l => !s.desc.includes(l.text)); return rest.length ? ` Dialogue: ${rest.map(l => `${name(l.who)}: "${l.text}"`).join(' ')}` : ''; };

  const whole = [...new Set(shotIds.map(id => segmentOf(scene, id)))].flatMap(g => (['blocking', 'camera', 'lighting', 'art', 'styling', 'sound', 'look'] as const).flatMap(l => g?.notes?.[l] ?? []));

  const [w, h] = shapeOf(data);
  const parts: [string, string[]][] = [
    // Wide is what a model does by itself. Upright has to be said.
    ['Format', w < h ? [`Upright picture, ${w}:${h}, filled from edge to edge.`] : []],
    ['Look', active('look').map(s => s.text ?? s.title)],
    ['Characters', decided('styling')],
    ['Place and objects', decided('art')],
    ['Voices and sound', decided('sound')],
    ['In the whole clip', whole],
    project.kind === 'still'
      ? ['Picture', shots.map(s => `- ${s.desc} ${notes(s)}${eyes(s)}`.trim())]
      : [`Shots, ${s1(t1 - t0)} seconds in total`, shots.map(s => `- ${s1(s.t0 - t0)}–${s1(s.t1 - t0)} s${s.continues ? ', no cut before it' : ''}: ${s.desc} ${notes(s)}${eyes(s)}${said(s)}`.trim())],
  ];
  if (t0 < shots[0].t0 - 0.01 || t1 > shots[shots.length - 1].t1 + 0.01)
    parts.push(['Timing', ['- The first and last moments are spare length for editing. Let the first and last shots simply run on.']]);
  if (refs.length) parts.push(['References', refs.map((r, i) => `${i + 1}. Use it only for ${r.use}. Ignore ${r.ignore}.`)]);
  if (shots[0].continues && project.kind === 'video') parts.push(['Join', ['- This clip carries straight on from the one before it. The first frame must match its last frame.']]);
  parts.push(['Never', ['- Text, captions, labels or watermarks in the picture.']]);
  return { text: parts.filter(([, l]) => l.length).map(([h, l]) => `${h}\n${l.join('\n')}`).join('\n\n'), refs, undecided };
}
