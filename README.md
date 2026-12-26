# Agentic Film Set

English | [中文](README.zh-CN.md)

**A filmmaking harness for humans and AI agents working together, built around 3D previs and MCP.**

![Left, the 3D previs an agent built. Right, the clip a video model made from it.](docs/images/previs-to-take.gif)

*Left: the previs. Right: the first take a video model made from it. From the demo The Stars · Book One.*

One AI-generated scene goes through dozens of files and half a dozen programs: the script, character sheets, pictures of the set, a staged reference video, prompts, takes, notes, the download, the edit. Agentic Film Set keeps all of it in one place that you and your agent can both work in. The agent does the work of the crew: it dresses the set, places the people, moves the camera, writes the prompts, names and files the clips. You direct.

Three things carry it:

- **3D previs.** Words are a poor way to describe a space. From a prompt and a few pictures, a video model has to guess who sits on the left, how far apart two people are, and what stands behind them once the camera turns around, and it guesses anew every time. Here the scene is built once, as a real space with real distances, and every shot is a camera inside it. Positions, eyelines, angles and backgrounds agree from shot to shot and from clip to clip, because they all come from the same room. You settle this, and the rhythm of the cuts, before anything is paid for. The video model then gets the previs as its reference.
- **Clips, not single shots.** A video model is most consistent within one generation. Faces, clothes, light and movement carry over from shot to shot, and the cuts between them flow. Shots made one by one have to be matched afterwards, and it shows. So several shots are planned, staged and generated together, and the page is built around that clip, with its takes, references, prompt, notes and costs beside it. It also saves time and money.
- **MCP.** The agent can reach everything the page shows. You point at the picture and say what is wrong; it knows which shot, which take and which second you mean.

![A scene in the page: the previs beside the rough cut, a row of clips with their takes, and the notes for the agent.](docs/images/page.jpg)

**It starts with a breakdown.** Give the agent a script, and before it builds anything it lists the scenes, and the people, places, things and costumes each of them needs. You correct that list with notes, and you can come back to it at any time to see the whole film on one page.

**What it saves.** There is no broad comparison behind this, only one filmmaker's experience: a scene gets done clearly faster than by hand across the usual platforms. Part of that is the previs, where a wrong position or angle is corrected without generating anything. The larger part is that the tedious work goes to the agent: uploading, downloading, naming, sorting, assembling prompts and references, keeping track of versions. What stays with you is the creative side: what the scene should be, and whether it is there yet.

It is a working prototype, made by a filmmaker for their own films, and it runs on your own computer.

## Start

