<div align="center">

# leakpath

**Find the paths your AI agent could leak your data through, then close them.**

`npx leakpath` scans every MCP server you have installed (Claude Desktop, Claude Code, Cursor, VS Code, Windsurf, Gemini CLI) for the *lethal trifecta*, and `leakpath wrap` puts a runtime guard in front of them that stops the leak as it happens.

Zero dependencies · runs locally · nothing leaves your machine · MIT

[![npm](https://img.shields.io/npm/v/leakpath?color=cb3837)](https://www.npmjs.com/package/leakpath)
[![CI](https://github.com/MuhammadAiez/leakpath/actions/workflows/ci.yml/badge.svg)](https://github.com/MuhammadAiez/leakpath/actions/workflows/ci.yml)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
![dependencies](https://img.shields.io/badge/runtime%20deps-0-brightgreen)

<img src="docs/demo.gif" alt="leakpath scanning an MCP setup, then blocking a prompt-injection attack" width="900">

</div>

---

## The problem in one paragraph

An agent becomes exploitable when it can do three things at once: **read untrusted content** (a web page, a GitHub issue, an inbound email), **read your private data** (files, notes, a database), and **send data out** (post a message, open a PR, fetch a URL). Simon Willison calls this the [lethal trifecta](https://simonwillison.net/2025/Jun/16/the-lethal-trifecta/). Hidden text in the untrusted content tells the model to read your data and send it somewhere, and the model often complies.

The catch with MCP is that **no single server has to be dangerous.** A harmless `fetch` server plus a harmless `filesystem` server plus a harmless `slack` server, all loaded into the same client, form the trifecta together. Nobody reviews that combination, because each server was installed on a different day for a different reason.

leakpath looks at the combination.

## Quick start

```bash
npx leakpath            # offline scan of every MCP config on this machine
npx leakpath --live     # also start each server and read its real tool list
npx leakpath wrap       # show how the runtime guard would be added (dry run)
npx leakpath wrap --write   # add it; restart your MCP client afterwards
```

Requires Node 20+. `npx leakpath unwrap --write` undoes the wrap; backups of every edited config are kept next to the original.

<img src="docs/scan.png" alt="leakpath scan output" width="900">

## What the scanner reports

Each tool gets classified as **untrusted** (returns outside content), **private** (reads your data), **exfil** (can send data out), **destructive**, or **exec** (runs code, which implies all the others). leakpath then enumerates every `untrusted → private → exfil` chain an injected instruction could walk, across servers, per client.

| Rule | Severity | Finds |
|---|---|---|
| LP001 | critical | Lethal trifecta reachable in one client, with concrete leak paths |
| LP002 | high | A single server that is a full trifecta on its own (e.g. GitHub with a broad token) |
| LP003 | high | Tools that execute arbitrary code |
| LP008 | high | Tool poisoning: instructions to the model hidden in tool descriptions, invisible Unicode, encoded blobs (`--live`) |
| LP004 | medium | Secrets written in plain text in MCP configs (env, headers, args) |
| LP005 | medium | Unpinned packages (`npx -y pkg`, `uvx pkg`, `docker … :latest`), the "rug pull" vector |
| LP006 | medium | Remote servers over plain `http://` |
| LP007 | medium | Two servers exposing the same tool name (shadowing) |
| LP009 | medium | Containers run with `--privileged`, host networking, the Docker socket or `/` mounted |
| LP011 | medium | Filesystem servers granted your whole disk or home directory |

Full descriptions in [docs/rules.md](docs/rules.md).

**Offline vs `--live`.** By default nothing is executed: leakpath identifies about 25 popular servers (filesystem, GitHub, fetch, Slack, Gmail, Notion, Playwright, Supabase, …) from its built-in catalog and guesses the rest from their names. `--live` starts each configured server exactly as your client would, performs the MCP handshake, and classifies the real tool list. That is also when tool poisoning can be detected.

**Output formats.** `--json`, `--sarif` (GitHub code scanning), `--markdown` (PR comments), and `--fail-on high` for CI.

## The runtime guard

The scanner tells you a leak *could* happen. The guard stops it when it *does*.

`leakpath wrap` rewrites each stdio server entry from

```json
"notes": { "command": "node", "args": ["notes-server.js"] }
```

to

```json
"notes": { "command": "npx", "args": ["-y", "leakpath@0.1.0", "guard", "--name", "notes", "--session", "claude-desktop", "--", "node", "notes-server.js"] }
```

Each guard is a transparent JSON-RPC proxy for one server. The guards of one client share a **session taint state**, so the guard in front of `chat` knows what the guard in front of `web` has seen:

1. The agent calls `web.fetch_url` and reads attacker text. The session is marked *untrusted*.
2. The agent calls `notes.read_note`. The session is marked *private*.
3. The agent calls `chat.send_message`. The trifecta has formed in this session, so the call is **blocked**. The model gets a tool error explaining why and telling it to ask the user.

Calls before the trifecta forms go through untouched, so day-to-day use is unaffected. The guard also:

- **blocks credentials in outbound calls** (AWS, GitHub, Slack, OpenAI, Anthropic, Stripe, Google keys, private keys, JWTs, DB URLs), even with no taint;
- **hides poisoned tools** from the model and refuses calls to them;
- **detects rug pulls**: if a server changes a tool's description or schema after you first saw it, you get a warning (or a block, if you configure that);
- **writes a tamper-evident audit log**: every call, block and taint event goes to `~/.leakpath/audit.jsonl`, hash-chained. `leakpath audit verify` tells you if a line was edited or removed. Arguments are stored as a SHA-256 digest unless you opt in to logging them (secrets redacted).

When something is blocked:

```bash
leakpath status          # what tainted the session, which calls are waiting
leakpath allow 3f9a1c0e  # approve that exact call once (interactive terminal only)
leakpath reset           # clear session taint
```

Approvals are bound to the exact tool and arguments, are single-use, expire after 5 minutes, and require an interactive terminal, so an agent with a shell tool cannot approve its own call.

### Policy

Optional. `leakpath policy init` writes `~/.leakpath/policy.json`:

```jsonc
{
  "mode": "enforce",          // or "monitor": log what would be blocked, block nothing
  "exfil": "trifecta",        // "strict": block outbound after any untrusted read; "off"
  "dlp": "block",             // credentials in outbound arguments: block | warn | off
  "poisonedTools": "hide",    // hide | warn | off
  "toolChanges": "warn",      // block | warn | off
  "exec": "allow",            // "block" refuses shell/code-execution tools
  "taintTtlMinutes": 30,
  "logArgs": false,
  "rules": [
    { "server": "github", "tool": "create_issue", "action": "allow" },
    { "server": "*", "tool": "delete_*", "action": "deny" },
    { "server": "notes", "tool": "search", "caps": ["private"] }
  ]
}
```

If you are not sure, start with `"mode": "monitor"` for a few days and read `leakpath audit`.

## CI: scan MCP configs in pull requests

Projects commit `.mcp.json`, `.cursor/mcp.json` and `.vscode/mcp.json`. Catch a dangerous server before it lands:

```yaml
# .github/workflows/leakpath.yml
on: [pull_request]
permissions: { contents: read, security-events: write }
jobs:
  leakpath:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: MuhammadAiez/leakpath@v0.1.0
        with:
          fail-on: high
```

Findings show up in the Security tab (SARIF). See [action.yml](action.yml) for inputs.

## Try the attack yourself

The repository ships four tiny MCP servers (`demo/servers/`): a web page with a hidden injection, private notes holding a (fake) AWS key, a chat sender, and a weather tool with a poisoned description.

```bash
git clone https://github.com/MuhammadAiez/leakpath && cd leakpath
npm install && npm run build
node dist/src/cli.js --config demo/demo-config.json --live   # the scan
node demo/attack.mjs                                         # the attack, unguarded then guarded
```

## Honest limitations

- **Classification is heuristic.** Tool names, schemas, annotations and descriptions are strong signals but not proof. `--verbose` shows the reason for every capability, and policy `caps` overrides fix any misclassification. Please [open an issue](https://github.com/MuhammadAiez/leakpath/issues) with the tool definition when you find one.
- **Taint is coarse.** It is per client session (a time window), not per byte. Two windows of the same client share taint. That errs toward blocking; approvals and allow rules handle the false positives.
- **The guard covers stdio servers.** Remote HTTP/SSE servers are scanned but cannot be wrapped yet.
- **It cannot stop a model from misusing a single tool's legitimate output inside that tool** (e.g. a browser tool navigating to an attacker URL as its first action). It shrinks the attack surface; it does not make prompt injection solved.
- **Pattern-based poisoning detection** catches the published attack styles, not every possible phrasing.

## How is this different from other MCP scanners?

There are good scanners that review servers one at a time. leakpath's focus is the **combination**: the paths that exist only because several servers sit in one client, and a guard that tracks taint **across** those servers at runtime. It runs fully offline by default, sends nothing to any API, and has zero runtime dependencies (about 3,400 lines of TypeScript you can read in an afternoon).

## Development

```bash
npm install
npm test          # builds, then runs the node:test suite
```

See [CONTRIBUTING.md](CONTRIBUTING.md). Security issues: see [SECURITY.md](SECURITY.md).

## License

MIT
