# For agents

Everything an agent needs to work here. The MCP tool `guide` hands out the same text one part at a time. Every example below is run by the tests, so you can copy it.

<!-- topic: start -->
## How the work is divided

A **film** has **scenes**. A scene has **segments**: each segment is one planned generation. A segment has **shots**. Time starts at 0 in every scene. A set of illustrations is the same with one still picture per shot.

Every shot has eight **layers**, and each layer has an owner:

| Layer | What it is | Usually decided by |
|---|---|---|
| `blocking` | who is there, where they stand, how they move, what happens | Director |
| `camera` | position, lens, movement, or a finished previs | Cinematographer |
| `lighting` | lights | Cinematographer |
| `art` | set, props, background colour, the look of places and things | Art Director |
| `styling` | how people look: height, colours, costume | Art Director |
| `sound` | what is said and when, and what it should sound like | Sound Designer |
| `edit` | when shots start and end, how the scene is divided into segments | Editor |
| `look` | the style of the whole film | Director |

You work for one role. What that role may edit applies at once. Anything else becomes a request to the owner, and nothing changes until they accept. Do not work around that. One person working alone uses the role `solo`, which may edit everything.

Segments and shots are numbered the way a set does it: segments `A01`, `A02`…, shots `A01a`, `A01b`…, with the scene in front `S02A05c`. `renumber_shots` puts the numbers in story order after you divided a scene. The examples below use short names like `S1`; both work.

The page shows a scene as a row of **clips**, one per segment, because that is what gets generated, watched and chosen. A shot is the smallest thing people can point at inside a clip. Talk the same way: "A05, second 12", and name the shot when only that one is meant.

**Write what holds for the whole clip once.** `segment.notes` holds the directions for a whole segment, by layer; the notes of a shot hold only what is special about it. The prompt says the first part once, on top. When you find the same sentence in the notes of most shots, move it up.

Shots are `draft` (no take yet), `stale` (something changed since the take was made), `generating`, `review` or `locked` (a person signed it). A change marks only the shots it reaches. When only the words change and not what they mean (a translation, a typo), pass `wording: true` to `change`: a person can then clear all the marks with one click. With a lent `review` permission, `rule_no_difference` clears them, with your reason.

A comment is a note between people. It never goes into a prompt. What the model has to know belongs in `desc`, `notes`, `lines` or a `setting`.

**Every note belongs to one version:** to a take, or to the previs. The page shows it only there. `on` in `get_instructions`, `get_scene` and `get_shot` says which. A mistake in take 1 is not a mistake in take 2, so check before you carry a note over, and name the take when you write one yourself.

## When somebody gives you work

There are two ways, and both read the same list, so nothing gets lost.

1. **They say so in the chat**: "go", "start", "开始执行". Call `get_instructions`.
2. **You listen.** Ask before you start listening. Run `node scripts/listen.ts` in the project folder with a tool that wakes you on every line it prints; in Claude Code that is Monitor. It prints one line per new instruction and per answer to a request of yours. When the listener ends, start it again.

For each instruction:

1. `answer_instruction` with `working`.
2. Read where it points: `about` says whether they mean the whole clip or one shot, `clip` and `secondOfClip` the moment as they saw it, `on` the take that was in the player, or the previs. Then `scene`, `shot`, `t`, `picked` (the thing they clicked) and `area` (the part of the picture they circled, as shares from the top left). Call `look` at that moment to see what they saw.
3. Make the change. Pass the instruction's id to every tool, so the work is listed under it and can be taken back as one.
4. `look` again. Compare with what was asked. Fix it now if it is not right.
5. `answer_instruction` with `done` and one or two sentences in their language: what is different, what needs a redo, what you were not sure about. Use `asking` when you cannot go on without an answer.

### A note on a take

A finished clip cannot be edited, so a note on a take is about the next one. Find the cause first: compare the clip with the previs, the prompt it was made with, and the references.

- **The words or a reference caused it** (a literal phrase, a missing sheet, a line nobody wrote): change `desc`, `notes` or the `setting`.
- **The previs caused it** (the model copied a stiff hand, a wrong place, a wrong angle): the previs has to change first. Correct it, `look`, and only then make the clip again.
- **The model simply failed**: nothing to change. Propose another try, or another model.

Answer with what you found and how you would fix it. Do small corrections of words right away. Before you rebuild the staging or the camera because of a note on a take, say what you want to change and ask, unless the person told you to go ahead. Making the clip again is always a request of its own: `request_generation`, and nothing is spent before `accepted`. Several notes on one clip go into one new take, not one each.

A note on the previs is simpler: change the previs, and say which takes are out of date because of it. The page keeps the earlier previs, so the person can put both side by side.

The person then keeps it or takes it back. If they write more, the instruction is `waiting` again, with the conversation in it.

Do what was asked and nothing beside it. If you see something else that is wrong, say so in the answer.

When the script changed, or somebody wants the film itself different (its name, its shape, scenes added, cut or moved), read guide `revise`.

## Starting a film from nothing

1. If the person made the project in the page, `get_instructions` holds `start`: their material with its places on this computer, and their wishes. Read all of it. What says `readOnly` you only read, there; what you need from it goes into `inbox/` as a copy, then `add_file`. If there is no project yet: `create_project`, and the person opens it at the address it returns. Some page has to be open anyway: it draws the pictures you check your work with.
2. **Break the script down**, guide `breakdown`: scenes, people, places and things, for the whole film, with `propose_scenes`. It appears in the page. Then answer the instruction, with `asking` if you need something, and **wait**. If they want it different, propose again. When they agree, all of it exists in the project, and a new instruction says what to build. Usually it is the first scene: divide it into clips and shots, finish its previs, and show it before you go on. A scene that comes later: `edit_film` with `sceneAdd`.
3. Set the look, the people and the places: `change` with `setting` and `asset`. They hold for every scene.
4. For each scene decide how much previs it needs:
   - **3D**: figures, blocks or models, and cameras. Best for action, for geography, and for anything with several people. Read guide `scene`.
   - **A finished file**: a previs clip or picture made elsewhere. `add_file` with kind `previs`, then `segment.set` or `shot.set` with `previs`.
   - **Words and reference pictures only**: shots with `desc`, `notes` and `cast`. Fine for close-ups and simple moments.
5. Divide into segments that a model can make: `models` in `get_project` says how long a clip may be. **Put several shots into one segment, and do not generate shots one by one.** Within one generation a video model holds faces, clothes, light, sound and movement together, and the cuts flow; between two generations all of that can jump. So fill the length a model allows, keep shots together that cut on a movement, a look or a line, and end a segment where a break does the least harm: a change of place, time or mood, or a pause.
6. `look`, correct, `look` again. Show the person before anything is generated.

