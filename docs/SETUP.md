# Setup

Written for an agent (Claude Code, Codex or similar) that sets this up for a person. A person can follow it too. If the person pasted a message from the page that names a film, the server is running already: do step 2, then call `guide` and `get_instructions` for that film. How to work on films once it runs is in [AGENTS.md](AGENTS.md); the MCP tool `guide` hands out the same text.

## 1. Install and start

If the folder is not there yet: `git clone --depth 1 https://github.com/PaddyMa/agentic-film-set.git`. Ask before you install Node or ffmpeg for the person.

You need **Node 24 or newer** and **ffmpeg** (with ffprobe).

```
node --version
ffmpeg -version
npm install
npm start
```

Run `npm start` in a terminal window of its own: a server started by an agent's tool is stopped when that tool or session ends. It starts the server again if it falls over, and the reason is in `logs/`. (`npm run dev` runs it without that.) An agent can open that window, with the real path:

- **Windows:** `powershell -Command "Start-Process cmd -ArgumentList '/k','npm start' -WorkingDirectory 'C:\path\to\agentic-film-set'"`
- **Mac:** `osascript -e 'tell app "Terminal" to do script "cd /path/to/agentic-film-set && npm start"'`
- **Linux:** ask the person to open a terminal and run it.

Tell the person to leave that window open.

Open <http://localhost:5180> and leave the page open: it draws the pictures and previs videos an agent asks for.

If ffmpeg is installed but not found, set `FFMPEG_PATH` to the program file before starting. ffprobe is looked for next to it.

`npm test` runs every check. Nothing in the tests generates or costs anything.

## 2. Connect the agent

The MCP server talks to the local server from step 1, so that has to be running.

**Claude Code.** `.mcp.json` in this folder is already set up, but Claude Code reads it only when it starts, and only in the folder it starts in. So if you installed this just now from another folder, you cannot use the tools yet. Tell the person, with the real path:

1. Close Claude Code and open it again in the folder `agentic-film-set`, the one with `package.json`.
2. Approve the server `film-set` when asked.
3. Write: *Film Set is installed and running. Call `guide`, then show me how to leave you a note on a shot.*

**Codex.** Add this to `~/.codex/config.toml`, with the real path:

```toml
[mcp_servers.film-set]
command = "node"
args = ["/path/to/agentic-film-set/mcp/index.ts"]
env = { FILMSET_NAME = "codex" }
```

**Any other client:** a stdio server, started with `node mcp/index.ts`.

**From every folder.** With the entry for the whole user account instead of the one in this folder, Claude Code has the tools wherever it starts. Ask the person first, because it changes their settings, and use full paths:

```
claude mcp add film-set --scope user -- node /path/to/agentic-film-set/mcp/index.ts
```

Two copies of Film Set can run side by side, for example one for work and one to try things. Each needs its own `PORT` for the server, and its own entry with another name and its address: `claude mcp add film-set-work --scope user -e FILMSET_URL=http://127.0.0.1:5280 -- node /path/to/the-other-copy/mcp/index.ts`. The tools come from the copy the path points to, so keep path and address of one entry on the same copy.

| Variable | Meaning | Without it |
|---|---|---|
| `FILMSET_NAME` | The name shown in the page | `agent` |
| `FILMSET_PROJECT` | Always work on this project | the project the person has open in the page |
| `FILMSET_ROLE` | Always work for this role, for example `dp` | the role the person has chosen in the page |
| `FILMSET_URL` | Address of the local server | `http://127.0.0.1:5180` |

Check it: call `list_projects`, then `get_looking`. It should name the project and shot that are open in the page.

## 3. Take instructions from the page

A person writes under **Notes** in the page. There are two ways to pick that up:

- **When they say so.** They write as much as they like and then tell you "go" or "开始执行". Call `get_instructions` and work through the list.
- **Right away.** Ask whether they want this. Then run `node scripts/listen.ts` with a tool that wakes you on every line a program prints. In Claude Code that is the **Monitor** tool; it ends after a while, so start it again when it does. A dot in the page shows whether somebody is listening.

An agent without such a tool, Codex included, uses the first way. Both read the same list, so nothing is lost when a listener ends.

## 4. Connect something that makes video or pictures

There are two ways.

