// Data types for every file in projects/<id>/. Plain JSON, no classes.

export type Vec3 = [number, number, number];

// ---------- Layers, permissions, roles ----------

export const LAYERS = ['blocking', 'camera', 'lighting', 'art', 'styling', 'sound', 'edit', 'look'] as const;
export type Layer = (typeof LAYERS)[number];

export const LAYER_PERMISSIONS = ['view', 'comment', 'edit', 'approve'] as const;
export type LayerPermission = (typeof LAYER_PERMISSIONS)[number];

/** review = check cuts, recommend takes; spend = approve cost; sign = lock a shot; organize = media naming and delivery; manage = roles */
export const PROJECT_PERMISSIONS = ['review', 'spend', 'sign', 'organize', 'manage'] as const;
export type ProjectPermission = (typeof PROJECT_PERMISSIONS)[number];

export interface Role {
  id: string;
  name: string;
  layers: Partial<Record<Layer, LayerPermission[]>>;
  project: ProjectPermission[];
}

/** Who is acting. An agent always works for a role and never has more rights than it. */
export interface Actor { kind: 'human' | 'agent'; name: string; role: string }

/** What a human can lend to an agent. Signing and managing roles are never lent. */
export const LENDABLE = ['approve', 'review', 'spend', 'organize'] as const;
export type Lendable = (typeof LENDABLE)[number];
export interface Delegation {
  id: string;
  /** Agents working for this role get the permission, whether or not the role itself has it. */
  role: string;
  permission: Lendable;
  /** Empty = no limit of that kind. */
  layers: Layer[];
  /** Scenes ("s03") or single shots ("s03/S2"). Empty = the whole film. */
  within: string[];
  maxCost: number | null;
  spent: number;
  expires: string | null;
  grantedBy: string;
  revoked: boolean;
}

export interface SceneRef {
  id: string;
  name: string;
  synopsis?: string;
  /** Cut from the film but kept, with its number, the way call sheets do it. */
  omitted?: boolean;
}

export interface Project {
  id: string;
  name: string;
  kind: 'video' | 'still';
  aspect: [number, number];
  fps: number;
  /** Bumped when something the whole film shares is written: this file, settings, playbook. Each scene has its own. */
  rev: number;
  /** The scenes in story order. Their contents live in scenes/<id>/. */
  scenes: SceneRef[];
  roles: Role[];
  delegations: Delegation[];
  /** Id of the `look` setting in use. */
  look: string;
  /** The unit costs are counted in, e.g. credits. */
  currency: string;
  templates: DeliveryTemplate[];
  template: string;
  notice?: string;
  /** What a new film starts from, until its scenes stand. */
  start?: Start;
}

export type MaterialKind = 'script' | 'picture' | 'video' | 'sound' | 'model' | 'folder' | 'other';
/** Something the person had before the film began. Either copied into the project, or read where it lies and never changed. */
export interface Material { id: string; kind: MaterialKind; name: string; /** Below material/ in the project folder. */ file?: string; /** Anywhere on this computer. */ path?: string }
/** `people`, `things` and `place` are names from the lists of the plan. `script` = the text of the script for this scene. */
export interface PlannedScene { name: string; synopsis: string; seconds: number; clips: number; people?: string[]; things?: string[]; place?: string; script?: string }
/** A person, place or thing the agent found. `scenes` of a look are the numbers of the planned scenes, from 1. */
export interface PlannedThing { id?: string; name: string; /** Things only, see Asset.type. */ type?: string; text?: string; looks?: { name: string; text?: string; scenes: number[] }[] }
/** The scene list an agent proposes. Nothing is built before a person agrees. */
export interface Plan { id: string; by: Actor; time: string; scenes: PlannedScene[]; people: (string | PlannedThing)[]; places: (string | PlannedThing)[]; things?: (string | PlannedThing)[]; missing: string[]; agreed?: { by: string; build: 'none' | 'first' | 'all' } }
export interface Start { material: Material[]; wishes: string; /** The instruction that hands it over to an agent. */ asked?: string; plan?: Plan }