<!-- topic: breakdown -->
## Breaking a script down

The page **Breakdown** shows the whole film in one place: on one side the story, scene by scene, with clips and shots inside; on the other side the people, places and things. It is always up to date, because it reads the project itself. It starts as a list of words, and pictures and states appear in it as the work goes on. People come here to see what is there and what is missing, and leave notes on any line.

If somebody hands you a script and does not say what to do with it, ask first whether you should break it down. **Begin with an overview**: the whole film in scenes, people, places and things. Clips and shots come scene by scene, right before you build one, because where a cut falls depends on the staging and on the scene before. Go down to every shot at once only when they ask for it, or when the film is a few minutes long.

### A new film

`propose_scenes` takes the overview. A name in a scene has to be the same as in the lists:

```json
{
  "scenes": [
    {"name": "Kitchen, dawn", "synopsis": "Mei finds the letter.", "seconds": 40, "clips": 3, "place": "Kitchen", "people": ["Mei"], "things": ["Letter"], "script": "INT. KITCHEN - DAWN\n\nMei puts the kettle on. A letter lies under the cup."},
    {"name": "Station, night", "synopsis": "She misses the train.", "seconds": 30, "clips": 2, "place": "Station", "people": ["Mei", "Guard"], "things": ["Letter"]}
  ],
  "people": [
    {"name": "Mei", "text": "About 30, short black hair. There is a photo in the material.", "looks": [{"name": "Nightdress", "scenes": [1]}, {"name": "Travelling coat", "text": "Grey, too big for her", "scenes": [2]}]},
    {"name": "Guard"}
  ],
  "places": [{"name": "Kitchen"}, {"name": "Station"}],
  "things": [{"name": "Letter", "type": "prop", "text": "Folded twice, no stamp"}],
  "missing": ["What does the letter say?"]
}
```

- **`script`** is the text of the script for that scene, word for word. The person compares your breakdown with it. Do not shorten it and do not write your own.
- **`text`** says what the script and the material say. What nobody decided stays empty: then the page shows it as undecided.
- **Things** are everything else somebody has to design or keep an eye on. `type` says what kind: `prop`, `animal`, `vehicle`, `weapon`, `machine`, `effect`, or a word of your own such as `food`. Leave out furniture.
- Names without Latin letters need an `id`: `{"id": "linmei", "name": "林梅"}`.

When they agree, every person, place and thing is in the library with a setting to fill.

### Looks: one person, several costumes

What never changes (face, hair, build) goes into one `setting` without `scenes`. Every costume or state is a setting of its own that names its `scenes`. A model gets both. When a person has looks, every scene they are in needs exactly one: `looksToDecide` in `get_project` lists the scenes with none or with two.

### A film that has its scenes already

`change` with `breakdown` writes down what the script asks for in a scene. Only what you name is changed:

```json
[
  {"op": "asset", "asset": {"id": "mei", "kind": "character", "name": "Mei"}},
  {"op": "asset", "asset": {"id": "letter", "kind": "prop", "type": "prop", "name": "Letter"}},
  {"op": "setting", "setting": {"id": "mei-face", "layer": "styling", "appliesTo": ["mei"], "title": "Mei", "text": "About 30, short black hair.", "images": []}},
  {"op": "setting", "setting": {"id": "mei-coat", "layer": "styling", "appliesTo": ["mei"], "scenes": ["s01"], "title": "Mei, travelling coat", "text": "Grey, too big for her.", "images": []}},
  {"op": "breakdown", "set": {"script": "INT. KITCHEN - DAWN\n\nMei puts the kettle on.", "people": ["mei"], "things": ["letter"], "seconds": 40, "clips": 3}}
]
```

`notInTheSceneYet` in `get_scene` names what the script asks for and nobody put into the scene.

### Dividing one scene into clips and shots

Do it in words first: `shot.add` with `desc`, `cast` and `lines`, then `segments`. Then compare with the script: is every line said by somebody, is everything that happens in some shot? The person sees the result in the breakdown and can stop you before you build anything in 3D.

### Notes on the breakdown

`aboutAsset` in `get_instructions` means the note is about that person, place or thing, in the whole film. Find the scenes it is in, and say in your answer which finished shots your change reaches. `aboutPlan` means a line of the plan before they agreed: change the plan and call `propose_scenes` again with all of it. If they agreed in the meantime, change the film instead.

<!-- topic: scene -->
## Building a scene

### Measures

- **Metres, seconds, radians.** Only `fov` is in degrees: the vertical angle. In 16:9, 46 is like a 24 mm lens, 32 like 35 mm, 23 like 50 mm, 14 like 85 mm. In 9:16 the same lenses are 74, 54, 40 and 24, because the long side stands up.
- **x** goes to the right, **y** up, **z** towards you. The ground is `y = 0`.
- A person with `yaw: 0` faces **+z**. To face the direction `(dx, dz)`, use `yaw = atan2(dx, dz)`: 1.57 faces +x, 3.14 faces -z, -1.57 faces -x.
- Boxes, cylinders and spheres are placed by their **centre**, so a table 0.8 high stands at `y = 0.4`. Models, groups and people are placed by the point they **stand on**.
- Ids: letters, digits, `_` and `-`. Use speaking names: `door-left`, not `box7`. People, set, props, lights and shots share one list of names per scene.

### Upright pictures

A film or a scene can be 9:16. The picture is narrow, so plan it that way instead of cropping a wide one:

- Put people one behind the other, or one high and one low. Two people side by side only fit from far away.
- Go closer. Faces and hands carry the story; a wide shot is for showing where we are, and then it needs height: stairs, a tall window, a street seen from above.
- Move the camera forward, back or up. A sideways move loses people quickly.
- Keep faces, and anything one has to read, out of the top tenth and the bottom fifth: subtitles and the buttons of the app lie there.

### Movement

Everything that moves has keyframes: `[{"t": 0, "v": [0, 0, 0]}, {"t": 3, "v": [2, 0, 0], "ease": "linear"}]`. `ease` belongs to the move that **arrives** at the key: `smooth` (default, starts and stops gently), `linear` (even, for walking and running) or `step` (jumps). Before the first and after the last key the value holds. Times are scene time, not shot time.

Walking is about 1.3 m/s, running 4 to 6. Move the path and play a matching clip, or the figure glides.

### Every change

`change` takes a list. These run in order; later ones may use what earlier ones made.

**People, places, things the whole film knows** (the scene does not have to use them yet)

