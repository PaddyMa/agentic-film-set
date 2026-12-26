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

**Every note belongs to one version:** to a take, or to a version of the previs. The page shows it only there. `on` in `get_instructions`, `get_scene` and `get_shot` says which. A mistake in take 1 is not a mistake in take 2, so check before you carry a note over, and name the take when you write one yourself.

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

A note on the previs is simpler: change the previs, and say which takes are out of date because of it. When you answer `done`, the clips you changed get their next version by themselves, and the one before is kept: the person can put both side by side (guide `assets`).

The person then keeps it or takes it back. If they write more, the instruction is `waiting` again, with the conversation in it.

**Every note gets its answer in the page, right after its work is done, one by one.** Also when you already talked about it in the chat: the person sees in the page what is still open, and so does the next agent. Read notes with `get_instructions`, not from the files of the project, so that nobody takes up the same one twice.

Do what was asked and nothing beside it. If you see something else that is wrong, say so in the answer.

When the script changed, or somebody wants the film itself different (its name, its shape, scenes added, cut or moved), read guide `revise`.

## Starting a film from nothing

1. If the person made the project in the page, `get_instructions` holds `start`: their material with its places on this computer, and their wishes. Read all of it. What says `readOnly` you only read, there; what you need from it goes into `inbox/` as a copy, then `add_file`. If there is no project yet: `create_project`, and the person opens it at the address it returns. Some page has to be open anyway: it draws the pictures you check your work with.
2. **Break the script down**, guide `breakdown`: scenes, people, places and things, for the whole film, with `propose_scenes`. It appears in the page. Then answer the instruction, with `asking` if you need something, and **wait**. If they want it different, propose again. When they agree, all of it exists in the project, and a new instruction says what to build. Usually it is the first scene: divide it into clips and shots, finish its previs, and show it before you go on. A scene that comes later: `edit_film` with `sceneAdd`.
3. Set the look, the people and the places: `change` with `setting` and `asset`. They hold for every scene.
4. For each scene decide how much previs it needs:
   - **3D**: stand-ins for the people, blocks or models for the place, and cameras. Best for geography, for movement through a room, and for anything with several people. Read guide `scene`.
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

Walking is about 1.3 m/s, running 4 to 6. A stand-in simply glides along its path, and that is right: the prompt says that it walks. Do each move once. Do not let anybody stop dead in the middle, or rock, nod or sway in a loop: the clip would do the same.

### How fast the camera feels

People judge a camera by how fast the **picture** moves. Metres per second do not say: the same push is quick between pillars and slow across a desert. `camera_speed` measures it, in percent of the picture's width per second, and sets it.

- "A bit slower": `do: "set"`, the shot, `factor: 0.85`. "As fast as shot A": `like: "A"`. Speeding up or braking: two or three `speeds`, like `[{"at": 0, "speed": 5}, {"at": 1, "speed": 14}]`.
- `hold: "end"` keeps the last picture where it is, for a push that has to arrive somewhere. Otherwise the first picture stays.
- When the way is too short for the speed, the tool says after how many seconds the camera would stand still. Make the shot shorter, give the camera a longer way, or let it go on in a straight line with `extend`. Then look for walls.
- Shots that are cut against each other should not differ much unless it is meant. `do: "read"` gives all of them at once. Report the numbers before and after, so that the next note can be answered with a number.

It is kept as `pace` in the camera, a few points over the keys. The person can pull the same points in the page, under "Adjust by hand". For one even move, set both keys of `pos` to where the shot begins and ends, and leave the rest to the pace.

### Every change

`change` takes a list. These run in order; later ones may use what earlier ones made.

**People, places, things the whole film knows** (the scene does not have to use them yet)