// ---------- Scene ----------

/** How the segment that ARRIVES at this key is eased. Default: smooth. */
export type Ease = 'smooth' | 'linear' | 'step';
/** `span` = only this part of the smooth curve, from 0 to 1. Written when time is inserted in the middle of a move. */
export interface Key { t: number; v: number[]; ease?: Ease; span?: [number, number] }
export type Track = Key[];

export interface Action {
  t0: number;
  /** A built-in pose or one of the scene's own, see `poses`. */
  clip: string;
  /** Where the clip's own time starts, for clips that repeat. Default: 0 of the scene. */
  from?: number;
  /** Seconds to blend in from the previous action. */
  blend?: number;
  params?: Record<string, number>;
}

/** Joint angles by name, see core/poses.ts. Joints left out stay in the standing pose. */
export type JointAngles = Record<string, number>;
/** A pose made for this scene: one held position, or a few that follow each other. */
export interface PoseDef { keys: { t: number; joints: JointAngles }[]; loop?: boolean }

export interface Character {
  id: string;
  name: string;
  layer: Layer;
  /** none = known by name only, the scene has no 3D for it.
   *  object = built from `body` or a `model`, for cars, animals and anything else that moves on its own. */
  rig: 'mannequin' | 'drone' | 'object' | 'none';
  body?: Part[];
  /** Instead of `body`: a .glb file in media/models/, scaled to fit into `size`. */
  model?: { file: string; size: Vec3 };
  height?: number;
  /** Rotation around the vertical axis, radians. */
  yaw?: number;
  colors?: Record<string, string>;
  /** What they wear, by name: see WEAR in core/wear.ts. */
  attach?: string[];
  path: Track;
  rot?: Track;
  /** Vertical hover for things that fly. */
  bob?: { amp: number; rate: number; from?: number; /** [when, seconds]: it holds still. Negative = it skips ahead. */ pauses?: [number, number][] };
  actions?: Action[];
  headTurn?: Track;
  /** Moments when it is in somebody's hand and goes where the hand goes. Otherwise it follows `path`. */
  held?: Hold[];
  /** Whom or what a person looks at from a moment on: the head turns there by itself. `at: null` = no longer. Wins over `headTurn`. */
  gaze?: { t: number; at: string | null }[];
  /** Things only. 1 = as built. For fireballs, smoke, anything that grows. */
  scale?: Track;
  /** Things only. 1 = solid, 0 = gone. */
  fade?: Track;
  tail?: Track;
  visible?: [number, number];
  /** A name label in the previs. People have one unless this is false; things only when it is true. */
  label?: boolean;
}

/** A thing goes where somebody's hand goes, or sits on their head, chest or hips and turns with it. Either `hand` or `on`. `offset` is in metres, x to the side of the `r` hand, y up, z forward. */
export interface Hold { t0: number; t1: number; by: string; hand?: 'r' | 'l' | 'both'; on?: 'head' | 'chest' | 'hips'; offset?: Vec3 }

/** A solid. Box, cylinder, sphere, capsule, torus and blob are placed by their centre; lathe, extrude and tube by their own zero point. */
export type Solid =
  /** `round` = radius of the edges. */
  | { shape: 'box'; size: Vec3; round?: number }
  /** `top` = radius at the top, 0 makes a cone. */
  | { shape: 'cylinder'; radius: number; height: number; top?: number }
  /** `stretch` pulls it into an egg: factors for x, y, z. */
  | { shape: 'sphere'; radius: number; stretch?: Vec3 }
  /** `height` = the whole length. */
  | { shape: 'capsule'; radius: number; height: number }
  /** A ring that lies flat. `arc` in radians for a part of it. */
  | { shape: 'torus'; radius: number; tube: number; arc?: number }
  /** A lumpy ball: smoke, bushes, rocks. `rough` from 0 to 1, `seed` for another one. */
  | { shape: 'blob'; radius: number; rough?: number; seed?: number }
  /** An outline [radius, height] turned around the y axis: cups, lamps, bottles, wheels, domes. */
  | { shape: 'lathe'; profile: [number, number][]; arc?: number }
  /** An outline [x, y] cut out of a slab, `depth` thick, its middle at z = 0. `round` softens the edges. */
  | { shape: 'extrude'; outline: [number, number][]; depth: number; round?: number }
  /** A round bar along points. `end` = radius at the end, when it tapers. */
  | { shape: 'tube'; points: Vec3[]; radius: number; end?: number };
