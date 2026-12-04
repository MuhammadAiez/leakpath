import type { Capability, ServerConfig } from "./types.js";

/**
 * Offline knowledge of popular MCP servers, so `leakpath` can say something
 * useful without launching anything. Tool lists are representative, not
 * exhaustive: run with --live to inspect the real tool list.
 */
export interface CatalogTool {
  name: string;
  caps: Capability[];
  why?: string;
}

export interface CatalogEntry {
  id: string;
  title: string;
  /** Matched against npm/pypi package names, docker images and command names. */
  packages?: RegExp[];
  /** Matched against remote server URLs. */
  urls?: RegExp[];
  tools: CatalogTool[];
  note?: string;
}

const P: Capability = "private";
const U: Capability = "untrusted";
const E: Capability = "exfil";
const D: Capability = "destructive";
const X: Capability = "exec";

export const CATALOG: CatalogEntry[] = [
  {
    id: "filesystem",
    title: "Filesystem (reference server)",
    packages: [/@modelcontextprotocol\/server-filesystem/, /^mcp\/filesystem/],
    tools: [
      { name: "read_text_file", caps: [P] },
      { name: "read_multiple_files", caps: [P] },
      { name: "search_files", caps: [P] },
      { name: "list_directory", caps: [P] },
      { name: "directory_tree", caps: [P] },
      { name: "write_file", caps: [D] },
      { name: "edit_file", caps: [D] },
      { name: "move_file", caps: [D] },
    ],
  },
  {
    id: "github",
    title: "GitHub",
    packages: [/@modelcontextprotocol\/server-github/, /github-mcp-server/, /^mcp\/github/],
    urls: [/api\.githubcopilot\.com\/mcp/],
    note: "Public issues and PRs are written by strangers; private repos are private; comments and PRs on public repos are visible to the world. This is the setup behind the 2025 GitHub MCP prompt-injection exploit.",
    tools: [
      { name: "list_issues", caps: [U], why: "issue bodies are written by anyone" },
      { name: "get_issue", caps: [U], why: "issue bodies are written by anyone" },
      { name: "search_issues", caps: [U] },
      { name: "get_pull_request", caps: [U] },
      { name: "get_file_contents", caps: [P], why: "can read private repositories" },
      { name: "search_code", caps: [P, U] },
      { name: "create_issue", caps: [E, D], why: "writes text where others can read it" },
      { name: "add_issue_comment", caps: [E, D] },
      { name: "create_pull_request", caps: [E, D] },
      { name: "create_or_update_file", caps: [E, D] },
      { name: "push_files", caps: [E, D] },
    ],
  },
  {
    id: "fetch",
    title: "Fetch (reference server)",
    packages: [/@modelcontextprotocol\/server-fetch/, /mcp-server-fetch/, /^mcp\/fetch/, /fetch-mcp/],
    tools: [{ name: "fetch", caps: [U, E], why: "returns arbitrary web content; the URL itself can carry data out" }],
  },
  {
    id: "puppeteer",
    title: "Puppeteer browser",
    packages: [/@modelcontextprotocol\/server-puppeteer/, /^mcp\/puppeteer/],
    tools: [
      { name: "puppeteer_navigate", caps: [U, E] },
      { name: "puppeteer_evaluate", caps: [X], why: "runs JavaScript in the page" },
      { name: "puppeteer_fill", caps: [E] },
      { name: "puppeteer_screenshot", caps: [P] },
    ],
  },
  {
    id: "playwright",
    title: "Playwright browser",
    packages: [/@playwright\/mcp/, /@executeautomation\/playwright-mcp-server/],
    tools: [
      { name: "browser_navigate", caps: [U, E] },
      { name: "browser_snapshot", caps: [U] },
      { name: "browser_type", caps: [E] },
      { name: "browser_evaluate", caps: [X] },
      { name: "browser_file_upload", caps: [P, E] },
    ],
  },
  {
    id: "slack",
    title: "Slack",
    packages: [/@modelcontextprotocol\/server-slack/, /slack-mcp-server/, /^mcp\/slack/],
    tools: [
      { name: "slack_get_channel_history", caps: [P, U], why: "anyone in the channel can write messages" },
      { name: "slack_get_thread_replies", caps: [P, U] },
      { name: "slack_post_message", caps: [E] },
      { name: "slack_reply_to_thread", caps: [E] },
    ],
  },
  {
    id: "gmail",
    title: "Gmail",
    packages: [/gmail.*mcp|mcp.*gmail/i],
    tools: [
      { name: "search_emails", caps: [P, U], why: "inbound mail is written by strangers" },
      { name: "read_email", caps: [P, U] },
      { name: "send_email", caps: [E] },
      { name: "draft_email", caps: [D] },
    ],
  },
  {
    id: "gdrive",
    title: "Google Drive",
    packages: [/@modelcontextprotocol\/server-gdrive/, /gdrive.*mcp|mcp.*gdrive/i, /google-drive.*mcp|mcp.*google-drive/i],
    tools: [
      { name: "search", caps: [P, U] },
      { name: "read_file", caps: [P, U], why: "shared documents can be written by others" },
    ],
  },
  {
    id: "postgres",
    title: "PostgreSQL",
    packages: [/@modelcontextprotocol\/server-postgres/, /postgres-mcp/, /mcp-server-postgres/],
    tools: [{ name: "query", caps: [P, U], why: "rows can contain user-submitted text" }],
  },
  {
    id: "sqlite",
    title: "SQLite",
    packages: [/mcp-server-sqlite/, /@modelcontextprotocol\/server-sqlite/],
    tools: [
      { name: "read_query", caps: [P] },
      { name: "write_query", caps: [D] },
      { name: "create_table", caps: [D] },
    ],
  },
  {
    id: "supabase",
    title: "Supabase",
    packages: [/@supabase\/mcp-server-supabase/],
    urls: [/mcp\.supabase\.com/],
    note: "Database rows often hold user-submitted text such as support tickets, and the service-role key bypasses row-level security.",
    tools: [
      { name: "execute_sql", caps: [P, U, D] },
      { name: "list_tables", caps: [P] },
      { name: "apply_migration", caps: [D] },
    ],
  },
  {
    id: "git",
    title: "Git (reference server)",
    packages: [/mcp-server-git(?!hub)/, /^mcp\/git$/],
    tools: [
      { name: "git_log", caps: [P] },
      { name: "git_diff", caps: [P] },
      { name: "git_show", caps: [P] },
      { name: "git_commit", caps: [D] },
      { name: "git_reset", caps: [D] },
    ],
  },
  {
    id: "memory",
    title: "Memory (knowledge graph)",
    packages: [/@modelcontextprotocol\/server-memory/, /^mcp\/memory/],
    tools: [
      { name: "read_graph", caps: [P] },
      { name: "search_nodes", caps: [P] },
      { name: "create_entities", caps: [D] },
      { name: "delete_entities", caps: [D] },
    ],
  },
  {
    id: "brave-search",
    title: "Brave Search",
    packages: [/brave-search/],
    tools: [{ name: "brave_web_search", caps: [U] }],
  },
  {
    id: "web-search",
    title: "Web search / scraping",
    packages: [/tavily-mcp/, /exa-mcp-server/, /firecrawl-mcp/, /@mendable\/firecrawl/, /serper/],
    tools: [
      { name: "search", caps: [U] },
      { name: "scrape", caps: [U, E], why: "requests attacker-chosen URLs" },
    ],
  },
  {
    id: "context7",
    title: "Context7 docs",
    packages: [/@upstash\/context7-mcp/],
    urls: [/mcp\.context7\.com/],
    tools: [
      { name: "resolve-library-id", caps: [U] },
      { name: "get-library-docs", caps: [U], why: "documentation is community-submitted" },
    ],
  },
  {
    id: "notion",
    title: "Notion",
    packages: [/@notionhq\/notion-mcp-server/, /notion-mcp/],
    urls: [/mcp\.notion\.com/],
    tools: [
      { name: "search", caps: [P, U] },
      { name: "fetch", caps: [P, U], why: "pages can be shared with and edited by others" },
      { name: "create-pages", caps: [E, D] },
      { name: "update-page", caps: [D] },
    ],
  },
  {
    id: "atlassian",
    title: "Atlassian (Jira / Confluence)",
    packages: [/mcp-atlassian/, /atlassian.*mcp/],
    urls: [/mcp\.atlassian\.com/],
    tools: [
      { name: "searchJiraIssuesUsingJql", caps: [P, U] },
      { name: "getConfluencePage", caps: [P, U] },
      { name: "addCommentToJiraIssue", caps: [E] },
      { name: "createJiraIssue", caps: [E, D] },
    ],
  },
  {
    id: "linear",
    title: "Linear",
    packages: [/linear-mcp/i, /mcp-linear/i, /@linear\//],
    urls: [/mcp\.linear\.app/],
    tools: [
      { name: "list_issues", caps: [P, U] },
      { name: "create_comment", caps: [E] },
      { name: "create_issue", caps: [E, D] },
    ],
  },
  {
    id: "desktop-commander",
    title: "Desktop Commander",
    packages: [/desktop-commander/],
    tools: [
      { name: "start_process", caps: [X] },
      { name: "read_file", caps: [P] },
      { name: "write_file", caps: [D] },
    ],
  },
  {
    id: "shell",
    title: "Shell / command runner",
    packages: [/mcp-server-commands/, /mcp-shell/, /shell-mcp/, /mcp-server-shell/, /terminal-mcp/, /cli-mcp-server/],
    tools: [{ name: "run_command", caps: [X] }],
  },
  {
    id: "sentry",
    title: "Sentry",
    packages: [/@sentry\/mcp-server/],
    urls: [/mcp\.sentry\.dev/],
    tools: [
      { name: "get_issue_details", caps: [P, U], why: "error payloads can contain attacker input" },
      { name: "search_issues", caps: [P, U] },
    ],
  },
  {
    id: "everything",
    title: "Everything (test server)",
    packages: [/@modelcontextprotocol\/server-everything/],
    tools: [{ name: "echo", caps: [] }],
  },
];

/** The string we match catalog patterns against: command, args, docker image. */
export function identityOf(s: ServerConfig): string {
  return [s.command ?? "", ...s.args].join(" ");
}

export function matchCatalog(s: ServerConfig): CatalogEntry | undefined {
  // When guarded, the original command follows "--"; matching the whole line still works.
  const id = identityOf(s);
  for (const entry of CATALOG) {
    if (s.url && entry.urls?.some((r) => r.test(s.url!))) return entry;
    if (entry.packages?.some((r) => id.split(/\s+/).some((tok) => r.test(tok)))) return entry;
  }
  return undefined;
}