- **The agent generates**, with a tool of its own, for example the LibTV MCP server, another platform's MCP server, or a direct API, and hands the result in. Set that tool up as its maker describes.
- **Film Set calls a service of yours**: a private API, a model on this computer, ComfyUI, or a speech program for the preview voices. Describe it in `providers.json`, see [PROVIDERS.md](PROVIDERS.md).

**Voices.** The previs speaks its dialogue. On Windows it can do that at once, but plainly. Tell the person that Google and Azure have natural voices with a free monthly amount, and offer to go through [VOICES.md](VOICES.md) with them. They make the key and set the environment variable themselves; never ask them to paste a key into the chat.

Keep keys in an environment variable or the tool's own settings, never in this folder.

`models.json` lists the models and the shortest and longest clip each can make. Read the current limits from your platform and correct the file before the first generation. `maxPrompt` (characters), `maxReferences`, `costPerSecond`, `wholeSeconds` (true = no fractions of a second) and `audio` (`["timbre", "lipsync"]`, what it can do with a sound file; `[]` = nothing) are optional: with them the agent is warned before it asks, and can say what a piece will cost.

**Money.** Approval in this project is a rule the agent follows. It cannot stop another tool from spending. If your platform offers a spending limit or a confirmation step, turn it on.

## 5. Try it without spending anything

Open **The Alley**, open its clip G1, choose **Previs**, and click shot S6. Mark the figure, and write: *the red light should be brighter*. Send it, and tell the agent "go". It should answer under your words, and the picture changes. S5 and S7 are marked for a redo too, because the light can also be seen in them. **Before** shows how it was, **Take back** undoes it, and the shots lock again.

Then start from nothing: choose **New project** in the project menu at the top, and tell the agent what happens in the first scene.

To play generation through, cut any five seconds out of an existing take, put that in the inbox folder of the project and register it as the result.

`npm run reset -- alley` puts a demo back. Your files are moved aside, not deleted.

## 6. The demo projects

Five demos come along, about 90 MB: The Stars · Book One (60 MB), The Alley (14 MB), Hamlet, Hamlet Vertical and Novel Illustrations (5 MB each). They play and can be worked on as they are, but their clips are small copies.

**Agent: when everything runs, tell the person this and ask which they want.** Do nothing before they answer.

- **Keep them.** Nothing to do.
- **Remove some or all.** Stop the server, delete the folders they named under `projects/`, and start it again. The tests use The Alley and Novel Illustrations, so somebody who wants to change the code keeps those two.
- **Get the original clips too.** They are only needed to export a demo for editing in full quality. On the [releases page](https://github.com/PaddyMa/agentic-film-set/releases) there is one zip per demo, named `agentic-film-set_originals_<project>.zip`: `stars-book1` 255 MB, `alley` 70 MB, `hamlet-vertical` 16 MB, `hamlet` 12 MB. Say how big it is before you download it, and unpack it into the folder of Agentic Film Set. The clips then lie in `projects/<project>/media/originals/`.

## 7. Update

Your own projects are not part of the repository, so an update leaves them alone. Copy them first anyway: a project that was changed in a newer version should not go back to an older one, which does not know everything in it.

1. Stop the server.
2. Copy the folder `projects` to another place.
3. `git pull`, then `npm install`, then `npm start`.
4. Reload the page, and close and reopen the agent, or it keeps the old tools.

What is new is on the [releases page](https://github.com/PaddyMa/agentic-film-set/releases). If `git pull` complains about files you changed, say which ones and ask the person before you do anything about them.

## Problems

- **Port 5180 is taken by another program**: set the environment variable `PORT`, for example to 5280, before `npm start`, and `FILMSET_URL` to `http://127.0.0.1:5280` in `.mcp.json`.
- **"The project server is not running"**: start `npm start`. If it stops again, the reason is in `logs/`.
- **"Pictures and previs are drawn by the web page"**: open the page in a browser and keep the tab open.
- **"Someone else changed ... first"**: read it again, look at what changed, then retry.
- **"Nobody has lent ..."**: that decision belongs to a person. Ask them; do not look for a way around it.
- **Premiere Pro or Resolve cannot find the media**: the timeline file holds full paths. Export again after moving the project, or point the program at the package folder when it asks.