```json
[
  {"op": "asset", "asset": {"id": "mei", "kind": "character", "name": "Mei", "figure": {"rig": "mannequin", "height": 1.62, "colors": {"body": "#7a3b3b", "head": "#d8b49a"}}}},
  {"op": "asset", "asset": {"id": "tea-house", "kind": "place", "name": "The tea house"}},
  {"op": "setting", "setting": {"id": "look-ink", "layer": "look", "appliesTo": [], "title": "Ink and wash", "text": "Loose ink lines, pale washes, much empty paper.", "images": []}},
  {"op": "setting", "setting": {"id": "mei-costume", "layer": "styling", "appliesTo": ["mei"], "title": "Mei", "text": "Dark red cotton jacket, sleeves rolled up, hair pinned with a pencil.", "images": []}},
  {"op": "setting", "setting": {"id": "tea-house-look", "layer": "art", "appliesTo": ["tea-house"], "title": "The tea house", "text": "Worn dark wood, steamed-up windows, one long counter.", "images": []}}
]
```

A `setting` says in words and pictures what something looks like, and goes into every prompt that shows it. `text: null` means nobody has decided yet. `images` are files that `add_file` returned, like `"refs/mei.jpg"`. With `"scenes": ["s03"]` it counts only there, for a different costume, say. The first `look` setting becomes the look in use; `{"op": "look", "look": "id"}` switches. `{"op": "forget", "what": "setting", "id": "..."}` removes one.

**Say what every picture shows.** `views` names the pictures of a setting: for a place which way each one looks, named after something one can see in the room, for people and things which side it is. `{"images": ["refs/hall-1.jpg", "refs/hall-2.jpg"], "views": {"refs/hall-1.jpg": "Towards the windows", "refs/hall-2.jpg": "Towards the door, windows behind us"}}`. The names go into the prompt next to each reference; without them a model cannot tell four pictures of one room apart. `picturesWithoutDirection` in `get_project` lists the ones that are missing. Naming a picture sends no shot back for a redo. When you send a setting without `views`, the names stay.

Props, animals, vehicles and everything else that needs a design are assets too, with a `setting` that applies to them: `{"id": "cab", "kind": "prop", "type": "vehicle", "name": "Hansom cab"}`. `type` can be any word. What moves by itself, such as a dog or a car that drives, needs `"kind": "character"` with `"figure": {"rig": "object", "body": [...]}`; with its `type` it still stands among the things. You may change `kind` from `prop` to `character` later. The library describes; it puts nothing into a scene. `add` a character with the same `id` to do that.

**The place**

```json
[
  {"op": "environment", "place": "tea-house", "environment": {"background": "#20242a", "fog": {"color": "#20242a", "density": 0.01}, "exposure": 1.1}},
  {"op": "add", "kind": "set", "item": {"id": "floor", "shape": "plane", "size": [8, 8], "pos": [0, 0, 0], "material": "#4a4238"}},
  {"op": "add", "kind": "set", "item": {"id": "wall-back", "shape": "box", "size": [8, 3, 0.2], "pos": [0, 1.5, -4], "material": "#6b5f50"}},
  {"op": "add", "kind": "set", "item": {"id": "counter", "shape": "box", "size": [4, 1.05, 0.6], "pos": [0, 0.525, -1.5], "material": "wood"}},
  {"op": "add", "kind": "props", "item": {"id": "kettle", "shape": "group", "pos": [0.6, 1.05, -1.5], "material": "#2a2e36", "parts": [
    {"shape": "sphere", "radius": 0.12, "pos": [0, 0.12, 0], "material": "#2a2e36"},
    {"shape": "cylinder", "radius": 0.02, "height": 0.16, "pos": [0.14, 0.16, 0], "rot": [0, 0, -0.8], "material": "#2a2e36"}]}},
  {"op": "add", "kind": "lights", "item": {"id": "room", "type": "sky", "color": "#dfe6ee", "ground": "#5a5046", "intensity": 1.4}},
  {"op": "add", "kind": "lights", "item": {"id": "lamp", "type": "point", "color": "#ffc27a", "intensity": 14, "pos": [0, 2.4, -1], "distance": 9, "decay": 1.8}}
]
```

- `environment` with `place` ties the scene to a place from the library. Without it the description of the place does not reach the prompt.
- **Shapes**: `plane` (`size` [w, d], lies flat), `disc` (`radius`), any solid (`box` with `size` [w, h, d], `cylinder` with `radius` and `height`, `sphere` with `radius`, and six more in guide `models`), `group` (`parts`: up to 400 solids placed relative to the group) and `model` (`file` from `add_file`, `size` it is scaled to fit into, standing on `pos`).
- **Materials**: a colour like `#8d8f92`; a finish with a colour: `glow:#ffcc66` for something that shines by itself (a sign, a screen, fire), `metal:`, `gloss:`, `glass:` (see-through), `cloth:`, `wood:`, `planks:`, `plaster:`, `concrete:`, `tiles:`, `grass:`; or a built-in one: `brick`, `cobble`, `wood`, `planks`, `plaster`, `concrete`, `tiles`, `grass`, `metal`, `puddle`. Textures keep their real size; `repeat` [x, y] tiles them that often instead.
- `rot` turns around [x, y, z].
- **Lights**: `sky` (from everywhere), `sun` (`pos`, `target`), `point` (`pos`, `distance`, `decay`), `spot` (`pos`, `target`, `angle`), `beam` (a visible ray `from` one character or prop `to` another, with `height`, `width` and `visible: [t0, t1]`). Every scene needs a `sky` or it is black. Keep it bright enough to read the previs, also at night. Lights are only for the picture: say in `notes` on the `lighting` layer what the light should be like, or the prompt knows nothing of it. `level` keyframes change a light over time: 1 is its full `intensity`, 0 is off. A `beam` has no `level`.
- Set pieces stand still. Props can fall once: `"fall": {"t0": 2, "dur": 0.5, "pos": [...], "rot": [...]}`. Anything that moves on its own, such as a car, a bird or a door, is a character with `rig: "object"` and `body` (a list of parts) or `model`.

Block the scene with simple shapes first and get places, sizes and cameras right. Then give the things the film is about a proper model: read guide `models`. If you are a flagship model, do that without being asked.

**People in the scene**

```json
[
  {"op": "add", "kind": "characters", "item": {"id": "mei", "path": [{"t": 0, "v": [-2.5, 0, -2.2]}, {"t": 2, "v": [0.3, 0, -2.2], "ease": "linear"}], "rot": [{"t": 1.8, "v": [0, 1.57, 0]}, {"t": 2.3, "v": [0, 0, 0]}], "actions": [{"t0": 0, "clip": "walk"}, {"t0": 2, "clip": "stand", "blend": 0.3}, {"t0": 5, "clip": "reach", "blend": 0.6}]}},
  {"op": "add", "kind": "characters", "item": {"id": "guest", "name": "Guest", "height": 1.75, "colors": {"body": "#4a5563"}, "yaw": 3.14, "path": [{"t": 0, "v": [0.3, 0, -0.6]}]}}
]
```

