# Changelog

## 0.2.0 — 2026-12-15

- **Claude Code hook guard.** `npx leakpath hook install --write` adds leakpath as a `PreToolUse`/`PostToolUse` hook in `~/.claude/settings.json` (or `--project` / `--local`). Every `mcp__*` tool call, remote servers included, goes through session taint tracking, DLP, deny rules and poisoned-tool checks. When the trifecta forms, Claude Code asks you before the outbound call runs. Merges with your other hooks, keeps a backup, and `hook uninstall --write` removes it. New `claudeCode` policy block (`decision`, `assumePrivate`, `guardWebFetch`). The hook fails open with a warning.
- **Browser playground** at https://muhammadaiez.github.io/leakpath/: paste an MCP config (Claude Desktop, Claude Code, Cursor, VS Code, ...) and get leak paths and findings. Same scanner, bundled for the browser; the page's CSP forbids network requests.
- **Grade and share card.** Every scan ends with a grade A-F. `npx leakpath --card` prints a link to a share card with a PNG download and a post-on-X button. The card holds only counts and public server types, never names, paths or secrets.
- Scan marks Claude Code servers as guarded when the hook is installed, and suggests `hook install` for Claude Code and `wrap` for other clients.
- LP005 fix text matches the runner: a version for npx, `==` for uvx, a digest for docker.

## 0.1.0 — 2026-12-04

First release.

- `leakpath` scanner: auto-discovers MCP configs for Claude Desktop, Claude Code, Cursor, VS Code, Windsurf and Gemini CLI; classifies tools as untrusted / private / exfil / destructive / exec; enumerates cross-server lethal-trifecta leak paths.
- Offline catalog of ~25 popular servers; `--live` mode with a built-in MCP client (stdio and Streamable HTTP).
- Rules LP000–LP012: trifecta, single-server trifecta, code execution, tool poisoning, plain-text secrets, unpinned packages, plain HTTP, tool shadowing, unisolated containers, broad filesystem roots.
- Text, JSON, SARIF and Markdown output; `--fail-on` for CI; GitHub Action.
- `leakpath guard`: stdio proxy with session taint shared across servers, credential DLP, poisoned-tool hiding, rug-pull detection, policy rules, single-use human approvals, hash-chained audit log.
- `leakpath wrap` / `unwrap` with dry run and backups; `status`, `allow`, `reset`, `audit [verify]`, `policy init`, `pins accept`.
