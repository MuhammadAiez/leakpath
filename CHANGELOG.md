# Changelog

## 0.1.0 — 2026-12-04

First release.

- `leakpath` scanner: auto-discovers MCP configs for Claude Desktop, Claude Code, Cursor, VS Code, Windsurf and Gemini CLI; classifies tools as untrusted / private / exfil / destructive / exec; enumerates cross-server lethal-trifecta leak paths.
- Offline catalog of ~25 popular servers; `--live` mode with a built-in MCP client (stdio and Streamable HTTP).
- Rules LP000–LP012: trifecta, single-server trifecta, code execution, tool poisoning, plain-text secrets, unpinned packages, plain HTTP, tool shadowing, unisolated containers, broad filesystem roots.
- Text, JSON, SARIF and Markdown output; `--fail-on` for CI; GitHub Action.
- `leakpath guard`: stdio proxy with session taint shared across servers, credential DLP, poisoned-tool hiding, rug-pull detection, policy rules, single-use human approvals, hash-chained audit log.
- `leakpath wrap` / `unwrap` with dry run and backups; `status`, `allow`, `reset`, `audit [verify]`, `policy init`, `pins accept`.