/** One solid of a bigger thing, placed relative to it. */
export type Part = Solid & { pos: Vec3; rot?: Vec3; material: string };

export type Shape =
  | Solid
  | { shape: 'group'; parts: Part[] }
  /** A .glb file in media/models/, scaled to fit into `size`. */
  | { shape: 'model'; file: string; size: Vec3 }
  | { shape: 'plane'; size: [number, number] }
  | { shape: 'disc'; radius: number; stretch?: number };

export type SetPiece = Shape & {
  id: string;
  layer: Layer;
  pos: Vec3;
  rot?: Vec3;
  material: string;
  repeat?: [number, number];
};

export type Prop = SetPiece & {
  /** One fall from the start position to `pos`/`rot`. */
  fall?: { t0: number; dur: number; pos: Vec3; rot: Vec3 };
};

/** `level` = how bright over time: 1 is the full `intensity`, 0 is off. For flashes, flicker, a sunrise. */
interface LightBase { id: string; layer: Layer; color: string; intensity: number; level?: Track }
export type Light = LightBase &
  (
    | { type: 'point'; pos: Vec3; distance: number; decay: number; shadow?: number }
    | { type: 'spot'; pos: Vec3; target: Vec3; distance: number; angle: number; penumbra: number; decay: number }
    | { type: 'sun'; pos: Vec3; target: Vec3; shadow?: number }
    | { type: 'sky'; ground: string }
    /** A visible beam from a character to a height on another character. */
    | { type: 'beam'; from: string; to: string; height: Track; width: number; visible: [number, number] }
  );

/** Either keyframes, or something that follows a character. */
export type Aim =
  | { keys: Track }
  /** Follows on the listed axes. On the others, `offset` is an absolute position. */
  | { follow: string; axes?: string; offset: Vec3 }
  | { lookAt: string; offset?: Vec3 };

export interface Camera { fov: number; pos: Aim; look: Aim }

export interface Shot {
  id: string;
  kind: 'video' | 'still';
  t0: number;
  t1: number;
  desc: string;
  /** Written direction, per layer. Part of the fingerprint like any other input. */
  notes?: Partial<Record<Layer, string>>;
  camera: Camera;
  /** Runs on from the shot before without a cut. For shots longer than one generation. */
  continues?: boolean;
  /** Who and what is in the picture, for scenes without 3D. With 3D it is worked out. */
  cast?: string[];
  /** A finished previs picture, for shots without a 3D scene. */
  previs?: string;
  /** Alternative setups; `option` is the one in use. */
  options?: { id: string; name: string; previs?: string; camera: Camera }[];
  option?: string;
  /** What is said, in order. Part of the sound layer. */
  lines?: Line[];
}
/** One line of dialogue. `t` = scene time it starts; missing = right after the line before it in the shot. */
export interface Line { who: string; text: string; t?: number }

/** A stretch of a scene that is generated in one go. Holds whole shots that follow each other. */
export interface Segment {
  id: string;
  name?: string;
  shots: string[];
  /** Directions that hold for the whole clip, by layer. A shot's own notes only add what is different there. */
  notes?: Partial<Record<Layer, string>>;
  /** A previs clip or picture made elsewhere, inside media/. Its time starts at the segment's first frame. */
  previs?: string;
}

/** What the script asks for in a scene. It never goes into a prompt: it is there to compare with. */
export interface Breakdown {
  /** The text of the script for this scene, word for word. */
  script?: string;
  /** Ids from the library. */
  people?: string[];
  things?: string[];
  /** Estimates, until there are shots. */
  seconds?: number;
  clips?: number;
}

