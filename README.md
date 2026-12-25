<div align="center">

# leakpath

**Find the paths your AI agent could leak your data through, then close them.**

`npx leakpath` scans every MCP server you have installed (Claude Desktop, Claude Code, Cursor, VS Code, Windsurf, Gemini CLI) for the *lethal trifecta*. `npx leakpath hook install` adds a guard to Claude Code that pauses the leak as it happens, and `leakpath wrap` does the same for the other clients.

Zero dependencies · runs locally · nothing leaves your machine · MIT

**[Try it in your browser →](https://muhammadaiez.github.io/leakpath/)** paste an MCP config, get your grade. Nothing is uploaded.

[![npm](https://img.shields.io/npm/v/leakpath?color=cb3837)](https://www.npmjs.com/package/leakpath)
[![CI](https://github.com/MuhammadAiez/leakpath/actions/workflows/ci.yml/badge.svg)](https://github.com/MuhammadAiez/leakpath/actions/workflows/ci.yml)
[![playground](https://img.shields.io/badge/playground-try%20in%20browser-d55fde)](https://muhammadaiez.github.io/leakpath/)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
![dependencies](https://img.shields.io/badge/runtime%20deps-0-brightgreen)

<img src="docs/demo.gif" alt="leakpath scanning an MCP setup, then blocking a prompt-injection attack" width="900">

</div>

---

## Demo

![leakpath demo: a terminal walkthrough of a real run](demo/demo.gif)

Video version: [demo/demo.mp4](demo/demo.mp4)

## The problem in one paragraph

An agent becomes exploitable when it can do three things at once: **read untrusted content** (a web page, a GitHub issue, an inbound email), **read your private data** (files, notes, a database), and **send data out** (post a message, open a PR, fetch a URL). Simon Willison calls this the [lethal trifecta](https://simonwillison.net/2025/Jun/16/the-lethal-trifecta/). Hidden text in the untrusted content tells the model to read your data and send it somewhere, and the model often complies.

The catch with MCP is that **no single server has to be dangerous.** A harmless `fetch` server plus a harmless `filesystem` server plus a harmless `slack` server, all loaded into the same client, form the trifecta together. Nobody reviews that combination, because each server was installed on a different day for a different reason.

leakpath looks at the combination. The longer version, with numbers and real incidents: [The lethal trifecta forms across MCP servers, not inside them](https://muhammadaiez.github.io/leakpath/why.html).

## Quick start

```bash
npx leakpath                      # offline scan of every MCP config on this machine
npx leakpath --live               # also start each server and read its real tool list
npx leakpath --card               # your grade (A-F) as a shareable card
npx leakpath hook install --write # Claude Code: guard every MCP tool call
npx leakpath wrap --write         # other clients: put the guard in front of each server
```

Requires Node 20+. Without `--write`, `hook install` and `wrap` only show what they would change. `hook uninstall --write` and `unwrap --write` undo them; a backup of every edited file is kept next to the original.

No Node handy, or want to check a friend's config? The [playground](https://muhammadaiez.github.io/leakpath/) runs the same scanner in your browser. Its Content-Security-Policy forbids network requests, so the config you paste stays in the tab.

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

**Offline vs `--live`.** By default nothing is executed: leakpath identifies about 60 popular servers (filesystem, GitHub, Slack, Notion, Playwright, Chrome DevTools, Supabase, Stripe, Docker, Zapier, …) from its built-in catalog, with tool names checked against each server's published package, and guesses the rest from their names. `--live` starts each configured server exactly as your client would, performs the MCP handshake, and classifies the real tool list. That is also when tool poisoning can be detected.

**Output formats.** `--json`, `--sarif` (GitHub code scanning), `--markdown` (PR comments), and `--fail-on high` for CI.

**Your grade.** Every scan ends with a grade: **A** no findings, **B** only medium findings, **C** high findings, **D** leak paths open, **F** ten or more leak paths. `npx leakpath --card` turns it into a link to a share card (an image you can download or post):

<img src="docs/card.png" alt="leakpath share card: grade F, 27 leak paths across 4 MCP servers" width="600">

The card link holds counts and public server types (`github`, `slack`, or `custom` for anything not in the catalog). No server names, paths, URLs or secrets. The data sits after the `#`, so it never reaches a web server.

## Claude Code: the hook guard

Claude Code runs a [hook](https://code.claude.com/docs/en/hooks) before and after every tool call. `npx leakpath hook install --write` adds leakpath there:

```bash
npx leakpath hook install           # dry run: show the change to ~/.claude/settings.json
npx leakpath hook install --write   # apply it (keeps your other hooks)
npx leakpath hook install --project --write   # only for this project (.claude/settings.json)
```

From then on, every `mcp__*` tool call in every session goes through the same taint tracking as the runtime guard below, with no change to your MCP configs. It covers remote (HTTP) servers too. Claude Code can read your files on its own, so the hook counts every session as holding private data: once an untrusted tool has run (a web fetch, a GitHub issue, an inbound email), the next call that can send data out is **paused**, and Claude Code asks you:

```
leakpath paused chat.send_message (it can send data out): this session read untrusted
content (web.fetch_url) and private data (Claude Code can read your files). Approve only
if you asked Claude to send this.
```

Approve it if you asked for it; deny it if you did not. Calls that carry a credential, match a `deny` rule or hit a poisoned tool are refused outright. Everything lands in the same audit log. Tune it in the policy file:

```jsonc
"claudeCode": {
  "decision": "ask",        // "deny": refuse instead of asking
  "assumePrivate": true,    // false: only count private data that came from an MCP tool
  "guardWebFetch": false    // true: also guard Claude Code's own WebFetch tool
}
```

If the hook itself ever fails, it lets the call through and prints a warning, so a leakpath bug cannot lock you out of your tools.

## The runtime guard (any MCP client)

The scanner tells you a leak *could* happen. The guard stops it when it *does*.

`leakpath wrap` rewrites each stdio server entry from

```json
"notes": { "command": "node", "args": ["notes-server.js"] }
```

to

```json
"notes": { "command": "npx", "args": ["-y", "leakpath@0.3.0", "guard", "--name", "notes", "--session", "claude-desktop", "--", "node", "notes-server.js"] }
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
      - uses: MuhammadAiez/leakpath@v0.3.0
        with:
          fail-on: high
```

Findings show up in the Security tab (SARIF), and each run's summary shows the grade and the findings. The grade is also an output (`steps.<id>.outputs.grade`). See [action.yml](action.yml) for inputs.

### A grade badge for your README

If your project commits MCP configs, show their grade:

```bash
npx leakpath --badge
```

```
leakpath grade A (No leak paths found) for .mcp.json

Add this to your README:

  [![leakpath grade A](https://img.shields.io/badge/leakpath-grade%20A-2ea44f)](https://github.com/MuhammadAiez/leakpath)
```

[![leakpath grade A](https://img.shields.io/badge/leakpath-grade%20A-2ea44f)](https://github.com/MuhammadAiez/leakpath)

`--badge` grades only the repository's own configs (`.mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json`, `.gemini/settings.json`), never your personal setup. The badge is a static image that holds only the letter; re-run it when your config changes.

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
- **`wrap` covers stdio servers.** Remote HTTP/SSE servers are scanned, but outside Claude Code they cannot be guarded yet. In Claude Code the hook covers every MCP server, remote ones included.
- **The hook asks; you decide.** If you approve every prompt without reading it, the hook cannot help. Set `"decision": "deny"` if you would rather it refuse.
- **It cannot stop a model from misusing a single tool's legitimate output inside that tool** (e.g. a browser tool navigating to an attacker URL as its first action). It shrinks the attack surface; it does not make prompt injection solved.
- **Pattern-based poisoning detection** catches the published attack styles, not every possible phrasing.

## How is this different from other MCP scanners?

There are good scanners that review servers one at a time. leakpath's focus is the **combination**: the paths that exist only because several servers sit in one client, and a guard that tracks taint **across** those servers at runtime. It runs fully offline by default, sends nothing to any API, and has zero runtime dependencies (about 4,500 lines of TypeScript you can read in an afternoon).

## Development

```bash
npm install
npm test          # builds, then runs the node:test suite
```

See [CONTRIBUTING.md](CONTRIBUTING.md). Security issues: see [SECURITY.md](SECURITY.md).

## License

MIT