```json
[
  {"op": "asset", "asset": {"id": "mei", "kind": "character", "name": "Mei", "figure": {"rig": "mannequin", "height": 1.62, "colors": {"body": "#a8323a"}, "attach": ["pillar"]}}},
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
- Outdoors give `environment` a `sky`: `{"top": "#5b7fa6", "horizon": "#d9c9a8"}`. Without `horizon` it takes the colour of the fog, and the ground runs into the sky without an edge. Metal and glass mirror it, so it helps indoors too.
- **Shapes**: `plane` (`size` [w, d], lies flat), `disc` (`radius`), any solid (`box` with `size` [w, h, d], `cylinder` with `radius` and `height`, `sphere` with `radius`, and six more in guide `models`), `group` (`parts`: up to 400 solids placed relative to the group) and `model` (`file` from `add_file`, `size` it is scaled to fit into, standing on `pos`).
- **Materials**: a colour like `#8d8f92`; a finish with a colour: `glow:#ffcc66` for something that shines by itself (a sign, a screen, fire), `metal:`, `gloss:`, `glass:` (see-through), `cloth:`, `mist:` (soft and see-through at its edges: many overlapping `blob`s or `sphere`s of it are fog, smoke or dust), `wood:`, `planks:`, `plaster:`, `concrete:`, `tiles:`, `grass:`; or a built-in one: `brick`, `cobble`, `wood`, `planks`, `plaster`, `concrete`, `tiles`, `grass`, `metal`, `puddle`. Textures keep their real size; `repeat` [x, y] tiles them that often instead.
- `rot` turns around [x, y, z].
- **Lights**: `sky` (from everywhere), `sun` (`pos`, `target`; `disc`: how many degrees wide it stands in the sky, 0.5 is ours, only with an `environment.sky`; `area`: how many metres around `target` it throws shadows, for big sets), `point` (`pos`, `distance`, `decay`), `spot` (`pos`, `target`, `angle`), `beam` (a visible ray `from` one character or prop `to` another, with `height`, `width` and `visible: [t0, t1]`). Every scene needs a `sky` or it is black. Keep it bright enough to read the previs, also at night. Lights are only for the picture: say in `notes` on the `lighting` layer what the light should be like, or the prompt knows nothing of it. `level` keyframes change a light over time: 1 is its full `intensity`, 0 is off. A `beam` has no `level`.
- Set pieces stand still. Props can fall once: `"fall": {"t0": 2, "dur": 0.5, "pos": [...], "rot": [...]}`. Anything that moves on its own, such as a car, a bird or a door, is a character with `rig: "object"` and `body` (a list of parts) or `model`.

Block the scene with simple shapes first and get places, sizes and cameras right. For a clip that is enough: rough shapes with the right size, place and outline. When a thing needs more than that, guide `models` says how.

**People are stand-ins**

A video model copies everything it can see in the previs, also what you did not mean: a figure that rocks to show laughter gives you actors who rock, a stiff arm gives a stiff arm, half-finished clothes end up in the picture. So a person in the previs is a `pillar`: one post and a head with a bump for the face, in one colour. It shows where somebody stands, which way they go, where they face and look, and when it cuts, and nothing else. **What they do with their hands, faces and bodies goes into the words of the shot.**

- Give everybody `"attach": ["pillar"]`, a colour of their own that is easy to tell from the others, and their real height. The prompt then says by itself who is which colour, and that these are real people.
- No `actions`, except `sit`, `kneel`, `crouch` or `lie` for somebody who is lower in the picture, and `stand` when they get up. When somebody has to lean in for the framing, make a pose with one key and only `spineX`. No gestures, no fights, no pulling, no laughing, no loops.
- Drawn and animated looks are close to a grey model, so the model itself gets into the picture more easily. Say in the prompt what the finished surface is like, keep the first try short and cheap, and look at it before you go on.
- The same goes for crowds. Say in the shot what the people in the back do, or they may stay posts.
- Jointed figures with clothes and poses are for **still pictures**, where the previs is the composition, and for a clip when a person asks for them. Guide `models` has them. `actedInThePrevis` in `export_reference` names people whose gestures a model would copy.

This comes from clips made in December 2026 with several models. It is a rule of experience, so if a new model does better with something else, write that into the playbook.

```json
[
  {"op": "add", "kind": "characters", "item": {"id": "mei", "path": [{"t": 0, "v": [-2.5, 0, -2.2]}, {"t": 2, "v": [0.3, 0, -2.2], "ease": "linear"}], "rot": [{"t": 1.8, "v": [0, 1.57, 0]}, {"t": 2.3, "v": [0, 0, 0]}]}},
  {"op": "add", "kind": "characters", "item": {"id": "guest", "name": "Guest", "height": 1.75, "colors": {"body": "#3f6fb5"}, "attach": ["pillar"], "yaw": 3.14, "path": [{"t": 0, "v": [0.3, 0, -0.6]}]}}
]
```

Somebody from the library brings their figure along; you give only `id` and `path`. `yaw` for someone who keeps facing one way, `rot` keyframes for someone who turns. `headTurn` keyframes `[{"t", "v": [radians]}]` turn only the head. `visible: [from, to]` shows them for a while. `rig: "none"` is for someone who is only named. Whoever is not from the library needs a `name`.

**Things people carry**

A small thing that somebody only takes or puts down stays where it is, and the words say what happens to it. When it has to be seen travelling through the picture, fix it to the person:

```json
[
  {"op": "add", "kind": "characters", "item": {"id": "cup", "name": "Cup", "rig": "object", "body": [{"shape": "cylinder", "radius": 0.045, "height": 0.09, "pos": [0, 0.045, 0], "material": "#e8e4dc"}],
    "path": [{"t": 0, "v": [0.3, 1.05, -1.6]}], "held": [{"t0": 5.5, "t1": 7, "by": "mei", "on": "chest", "offset": [0.1, -0.1, 0.3]}]}}
]
```