/** What a scene is made of. Time starts at 0 in every scene. */
export interface Scene {
  id: string;
  /** Bumped on every write to this scene. */
  rev: number;
  duration: number;
  /** Id of the place in the library. */
  place?: string;
  /** The shape of the picture, when it is not the film's own. */
  aspect?: [number, number];
  environment: { background: string; fog: { color: string; density: number }; exposure: number };
  characters: Character[];
  set: SetPiece[];
  props: Prop[];
  lights: Light[];
  shots: Shot[];
  segments: Segment[];
  poses?: Record<string, PoseDef>;
  breakdown?: Breakdown;
}
export type SceneContent = Omit<Scene, 'id' | 'rev'>;

// ---------- Library: people, places and objects of the film ----------

export type Figure = Partial<Pick<Character, 'rig' | 'height' | 'colors' | 'attach' | 'body' | 'model'>>;
/** Known to every scene that uses the same id. */
export interface Asset {
  id: string;
  kind: 'character' | 'place' | 'prop';
  /** What kind of thing it is: "prop", "animal", "vehicle", or any word of your own. Whatever has one is listed among the things, also when it moves like a character. */
  type?: string;
  name: string;
  /** How a character stands in for itself in the grey previs. Scenes copy it, and follow it until they set their own. */
  figure?: Figure;
  /** The voice for preview dialogue in the previs: a voice of a speech provider. Only for judging rhythm, never sent to a video model. */
  voice?: { provider?: string; voice: string; rate?: number };
}

// ---------- Settings: what things look like ----------

export interface Setting {
  id: string;
  layer: Layer;
  /** Ids of the characters, places and things this describes. Empty = the whole film. */
  appliesTo: string[];
  /** Only in these scenes, e.g. a costume for one part of the story. Missing = in every scene. */
  scenes?: string[];
  title: string;
  /** null = nobody has decided yet, the model is free to invent. */
  text: string | null;
  images: string[];
  /** What each picture shows, by file: which way a place is seen ("Towards the windows"), or which side of a person or thing. It names a picture and changes nothing in it, so no take goes out of date. */
  views?: Record<string, string>;
  /** Only counts while this look is in use. Missing = always. */
  look?: string;
}

// ---------- Takes ----------

export interface Cut {
  /** null = the model added this, it matches no planned shot. */
  shot: string | null;
  in: number;
  out: number;
}

export interface Take {
  id: string;
  t0: number;
  t1: number;
  /** Small copy for the page, inside media/. null = the picture was not kept. */
  file: string | null;
  /** The file as it came from the generator, inside media/. Used for delivery. */
  original: string | null;
  duration: number | null;
  thumb: string | null;
  look: string | null;
  model: string | null;
  prompt: string | null;
  refs: string[];
  seed: number | null;
  cost: number | null;
  createdBy: string | null;
  request: string | null;
  cuts: Cut[];
  /** Who checked the cuts. null = detected by machine only. */
  cutsConfirmedBy: string | null;
  /** Fingerprints of what each shot was made from, per layer. */
  inputs: Record<string, LayerHashes> | null;
  note?: string;
  /** When it was taken in. */
  time?: string;
  /** The segment it was made for. A take is reviewed as a whole: one generation, one clip. */
  segment?: string;
  /** The take it repairs, when only part of a segment was made again. */
  patches?: string;
  /** Where and how it was generated, in words: "LibTV MCP", "Lovart (MCP)", "ComfyUI on this computer", "own API". */
  via?: string;
  /** Put aside, with the reason. It stays in the project and can be brought back. */
  void?: { by: string; time: string; note: string };
}
export type LayerHashes = Record<Layer, string>;

/** What a fingerprint was made of. `fixed` holds for the whole shot; `items` are the things in it, with their movement. */
export interface LayerInput { fixed: unknown; items: Record<string, { is: unknown; at?: number[][] }> }

// ---------- Board: which take each shot uses ----------

