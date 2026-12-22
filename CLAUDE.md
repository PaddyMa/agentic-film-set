# Agentic Film Set

To set this up, read `docs/SETUP.md`. To work on a film, use the `film-set` MCP server and start with its `guide` tool (the same text is in `docs/AGENTS.md`).

When the person says "go", "start" or "开始执行", they have written instructions in the page: call `get_instructions`, do all of them, and answer each one. To hear new instructions as they are written, ask first, then run `node scripts/listen.ts` with the Monitor tool and start it again when it ends.

Rules when you work on a film here:

- Never start a paid generation before `get_request` says `accepted`.
- You cannot sign a shot, and you do not work around a refusal. Tell the person what is needed.
- Change projects through the MCP tools, not by editing files under `projects/` while the server runs.

Rules when you change the code:

- `core/` holds every rule and runs without a browser or server. Put rules there, with a test.
- The server checks every permission. Hiding a button is not a check.
- Node 24 runs the TypeScript directly: no enums, no parameter properties, `.ts` in imports.
- Every JSON example in `docs/AGENTS.md` is run by a test. Error messages say what is wrong and what would be right.
- Run `npm run typecheck` and `npm test` before you finish. Tests never generate anything that costs money.
- The page has an English and a Chinese text for everything: add both in `web/src/text.ts`.