While it is `held` it goes along with the person and turns with them. `on` is `"head"`, `"chest"` or `"hips"`, and `offset` is measured from there to the point the thing stands on, seen from the person: x to their `r` side, y up, z ahead. Before and after, it follows its `path`.

A jointed figure in a still picture has hands: `"hand": "r"`, `"l"`, or `"both"` for the middle between them, instead of `on`. `look` returns where every hand is: let the thing lie there, or change the pose until the hand reaches it.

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
  {"op": "shot.add", "shot": {"id": "S1", "t0": 0, "t1": 3, "desc": "Mei walks in behind the counter, wiping her hands on her jacket, slows down when she sees who it is, and stops in front of him. The guest does not get up; his fingers stay around the cup.", "camera": {"fov": 32, "pos": {"keys": [{"t": 0, "v": [-1.6, 1.5, 2.6]}]}, "look": {"follow": "mei", "axes": "x", "offset": [0, 1.2, -2]}}}},
  {"op": "shot.add", "shot": {"id": "S2", "t0": 3, "t1": 5, "desc": "Over the guest's shoulder: she holds his eyes, breathes in through her nose, and answers without moving her head.", "camera": {"fov": 23, "pos": {"keys": [{"t": 3, "v": [0.85, 1.65, 0.3]}]}, "look": {"lookAt": "mei.head"}}}},
  {"op": "shot.add", "shot": {"id": "S3", "t0": 5, "t1": 8, "desc": "Close on her hands: she wraps a cloth around the handle, lifts the kettle with the weight in her wrist, and turns to the cup.", "camera": {"fov": 18, "pos": {"keys": [{"t": 5, "v": [1.5, 1.5, 0]}, {"t": 8, "v": [1.3, 1.4, -0.3]}]}, "look": {"keys": [{"t": 5, "v": [0.5, 1.1, -1.6]}]}}}},
  {"op": "shot.notes", "shot": "S2", "layer": "blocking", "text": "She has decided already. Nothing moves but her eyes."},
  {"op": "segments", "segments": [{"id": "G1", "name": "Arrival", "shots": ["S1", "S2"]}, {"id": "G2", "name": "The kettle", "shots": ["S3"]}]}
]
```

A camera has `pos` and `look`. Each is one of:

- `{"keys": [...]}`: fixed or moving on its own path.
- `{"follow": "mei", "offset": [0, 1.6, 3]}`: keeps this distance. With `"axes": "x"` it follows only along x, and the other numbers are fixed positions.
- `{"lookAt": "mei"}` or `{"lookAt": "mei.head"}`, for `look`.

`desc` says what happens. `notes` hold what the picture cannot show: intention, mood, what matters. Both go into the prompt, one after the other, so do not say the same thing twice. Write them for somebody who has not seen the previs.

**Acting goes into the words.** The stand-ins do not act, so `desc` has to say what everybody does. Write it like a director who can only talk about what one sees:

- **Bodies, not feelings.** Not "she is furious", but "her palm comes down on the table, she is on her feet before the cup stops rattling". What sets it off, the movement with its weight, how it runs out, and straight on to the next.
- **Everybody has something to do**, also those who listen: "he keeps his eyes on the cup and turns it by the handle". Each in their own way and at their own moment. For people in the back one short line is enough: where they look, one small reaction.
- **As much as fits.** Two or three seconds hold one action or one reaction. A whole clip goes from what sets it off to what comes of it, with a beat at the end.
- **Say what should happen**, and be exact: which hand, which sleeve, what of. "Natural small movements" says nothing. Keep a "do not" for a real risk.
- **Light too.** From where, how hard, how dark the shadows are: `notes` on `lighting`. Otherwise the clip gets the flat light of the previs.

Shots follow each other without overlapping. **Segments** hold whole shots in story order, and every shot belongs to exactly one. A shot too long for one generation is split into two, the second with `"continues": true`.

**What people say**

```json
[
  {"op": "shot.set", "shot": "S2", "set": {"lines": [{"who": "guest", "text": "Is there tea?"}, {"who": "mei", "text": "There was."}]}},
  {"op": "shot.notes", "shot": "S2", "layer": "sound", "text": "Rain on the windows, a kettle about to boil. No music."}
]
```

`lines` go into the prompt with the speaker's name, so do not repeat them in `desc`. A line starts right after the one before it; give it `t` (scene time) to place it yourself. The previs is played with stand-in voices, so everybody can hear whether a line fits its shot: `get_voices` lists the lines with their timing problems, `record_voices` records what is missing. Give a person a voice with `voice` in their `asset`, for example `{"voice": "Microsoft Zira Desktop"}`. Computer voices speak slower than actors: a small overrun is a hint, not a mistake.

- **Tone.** `"tone": "whispering"` on a line, in a word or two of the language of the line. It goes into the prompt, and to the voice if that can do it: `get_voices` lists `tones` per voice, and those exact words work best.
- **Which voice.** Choose by age, manner and language, not by the first name in the list. `try_voice` makes a sample; offer two or three for a leading part and let the person choose by ear.
- **Only Windows speech there?** Say once that Google and Azure have natural voices with a free monthly amount, and offer to go through `docs/VOICES.md`. The person makes the key and puts it into an environment variable. Never ask for a key in the chat, and do not read one.
- **The free amount.** Film Set counts the characters. When `usage` comes near `free`, say so. Past it only a person who may spend can record, in the page.

**Changing what is there**

```json
[
  {"op": "entity", "id": "lamp", "set": {"intensity": 10, "color": "#ffb060"}},
  {"op": "entity", "id": "counter", "set": {"pos": [0, 0.525, -1.4]}},
  {"op": "shot.camera", "shot": "S2", "camera": {"fov": 26, "pos": {"keys": [{"t": 3, "v": [0.9, 1.6, 0.4]}]}, "look": {"lookAt": "mei.head"}}},
  {"op": "shot.set", "shot": "S1", "set": {"desc": "Mei comes in from the left with quick short steps, puts one hand on the counter, and stops in front of her guest."}},
  {"op": "shot.time", "shot": "S2", "t0": 3, "t1": 6, "ripple": true},
  {"op": "shot.add", "push": true, "shot": {"id": "S2b", "t0": 6, "t1": 7.5, "desc": "The guest looks down at the counter and pushes the cup away with one finger.", "camera": {"fov": 23, "pos": {"keys": [{"t": 6, "v": [-0.7, 1.5, -2.6]}]}, "look": {"lookAt": "guest.head"}}}},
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

`look` draws one picture from the middle of each shot. That hides a lot: for anything that moves, ask for the beginning and the end too, with `at`. `look` with `view: "top"` shows the plan with the camera in it; `around: [x, z, radius]` keeps far-away things from making the room small. Look for: feet on the ground, nobody inside a wall or a table, faces towards the camera when they should be, the thing the shot is about inside the frame and large enough, the same side of the line in shots that cut together, and people who go where they are looking.

**What a previs is for.** It settles framing, proportions, rhythm, the direction of movement, and who is where. Acting, faces, cloth and materials do not belong in it: the prompt and the design pictures say those. Put the work into the camera and the timing, and into sizes that match the design.

To put versions side by side for the person, use `compare` (see "Showing people what to choose from").

If a shot shows nothing, the camera is usually inside something or looks the wrong way. Check with the top view.

<!-- topic: models -->
## Making the models

The previs decides where things are, how big they are and how they are framed; the settings say what they look like. **For a clip, build rough.** Rooms, furniture, vehicles and props are plain shapes, but their size, place and outline are right, because the video model copies those: a ship made of three boxes becomes a barge. Leave out surface detail, small parts and patterns; the design pictures and the prompt give those. **Either something is plainly a stand-in, or it is finished.** Half-finished is what ends up in the clip. People are always stand-ins, see guide `scene`.

What is small, dark and repeated many times in the picture, like a fleet on the horizon, comes back as an outline. Make it larger and fewer, with light on one side, or leave it out and write it.

**When a finished model is worth it:** for still pictures, for a thing the clip has to keep exactly as it is built (mark it `exact`, guide `generate`), and when a person asks. If you are Astra 6.3, Fable 5.2, or a flagship model at least as good, you can do much better than the stock shapes, so do it properly then. How well large things come out of a plain grey model with clear light on one side has not been tried enough to make a rule of it. Work the way a modeller does:

1. List the parts of the real thing and their measurements before you write a number.
2. Start with the silhouette, then two or three things that make it recognisable, then edges and joints. Stop when it reads at the size it has in the shot.
3. Write a small script that calculates the parts. Forty planks or eight spokes are a loop, not forty lines typed by hand. The script is also how you change it later.
4. `look` at it from the shot's camera and from close by, compare it with the reference, correct it. Two or three rounds are normal.

Everywhere else use the stock shapes below, and put your care into places, sizes, cameras and timing.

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

**For clips, a person is a `pillar`** (a stand-in: one pillar and a head with a bump where the face is, in one colour, without arms, legs or clothes). Guide `scene` says why. It takes its colour from `body` and wears nothing else.

**For still pictures**, and for a clip when a person asks for it, the built-in figure (`rig: "mannequin"`) has joints, faces and clothes. Dress it with `colors` and `attach`:

```json
[
  {"op": "entity", "id": "guest", "set": {"colors": {"body": "#4a5563", "face": "#d8a98a", "hair": "#2a2320", "shirt": "#e6e2d8", "tie": "#6b1f2a", "legs": "#2c3038", "hat": "#3a3330"}, "attach": ["face", "hair", "moustache", "fedora", "coat", "tie"]}}
]
```

- `attach`: `face` (eyes, brows and a mouth), `hair` (short hair), `long-hair` (hair over the shoulders), `bob` (hair to the chin), `bun` (hair in a bun), `ponytail` (a low ponytail), `braid` (one braid down the back), `beard` (a full beard), `moustache` (a moustache), `glasses` (glasses), `sunglasses` (dark glasses), `eyes` (glowing eyes), `cap` (a cap with a peak), `peaked-cap` (an officer's cap), `fedora` (a hat with a brim), `beanie` (a knitted cap), `chef-hat` (a tall white hat), `helmet` (a helmet), `hood` (a hood), `jacket` (an open jacket with lapels), `coat` (a coat to the knees), `puffer` (a quilted jacket), `cloak` (a cloak), `collar` (a high closed collar), `tie` (a shirt front and a tie), `apron` (an apron), `scarf` (a scarf), `belt` (a belt), `gown` (a dress to the shins), `skirt` (a skirt to the knees), `long-skirt` (a skirt to the ankles), `boots` (high boots), `bag` (a bag across the body), `backpack` (a backpack), `tail` (a furry tail that moves), `slim` (a slim build), `heavy` (a heavy build), `no-hand-r` (leaves out the `r` hand, so that a thing held there can be a hand of your own), `no-hand-l` (the same for the `l` hand).
- `colors`: `body` (clothes, unless something below says otherwise), `torso` (chest), `arm` (sleeves), `legs` (trousers), `shoes` (shoes), `head` (skin of head and hands; with `face` it is the hair instead when the two differ), `face` (skin), `hair` (hair, brows and beard), `shirt` (what shows under a jacket), `tie` (tie), `hat` (anything on the head), `band` (the band of a hat, straps), `eyes` (glowing eyes), `tail` (tail), `apron` (apron), `scarf` (scarf), `bag` (bag).

- **The fine figure.** Any of these makes a sculpted person with one body that bends, a real face, fingers that close around what they hold, and clothes with folds. In a still picture use it for everybody who is seen closer than from head to foot, and take `crowd` for the many behind them. It wears everything above except `tie`, `scarf`, `puffer`, `bag`, `backpack` and `tail`. `fine` (a sculpted body and face), `crowd` (the same with little detail, for the many in the back), `woman` (a woman's build), `old` (lines in the face), `waves` (long wavy hair), `curls` (short curly hair), `cropped` (hair cut close to the head), `short-beard` (a short beard), `goatee` (a beard around the mouth), `robe` (a full dress to the floor), `tunic` (a loose shirt over the hips), `open` (the jacket or coat stands open), `loose` (wide sleeves), `silk` (the cloth shines), `sleeveless` (bare arms), `short-sleeves` (sleeves to the middle of the upper arm), `rolled-sleeves` (sleeves rolled up to the elbow), `hanging-sleeves` (panels that hang from the arms to the ground), `low-neck` (a low neckline), `panel` (a long panel down the front of a dress), `torn` (a dress torn off at the knee), `short-trousers` (trousers to the calf), `buttons` (two rows of buttons), `wide-belt` (makes the belt wide), `jewels` (stones and a border on chest and belt), `sash` (a band across the chest), `shawl` (a cloth over one shoulder and around the hips), `cape` (a cape over one shoulder), `mantle` (a wide stiff collar over the shoulders), `veil` (a veil from the head to the ground), `epaulettes` (shoulder boards with a fringe), `breastplate` (a plate on chest and back), `bracers` (plates on the forearms), `armor` (plates from neck to foot), `visor` (a closed helmet with a dark face), `gloves` (gloves), `barefoot` (bare feet), `sandals` (sandals), `headband` (a band around the head), `headscarf` (a cloth around head and neck), `circlet` (a thin crown of leaves), `crown` (a broad crown), `goggles` (goggles pushed up on the forehead).
- Colours only the fine figure uses: `trim` (borders, buttons, buckles, crowns), `cape` (cape and cloak), `sash`, `shawl`, `armor` (plates), `jewel` (stones), `iris` (the colour of the eyes), `gloves`, `panel` (the panel of a dress), `sleeves` (hanging sleeves), `skirt` (when it differs from the top), `veil`.

What is still missing, wings, a sword, a mask, you build as an object that sits on them: `held` with `"on": "head"`, `"chest"` or `"hips"`. The head is about 0.16 wide and 0.24 high, the chest 0.38 wide and 0.24 deep, for somebody 1.7 m tall. For a close-up of a hand doing something exact, take the figure's own hand away with `no-hand-r` and hold one you made.

If you work in this repository and a film needs more than that, improve the figure itself in `web/src/figure.ts` (simple) or `web/src/person.ts` (fine). Its joints have to stay where they are, because `core/evaluate.ts` calculates with them.

A better model of the same thing changes no picture somebody has already chosen, but Film Set cannot know that and marks the clips it is in. Send the change with `wording: true` and say so in its note; the person can then clear them in one go.

<!-- topic: poses -->
## Poses and movements of your own

For still pictures, and for a clip when a person asks for it. In the previs of a clip people are stand-ins without gestures (guide `scene`): a pose there is copied into the clip, and a loop most of all.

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
  {"op": "entity", "id": "mei", "set": {"attach": ["face", "hair"]}},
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
      {"id": "rider", "name": "Rider", "height": 1.68, "colors": {"body": "#d8a92a"}, "attach": ["pillar"], "yaw": 1.57, "path": [{"t": 0, "v": [-9, 0.12, 0]}, {"t": 3, "v": [0, 0.12, 0], "ease": "smooth"}], "gaze": [{"t": 3, "at": "dog"}]},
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
    "lights": [
      {"id": "night", "type": "sky", "color": "#8ea4c8", "ground": "#2a2d33", "intensity": 1.1},
      {"id": "lamp", "type": "point", "color": "#ffd9a0", "intensity": 30, "pos": [1.5, 3.9, -1.8], "distance": 14, "decay": 1.7}
    ],
    "shots": [
      {"id": "S1", "t0": 0, "t1": 4, "desc": "A cyclist rides out of the dark, bent low over the handlebars. She sees the dog in her way, brakes hard, and puts one foot down under the lamp.", "camera": {"fov": 34, "pos": {"keys": [{"t": 0, "v": [0.5, 1.4, 6.5]}]}, "look": {"keys": [{"t": 0, "v": [-2.5, 1, 0]}, {"t": 3.2, "v": [0.5, 0.9, 0]}]}}, "notes": {"lighting": "One pool of warm light, everything else blue and dim."}},
      {"id": "S2", "t0": 4, "t1": 7, "desc": "The dog lifts its head and looks up at her, ears forward. She breathes out, her shoulders come down, and she lets go of the brake.", "camera": {"fov": 26, "pos": {"keys": [{"t": 4, "v": [3.4, 0.7, 1.6]}]}, "look": {"keys": [{"t": 4, "v": [0.6, 0.95, 0]}]}}}
    ]
  }}
]
```

<!-- topic: generate -->
## From previs to a signed shot

Usually you make the clips, with a tool of your own: an MCP server of a video platform, or an API. Film Set says what to make, keeps track, and lets people decide. If the person attached a service to Film Set itself (a private API, a model on this computer, ComfyUI, see `docs/PROVIDERS.md`), `generate_with_provider` calls it for an accepted request and takes the result in.

1. `read_playbook`: what this project has learned about models and prompts.
2. `get_redo_plan`: pieces a model can make in one go. With `shots` it plans only those: that is how somebody asks for "only these shots again". `redo` are the shots that need it; the rest ride along and keep their old take. `tooLong` or `tooShort` means the division into segments has to change first. A piece out of the middle of a clip has to match the old take on both sides, in faces, light, movement and sound. When it probably will not, propose the whole clip again, with both costs, and let the person choose.
3. `export_reference` with the shots of one piece. You get the previs, its first and last frame, a sheet with one frame per shot, the prompt, and the reference files with their numbers; and in numbers `cuts`, `spare`, and for each shot the camera, how large people are in the picture and when each line is said. `openNotes` are notes nobody has answered yet: deal with them before money is spent. Look at the sheet. If something under `undecided` matters, ask its owner before anything is spent. `nothingWritten` lists the departments that said nothing about a shot: a model fills every gap by itself, so an empty one should be meant. `models` says which model takes the piece and what is too long for it. Some platforms only take whole seconds: export with `seconds`, so that previs and clip are equally long.
   Say what the model may copy. A grey figure in a black shirt has been drawn as a guard's uniform before. `{"op": "copy", "marks": {"window": "exact", "guard": "place"}}` writes it into the prompt: `exact` = shape and proportions as in the previs, `place` = a stand-in, only position, size and movement. The person can set the same in the page. `actedInThePrevis` names people who gesture in the previs: make them stand-ins and put the acting into the words, unless a person wants exactly that.
   Read the prompt once as somebody who knows nothing of the film. Does it say what everybody does, second by second, and where the light comes from? If not, write it into `desc` and `notes` and export again.
4. `request_generation` with the exact prompt, the reference files and an honest cost. `count` asks for several alternatives at once. Then stop and wait: only when `get_request` says `accepted` may you spend anything. A listener tells you when it was answered.
5. Generate, at the length `t1 - t0` and in the shape `aspect`. Set the shape in the tool as well: many make a wide picture unless told otherwise. Upload the previs first, then the references in the order given. The name labels in the previs only say who is who; the prompt tells the model to leave them out. Some clips come back with the names in the picture all the same. Then, and for upright clips from the start, export with `labels: false` and say in the notes of the segment which colour is who.
6. Put the file in `projects/<project>/inbox/` and call `register_take`. Say where it was made in `via`, like "LibTV MCP" or "ComfyUI on this computer", and name the take it repairs in `patches`. It finds the cuts and gives you a sheet. Tick off `shouldShow` shot by shot: is everyone there, only once, in the right place, in the right clothes? Report every warning, and leave everything that looks wrong as a `comment` on the take at its second.
7. People review one generation as a whole clip, the way it came back, and choose one main take for it. Single shots can come from another take, picture and sound together. Leave a `comment` with `segment` when it is about the whole clip, with `shot` when it is about one. Exact cuts are the editor's work, later. With a lent `review` permission you may use `recommend_take` to put together a rough cut, `put_take_aside` with a reason, and `confirm_cuts` when a cut was found in the wrong place. You can never sign.
8. `add_lesson` when you learned something that helps next time.

If a request is declined, read the answer, change what it asks for, and ask again. Never look for another way to the same result.

`export_edit` builds the package for the editor when every shot has a take. It needs the `organize` permission.

### Preview voices and the video model

A video model gets the words in the prompt and no sound, unless a person chose otherwise for the film (**Preview voices**, **For the video model**). Then `export_reference` adds `audio`: with `timbre` one clean sample per speaker, with `lipsync` the finished dialogue of the piece, and the prompt says what each file is for. Give the files to the model in that order, and pass `audio.forTheRequest` on to `request_generation` unchanged, so that people see it before they approve and the take remembers it.

If you think a piece would gain from it while the film is set to none, say why and export with `audio`; the request then waits for a person, also inside a lent budget. Do not talk anybody into it: whether a voice may be used this way depends on the terms of the speech service and of the video platform, and the person answers for that. For a voice of their own, let them put a recording in the inbox, take it in with `add_file` (`"kind": "voice"`), and set it as `sample`:

```json
{"op": "asset", "asset": {"id": "mei", "kind": "character", "name": "Mei", "voice": {"voice": "", "sample": "voice/mei.wav"}}}
```

### Pictures of people and places

Under **People, places, look** a person can ask you to prepare the art: read the scenes, list the people, places and things that need a picture, and make a `setting` for each. Asking for pictures that cost something goes through the same approval as clips. Put a finished picture into the inbox, `add_file` with kind `picture` and a `name` that says what it shows (`hall-towards-windows`), add the file to `images` of the setting, and write the same in `views`. A place needs its main view and the other directions; an animal, a vehicle or an important prop needs its front and its side. People open it large and write notes on it; those reach you as instructions. A changed picture is a new file and a new version (guide `assets`), so the finished shots that show it are marked.

<!-- topic: assets -->
## Pictures, models and their versions

Everything somebody designs is kept as **versions**: the design pictures of a `setting`, the 3D models of a place or a thing, and the previs of every clip. A version is never written over and never thrown away. One of them is in use. People compare them, go back to an earlier one, and settle the one they want. All of this belongs to the whole film: `change` needs no `scene` for it, as long as nothing else is in the same call.

`get_assets` is the list of what has to be made: every person, place and thing, with its parts and how far each is. `todo`: nothing there yet. `working`: an instruction about it is open. `look`: a new version waits for a person to look at it. `redo`: somebody asked for changes. `parked`: left for later on purpose. `settled`: decided. Take what is marked `first` first. The page shows the same list under **Breakdown**.

### Showing people what to choose from

Some people judge in the page, others in the chat, for instance on a phone. Both are fine, and the person decides. `compare` makes one picture you can show in either: versions of a design picture, a 3D model against the design picture of the same view, or versions of the previs of a clip, a row each. `{"setting": "tea-house-look"}` shows the latest ones, `versions` picks them.

Write what they decide into the project, whichever way they said it: a `comment` for a note, `settle` only for what they called settled. Otherwise the page and the next agent know nothing of it.

For a model, `compare` lays it over the design picture with lines at every tenth. Measure the same thing in both before you say it fits: a window that fills 87 % of the wall in the design and 70 % in the model is the kind of thing nobody sees until the first clip comes back.

### Design pictures

Put the files in with `add_file`, then make the version:

```json
[
  {"op": "picture.version", "setting": "tea-house-look", "version": {"images": ["refs/tea-house-2.jpg"], "views": {"refs/tea-house-2.jpg": "Towards the counter"}, "why": "Darker wood, only one lamp", "madeFrom": "v1", "prompt": "A narrow tea house, worn dark wood, one hanging lamp, seen towards the counter", "cost": 4}}
]
```

`why` is one sentence for the person: what is different, and because of which note. Write down `prompt`, `refs`, `cost` and `task` (the number of the job at the service) as far as you know them, so that the picture can be made again. `{"op": "picture.use", "setting": "tea-house-look", "version": 1}` goes back. `"use": false` adds a version without putting it to use. Clean the prompt before you store it: the version holds what was really sent.

A place that looks different before and after something happens (whole, then burnt) has a `setting` with `scenes` for each state, and each has versions of its own.

### 3D models

A place or a thing can have a model in the library, which any scene can put up. Build it in a scene, look at it there, then keep it:

```json
[
  {"op": "model.version", "asset": "tea-house", "from": {"scene": "s01"}, "version": {"why": "The first one, built for the arrival", "cameras": [{"name": "Towards the counter", "pos": [0, 1.6, 3.4], "look": [0, 1.2, -2], "fov": 45}]}}
]
```

- `from` says what it is made from: a `scene` (with `clip` if that clip has a set of its own, and with `only`, a list of ids, for a single thing in it), an earlier `version`, or `content` with `set`, `props` and `lights` written out. With `changes`, a list like the one `change` takes (`add`, `remove`, `entity`, `environment`), you change it on the way: `{"version": 1, "changes": [{"op": "entity", "id": "counter", "set": {"pos": [0, 0.525, -1.8]}}]}`.
- `cameras` are places to look from. Give them the names of the views of the design pictures, so picture and model can be compared. `look` with `asset` draws the model through them.
- A thing stands on [0, 0, 0] with its foot, so that scenes can put it anywhere. A large set and a small wagon are two models: `model` names the second one, like `"model": "ruin"`.

Put it into a scene with `use`:

```json
[
  {"op": "use", "asset": "tea-house"}
]
```

A thing takes `pos` and `rot`, and `as` when there are several of them: `{"op": "use", "asset": "cab", "as": "cab-2", "pos": [4, 0, -2], "rot": 1.57}`. With `"moves": true` it becomes a figure with a `path`. `"replace": true` clears the old set away first when a place is put in.

**A new version changes no scene by itself.** `newerModels` in `get_scene` says where an older one stands. Tell the person, and exchange it when they want it: the same `use` again, with `version`. What the scene changed for itself stays as it is.

### One clip with another set

A change to the set, the people or the light holds for the whole scene. With `"clip": "A02"` in `add`, `remove`, `entity`, `environment` or `use` it is made only for that clip, and the clip has a set of its own from then on. `clipsWithTheirOwn` in `get_scene` lists them. `notIn` in the answer to a change names clips that kept what they have. `{"op": "set.share", "clip": "A02"}` gives the set of one clip to the whole scene. Do that when the person says so.

### Versions of the previs

They are counted for each clip, because a clip is what gets generated. `previs_version` lists them, starts one, puts one to use and brings one in from another scene or project.

- When you finish an instruction from the page, every clip that looks different because of it gets its next version by itself, with the words of the person as the reason. You do nothing for it. Small corrections by hand belong to the version that is there.
- When you work without an instruction, or want to try something that is worth comparing, `start` a version before you change anything, and say in one sentence what is different about it.
- Usually one clip gets a version. When what you try concerns several clips, or the whole scene, name them all in one call and say why.
- **Another staging of the same scene is a new version, never a new scene.** Then its notes, takes and versions stay in one place. `sceneAdd` is only for scenes that are in the script.
- A take remembers which version of the previs it was made from. A note belongs to the version it was written on.
- `use` and `import` do not throw anything away. When a version is longer or shorter, the clips after it move.

### One library for two projects

A long film and the short demo made from it can share people, places and things. One project owns the library; the other takes over what it needs with `share_library`: `list` what is there, then `take` with `from` and `assets`, or `all`. Entries come with the pictures and models in use there, and the files are not stored twice.

- The project remembers which version it took. When the owner has a newer one, `news` lists it and the page says so beside the entry. **Nothing changes by itself.** Tell the person, and `take` it again when they want it. The older version stays beside it.
- What was set here stays: a voice, a name, a figure, other pictures.
- A costume that holds only in some scenes there stays behind, because the scenes here are others. `take` it with `scenes`: `{"mei-coat": ["s02", "s03"]}`.
- Work on the look of something shared in the project that owns it, so there is one place for it.
- `own` cuts the tie. The project has all its files anyway, so it can be handed over by itself.

### Settling

A person settles a version, in the page or by telling you. If they tell you, write down exactly what they said:

```json
[
  {"op": "settle", "setting": "tea-house-look", "approval": {"who": "Mei Lin", "words": "Yes, the dark one. That's it.", "source": "chat"}}
]
```

Never settle on a guess, a "looks good so far" or your own judgement. Something settled can only be changed after a person opens it again. You can always add a version next to it with `"use": false`. `{"op": "asset.mark", "asset": "tea-house", "first": true}` puts something at the top of the list, `"parked": true` leaves it for later; do that when they say so.

Whether people judge pictures in the page or in the chat is up to them. Some do it in the chat, from a phone. Then show the picture there, and still write the version, the note and the approval down here: the project is where the next person looks.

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
| A new scene in the script | `edit_film` with `sceneAdd` and `after`; `same_place_as` copies the set of another scene |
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