You need [Node 24 or newer](https://nodejs.org) and [ffmpeg](https://ffmpeg.org). The easiest way is to let your agent do it. Open Claude Code or any agent in an empty folder and paste:

> Get PaddyMa/agentic-film-set from GitHub and follow docs/SETUP.md to install it and connect yourself. Then open a demo project and show me how to leave you a note on a shot. Ask me before you install anything else or spend any money.

By hand:

```
git clone --depth 1 https://github.com/PaddyMa/agentic-film-set.git
cd agentic-film-set
npm install
npm start
```

Then open <http://localhost:5180>, and tell your agent: *read docs/SETUP.md and set yourself up*.

Made and tested with Claude Code on Windows. Other agents that speak MCP can connect, Codex for example, but they are not each tested; the same goes for Mac and Linux. Use a flagship model: staging a scene in 3D and judging its own pictures is hard work.

## How you work with it

1. **Say it where you see it.** Mark an area in the picture, write "she should be further left, and the lamp is too bright", send it to the agent.
2. **The agent does it**, looks at its own result, and answers under your words. Compare with how it was before. Keep it, or take it back in one click.
3. **It listens while its window is open.** If it does not, write everything down first and then tell it "go". It reads what nobody has handled yet.

Start from nothing the same way: a new project, a sentence about the scene, and the agent sets up people, set, cameras and shots as plain data. It builds from blocks and models of its own, or takes in `.glb` models and finished previs clips. It follows [docs/AGENTS.md](docs/AGENTS.md), which explains the format and comes with examples that the tests run.

## What it does

- **Film, scene, segment, shot.** A segment is one planned generation, and the page is built around it: a scene is a row of clips with their takes, and a shot is something you open inside a clip. Works for a short as for a feature: tested with 167 scenes and 1,503 shots.
- **Layers with owners.** Blocking, camera, lighting, art, styling, sound, edit and look. Change your own layer and it applies. Change someone else's and it becomes a request. Alone? Work as Solo and own them all.
- **Only the affected shots.** Each take remembers what it was made from. Move the camera in shot 5 and shot 5 needs a redo. Design the drone and only the shots that see it do. Put the old value back and they lock again.
- **Repairs keep their surroundings.** A shot that has to be made again is generated together with its neighbours, so it still fits between them. Neighbours that did not change keep their old take.
- **Previs you can hear.** Dialogue belongs to the shot and is spoken by stand-in voices, so you know whether a line fits before anything is generated. With your own key it uses the natural voices of Google or Azure, with a tone per line, see [docs/VOICES.md](docs/VOICES.md).
- **Versions of everything.** A clip keeps every version of its previs, a person, place or prop every design picture and 3D model. Try another set without losing the old one, put two versions side by side, and choose. Settled things stay as they are until somebody opens them again.
- **Camera moves you can shape.** The page shows how fast the picture moves, as a curve. Pull a point, make it slower, or give it the speed of another shot.
- **One library for two projects.** A trailer and the film share their people, places and props. What was changed in one can be taken over in the other.
- **Videos to pass around.** Save any previs, take or rough cut as an MP4, with time and shot names on it if you want.
- **Takes as they came back.** One generation is one clip, watched whole. Choose a main take, and take a single shot from another one if that is better. Notes go on the whole clip or on one shot. The fine cut stays with the editor.
- **Projects that change.** Rename, reorder, cut or bring back scenes. When the script is rewritten, hand in the new one: the agent compares, and changes only the scenes it touches.
- **Upright too.** A project is 16:9 or 9:16 from the start, and the page arranges itself for it.
- **Your own services.** Attach a private API, a model on your computer or ComfyUI, see [docs/PROVIDERS.md](docs/PROVIDERS.md).
- **Agents with limits.** An agent works for a role. People can lend it more, such as a budget of 100 credits for one scene, and take it back at any time. Signing a shot can never be lent.
- **People judge the picture.** Two takes side by side, in step, the whole clip or one shot of it. Add a note, sign it, or put it aside with the reason.
- **Media for the edit.** The DIT sets how files are named and filed. One click makes a package with the original files, a manifest, and a timeline XML in the format Premiere Pro and DaVinci Resolve import, with alternates and previs on switched-off tracks.

## What it does not do

- It comes without a video model. Your agent uses a tool you connect, or Film Set calls a service you attach.
- It cannot start your agent. The agent has to be running, listening or told to go.
- Approval of a cost is a rule for the agent, not a lock. It cannot stop another tool from spending.
- There are no accounts and no passwords. Roles are for trying out the workflow, not for security. The server only answers this computer.
- It cannot tell whether a take is good. It knows what changed; people look at the result.
- It does not work for several people at once over a network. The roles show how a crew could share the work.
- It is not a modelling or animation program. People are plain stand-ins on purpose, a pillar with a head: a video model copies every gesture it sees in the previs. So the previs fixes position, direction, camera and timing, and the acting is written in words.

## The demo projects

| | | Size |
|---|---|---|
| **The Stars · Book One** | Two scenes, 45 shots, 200 seconds. The attack on Pearl Harbor is staged outside the windows while the bosses hold a business meeting in the mess hall. Eleven takes from two models with real notes on them; one clip was put aside and is waiting to be made again. | 60 MB |
| **Hamlet** | The change of the guard, from the first page of the play to a finished 30-second clip: script, plan, people, previs, prompt, take. Eight shots. | 5 MB |
| **Hamlet Vertical** | The same scene staged for 9:16 in 20 seconds. A failure, kept on purpose: the model copied the name labels of the previs into the picture. The notes say why, and what to do about it. | 5 MB |
| **The Alley** | A chase in nine shots, 10.5 seconds, with eight takes from several models, drawn and live action. | 14 MB |
| **Novel Illustrations** | Two finished pictures, a street and a market under a railway arch, each with the 3D scene it was composed in. | 5 MB |

Their previs was staged with jointed figures. New scenes use plain stand-ins, which video models copy less from.

Most of the clips were generated once, without picking the best of several, so look at them as what comes back on a first try.

You can delete any demo you do not need, in **Manage project** or by deleting its folder. The clips here are small copies that play well in the page. The originals are a separate download, see [docs/SETUP.md](docs/SETUP.md#6-the-demo-projects). `npm run reset -- alley` puts a demo back to its starting state.

## Inside

| Folder | |
|---|---|
| `core/` | Every rule, as plain functions with tests |
| `server/` | Reads and writes the project files, runs ffmpeg |
| `web/` | The page (React, three.js) |
| `mcp/` | The MCP server for agents |
| `scripts/listen.ts` | Tells a running agent about new instructions |
| `projects/` | Demo projects as JSON and small media files |

`npm test` runs all checks. No test generates anything or costs money.

## Licence

The code is under the [MIT licence](LICENSE). The demo material in `projects/`, and the pictures in `docs/images/`, are under CC BY-NC 4.0: use and change them with credit, but not commercially, see [projects/LICENSE.md](projects/LICENSE.md). All pictures and video were generated with AI models.

© 2026 Wendi “Paddy” Ma, Entropy Cat Studio
