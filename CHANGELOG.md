# Changelog

## 0.3.0 — 2026-12-25

- **Catalog: 64 entries for 61 popular MCP servers** (was 24). New: Serena, Obsidian, Chrome DevTools, Browserbase, BrowserTools, Tavily, Exa, Firecrawl, DuckDuckGo, SearXNG, MarkItDown, YouTube transcripts, arXiv, Google Maps, DeepWiki, AWS docs, Shopify dev docs, 21st.dev Magic, Discord, Todoist, Airtable, HubSpot, Figma, Zapier, MySQL, MongoDB, Redis, Qdrant, Neon, Stripe, Cloudflare, Heroku, Docker, Kubernetes, GitLab, Claude Context, Sequential Thinking, Time. The two Playwright servers, local and remote Notion and Atlassian, and the old catch-all web-search entry are now separate, with tool names checked against each server's published npm or PyPI package.
- **`npx leakpath --badge`** grades only the repository's own MCP configs and prints a README badge.
- The markdown report (Action job summary, PR comments) shows the grade and a copyable badge; `--json` includes `grade`; the GitHub Action has a `grade` output.
- **Write-up**: [The lethal trifecta forms across MCP servers, not inside them](https://muhammadaiez.github.io/leakpath/why.html).
- Issue forms for misclassified tools, new catalog servers and bugs; a 10-minute catalog guide in CONTRIBUTING.md.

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