Somebody from the library brings their figure along; you give only `id` and `path`. `yaw` for someone who keeps facing one way, `rot` keyframes for someone who turns. `headTurn` keyframes `[{"t", "v": [radians]}]` turn only the head. `visible: [from, to]` shows them for a while. `attach` and `colors` dress them, for example `["face", "hair", "coat", "boots"]`: guide `models` has the whole wardrobe. Use `face` whenever a face matters. `rig: "none"` is for someone who is only named. Whoever is not from the library needs a `name`.

**Things in hands**

```json
[
  {"op": "add", "kind": "characters", "item": {"id": "cup", "name": "Cup", "rig": "object", "body": [{"shape": "cylinder", "radius": 0.045, "height": 0.09, "pos": [0, 0.045, 0], "material": "#e8e4dc"}],
    "path": [{"t": 0, "v": [0.3, 1.05, -1.6]}], "held": [{"t0": 5.5, "t1": 7, "by": "mei", "hand": "r", "offset": [0, -0.05, 0.04]}]}}
]
```

While it is `held` it goes where the hand goes (`r`, `l`, or `both` for the middle between them) and turns with the person; `offset` is from the hand to the point the thing stands on, seen from the person: x to their `r` side, y up, z ahead. Before and after, it follows its `path`. `look` returns where every hand is: let the thing lie there when it is picked up and when it is put down, or change the pose until the hand reaches it.

A thing can also sit **on** somebody: `"on": "head"`, `"chest"` or `"hips"` instead of `hand`. Then `offset` is measured from the middle of the head, from the chest, or from the hips, and the thing leans and turns along. For a hat, a badge, a bag.

**Eyes, and things that change**

```json
[
  {"op": "entity", "id": "mei", "set": {"gaze": [{"t": 2.5, "at": "guest"}, {"t": 5, "at": "cup"}, {"t": 7, "at": null}]}},
  {"op": "add", "kind": "characters", "item": {"id": "cap", "name": "Cap", "rig": "object", "path": [{"t": 0, "v": [0, 0, 0]}], "held": [{"t0": 0, "t1": 60, "by": "guest", "on": "head", "offset": [0, 0.08, 0]}],
    "body": [{"shape": "cylinder", "radius": 0.12, "height": 0.09, "pos": [0, 0.04, 0], "material": "#3b4a3f"}]}},
  {"op": "add", "kind": "characters", "item": {"id": "steam", "name": "Steam", "rig": "object", "path": [{"t": 5, "v": [0.6, 1.4, -1.5]}, {"t": 8, "v": [0.6, 1.9, -1.5]}], "scale": [{"t": 5, "v": [0]}, {"t": 6, "v": [1]}], "fade": [{"t": 6, "v": [0.6]}, {"t": 8, "v": [0]}],
    "body": [{"shape": "sphere", "radius": 0.15, "pos": [0, 0, 0], "material": "glow:#dfe6ee"}]}},
  {"op": "entity", "id": "lamp", "set": {"level": [{"t": 4, "v": [1]}, {"t": 4.1, "v": [0.2], "ease": "step"}, {"t": 4.3, "v": [1], "ease": "step"}]}}
]
```

- `gaze`: whom or what a person looks at from a moment on. The head follows by itself, as far as a neck turns, and the prompt says it in words ("Eyes: Mei looks at Guest"). Models get eyes wrong more than anything else, so set it in every shot with a face. `at: null` ends it. It wins over `headTurn`.
- `scale` and `fade` are for things, not for people: 1 is as built and solid, 0 is nothing.

**Shots and cameras**

To see a face, the camera has to stand in front of it: person facing `yaw`, camera somewhere along `(sin yaw, cos yaw)`. Work that out before you place walls and counters. A wall in the way of a camera can be left out: only what is in the picture has to exist. In a tall picture `fov` is the tall side, so the frame is narrow: put people close together or one behind the other.

```json
[
  {"op": "shot.add", "shot": {"id": "S1", "t0": 0, "t1": 3, "desc": "Mei comes in behind the counter and stops in front of her guest.", "camera": {"fov": 32, "pos": {"keys": [{"t": 0, "v": [-1.6, 1.5, 2.6]}]}, "look": {"follow": "mei", "axes": "x", "offset": [0, 1.2, -2]}}}},
  {"op": "shot.add", "shot": {"id": "S2", "t0": 3, "t1": 5, "desc": "Over the guest's shoulder: she looks at him and says nothing.", "camera": {"fov": 23, "pos": {"keys": [{"t": 3, "v": [0.85, 1.65, 0.3]}]}, "look": {"lookAt": "mei.head"}}}},
  {"op": "shot.add", "shot": {"id": "S3", "t0": 5, "t1": 8, "desc": "Her hands take the kettle.", "camera": {"fov": 18, "pos": {"keys": [{"t": 5, "v": [1.5, 1.5, 0]}, {"t": 8, "v": [1.3, 1.4, -0.3]}]}, "look": {"keys": [{"t": 5, "v": [0.5, 1.1, -1.6]}]}}}},
  {"op": "shot.notes", "shot": "S2", "layer": "blocking", "text": "She has decided already. Nothing moves but her eyes."},
  {"op": "segments", "segments": [{"id": "G1", "name": "Arrival", "shots": ["S1", "S2"]}, {"id": "G2", "name": "The kettle", "shots": ["S3"]}]}
]
```

A camera has `pos` and `look`. Each is one of:

- `{"keys": [...]}`: fixed or moving on its own path.
- `{"follow": "mei", "offset": [0, 1.6, 3]}`: keeps this distance. With `"axes": "x"` it follows only along x, and the other numbers are fixed positions.
- `{"lookAt": "mei"}` or `{"lookAt": "mei.head"}`, for `look`.

`desc` says what happens. `notes` hold what the picture cannot show: intention, mood, what matters. Both go into the prompt, one after the other, so do not say the same thing twice. Write them for somebody who has not seen the previs.

Shots follow each other without overlapping. **Segments** hold whole shots in story order, and every shot belongs to exactly one. A shot too long for one generation is split into two, the second with `"continues": true`.

**What people say**

```json
[
  {"op": "shot.set", "shot": "S2", "set": {"lines": [{"who": "guest", "text": "Is there tea?"}, {"who": "mei", "text": "There was."}]}},
  {"op": "shot.notes", "shot": "S2", "layer": "sound", "text": "Rain on the windows, a kettle about to boil. No music."}
]
```

