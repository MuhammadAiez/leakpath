import assert from "node:assert/strict";
import { test } from "node:test";
import { hasTrifecta, staticReport } from "../src/analyze.js";
import { CATALOG, matchCatalog } from "../src/catalog.js";
import type { ServerConfig } from "../src/types.js";

const CAPS = new Set(["untrusted", "private", "exfil", "destructive", "exec"]);

function cfg(line: string): ServerConfig {
  const base = { name: "x", client: "claude-desktop" as const, configPath: "/c.json", env: {}, headers: {}, guarded: false, disabled: false };
  if (/^https?:\/\//.test(line)) return { ...base, transport: "http", args: [], url: line };
  const [command, ...args] = line.split(/\s+/);
  return { ...base, transport: "stdio", command, args };
}

/** Install lines as each server's README gives them, and the entry they must hit. */
const CASES: Array<[string, string, string?]> = [
  ["npx -y @modelcontextprotocol/server-filesystem /Users/me/projects", "filesystem"],
  ["npx -y @wonderwhy-er/desktop-commander@latest", "desktop-commander"],
  ["uvx --from git+https://github.com/oraios/serena serena start-mcp-server", "serena"],
  ["uvx mcp-obsidian", "obsidian"],
  ["npx -y @modelcontextprotocol/server-memory", "memory"],
  ["npx @zilliz/claude-context-mcp@latest", "claude-context"],
  ["npx -y @modelcontextprotocol/server-gitlab", "gitlab"],
  ["docker run -i --rm -e GITHUB_PERSONAL_ACCESS_TOKEN ghcr.io/github/github-mcp-server", "github"],
  ["https://api.githubcopilot.com/mcp/", "github"],
  ["uvx mcp-server-git --repository /repo", "git"],
  ["uvx mcp-server-fetch", "fetch"],
  ["npx -y @modelcontextprotocol/server-puppeteer", "puppeteer"],
  ["npx @playwright/mcp@latest", "playwright", "Playwright browser"],
  ["npx -y @executeautomation/playwright-mcp-server", "playwright", "Playwright browser (ExecuteAutomation)"],
  ["npx chrome-devtools-mcp@latest", "chrome-devtools"],
  ["npx @browserbasehq/mcp-server-browserbase", "browserbase"],
  ["npx @agentdeskai/browser-tools-mcp@latest", "browser-tools"],
  ["npx -y @brave/brave-search-mcp-server", "brave-search"],
  ["npx -y tavily-mcp@0.2.3", "tavily"],
  ["npx -y exa-mcp-server", "exa"],
  ["npx -y firecrawl-mcp", "firecrawl"],
  ["uvx duckduckgo-mcp-server", "duckduckgo"],
  ["uvx mcp-searxng", "searxng"],
  ["uvx markitdown-mcp", "markitdown"],
  ["npx -y @kimtaeyoon83/mcp-server-youtube-transcript", "youtube"],
  ["uv tool run arxiv-mcp-server --storage-path /papers", "arxiv"],
  ["npx -y @modelcontextprotocol/server-google-maps", "google-maps"],
  ["npx -y @upstash/context7-mcp", "context7"],
  ["https://mcp.deepwiki.com/mcp", "deepwiki"],
  ["uvx awslabs.aws-documentation-mcp-server@latest", "aws-docs"],
  ["npx -y @shopify/dev-mcp@latest", "shopify-dev"],
  ["npx -y @21st-dev/magic@latest", "magic"],
  ["npx -y @modelcontextprotocol/server-slack", "slack"],
  ["npx -y discord-mcp", "discord"],
  ["npx @gongrzhe/server-gmail-autoauth-mcp", "gmail"],
  ["npx -y @modelcontextprotocol/server-gdrive", "gdrive"],
  ["npx -y @notionhq/notion-mcp-server", "notion", "Notion"],
  ["https://mcp.notion.com/mcp", "notion", "Notion (remote)"],
  ["uvx mcp-atlassian", "atlassian", "Atlassian (Jira / Confluence)"],
  ["https://mcp.atlassian.com/v1/sse", "atlassian", "Atlassian (remote)"],
  ["https://mcp.linear.app/sse", "linear"],
  ["npx -y todoist-mcp-server", "todoist"],
  ["npx -y airtable-mcp-server", "airtable"],
  ["npx -y @hubspot/mcp-server", "hubspot"],
  ["npx -y figma-developer-mcp --stdio", "figma"],
  ["https://mcp.zapier.com/api/mcp/mcp", "zapier"],
  ["npx -y @modelcontextprotocol/server-postgres postgresql://localhost/db", "postgres"],
  ["npx -y @benborla29/mcp-server-mysql", "mysql"],
  ["uvx mcp-server-sqlite --db-path test.db", "sqlite"],
  ["npx -y mongodb-mcp-server --readOnly", "mongodb"],
  ["npx -y @modelcontextprotocol/server-redis redis://localhost:6379", "redis"],
  ["uvx mcp-server-qdrant", "qdrant"],
  ["npx -y @supabase/mcp-server-supabase@latest --read-only", "supabase"],
  ["npx -y @neondatabase/mcp-server-neon start", "neon"],
  ["npx -y @stripe/mcp --tools=all", "stripe"],
  ["https://mcp.stripe.com", "stripe"],
  ["npx @cloudflare/mcp-server-cloudflare run", "cloudflare"],
  ["npx -y @heroku/mcp-server", "heroku"],
  ["uvx mcp-server-docker", "docker"],
  ["npx mcp-server-kubernetes", "kubernetes"],
  ["npx @sentry/mcp-server@latest", "sentry"],
  ["npx -y @modelcontextprotocol/server-sequential-thinking", "sequential-thinking"],
  ["uvx mcp-server-time", "time"],
  ["npx -y @modelcontextprotocol/server-everything", "everything"],
];

test("install lines from each server's README match the right catalog entry", () => {
  for (const [line, id, title] of CASES) {
    const e = matchCatalog(cfg(line));
    assert.equal(e?.id, id, `${line} → ${e?.id} (${e?.title})`);
    if (title) assert.equal(e?.title, title, line);
  }
});

test("catalog is at least 60 entries and every entry is well formed", () => {
  assert.ok(CATALOG.length >= 60, `only ${CATALOG.length} entries`);
  const keys = new Set<string>();
  for (const e of CATALOG) {
    assert.match(e.id, /^[a-z0-9-]{1,32}$/, "id must be card-safe");
    assert.ok(!keys.has(e.title), `duplicate title ${e.title}`);
    keys.add(e.title);
    assert.ok(e.packages?.length || e.urls?.length, `${e.id} has no way to match`);
    const names = new Set<string>();
    for (const t of e.tools) {
      assert.ok(!names.has(t.name), `${e.title}: duplicate tool ${t.name}`);
      names.add(t.name);
      for (const c of t.caps) assert.ok(CAPS.has(c), `${e.title}.${t.name}: bad cap ${c}`);
    }
  }
});

test("every catalog id is reachable from at least one README install line", () => {
  const covered = new Set(CASES.map(([, id]) => id));
  const missing = [...new Set(CATALOG.map((e) => e.id))].filter((id) => id !== "web-search" && id !== "shell" && !covered.has(id));
  assert.deepEqual(missing, []);
});

test("the servers behind real incidents are still a full trifecta on their own", () => {
  for (const line of ["ghcr.io/github/github-mcp-server", "https://mcp.zapier.com/api/mcp/mcp", "npx -y @wonderwhy-er/desktop-commander"]) {
    assert.ok(hasTrifecta(staticReport(cfg(line)).caps), line);
  }
});

test("reference servers that only read stay free of exfil", () => {
  for (const line of ["npx -y @modelcontextprotocol/server-filesystem /tmp", "uvx mcp-server-git", "uvx mcp-server-time", "npx -y @modelcontextprotocol/server-memory"]) {
    assert.ok(!staticReport(cfg(line)).caps.includes("exfil"), line);
  }
});
