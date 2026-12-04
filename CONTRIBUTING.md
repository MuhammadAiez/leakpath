# Contributing

Thanks for helping. The most valuable contributions, in order:

1. **Catalog entries** for popular MCP servers (`src/catalog.ts`): package/URL patterns plus representative tools and their capabilities. Link the server's source in the PR.
2. **Misclassification reports**: paste the tool definition (`name`, `description`, `inputSchema`, `annotations`) and what you expected. Add it to `test/real-servers.test.ts`.
3. **Poisoning samples** that slip past `detectPoisoning` (`src/classify.ts`), with a test.
4. Config locations for clients we do not discover yet (`src/discover.ts`).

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