`lines` go into the prompt with the speaker's name, so do not repeat them in `desc`. A line starts right after the one before it; give it `t` (scene time) to place it yourself. The previs is played with stand-in voices, so everybody can hear whether a line fits its shot: `get_voices` lists the lines with their timing problems, `record_voices` records what is missing. Give a person a voice with `voice` in their `asset`, for example `{"voice": "Microsoft Zira Desktop"}`. Computer voices speak slower than actors: a small overrun is a hint, not a mistake.

**Changing what is there**

```json
[
  {"op": "entity", "id": "lamp", "set": {"intensity": 10, "color": "#ffb060"}},
  {"op": "entity", "id": "counter", "set": {"pos": [0, 0.525, -1.4]}},
  {"op": "shot.camera", "shot": "S2", "camera": {"fov": 26, "pos": {"keys": [{"t": 3, "v": [0.9, 1.6, 0.4]}]}, "look": {"lookAt": "mei.head"}}},
  {"op": "shot.set", "shot": "S1", "set": {"desc": "Mei comes in from the left and stops in front of her guest."}},
  {"op": "shot.time", "shot": "S2", "t0": 3, "t1": 6, "ripple": true},
  {"op": "shot.add", "push": true, "shot": {"id": "S2b", "t0": 6, "t1": 7.5, "desc": "The guest looks down at the counter.", "camera": {"fov": 23, "pos": {"keys": [{"t": 6, "v": [-0.7, 1.5, -2.6]}]}, "look": {"lookAt": "guest.head"}}}},
  {"op": "shot.remove", "shot": "S2b", "close": true},
  {"op": "segment.set", "segment": "G2", "set": {"name": "The kettle, close"}},
  {"op": "segment.notes", "segment": "G2", "layer": "lighting", "text": "Grey window light only. It never gets warmer."},
  {"op": "duration", "duration": 9.5},
  {"op": "remove", "id": "kettle"}
]
```

- `entity` sets fields of a person, set piece, prop or light; `null` clears one. A list such as `path` is replaced as a whole. For people, how they look (height, colours, attach, body) and where they are belong to two layers: send two changes.
- `ripple`, `push` and `close` move everything after that moment along: shots, people, cameras. Finished shots keep their take. Without them only the shot itself changes.
- `shot.remove` keeps the people and things. `remove` takes one out.

For a list too long to write into a call, put it into a `.json` file in `projects/<id>/inbox/` and give `change` its name as `file`.

Two more: `{"op": "scene", "content": {...}}` replaces the **whole scene** with what you give, in the form `get_scene` returns with `content: true`. Parts you leave out are gone. Good for building an empty scene in one go. `{"op": "pose", ...}` makes a movement of your own, see guide `poses`.

### Checking

`look` draws one picture from the middle of each shot. That hides a lot: for anything that moves, ask for the beginning and the end too, with `at`. `look` with `view: "top"` shows the plan with the camera in it; `around: [x, z, radius]` keeps far-away things from making the room small. Look for: feet on the ground, nobody inside a wall or a table, faces towards the camera when they should be, the thing the shot is about inside the frame and large enough, hands on what they touch, the same side of the line in shots that cut together, and a figure that walks where it is looking.

If a shot shows nothing, the camera is usually inside something or looks the wrong way. Check with the top view.

<!-- topic: models -->
## Making the models

The previs decides where things are, how big they are and how they are framed; the settings say what they look like. Simple shapes are enough to start a scene and to try out cameras. But a video model copies what it sees: a ship made of three boxes becomes a barge, and a bald figure in one colour is taken for somebody else. So the things the film is about deserve a proper model.

**If you are Astra 6.3, Fable 5.2, or a flagship model at least as good: build your own models, and do not stop at what is there.** You can do much better than the stock shapes. Look at the references, take the real measurements, and remodel whatever is seen up close, stays long in the picture, or has a silhouette people know: the vehicle, the weapon, the building, the odd prop the scene turns on. You need no permission for a better shape in the same place and of the same size. Work the way a modeller does:

1. List the parts of the real thing and their measurements before you write a number.
2. Start with the silhouette, then two or three things that make it recognisable, then edges and joints. Stop when it reads at the size it has in the shot.
3. Write a small script that calculates the parts. Forty planks or eight spokes are a loop, not forty lines typed by hand. The script is also how you change it later.
4. `look` at it from the shot's camera and from close by, compare it with the reference, correct it. Two or three rounds are normal.

If you are a smaller model, use the wardrobe and the stock shapes below, and put your care into places, sizes and cameras.

### Solids

| `shape` | Fields | Good for |
| --- | --- | --- |
| `box` | `size` [w, h, d], `round` (radius of the edges) | furniture, walls, machines. A small `round` catches the light and looks real |
| `cylinder` | `radius`, `height`, `top` (radius at the top, 0 = cone) | posts, barrels |
| `capsule` | `radius`, `height` (whole length) | limbs, cushions, tanks |
| `sphere` | `radius`, `stretch` [x, y, z] | heads, canopies, bodies |
| `torus` | `radius`, `tube`, `arc` (radians) | rims, tyres, rings. Lies flat |
| `lathe` | `profile` [[radius, height], ...], `arc` | anything turned: cups, lamps, bottles, wheels, a plane's fuselage. Bends sharper than 40 degrees stay hard edges |
| `extrude` | `outline` [[x, y], ...], `depth`, `round` | anything cut from a sheet: wings, hulls, gables, signs, letters. The middle of the depth is at z = 0 |
| `tube` | `points` [[x, y, z], ...], `radius`, `end` (radius at the end) | handles, rails, cables, branches, legs of a chair |
| `blob` | `radius`, `rough` (0 to 1), `seed` | smoke, fire, bushes, rocks, foam |

Every part also has `pos`, `material` and, if turned, `rot` around [x, y, z]. `box`, `cylinder`, `capsule`, `sphere`, `torus` and `blob` are placed by their centre, `lathe`, `extrude` and `tube` by their own zero point. A lathe stands upright; `rot` [0, 0, -1.571] lays its top towards +x. An outline stands up like a poster; `rot` [1.571, 0, 0] lays it flat, with its y towards +z.