export interface BoardEntry {
  take: string | null;
  signedBy: string | null;
  signedAt: string | null;
  /** A take put forward for signing. */
  candidate: { take: string; by: string; note: string } | null;
  /** Layer fingerprints a person ruled to make no difference. */
  waived: Partial<LayerHashes>;
  waivedBy: string | null;
  /** The last change that reached this shot after it was signed. */
  /** `wording` = whoever changed it said only the words changed, not what they mean. */
  reopened: { by: string; role: string; time: string; note: string; wording?: boolean } | null;
}
export type Board = Record<string, BoardEntry>;

export type ShotStatus = 'draft' | 'stale' | 'generating' | 'review' | 'locked';

// ---------- Changes, requests, events ----------

/** One edit to one layer. The server decides from the layer whether it applies or becomes a request. */
export type Change =
  | { op: 'shot.camera'; shot: string; camera: Camera }
  | { op: 'shot.notes'; shot: string; layer: Layer; text: string }
  /** `ripple` moves everything after the shot along with its end. */
  | { op: 'shot.time'; shot: string; t0: number; t1: number; ripple?: boolean }
  | { op: 'shot.option'; shot: string; option: string }
  | { op: 'entity'; id: string; set: Record<string, unknown> }
  | { op: 'setting'; setting: Setting }
  | { op: 'look'; look: string }
  | { op: 'asset'; asset: Asset }
  | { op: 'forget'; what: 'setting' | 'asset'; id: string }
  // Building: what is in a scene, and how it is divided.
  | { op: 'add'; kind: 'characters' | 'set' | 'props' | 'lights'; item: { id: string } & Record<string, unknown>; at?: number }
  | { op: 'remove'; id: string }
  | { op: 'pose'; name: string; pose: PoseDef | null }
  | { op: 'environment'; environment?: Scene['environment']; place?: string | null }
  | { op: 'duration'; duration: number }
  /** `push` moves everything after it later, to make room. */
  | { op: 'shot.add'; shot: { id: string; t0: number; t1: number; desc: string } & Partial<Shot>; push?: boolean }
  /** `close` moves everything after it earlier, to fill the gap. */
  | { op: 'shot.remove'; shot: string; close?: boolean }
  | { op: 'shot.set'; shot: string; set: { desc?: string; continues?: boolean; cast?: string[] | null; previs?: string | null; lines?: Line[] | null } }
  | { op: 'segments'; segments: Segment[] }
  /** What holds for the whole clip. */
  | { op: 'segment.notes'; segment: string; layer: Layer; text: string }
  | { op: 'segment.set'; segment: string; set: { name?: string | null; previs?: string | null } }
  /** What the script asks for. Fields that are left out stay, null clears one. */
  | { op: 'breakdown'; set: { [K in keyof Breakdown]?: Breakdown[K] | null } }
  /** The whole scene at once. */
  | { op: 'scene'; content: Partial<SceneContent> };

interface RequestBase {
  id: string;
  time: string;
  by: Actor;
  note: string;
  status: 'open' | 'accepted' | 'declined' | 'done';
  decidedBy: string | null;
  decidedAt: string | null;
  answer: string | null;
}
export interface ChangeRequest extends RequestBase {
  kind: 'change';
  layer: Layer;
  change: Change;
  /** The value when the request was made. If it moved since, the request is out of date. */
  before: unknown;
}
export interface GenerationRequest extends RequestBase {
  kind: 'generation';
  shots: string[];
  redo: string[];
  t0: number;
  t1: number;
  /** When each shot starts and ends in this clip's plan, as it was when asked. */
  plan: { shot: string; t0: number; t1: number }[];
  model: string;
  prompt: string;
  refs: string[];
  cost: number;
  /** Fingerprints at the time of asking, so later edits still show up as changes. */
  inputs: Record<string, LayerHashes>;
  /** The latest take made for it. */
  take: string | null;
  /** How many takes it allows, for alternatives made in one go. Missing = 1. */
  count?: number;
  /** Every take made for it so far. */
  takes?: string[];
}
/** Something learned, offered for playbook.md. */
export interface PlaybookRequest extends RequestBase { kind: 'playbook'; text: string }
export type Request = ChangeRequest | GenerationRequest | PlaybookRequest;

