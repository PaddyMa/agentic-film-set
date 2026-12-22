# Attach your own services

Most people let their agent generate with its own tools (the MCP server of a video platform) and hand the result in with `register_take`. That needs nothing from this page.

Use a **provider** when Film Set itself should call something: a private API, a model on this computer, ComfyUI, or a voice for preview dialogue. Windows speech is built in, so preview voices work on Windows without any setup.

## providers.json

Make a file `providers.json` in the Film Set folder. Git ignores it. It is a list; the first provider of a kind is used unless another is named. It is read again on every call, so no restart is needed.

```json
[
  {
    "id": "piper",
    "name": "Piper on this computer",
    "kind": "voice",
    "type": "command",
    "command": ["piper", "--model", "{voice}", "--output_file", "{out}"],
    "voices": ["voices/en_US-ryan-medium.onnx", "voices/en_GB-alba-medium.onnx"]
  },
  {
    "id": "comfyui",
    "name": "ComfyUI on this computer",
    "kind": "video",
    "type": "command",
    "command": ["node", "scripts/providers/comfyui.ts", "{job}", "{out}", "my-workflow.json"]
  },
  {
    "id": "studio-api",
    "name": "Our studio's API",
    "kind": "video",
    "type": "http",
    "url": "https://example.com/generate",
    "headers": { "authorization": "Bearer ${STUDIO_API_KEY}" },
    "paid": true,
    "timeout": 3600
  }
]
```

| Field | Meaning |
|---|---|
| `id`, `name` | The name is what people see. A take records it as its origin |
| `kind` | `voice`, `video` or `image` |
| `type` | `command` runs a program here, `http` posts to an address |
| `voices` | For voices: what a person can choose from in the page |
| `languages` | For voices: `{"ryan": "en"}`. People without a voice of their own get one that speaks the language of their lines |
| `paid` | It costs money. Lines are then recorded only when a person who may spend presses the button |
| `timeout` | Seconds before it is given up. 60 for voices, 1800 otherwise |

**Keys never go into the file.** Write `${NAME}`, and set the environment variable `NAME` before starting Film Set. The page and the agents never see addresses, commands or headers.

## What a provider gets

The job, as JSON. A voice:

```json
{ "kind": "voice", "text": "Who goes there?", "voice": "voices/en_US-ryan-medium.onnx", "rate": 1 }
```

A clip or a picture:

```json
{
  "kind": "video", "model": "happywan", "prompt": "…", "seconds": 12.5, "aspect": [16, 9],
  "previs": "/full/path/previs.mp4",
  "references": [{ "number": 1, "path": "/full/path/mei.jpg", "use": "Mei: face, hair, clothes" }]
}
```

- **command** gets a file with the job at `{job}` and writes its result to `{out}`. For voices `{text}`, `{voice}` and `{rate}` can be used directly, and the text also comes in on standard input. Anything but exit code 0 counts as failed, and what the program wrote to the error output is shown.
- **http** gets the job as the body of a POST. It answers with the file itself, or with `{"url": "…"}`, or `{"path": "…"}` for a file on this computer, or `{"error": "…"}`. The paths in the job are paths on this computer: a service somewhere else cannot open them, so use a small command that uploads the files first.

## ComfyUI

`scripts/providers/comfyui.ts` is the bridge. In ComfyUI, export a workflow that already works with **Export (API)**, and replace the values that change with these words:

`{{prompt}}` `{{previs}}` `{{ref1}}` `{{ref2}}` `{{seconds}}` `{{frames@24}}` `{{seed}}`, and for speech `{{text}}` `{{voice}}`

A field that is only `"{{frames@24}}"` becomes a number. The previs and the references are uploaded to ComfyUI first. ComfyUI is expected at `http://127.0.0.1:8188`; set `COMFYUI_URL` for another address.

## Who may use it

Generation goes the same way as always: `request_generation`, a person approves, and only then does `generate_with_provider` call anything. The result comes back as a take, with its cuts found, ready to be watched.

Preview voices are only for judging rhythm in the previs. They are kept in `media/voice/`, never become part of a take and are never sent to a video model.