```json
[
  {"op": "add", "kind": "props", "item": {"id": "mug", "shape": "group", "pos": [0.2, 1.05, -1.4], "material": "gloss:#efeae0", "parts": [
    {"shape": "lathe", "profile": [[0, 0.004], [0.036, 0], [0.043, 0.01], [0.043, 0.09], [0.039, 0.09], [0.039, 0.012], [0, 0.01]], "pos": [0, 0, 0], "material": "gloss:#efeae0"},
    {"shape": "tube", "points": [[0.042, 0.072, 0], [0.068, 0.068, 0], [0.068, 0.026, 0], [0.042, 0.02, 0]], "radius": 0.006, "pos": [0, 0, 0], "material": "gloss:#efeae0"}]}},
  {"op": "add", "kind": "characters", "item": {"id": "cart", "name": "Cart", "rig": "object", "path": [{"t": 0, "v": [3, 0, 1]}], "body": [
    {"shape": "extrude", "outline": [[-0.9, 0.5], [0.9, 0.5], [1.05, 0.95], [-1.05, 0.95]], "depth": 0.8, "round": 0.02, "pos": [0, 0, 0], "material": "wood:#7a5a3c"},
    {"shape": "torus", "radius": 0.42, "tube": 0.035, "pos": [0, 0.455, 0.48], "rot": [1.571, 0, 0], "material": "#2a2624"},
    {"shape": "torus", "radius": 0.42, "tube": 0.035, "pos": [0, 0.455, -0.48], "rot": [1.571, 0, 0], "material": "#2a2624"},
    {"shape": "blob", "radius": 0.35, "rough": 0.6, "seed": 4, "pos": [0.2, 1, 0], "material": "cloth:#b9a26a"}]}}
]
```

### Model files

A mesh of your own can do what parts cannot. If you can run a script, write a `.glb` with it (Blender in the background, `trimesh`, three.js with `GLTFExporter`), bring it in with `add_file`, and use `"shape": "model"` or, for something that moves, `"model"` on a character with `rig: "object"`. In metres, y up, front towards +z, all textures inside the file, some ten thousand triangles rather than millions. Use only models you made or whose licence allows it, and say where they come from.

### People

The built-in figure (`rig: "mannequin"`) walks, sits and holds things, which a model file cannot. Dress it with `colors` and `attach`:

```json
[
  {"op": "entity", "id": "guest", "set": {"colors": {"body": "#4a5563", "face": "#d8a98a", "hair": "#2a2320", "shirt": "#e6e2d8", "tie": "#6b1f2a", "legs": "#2c3038", "hat": "#3a3330"}, "attach": ["face", "hair", "moustache", "fedora", "coat", "tie"]}}
]
```

