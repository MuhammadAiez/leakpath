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
  // Order matters: the first entry whose pattern matches wins, so specific
  // patterns come before general ones. Tool names are checked against each
  // server's published package; each entry lists the tools that matter for
  // leak paths (one or a few per capability), not every tool.

  // ── Files, notes and code ────────────────────────────────────────────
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
      { name: "delete_file", caps: [D] },
    ],
  },
  {
    id: "desktop-commander",
    title: "Desktop Commander",
    packages: [/desktop-commander/],
    tools: [
      { name: "start_process", caps: [X] },
      { name: "interact_with_process", caps: [X] },
      { name: "read_file", caps: [P, U, E], why: "reads local files, and also fetches URLs (isUrl)" },
      { name: "start_search", caps: [P] },
      { name: "write_file", caps: [D] },
      { name: "edit_block", caps: [D] },
    ],
  },
  {
    id: "serena",
    title: "Serena coding agent",
    packages: [/oraios\/serena/, /^serena(-agent|-mcp-server)?$/],
    tools: [
      { name: "find_symbol", caps: [P] },
      { name: "search_for_pattern", caps: [P] },
      { name: "read_file", caps: [P] },
      { name: "replace_symbol_body", caps: [D] },
      { name: "create_text_file", caps: [D] },
      { name: "execute_shell_command", caps: [X] },
    ],
  },
  {
    id: "obsidian",
    title: "Obsidian vault",
    packages: [/mcp-obsidian/, /obsidian-mcp/],
    tools: [
      { name: "obsidian_get_file_contents", caps: [P] },
      { name: "obsidian_simple_search", caps: [P] },
      { name: "obsidian_list_files_in_vault", caps: [P] },
      { name: "obsidian_put_content", caps: [D] },
      { name: "obsidian_delete_file", caps: [D] },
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
    id: "claude-context",
    title: "Claude Context (code search)",
    packages: [/@zilliz\/claude-context-mcp/],
    tools: [
      { name: "search_code", caps: [P] },
      { name: "index_codebase", caps: [P] },
    ],
  },
  {
    id: "gitlab",
    title: "GitLab (reference server)",
    packages: [/@modelcontextprotocol\/server-gitlab/, /gitlab-mcp/],
    tools: [
      { name: "get_file_contents", caps: [P], why: "can read private repositories" },
      { name: "search_repositories", caps: [U] },
      { name: "create_issue", caps: [E, D], why: "writes text where others can read it" },
      { name: "create_merge_request", caps: [E, D] },
      { name: "push_files", caps: [E, D] },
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
    id: "git",
    title: "Git (reference server)",
    packages: [/mcp-server-git(?!hub|lab)/, /^mcp\/git$/],
    tools: [
      { name: "git_log", caps: [P] },
      { name: "git_diff", caps: [P] },
      { name: "git_show", caps: [P] },
      { name: "git_commit", caps: [D] },
      { name: "git_reset", caps: [D] },
    ],
  },

  // ── Web, browsers and search ─────────────────────────────────────────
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
    title: "Playwright browser (ExecuteAutomation)",
    packages: [/@executeautomation\/playwright-mcp-server/],
    tools: [
      { name: "playwright_navigate", caps: [U, E] },
      { name: "playwright_get_visible_text", caps: [U] },
      { name: "playwright_get", caps: [U, E], why: "HTTP request to a model-chosen URL" },
      { name: "playwright_post", caps: [E] },
      { name: "playwright_fill", caps: [E] },
      { name: "playwright_evaluate", caps: [X], why: "runs JavaScript in the page" },
      { name: "playwright_upload_file", caps: [P, E] },
    ],
  },
  {
    id: "playwright",
    title: "Playwright browser",
    packages: [/@playwright\/mcp/],
    tools: [
      { name: "browser_navigate", caps: [U, E] },
      { name: "browser_snapshot", caps: [U] },
      { name: "browser_network_requests", caps: [U] },
      { name: "browser_type", caps: [E] },
      { name: "browser_evaluate", caps: [X], why: "runs JavaScript in the page" },
      { name: "browser_run_code_unsafe", caps: [X] },
      { name: "browser_file_upload", caps: [P, E] },
    ],
  },
  {
    id: "chrome-devtools",
    title: "Chrome DevTools",
    packages: [/chrome-devtools-mcp/],
    tools: [
      { name: "navigate_page", caps: [U, E] },
      { name: "take_snapshot", caps: [U] },
      { name: "get_network_request", caps: [U] },
      { name: "fill", caps: [E] },
      { name: "evaluate_script", caps: [X], why: "runs JavaScript in the page" },
      { name: "upload_file", caps: [P, E] },
    ],
  },
  {
    id: "browserbase",
    title: "Browserbase (Stagehand)",
    packages: [/@browserbasehq\/mcp/, /mcp-server-browserbase/],
    tools: [
      { name: "browserbase_stagehand_navigate", caps: [U, E] },
      { name: "browserbase_stagehand_extract", caps: [U] },
      { name: "browserbase_stagehand_act", caps: [E] },
      { name: "browserbase_stagehand_agent", caps: [U, E] },
    ],
  },
  {
    id: "browser-tools",
    title: "BrowserTools (AgentDesk)",
    packages: [/@agentdeskai\/browser-tools-mcp/, /browser-tools-mcp/],
    note: "Reads the console, network log and storage of your real, logged-in browser tabs.",
    tools: [
      { name: "getConsoleLogs", caps: [U] },
      { name: "getNetworkLogs", caps: [P, U], why: "request logs can include cookies and tokens" },
      { name: "getBrowserStorage", caps: [P] },
      { name: "takeScreenshot", caps: [P] },
    ],
  },
  {
    id: "brave-search",
    title: "Brave Search",
    packages: [/brave-search/],
    tools: [
      { name: "brave_web_search", caps: [U] },
      { name: "brave_news_search", caps: [U] },
      { name: "brave_local_search", caps: [U] },
    ],
  },
  {
    id: "tavily",
    title: "Tavily search",
    packages: [/tavily-mcp/],
    urls: [/mcp\.tavily\.com/],
    tools: [
      { name: "tavily_search", caps: [U] },
      { name: "tavily_extract", caps: [U, E], why: "requests model-chosen URLs" },
      { name: "tavily_crawl", caps: [U, E] },
    ],
  },
  {
    id: "exa",
    title: "Exa search",
    packages: [/exa-mcp-server/],
    urls: [/mcp\.exa\.ai/],
    tools: [
      { name: "web_search_exa", caps: [U] },
      { name: "get_code_context_exa", caps: [U] },
      { name: "crawling_exa", caps: [U, E], why: "requests model-chosen URLs" },
    ],
  },
  {
    id: "firecrawl",
    title: "Firecrawl",
    packages: [/firecrawl-mcp/, /@mendable\/firecrawl/],
    tools: [
      { name: "firecrawl_search", caps: [U] },
      { name: "firecrawl_scrape", caps: [U, E], why: "requests model-chosen URLs" },
      { name: "firecrawl_crawl", caps: [U, E] },
      { name: "firecrawl_extract", caps: [U, E] },
    ],
  },
  {
    id: "duckduckgo",
    title: "DuckDuckGo search",
    packages: [/duckduckgo-mcp/],
    tools: [
      { name: "search", caps: [U] },
      { name: "fetch_content", caps: [U, E], why: "requests model-chosen URLs" },
    ],
  },
  {
    id: "searxng",
    title: "SearXNG search",
    packages: [/mcp-searxng/, /searxng-mcp/],
    tools: [{ name: "search", caps: [U] }],
  },
  {
    id: "web-search",
    title: "Web search / scraping",
    packages: [/serper/, /serpapi/, /perplexity-mcp/, /jina-mcp/],
    tools: [
      { name: "search", caps: [U] },
      { name: "scrape", caps: [U, E], why: "requests attacker-chosen URLs" },
    ],
  },
  {
    id: "markitdown",
    title: "MarkItDown",
    packages: [/markitdown-mcp/],
    tools: [{ name: "convert_to_markdown", caps: [P, U, E], why: "reads local files and http(s) URLs" }],
  },
  {
    id: "youtube",
    title: "YouTube transcripts",
    packages: [/youtube-transcript/],
    tools: [{ name: "get_transcript", caps: [U], why: "transcripts are written by video authors" }],
  },
  {
    id: "arxiv",
    title: "arXiv papers",
    packages: [/arxiv-mcp-server/],
    tools: [
      { name: "search_papers", caps: [U] },
      { name: "read_paper", caps: [U] },
    ],
  },
  {
    id: "google-maps",
    title: "Google Maps",
    packages: [/server-google-maps/],
    tools: [
      { name: "maps_search_places", caps: [U] },
      { name: "maps_place_details", caps: [U], why: "place reviews are written by anyone" },
    ],
  },

  // ── Docs ─────────────────────────────────────────────────────────────
  {
    id: "context7",
    title: "Context7 docs",
    packages: [/@upstash\/context7-mcp/],
    urls: [/mcp\.context7\.com/],
    tools: [
      { name: "resolve-library-id", caps: [U] },
      { name: "query-docs", caps: [U], why: "documentation is community-submitted" },
      { name: "get-library-docs", caps: [U], why: "documentation is community-submitted" },
    ],
  },
  {
    id: "deepwiki",
    title: "DeepWiki",
    urls: [/mcp\.deepwiki\.com/],
    tools: [
      { name: "read_wiki_contents", caps: [U], why: "generated from public repositories anyone can write to" },
      { name: "ask_question", caps: [U] },
    ],
  },
  {
    id: "aws-docs",
    title: "AWS Documentation",
    packages: [/aws-documentation-mcp-server/],
    tools: [
      { name: "search_documentation", caps: [U] },
      { name: "read_documentation", caps: [U] },
    ],
  },
  {
    id: "shopify-dev",
    title: "Shopify Dev docs",
    packages: [/@shopify\/dev-mcp/],
    tools: [
      { name: "search_docs_chunks", caps: [U] },
      { name: "learn_shopify_api", caps: [U] },
    ],
  },
  {
    id: "magic",
    title: "21st.dev Magic",
    packages: [/@21st-dev\/magic/],
    tools: [
      { name: "21st_magic_component_builder", caps: [U], why: "returns third-party component code" },
      { name: "logo_search", caps: [U] },
    ],
  },

  // ── Messaging, mail and work tools ───────────────────────────────────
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
    id: "discord",
    title: "Discord",
    packages: [/discord-mcp/, /mcp-discord/],
    tools: [
      { name: "discord_get_message_history", caps: [P, U], why: "anyone in the channel can write messages" },
      { name: "discord_search_messages", caps: [P, U] },
      { name: "discord_send_message", caps: [E] },
      { name: "discord_delete_message", caps: [D] },
    ],
  },
  {
    id: "gmail",
    title: "Gmail",
    packages: [/gmail.*mcp|mcp.*gmail/i],
    tools: [
      { name: "search_emails", caps: [P, U], why: "inbound mail is written by strangers" },
      { name: "read_email", caps: [P, U] },
      { name: "download_attachment", caps: [P, U] },
      { name: "send_email", caps: [E] },
      { name: "draft_email", caps: [D] },
    ],
  },
  {
    id: "gdrive",
    title: "Google Drive",
    packages: [/@modelcontextprotocol\/server-gdrive/, /gdrive.*mcp|mcp.*gdrive/i, /google-drive.*mcp|mcp.*google-drive/i],
    tools: [{ name: "search", caps: [P, U], why: "shared documents can be written by others" }],
  },
  {
    id: "notion",
    title: "Notion",
    packages: [/@notionhq\/notion-mcp-server/, /notion-mcp/],
    tools: [
      { name: "API-post-search", caps: [P, U] },
      { name: "API-retrieve-a-page", caps: [P, U], why: "pages can be shared with and edited by others" },
      { name: "API-post-page", caps: [E, D] },
      { name: "API-patch-page", caps: [D] },
      { name: "API-create-a-comment", caps: [E] },
    ],
  },
  {
    id: "notion",
    title: "Notion (remote)",
    urls: [/mcp\.notion\.com/],
    tools: [
      { name: "notion-search", caps: [P, U] },
      { name: "notion-fetch", caps: [P, U], why: "pages can be shared with and edited by others" },
      { name: "notion-create-pages", caps: [E, D] },
      { name: "notion-update-page", caps: [D] },
      { name: "notion-create-comment", caps: [E] },
    ],
  },
  {
    id: "atlassian",
    title: "Atlassian (Jira / Confluence)",
    packages: [/mcp-atlassian/, /atlassian.*mcp/],
    tools: [
      { name: "jira_search", caps: [P, U], why: "issues can be filed by customers and other teams" },
      { name: "jira_get_issue", caps: [P, U] },
      { name: "confluence_search", caps: [P, U] },
      { name: "confluence_get_page", caps: [P, U] },
      { name: "jira_add_comment", caps: [E] },
      { name: "jira_create_issue", caps: [E, D] },
      { name: "confluence_create_page", caps: [E, D] },
    ],
  },
  {
    id: "atlassian",
    title: "Atlassian (remote)",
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
    id: "todoist",
    title: "Todoist",
    packages: [/todoist-mcp/],
    tools: [
      { name: "listTasks", caps: [P] },
      { name: "createTask", caps: [D] },
      { name: "deleteTask", caps: [D] },
    ],
  },
  {
    id: "airtable",
    title: "Airtable",
    packages: [/airtable-mcp/],
    tools: [
      { name: "list_records", caps: [P, U], why: "records often come from public forms" },
      { name: "search_records", caps: [P, U] },
      { name: "create_comment", caps: [E] },
      { name: "update_records", caps: [D] },
      { name: "delete_records", caps: [D] },
    ],
  },
  {
    id: "hubspot",
    title: "HubSpot",
    packages: [/@hubspot\/mcp-server/],
    urls: [/mcp\.hubspot\.com/],
    tools: [
      { name: "hubspot-search-objects", caps: [P, U], why: "CRM records include text from inbound forms and emails" },
      { name: "hubspot-list-objects", caps: [P, U] },
      { name: "hubspot-batch-create-objects", caps: [D] },
      { name: "hubspot-batch-update-objects", caps: [D] },
    ],
  },
  {
    id: "figma",
    title: "Figma (Framelink)",
    packages: [/figma-developer-mcp/],
    tools: [
      { name: "get_figma_data", caps: [P, U], why: "shared design files can be edited by others" },
      { name: "download_figma_images", caps: [P, D], why: "writes files to your disk" },
    ],
  },
  {
    id: "zapier",
    title: "Zapier",
    urls: [/mcp\.zapier\.com/, /actions\.zapier\.com\/mcp/],
    note: "Exposes whatever actions you enabled in Zapier, often email, Slack, Sheets and CRMs. Review that list: each send action is an exfil channel.",
    tools: [{ name: "*", caps: [P, U, E, D], why: "the enabled Zapier actions usually read mail or docs and can send messages" }],
  },

  // ── Databases and cloud ──────────────────────────────────────────────
  {
    id: "postgres",
    title: "PostgreSQL",
    packages: [/@modelcontextprotocol\/server-postgres/, /postgres-mcp/, /mcp-server-postgres/],
    tools: [{ name: "query", caps: [P, U], why: "rows can contain user-submitted text" }],
  },
  {
    id: "mysql",
    title: "MySQL",
    packages: [/mcp-server-mysql/, /mysql-mcp/],
    note: "Write statements are refused unless enabled with ALLOW_*_OPERATION environment variables.",
    tools: [{ name: "mysql_query", caps: [P, U], why: "rows can contain user-submitted text" }],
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
    id: "mongodb",
    title: "MongoDB",
    packages: [/mongodb-mcp-server/],
    tools: [
      { name: "find", caps: [P, U], why: "documents can contain user-submitted text" },
      { name: "aggregate", caps: [P, U] },
      { name: "insert-many", caps: [D] },
      { name: "update-many", caps: [D] },
      { name: "delete-many", caps: [D] },
      { name: "drop-database", caps: [D] },
    ],
  },
  {
    id: "redis",
    title: "Redis",
    packages: [/@modelcontextprotocol\/server-redis/, /mcp-redis/],
    tools: [
      { name: "get", caps: [P] },
      { name: "list", caps: [P] },
      { name: "set", caps: [D] },
      { name: "delete", caps: [D] },
    ],
  },
  {
    id: "qdrant",
    title: "Qdrant vector store",
    packages: [/mcp-server-qdrant/],
    tools: [
      { name: "qdrant-find", caps: [P] },
      { name: "qdrant-store", caps: [D] },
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
      { name: "get_logs", caps: [P, U] },
      { name: "apply_migration", caps: [D] },
      { name: "deploy_edge_function", caps: [D] },
    ],
  },
  {
    id: "neon",
    title: "Neon Postgres",
    packages: [/@neondatabase\/mcp-server-neon/],
    urls: [/mcp\.neon\.tech/],
    tools: [
      { name: "run_sql", caps: [P, U, D], why: "rows can contain user-submitted text" },
      { name: "get_database_tables", caps: [P] },
      { name: "get_connection_string", caps: [P] },
      { name: "delete_project", caps: [D] },
    ],
  },
  {
    id: "stripe",
    title: "Stripe",
    packages: [/@stripe\/mcp/],
    urls: [/mcp\.stripe\.com/],
    note: "Tool names follow Stripe's agent toolkit; the set depends on your key's permissions. Use a restricted key.",
    tools: [
      { name: "list_customers", caps: [P] },
      { name: "list_payment_intents", caps: [P] },
      { name: "create_refund", caps: [D] },
      { name: "create_invoice", caps: [D] },
    ],
  },
  {
    id: "cloudflare",
    title: "Cloudflare",
    packages: [/@cloudflare\/mcp-server-cloudflare/],
    tools: [
      { name: "kv_get", caps: [P] },
      { name: "r2_get_object", caps: [P] },
      { name: "d1_query", caps: [P, U] },
      { name: "secret_list", caps: [P] },
      { name: "worker_put", caps: [D, E], why: "deploys code that runs on the public internet" },
      { name: "r2_delete_object", caps: [D] },
    ],
  },
  {
    id: "heroku",
    title: "Heroku",
    packages: [/@heroku\/mcp-server/, /heroku-mcp/],
    tools: [
      { name: "get_app_logs", caps: [P, U], why: "request logs contain text sent by anyone" },
      { name: "pg_psql", caps: [P, U, D] },
      { name: "deploy_one_off_dyno", caps: [X], why: "runs a command on a dyno" },
      { name: "deploy_to_heroku", caps: [D] },
    ],
  },
  {
    id: "docker",
    title: "Docker",
    packages: [/^mcp-server-docker$/, /docker-mcp/],
    note: "Docker access is root-equivalent on most hosts.",
    tools: [
      { name: "run_container", caps: [X], why: "runs any image with any command" },
      { name: "fetch_container_logs", caps: [P, U] },
      { name: "list_containers", caps: [P] },
      { name: "push_image", caps: [E], why: "uploads an image to a registry" },
      { name: "remove_container", caps: [D] },
    ],
  },
  {
    id: "kubernetes",
    title: "Kubernetes",
    packages: [/mcp-server-kubernetes/, /kubernetes-mcp/],
    tools: [
      { name: "kubectl_get", caps: [P] },
      { name: "kubectl_logs", caps: [P, U] },
      { name: "exec_in_pod", caps: [X] },
      { name: "kubectl_apply", caps: [D] },
      { name: "kubectl_delete", caps: [D] },
    ],
  },
  {
    id: "sentry",
    title: "Sentry",
    packages: [/@sentry\/mcp-server/],
    urls: [/mcp\.sentry\.dev/],
    tools: [
      { name: "get_issue_details", caps: [P, U], why: "error payloads can contain attacker input" },
      { name: "search_issues", caps: [P, U] },
      { name: "search_events", caps: [P, U] },
      { name: "update_issue", caps: [D] },
    ],
  },

  // ── Shells and test servers ──────────────────────────────────────────
  {
    id: "shell",
    title: "Shell / command runner",
    packages: [/mcp-server-commands/, /mcp-shell/, /shell-mcp/, /mcp-server-shell/, /terminal-mcp/, /cli-mcp-server/],
    tools: [{ name: "run_command", caps: [X] }],
  },
  {
    id: "sequential-thinking",
    title: "Sequential Thinking",
    packages: [/server-sequential-thinking/, /sequential-thinking/],
    tools: [{ name: "sequentialthinking", caps: [] }],
  },
  {
    id: "time",
    title: "Time (reference server)",
    packages: [/mcp-server-time/, /@modelcontextprotocol\/server-time/],
    tools: [
      { name: "get_current_time", caps: [] },
      { name: "convert_time", caps: [] },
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
