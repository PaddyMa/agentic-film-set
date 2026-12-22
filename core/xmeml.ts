// Timeline XML in the Final Cut Pro 7 format ("xmeml"), which Premiere Pro and DaVinci Resolve both import.
import type { Project } from './types.ts';
import type { DeliveryClip, DeliveryPlan } from './deliver.ts';

export interface MediaInfo { frames: number; width: number; height: number; audio: { channels: number; rate: number } | null }

const ESCAPES: Record<string, string> = { '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' };
const esc = (s: string) => s.replace(/[<>&"']/g, c => ESCAPES[c]);
const tag = (name: string, value: string | number) => `<${name}>${typeof value === 'number' ? value : esc(value)}</${name}>`;

/** file://localhost/D:/folder/name.mp4, the form both programs read on Windows and Mac. */
export function fileUrl(absolute: string): string {
  const parts = absolute.replaceAll('\\', '/').replace(/^\/+/, '').split('/');
  return `file://localhost/${parts.map((s, i) => (i === 0 && /^[a-z]:$/i.test(s) ? s : encodeURIComponent(s))).join('/')}`;
}

/** `root` = the folder the package sits in; `media` = facts about each file, by its path in the package. */
export function timelineXml(project: Project, plan: DeliveryPlan, root: string, media: Record<string, MediaInfo>): string {
  const rate = `<rate><timebase>${project.fps}</timebase><ntsc>FALSE</ntsc></rate>`;
  const timecode = `<timecode>${rate}<string>00:00:00:00</string><frame>0</frame><displayformat>NDF</displayformat></timecode>`;
  const picture = (m: { width: number; height: number }) =>
    `<samplecharacteristics>${rate}${tag('width', m.width)}${tag('height', m.height)}<anamorphic>FALSE</anamorphic><pixelaspectratio>square</pixelaspectratio><fielddominance>none</fielddominance></samplecharacteristics>`;

  // A file is described once; after that it is only named by its id.
  const fileIds = new Map<string, string>();
  const file = (path: string) => {
    const known = fileIds.get(path);
    if (known) return `<file id="${known}"/>`;
    const id = `file-${fileIds.size + 1}`, m = media[path];
    fileIds.set(path, id);
    const audio = m.audio ? `<audio><samplecharacteristics><depth>16</depth>${tag('samplerate', m.audio.rate)}</samplecharacteristics>${tag('channelcount', m.audio.channels)}</audio>` : '';
    return `<file id="${id}">${tag('name', path.split('/').pop()!)}${tag('pathurl', fileUrl(`${root}/${path}`))}${rate}${tag('duration', m.frames)}${timecode}<media><video>${picture(m)}</video>${audio}</media></file>`;
  };

  type Item = DeliveryClip & { id: string; end: number; channels: number };
  const items: Item[] = plan.clips.map((c, i) => {
    const m = media[c.file], out = Math.min(c.out, m.frames), a = Math.max(0, Math.min(c.in, out - 1));
    return { ...c, in: a, out, end: c.at + out - a, id: `clip-${i + 1}`, channels: m.audio ? Math.min(2, m.audio.channels) : 0 };
  });
  const tracks = [...new Set(items.map(c => c.track))].sort((a, b) => a - b).map(t => items.filter(c => c.track === t));
  const main = tracks[0] ?? [], sound = main.filter(c => c.channels), channels = Math.max(0, ...sound.map(c => c.channels));

  const body = (c: Item, on: boolean) =>
    `<masterclipid>master-${plan.files.findIndex(f => f.to === c.file) + 1}</masterclipid>${tag('name', c.name)}<enabled>${on ? 'TRUE' : 'FALSE'}</enabled>${tag('duration', media[c.file].frames)}${rate}${tag('start', c.at)}${tag('end', c.end)}${tag('in', c.in)}${tag('out', c.out)}`;
  /** Ties picture and sound together, so they move as one. */
  const links = (c: Item) => {
    if (!c.channels) return '';
    const one = (ref: string, type: string, track: number, index: number) => `<link>${tag('linkclipref', ref)}${tag('mediatype', type)}${tag('trackindex', track)}${tag('clipindex', index)}</link>`;
    const onAudio = (ch: number) => sound.filter(x => x.channels >= ch).indexOf(c) + 1;
    return one(c.id, 'video', 1, main.indexOf(c) + 1) + Array.from({ length: c.channels }, (_, i) => one(`${c.id}-a${i + 1}`, 'audio', i + 1, onAudio(i + 1))).join('');
  };

  const out = ['<?xml version="1.0" encoding="UTF-8"?>', '<!DOCTYPE xmeml>', '<xmeml version="5">'];
  out.push(`<sequence id="sequence-1">${tag('name', `${project.name} edit`)}${tag('duration', plan.frames)}${rate}${timecode}<media>`);
  out.push(`<video><format>${picture(media[main[0]?.file] ?? { width: 1280, height: 720 })}</format>`);
  tracks.forEach((t, n) => {
    out.push('<track>');
    for (const c of t) out.push(`<clipitem id="${c.id}">${body(c, n === 0)}${file(c.file)}${n === 0 ? links(c) : ''}</clipitem>`);
    out.push('<enabled>TRUE</enabled><locked>FALSE</locked></track>');
  });
  out.push('</video>');
  if (channels) {
    out.push('<audio><numOutputChannels>2</numOutputChannels><format><samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics></format>');
    for (let ch = 1; ch <= channels; ch++) {
      out.push('<track>');
      for (const c of sound) if (c.channels >= ch)
        out.push(`<clipitem id="${c.id}-a${ch}">${body(c, true)}${file(c.file)}<sourcetrack><mediatype>audio</mediatype><trackindex>${ch}</trackindex></sourcetrack>${links(c)}</clipitem>`);
      out.push(`<enabled>TRUE</enabled><locked>FALSE</locked><outputchannelindex>${ch}</outputchannelindex></track>`);
    }
    out.push('</audio>');
  }
  out.push('</media>');
  // Sequence markers: Premiere Pro and DaVinci Resolve both show them on the timeline, with the note as comment.
  for (const m of plan.markers ?? []) out.push(`<marker>${tag('name', m.name)}${tag('comment', m.note)}${tag('in', m.at)}<out>-1</out></marker>`);
  out.push('</sequence>', '</xmeml>', '');
  return out.join('\n');
}
