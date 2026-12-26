// Builds the prompt for a redo from what each department decided. Nobody edits the prompt itself:
// to change it, change the layer it came from.
import type { Character, Copy, Layer, ModelProfile, ProjectData, Setting, Shot } from './types.ts';
import { aspectOf, has3D, segmentOf, shapeOf } from './evaluate.ts';
import { visibleIn } from './visibility.ts';
import { sceneShot, settingsFor } from './fingerprint.ts';
import { inShot } from './world.ts';
import { PILLAR } from './wear.ts';

export interface PromptRef { file: string; use: string; ignore: string }
export interface BuiltPrompt {
  text: string;
  refs: PromptRef[];
  /** Things in these shots nobody has designed yet. The model will invent them. */
  undecided: string[];
}

const s1 = (n: number) => n.toFixed(1);

/** A colour in one word, so that a prompt can say which stand-in is who. */
export function colorWord(hex: string): string {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255), hi = Math.max(r, g, b), lo = Math.min(r, g, b), d = hi - lo;
  if (d < 0.1 || d / hi < 0.18) return hi > 0.85 ? 'white' : hi < 0.2 ? 'black' : 'grey';
  const h = ((hi === r ? (g - b) / d : hi === g ? 2 + (b - r) / d : 4 + (r - g) / d) * 60 + 360) % 360;
  if (h >= 12 && h < 48 && hi < 0.72) return 'brown';
  return h < 12 || h >= 345 ? (hi > 0.8 && d / hi < 0.5 ? 'pink' : 'red') : h < 42 ? 'orange' : h < 70 ? 'yellow' : h < 165 ? 'green' : h < 200 ? 'turquoise' : h < 255 ? 'blue' : h < 295 ? 'purple' : 'pink';
}

const STILL = ['stand', 'sit', 'kneel', 'crouch', 'lie', 'frozen'], limbs = (c: Character) => c.rig === 'mannequin' && !c.attach?.includes(PILLAR);
/** People whose arms, legs or faces a video model can see acting in the previs, and what they do. It copies that, repeated gestures above all. */
export function actedOut(data: ProjectData, shotIds: string[]): Record<string, string[]> {
  if (data.project.kind === 'still') return {};
  const scene = inShot(data.scene, shotIds[0]), out: Record<string, Set<string>> = {};
  for (const id of shotIds) {
    const s = sceneShot(scene, id), seen = visibleIn(scene, s, aspectOf(data));
    for (const c of scene.characters) if (limbs(c) && c.copy !== 'exact' && seen.has(c.id)) (c.actions ?? []).forEach((a, i, all) => { if (a.t0 < s.t1 && (all[i + 1]?.t0 ?? Infinity) > s.t0 && !STILL.includes(a.clip)) (out[c.name] ??= new Set()).add(a.clip); });
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, [...v]]));
}

/** What each department has not said about a shot. A model fills every gap by itself, so an empty one should be meant. */
export function unsaid(data: ProjectData, shotIds: string[]): Record<string, Layer[]> {
  data = { ...data, scene: inShot(data.scene, shotIds[0]) };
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
  const scene = inShot(data.scene, id), seen = visibleIn(scene, sceneShot(scene, id), aspectOf(data));
  return [id, scene.characters.filter(c => seen.has(c.id) && c.rig !== 'object').map(c => c.name)];
}));
export const noAudio = (m: ModelProfile, use: 'timbre' | 'lipsync') => (m.audio?.length ? `${m.name} takes sound as ${m.audio.join(' or ')}, not as ${use}` : `${m.name} takes no sound file`);
/** Which models take this, and what it would cost. */
export const modelsFor = (models: ModelProfile[], seconds: number, prompt: string, references: number, audio?: 'timbre' | 'lipsync') => models.map(m => {
  const problems = [seconds < m.minSeconds && `too short: at least ${m.minSeconds} s`, seconds > m.maxSeconds && `too long: at most ${m.maxSeconds} s`, m.wholeSeconds && Math.abs(seconds - Math.round(seconds)) > 0.005 && `it only takes whole seconds: export again with "seconds": ${Math.max(m.minSeconds, Math.ceil(seconds))}`, m.maxPrompt && prompt.length > m.maxPrompt && `the prompt has ${prompt.length} characters, it takes ${m.maxPrompt}: shorten it, keep who, eyes, light and dialogue`, audio && m.audio && !m.audio.includes(audio) && noAudio(m, audio), m.maxReferences && references > m.maxReferences && `${references} reference files, it takes ${m.maxReferences}`].filter(Boolean) as string[];
  return { model: m.id, name: m.name, ...(problems.length ? { problems } : {}), ...(m.costPerSecond ? { estimatedCost: Math.round(m.costPerSecond * seconds * 100) / 100 } : {}) };
});

