# Contributing

Thanks for helping. The most valuable contributions, in order:

1. **Catalog entries** for popular MCP servers: see [Add a server to the catalog](#add-a-server-to-the-catalog-about-10-minutes) below.
2. **Misclassification reports**: use the "Misclassified tool" issue form, or fix it yourself with a test in `test/real-servers.test.ts`.
3. **Poisoning samples** that slip past `detectPoisoning` (`src/classify.ts`), with a test.
4. Config locations for clients we do not discover yet (`src/discover.ts`).

## Add a server to the catalog (about 10 minutes)

The catalog (`src/catalog.ts`) is how `npx leakpath` recognises a server without starting it. A missing server shows up as "custom" and is only guessed from its name.

1. **Find the real tool names** in the server's source: search for `registerTool(`, `server.tool(`, `@mcp.tool` or `name: "..."` next to `inputSchema`. Don't guess them from the README.
2. **Pick the tools that matter**, one or a few per capability, not every tool. Each listed tool becomes a possible step in a leak path, so long lists inflate the path count.

   | Capability | Means | Examples |
   |---|---|---|
   | `untrusted` | returns text someone else wrote | web pages, issues, inbound mail, chat messages, DB rows from a public form |
   | `private` | reads the user's own data | files, notes, private repos, a CRM |
   | `exfil` | can send data where others see it | post a message, open an issue, request a model-chosen URL |
   | `destructive` | changes or deletes things | write a file, drop a table |
   | `exec` | runs code | shell, `evaluate` in a browser, `docker run` |

   Add a `why` when it isn't obvious (`"issue bodies are written by anyone"`). It is shown to users.
3. **Add the entry** in the right section of `CATALOG`. Patterns are matched against each word of the server's command line (and against `url` for remote servers); the first matching entry wins, so put specific patterns before general ones.
4. **Add an install line** to `CASES` in `test/catalog.test.ts`, copied from the server's README, with the id it must match.
5. Run `npm test`, then `npm run build:web` (the browser playground bundles the catalog) and commit `docs/assets/leakpath.js` too.

Link the server's source in the PR, so a reviewer can check the tool names.

## Ground rules

- **Zero runtime dependencies.** This is a security tool people run on machines full of credentials. Dev dependencies are fine.
- **Nothing leaves the machine.** No telemetry, no remote analysis.
- Every capability needs a human-readable reason, so users can see why a tool was flagged.
- Prefer false positives the user can silence with a policy rule over false negatives.

## Setup

```bash
npm install
npm test        # tsc build + node:test
npm run demo    # live scan of demo/demo-config.json
node demo/attack.mjs
```

Regenerate the README media with `scripts/record-demo.sh` (needs Playwright's Chromium and ffmpeg).