/** A note on a shot, for people to read. */
export interface Comment {
  id: string;
  time: string;
  /** A person's note, or an agent's check (QC). */
  by: Actor;
  /** For a note on the whole clip: the shot at `t`, which says what clip it is. */
  shot: string;
  /** About the whole clip (segment) the shot is in, not only that shot. */
  whole?: true;
  /** A note on one take: then `t` is the time inside that clip, not scene time. Without it the note is on the previs. */
  take?: string;
  layer: Layer | null;
  /** Scene time, and place in the picture from 0 to 1. */
  t: number;
  x: number | null;
  y: number | null;
  text: string;
  resolvedBy: string | null;
}

/** One thing an agent did for an instruction. */
export interface Done {
  scene: string;
  op: Change['op'];
  target: string;
  /** Finished shots that need a redo because of it. */
  shots: string[];
  /** Kept for changes to a single value, which can be taken back one by one. */
  change?: Change;
  before?: unknown;
  /** Hash of the value it left behind. If the value moved on since, taking it back would undo someone else's work. */
  after: string;
  /** It belonged to somebody else, so it became this request. */
  request?: string;
}

/** Something a person tells an agent to do. */
export interface Instruction {
  id: string;
  time: string;
  by: Actor;
  /** null = about the whole film. */
  scene: string | null;
  shot: string | null;
  t: number | null;
  /** The clip it is about, and the moment in it. `whole` = about all of it, not only the shot. */
  segment?: string;
  at?: number;
  whole?: true;
  /** The take the person was looking at. Without it, for a shot or a clip: the previs. */
  take?: string;
  /** It is about this person, place or thing in the library. */
  asset?: string;
  /** It is about this part of a plan nobody agreed to yet, in words. */
  planned?: string;
  text: string;
  /** An area drawn on the picture: left, top, width, height, from 0 to 1. */
  box?: [number, number, number, number];
  /** The thing that was picked in the 3D view. */
  picked?: string;
  /** waiting = nobody has taken it up. kept and undone are the person's verdict on what was done. */
  state: 'waiting' | 'working' | 'asking' | 'done' | 'kept' | 'undone';
  replies: { by: Actor; time: string; text: string }[];
  did: Done[];
}

export interface Event {
  time: string;
  /** Missing = about the whole film. */
  scene?: string;
  /** The version this made: of the scene, or of the film. */
  rev?: number;
  /** The instruction this was done for. */
  instruction?: string;
  actor: string;
  kind: 'human' | 'agent' | 'system';
  role: string;
  type: string;
  target: string;
  before: unknown;
  after: unknown;
  note: string;
}

// ---------- Models and delivery ----------

export interface ModelProfile { id: string; name: string; minSeconds: number; maxSeconds: number; note?: string;
  /** Longest prompt it takes, in characters, and most reference files. Missing = not known. */ maxPrompt?: number; maxReferences?: number;
  /** What a second costs, in the unit the film counts in. Fill in what your platform charges you. */ costPerSecond?: number }

/** How media is named and filed for the edit. Paths use {tokens}, see core/deliver.ts. */
export interface DeliveryTemplate {
  id: string;
  name: string;
  /** whole = keep files complete; shots = one file per shot, with handles. */
  mode: 'whole' | 'shots';
  handles: number;
  folder: string;
  selects: string;
  alternates: string | null;
  references: string | null;
  previs: string | null;
}

/** What every scene shares. */
export interface FilmData {
  project: Project;
  library: Asset[];
  settings: Setting[];
  instructions: Instruction[];
  playbook: string;
}
/** What belongs to one scene. */
export interface SceneData {
  scene: Scene;
  takes: Take[];
  board: Board;
  requests: Request[];
  comments: Comment[];
  snapshots: Record<string, LayerInput>;
}
/** One scene with everything the film shares. The rules look at one scene at a time. */
export type ProjectData = FilmData & SceneData;