export function buildPrompt(data: ProjectData, shotIds: string[], t0: number, t1: number, previsFile?: string, audio?: { use: 'timbre' | 'lipsync'; who: string[] }): BuiltPrompt {
  // One generation stays inside one clip, so all its shots see the same world.
  data = { ...data, scene: inShot(data.scene, shotIds[0]) };
  const { project, scene } = data, shots = shotIds.map(id => sceneShot(scene, id));
  const seen = new Set(shots.flatMap(s => [...visibleIn(scene, s, aspectOf(data))]));
  const active = (layer: Layer) => settingsFor(data, layer, seen);

  const refs: PromptRef[] = [];
  // Things that come in numbers are named once: pillar-1 to pillar-12 are "the pillar".
  const called = (id: string) => { const a = data.library.find(x => x.id === id)?.name ?? scene.characters.find(c => c.id === id)?.name; return a ?? `the ${id.replace(/[-_]?\d+$/, '').replace(/[-_]/g, ' ')}`; };
  const marked = (as: Copy) => (has3D(scene) ? [...new Set([...scene.characters, ...scene.set, ...scene.props].filter(x => x.copy === as && seen.has(x.id)).map(x => called(x.id)))] : []);
  if (previsFile) refs.push({
    file: previsFile,
    use: 'camera, framing, cut points, and where everyone stands, goes and faces',
    ignore: marked('exact').length ? 'how the rest looks: grey shapes, plain clothes and white name labels are placeholders' : 'how anything looks: grey shapes, plain clothes and white name labels are placeholders',
  });
  // Stand-ins that share a colour word are told apart by their names alone.
  const pillars = has3D(scene) ? scene.characters.filter(c => c.rig === 'mannequin' && c.attach?.includes(PILLAR) && seen.has(c.id)) : [], words = pillars.map(c => colorWord(c.colors?.body ?? '#8d8f92'));
  const standIns = [...new Set(pillars.map((c, i) => (words.filter(w => w === words[i]).length === 1 ? `${called(c.id)} (${words[i]})` : called(c.id))))];
  // A picture of a place is all background: the model has to build the room from it, not throw it away.
  const isPlace = (s: Setting) => s.layer === 'art' && s.appliesTo.some(id => id === scene.place || data.library.some(a => a.id === id && a.kind === 'place'));
  // A picture of a person may carry a name label and a height ruler. They say who it is and how tall, so the model has to read them.
  const isPerson = (s: Setting) => s.layer === 'styling' && s.appliesTo.some(id => { const a = data.library.find(x => x.id === id); return a ? a.kind === 'character' && !a.type : scene.characters.some(c => c.id === id && c.rig !== 'object'); });
  const line = (s: Setting) => {
    const cited = s.images.map(file => {
      const view = s.views?.[file];
      refs.push(isPlace(s)
        ? { file, use: `the room of ${s.title}${view ? `, view "${view}"` : ''}: walls, furniture, materials and light`, ignore: 'its framing and any people in it' }
        : { file, use: `how ${s.title} looks${view ? `, "${view}"` : ''}`, ignore: isPerson(s) ? 'pose, framing, background and any other text. The name label and height ruler identify the person and set their height relative to others; do not draw them into the image' : 'pose, framing, background and any text' });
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
  const said = (s: Shot) => { const rest = (s.lines ?? []).filter(l => !s.desc.includes(l.text)); return rest.length ? ` Dialogue: ${rest.map(l => `${name(l.who)}${l.tone ? ` (${l.tone})` : ''}${l.vo ? ' (voice-over, nobody in the picture says it)' : ''}: "${l.text}"`).join(' ')}` : ''; };

  const whole = [...new Set(shotIds.map(id => segmentOf(scene, id)))].flatMap(g => (['blocking', 'camera', 'lighting', 'art', 'styling', 'sound', 'look'] as const).flatMap(l => g?.notes?.[l] ?? []));

  const [w, h] = shapeOf(data);
  const parts: [string, string[]][] = [
    // Wide is what a model does by itself. Upright has to be said.
    ['Format', w < h ? [`Upright picture, ${w}:${h}, filled from edge to edge.`] : []],
    ['Look', active('look').map(s => s.text ?? s.title)],
    ['Characters', decided('styling')],
    ['Place and objects', decided('art')],
    ['From the previs', previsFile ? [...(standIns.length ? [project.kind === 'still'
      ? `- The plain pillars with a head are stand-ins for real people: ${standIns.join(', ')}. Near and far, every one of them is a person with a face, arms, legs and clothes.`
      : `- The plain pillars with a head are stand-ins for real people: ${standIns.join(', ')}. Near and far, every one of them is a person with a face, arms, legs and clothes. The video only shows where they stand, go and face. How they act is written in the shots: everyone moves in their own way, once and with weight, and nobody repeats a movement or moves in step with somebody else.`] : []), ...(marked('exact').length ? [`- Keep the shape, size and proportions exactly as the previs shows them: ${marked('exact').join(', ')}.`] : []), ...(marked('place').length ? [`- Stand-ins. Take only their place, size and movement; never their shape, clothes or colours: ${marked('place').join(', ')}.`] : [])] : []],
    ['Voices and sound', decided('sound')],
    ['In the whole clip', whole],
    project.kind === 'still'
      ? ['Picture', shots.map(s => `- ${s.desc} ${notes(s)}${eyes(s)}`.trim())]
      : [`Shots, ${s1(t1 - t0)} seconds in total`, shots.map(s => `- ${s1(s.t0 - t0)}–${s1(s.t1 - t0)} s${s.continues ? ', no cut before it' : ''}: ${s.desc} ${notes(s)}${eyes(s)}${said(s)}`.trim())],
  ];
  if (t0 < shots[0].t0 - 0.01 || t1 > shots[shots.length - 1].t1 + 0.01)
    parts.push(['Timing', ['- The first and last moments are spare length for editing. Let the first and last shots simply run on.']]);
  if (refs.length) parts.push(['References', refs.map((r, i) => `${i + 1}. Use it only for ${r.use}. Ignore ${r.ignore}.`)]);
  if (audio?.who.length) parts.push(['Sound files', audio.use === 'lipsync'
    ? ['- Audio 1 is the finished dialogue of this clip, from its first frame on. The people in the picture speak exactly these words at exactly these moments, and their lips follow it. Keep the pauses.']
    : audio.who.map((w, i) => `- Audio ${i + 1}: only how the voice of ${w} sounds. Do not take its words, its pace or its mood; the words are in the dialogue above, and the acting comes from the scene.`)]);
  if (shots[0].continues && project.kind === 'video') parts.push(['Join', ['- This clip carries straight on from the one before it. The first frame must match its last frame.']]);
  parts.push(['Never', ['- Text, captions, labels or watermarks in the picture.']]);
  return { text: parts.filter(([, l]) => l.length).map(([h, l]) => `${h}\n${l.join('\n')}`).join('\n\n'), refs, undecided };
}