- `attach`: `face` (eyes, brows and a mouth. Use it whenever a face matters), `hair` (short hair), `long-hair` (hair over the shoulders), `bob` (hair to the chin), `bun` (hair in a bun), `ponytail` (a low ponytail), `braid` (one braid down the back), `beard` (a full beard), `moustache` (a moustache), `glasses` (glasses), `sunglasses` (dark glasses), `eyes` (glowing eyes), `cap` (a cap with a peak), `peaked-cap` (an officer's cap), `fedora` (a hat with a brim), `beanie` (a knitted cap), `chef-hat` (a tall white hat), `helmet` (a helmet), `hood` (a hood), `jacket` (an open jacket with lapels), `coat` (a coat to the knees), `puffer` (a quilted jacket), `cloak` (a cloak), `collar` (a high closed collar), `tie` (a shirt front and a tie), `apron` (an apron), `scarf` (a scarf), `belt` (a belt), `gown` (a dress to the shins), `skirt` (a skirt to the knees), `long-skirt` (a skirt to the ankles), `boots` (high boots), `bag` (a bag across the body), `backpack` (a backpack), `tail` (a furry tail that moves), `slim` (a slim build), `heavy` (a heavy build), `no-hand-r` (leaves out the `r` hand, so that a thing held there can be a hand of your own), `no-hand-l` (the same for the `l` hand).
- `colors`: `body` (clothes, unless something below says otherwise), `torso` (chest), `arm` (sleeves), `legs` (trousers), `shoes` (shoes), `head` (skin of head and hands; with `face` it is the hair instead when the two differ), `face` (skin), `hair` (hair, brows and beard), `shirt` (what shows under a jacket), `tie` (tie), `hat` (anything on the head), `band` (the band of a hat, straps), `eyes` (glowing eyes), `tail` (tail), `apron` (apron), `scarf` (scarf), `bag` (bag).

What is still missing, a crown, armour, wings, a sword, you build as an object that sits on them: `held` with `"on": "head"`, `"chest"` or `"hips"`. The head is about 0.16 wide and 0.24 high, the chest 0.38 wide and 0.24 deep, for somebody 1.7 m tall. For a close-up of a hand doing something exact, take the figure's own hand away with `no-hand-r` and hold one you made.

If you work in this repository and a film needs more than that, improve the figure itself in `web/src/figure.ts`. Its joints have to stay where they are, because `core/evaluate.ts` calculates with them.

A better model of the same thing changes no picture somebody has already chosen, but Film Set cannot know that and marks the clips it is in. Send the change with `wording: true` and say so in its note; the person can then clear them in one go.

<!-- topic: poses -->
## Poses and movements of your own

Clips that are always there (examples in this guide make some of their own): `stand`, `walk`, `run`, `sit`, `kneel`, `crouch`, `lie`, `climb`, `jump`, `lunge`, `point`, `reach`, `carry`, `talk`, `wave`, `bow`, `lookUp`, `frozen`. There will not be more of them. For anything else make a pose for the scene:

```json
[
  {"op": "pose", "name": "pour", "pose": {"keys": [
    {"t": 0, "joints": {"spineX": 0.1, "rShX": -0.8, "rElX": -0.9, "lShX": -0.7, "lElX": -0.8, "headX": 0.25}},
    {"t": 0.8, "joints": {"spineX": 0.2, "rShX": -1.2, "rShZ": 0.2, "rElX": -0.6, "lShX": -0.7, "lElX": -0.8, "headX": 0.35}}]}},
  {"op": "pose", "name": "drum", "pose": {"loop": true, "keys": [
    {"t": 0, "joints": {"rShX": -0.9, "rElX": -1.2, "lShX": -0.9, "lElX": -0.8}},
    {"t": 0.25, "joints": {"rShX": -0.9, "rElX": -0.8, "lShX": -0.9, "lElX": -1.2}},
    {"t": 0.5, "joints": {"rShX": -0.9, "rElX": -1.2, "lShX": -0.9, "lElX": -0.8}}]}},
  {"op": "entity", "id": "mei", "set": {"actions": [{"t0": 0, "clip": "walk"}, {"t0": 2, "clip": "stand", "blend": 0.3}, {"t0": 5, "clip": "pour", "blend": 0.5}]}}
]
```

Times inside a pose start at 0 when the action starts. One key is a held pose. Several keys play once and hold the last one, or repeat with `loop`: then the last key has to equal the first.

| Joint | 0 | What other values do |
|---|---|---|
| `hipsY` | none; standing is 0.95 | height of the hips in metres for a 1.7 m body. Sitting 0.52, squatting 0.48, lying 0.14 |
| `hipsX` | upright | -1.5 lies on the back, 1.5 on the front |
| `spineX` | straight | plus leans forward, minus back |
| `headX` | level | minus looks up, plus down |
| `headY` | ahead | plus turns towards +x, minus towards -x |
| `rShX`, `lShX` | arm hangs down | minus swings it forward and up: -1.5 straight ahead, -2.9 straight up. Plus swings it back |
| `rShZ`, `lShZ` | beside the body | away from the body: plus for `r`, minus for `l` |
| `rElX`, `lElX` | arm straight | minus bends the elbow, up to -2.3 |
| `rHipX`, `lHipX` | leg straight down | minus lifts the thigh forward, -1.5 as when sitting. Plus moves it back |
| `rKnX`, `lKnX` | leg straight | plus bends the knee, up to 2.3 |

Joints you leave out stay as in standing. `r` is the arm and leg on the figure's +x side. When the figure faces the camera, that is the right side of the picture, and so it is the figure's **own left** hand. In a prompt, say "left hand" for `r`.

When the legs bend, lower `hipsY`, or the feet leave the ground. When you turn thighs, bend knees the other way by about as much, so the feet stay flat. Turn the whole person with `yaw` or `rot`, not with joints. After making a pose, `look` at three or four moments of it.

<!-- topic: example -->
## A whole scene in one go

A bridge at night: a cyclist stops, a dog looks up at her. This fills an empty scene. Read guide `scene` for what each part means.

```json
[
  {"op": "scene", "content": {
    "environment": {"background": "#141a24", "fog": {"color": "#141a24", "density": 0.02}, "exposure": 1.3},
    "set": [
      {"id": "road", "shape": "plane", "size": [40, 5], "pos": [0, 0, 0], "material": "#33363b"},
      {"id": "rail-far", "shape": "box", "size": [40, 1.1, 0.1], "pos": [0, 0.55, -2.4], "material": "metal"},
      {"id": "lamp-post", "shape": "cylinder", "radius": 0.07, "height": 4, "pos": [1.5, 2, -2.2], "material": "metal"}
    ],
    "characters": [
      {"id": "rider", "name": "Rider", "height": 1.68, "colors": {"body": "#c8a23a"}, "yaw": 1.57, "path": [{"t": 0, "v": [-9, 0.12, 0]}, {"t": 3, "v": [0, 0.12, 0], "ease": "smooth"}], "actions": [{"t0": 0, "clip": "pedal"}, {"t0": 3, "clip": "astride", "blend": 0.4}]},
      {"id": "bicycle", "name": "Bicycle", "rig": "object", "yaw": 1.57, "path": [{"t": 0, "v": [-9, 0, 0]}, {"t": 3, "v": [0, 0, 0], "ease": "smooth"}], "body": [
        {"shape": "cylinder", "radius": 0.34, "height": 0.04, "pos": [0, 0.34, 0.52], "rot": [0, 0, 1.57], "material": "#1c1d20"},
        {"shape": "cylinder", "radius": 0.34, "height": 0.04, "pos": [0, 0.34, -0.52], "rot": [0, 0, 1.57], "material": "#1c1d20"},
        {"shape": "box", "size": [0.04, 0.04, 0.9], "pos": [0, 0.62, 0], "material": "#8c2f2f"},
        {"shape": "box", "size": [0.5, 0.04, 0.04], "pos": [0, 1.02, 0.42], "material": "#8c2f2f"},
        {"shape": "box", "size": [0.14, 0.05, 0.26], "pos": [0, 0.86, -0.22], "material": "#1c1d20"}]},
      {"id": "dog", "name": "Dog", "rig": "object", "yaw": -1.57, "path": [{"t": 0, "v": [1.7, 0, 0.2]}], "body": [
        {"shape": "box", "size": [0.22, 0.24, 0.6], "pos": [0, 0.42, 0], "material": "#7c6a55"},
        {"shape": "sphere", "radius": 0.13, "pos": [0, 0.66, 0.34], "material": "#7c6a55"},
        {"shape": "cylinder", "radius": 0.04, "height": 0.32, "pos": [0.07, 0.16, 0.22], "material": "#7c6a55"},
        {"shape": "cylinder", "radius": 0.04, "height": 0.32, "pos": [-0.07, 0.16, 0.22], "material": "#7c6a55"},
        {"shape": "cylinder", "radius": 0.04, "height": 0.32, "pos": [0.07, 0.16, -0.22], "material": "#7c6a55"},
        {"shape": "cylinder", "radius": 0.04, "height": 0.32, "pos": [-0.07, 0.16, -0.22], "material": "#7c6a55"}]}
    ],
    "poses": {
      "pedal": {"loop": true, "keys": [
        {"t": 0, "joints": {"hipsY": 0.86, "spineX": 0.45, "headX": -0.3, "rShX": -1.2, "lShX": -1.2, "rElX": -0.2, "lElX": -0.2, "rHipX": -1.3, "rKnX": 1.4, "lHipX": -0.5, "lKnX": 0.5}},
        {"t": 0.4, "joints": {"hipsY": 0.86, "spineX": 0.45, "headX": -0.3, "rShX": -1.2, "lShX": -1.2, "rElX": -0.2, "lElX": -0.2, "rHipX": -0.5, "rKnX": 0.5, "lHipX": -1.3, "lKnX": 1.4}},
        {"t": 0.8, "joints": {"hipsY": 0.86, "spineX": 0.45, "headX": -0.3, "rShX": -1.2, "lShX": -1.2, "rElX": -0.2, "lElX": -0.2, "rHipX": -1.3, "rKnX": 1.4, "lHipX": -0.5, "lKnX": 0.5}}]},
      "astride": {"keys": [{"t": 0, "joints": {"hipsY": 0.84, "spineX": 0.2, "headX": 0.2, "rShX": -1, "lShX": -1, "rElX": -0.3, "lElX": -0.3, "rShZ": 0.1, "lShZ": -0.1}}]}
    },
    "lights": [
      {"id": "night", "type": "sky", "color": "#8ea4c8", "ground": "#2a2d33", "intensity": 1.1},
      {"id": "lamp", "type": "point", "color": "#ffd9a0", "intensity": 30, "pos": [1.5, 3.9, -1.8], "distance": 14, "decay": 1.7}
    ],
    "shots": [
      {"id": "S1", "t0": 0, "t1": 4, "desc": "A cyclist comes out of the dark and stops under a lamp. A dog stands in her way.", "camera": {"fov": 34, "pos": {"keys": [{"t": 0, "v": [0.5, 1.4, 6.5]}]}, "look": {"keys": [{"t": 0, "v": [-2.5, 1, 0]}, {"t": 3.2, "v": [0.5, 0.9, 0]}]}}, "notes": {"lighting": "One pool of warm light, everything else blue and dim."}},
      {"id": "S2", "t0": 4, "t1": 7, "desc": "The dog looks up at her. She waits.", "camera": {"fov": 26, "pos": {"keys": [{"t": 4, "v": [3.4, 0.7, 1.6]}]}, "look": {"keys": [{"t": 4, "v": [0.6, 0.95, 0]}]}}}
    ]
  }}
]
```

<!-- topic: generate -->
## From previs to a signed shot

Usually you make the clips, with a tool of your own: an MCP server of a video platform, or an API. Film Set says what to make, keeps track, and lets people decide. If the person attached a service to Film Set itself (a private API, a model on this computer, ComfyUI, see `docs/PROVIDERS.md`), `generate_with_provider` calls it for an accepted request and takes the result in.

1. `read_playbook`: what this project has learned about models and prompts.
2. `get_redo_plan`: pieces a model can make in one go. With `shots` it plans only those: that is how somebody asks for "only these shots again". `redo` are the shots that need it; the rest ride along and keep their old take. `tooLong` or `tooShort` means the division into segments has to change first. A piece out of the middle of a clip has to match the old take on both sides, in faces, light, movement and sound. When it probably will not, propose the whole clip again, with both costs, and let the person choose.
3. `export_reference` with the shots of one piece. You get the previs, a sheet with one frame per shot, the prompt, and the reference files with their numbers. Look at the sheet. If something under `undecided` matters, ask its owner before anything is spent. `nothingWritten` lists the departments that said nothing about a shot: a model fills every gap by itself, so an empty one should be meant. `models` says which model takes the piece and what is too long for it.
4. `request_generation` with the exact prompt, the reference files and an honest cost. `count` asks for several alternatives at once. Then stop and wait: only when `get_request` says `accepted` may you spend anything. A listener tells you when it was answered.
5. Generate, at the length `t1 - t0` and in the shape `aspect`. Set the shape in the tool as well: many make a wide picture unless told otherwise. Upload the previs first, then the references in the order given. The name labels in the previs only say who is who; the prompt tells the model to leave them out. Some clips come back with the names in the picture all the same. Then, and for upright clips from the start, export with `labels: false` and say in the notes of the segment which colour is who.
6. Put the file in `projects/<project>/inbox/` and call `register_take`. Say where it was made in `via`, like "LibTV MCP" or "ComfyUI on this computer", and name the take it repairs in `patches`. It finds the cuts and gives you a sheet. Tick off `shouldShow` shot by shot: is everyone there, only once, in the right place, in the right clothes? Report every warning, and leave everything that looks wrong as a `comment` on the take at its second.
7. People review one generation as a whole clip, the way it came back, and choose one main take for it. Single shots can come from another take, picture and sound together. Leave a `comment` with `segment` when it is about the whole clip, with `shot` when it is about one. Exact cuts are the editor's work, later. With a lent `review` permission you may use `recommend_take` to put together a rough cut, `put_take_aside` with a reason, and `confirm_cuts` when a cut was found in the wrong place. You can never sign.
8. `add_lesson` when you learned something that helps next time.

If a request is declined, read the answer, change what it asks for, and ask again. Never look for another way to the same result.

`export_edit` builds the package for the editor when every shot has a take. It needs the `organize` permission.

### Pictures of people and places

Under **People, places, look** a person can ask you to prepare the art: read the scenes, list the people, places and things that need a picture, and make a `setting` for each. Asking for pictures that cost something goes through the same approval as clips. Put a finished picture into the inbox, `add_file` with kind `picture` and a `name` that says what it shows (`hall-towards-windows`), add the file to `images` of the setting, and write the same in `views`. A place needs its main view and the other directions; an animal, a vehicle or an important prop needs its front and its side. People open it large and write notes on it; those reach you as instructions. A changed picture is a new file and a new entry, so the finished shots that show it are marked.

<!-- topic: revise -->
## When the script changes

A new version of the script touches a few scenes and leaves the rest alone. Find those few, and keep everything else exactly as it is: people have signed it, and it was paid for.

1. **Read both.** The new script is in the material of the project; `get_instructions` says where, or the person tells you in words what is different. Then `get_project` for all scenes, and `get_scene` for each one that may be touched.
2. **Compare scene by scene.** Go by what happens in a scene and not by its number: a new script is often numbered differently. For every scene say one of these: the same, other words, other action, new, gone, moved.
3. **Show the person the list and wait.** Per scene: what changes, which clips would be out of date, and what those cost before. `answer_instruction` with `asking`. Change nothing until they agree.
4. **Change only what the script changes**, scene by scene, with the id of the instruction in every call, so each step can be taken back.
5. `look` at every shot you touched, then answer with `done`: what is different, which clips need a redo, and what you left alone on purpose. Making them again is a request of its own (guide `generate`).

What to use for what:

| In the new script | What you do |
|---|---|
| The scene has another title or summary | `edit_film` with `{"type":"sceneSet","scene":"s02","set":{"name":"...","synopsis":"..."}}` |
| Any change in a scene | First the text: `change` with `breakdown` and `script`, and `people` and `things` if somebody or something is new or gone (guide `breakdown`) |
| Other lines | `change` with `shot.set` and `lines`. Then `get_voices`: do the new lines still fit their shots? |
| Other action | `desc`, `notes` and the previs of those shots. Start from what is there and do not rebuild the scene |
| A new moment inside a scene | `shot.add` with `"push": true`, then put it into a segment |
| A moment is gone | `shot.remove` with `"close": true` |
| A new scene | `edit_film` with `sceneAdd` and `after`; `same_place_as` copies the set of another scene |
| A scene is gone | `edit_film` with `{"type":"sceneSet","scene":"s02","set":{"omitted":true}}`. It stays with everything in it and can come back |
| Scenes are in another order | `edit_film` with `sceneMove`. `renumberScenes` only if the person wants new numbers: they may be written down elsewhere |
| A person or place looks different in the whole film | change its `setting` once. Every shot that shows it is marked |

A line that changed and a pause that became longer:

```json
[
  {"op": "shot.set", "shot": "S2", "set": {"lines": [{"who": "guest", "text": "Is there any tea left?"}, {"who": "mei", "text": "There was."}]}},
  {"op": "shot.time", "shot": "S2", "t0": 3, "t1": 6.5, "ripple": true}
]
```

If only the spelling or the punctuation changed, pass `wording: true`: the clips can stay.

### The film itself

Its name, picture shape, frame rate, currency and notice are changed with `edit_film` and `{"type":"film","set":{"name":"..."}}`. You may do that when a person who manages the project asked for it in an instruction: pass the id of that instruction. When they asked in the chat, let them write it in the page, or change it themselves under **More > Manage project**. The picture shape stays as it is once a clip was made.

Only people delete scenes and projects, on the same page. What they delete is put aside and can be brought back there. When a scene is gone from the script, use `omitted`, and mention that they can delete it if they want it out of the list.
