import type { Capability, ClassifiedTool, ToolInfo } from "./types.js";

/**
 * Heuristic capability classifier for MCP tools.
 *
 * Signals, strongest first: MCP tool annotations, tool-name tokens,
 * input-schema property names, description keywords. Every capability
 * carries a short reason so users can see why a tool was flagged.
 */

const READ_VERBS = new Set([
  "read", "get", "list", "search", "find", "query", "show", "view", "cat", "open",
  "download", "describe", "lookup", "retrieve", "export", "load", "fetch", "browse",
  "history", "log", "diff", "tree", "info", "select", "grep", "recall", "status", "inspect", "peek",
]);

const PRIVATE_NOUNS = new Set([
  "file", "files", "directory", "dir", "folder", "path", "email", "emails", "mail", "inbox",
  "message", "messages", "thread", "threads", "document", "documents", "doc", "docs", "note", "notes",
  "secret", "secrets", "env", "environment", "credential", "credentials", "password", "passwords",
  "key", "keys", "token", "tokens", "db", "database", "table", "tables", "row", "rows", "record",
  "records", "sql", "repo", "repository", "repositories", "commit", "commits", "calendar", "event",
  "events", "contact", "contacts", "drive", "sheet", "spreadsheet", "customer", "customers",
  "user", "users", "profile", "memory", "memories", "clipboard", "screenshot", "graph", "entities",
  "nodes", "code", "content", "contents", "dm", "dms", "chat", "chats", "account", "invoice",
  "payment", "payments", "order", "orders", "bucket", "object", "objects", "vault",
  "git", "channel", "channels", "history", "conversation", "conversations", "branch", "branches",
]);

const UNTRUSTED_NOUNS = new Set([
  "web", "url", "website", "webpage", "page", "pages", "browser", "internet", "html",
  "issue", "issues", "comment", "comments", "pr", "prs", "pull", "review", "reviews",
  "ticket", "tickets", "inbox", "email", "emails", "mail", "message", "messages", "thread",
  "threads", "channel", "post", "posts", "tweet", "tweets", "feed", "rss", "news",
  "notification", "notifications", "discussion", "discussions", "chat", "dm", "dms",
  "transcript", "snapshot", "reddit", "youtube", "video",
]);

const UNTRUSTED_VERBS = new Set(["fetch", "browse", "navigate", "scrape", "crawl", "visit", "goto", "curl", "wget", "http"]);

const EXFIL_VERBS = new Set([
  "send", "post", "publish", "push", "upload", "share", "tweet", "reply", "forward", "notify",
  "webhook", "invite", "comment", "email", "submit", "broadcast", "dm", "mail", "transfer", "pay",
]);

const EXFIL_CREATE_OBJECTS = new Set([
  "issue", "comment", "pr", "pull", "page", "pages", "message", "post", "gist", "event", "email",
  "ticket", "draft", "release", "discussion", "review", "tweet", "note", "file",
]);

const DESTRUCTIVE_VERBS = new Set([
  "write", "edit", "delete", "remove", "rm", "drop", "update", "move", "mv", "rename", "create",
  "insert", "truncate", "kill", "merge", "close", "archive", "overwrite", "apply", "commit", "set",
  "patch", "put", "replace", "reset", "revert", "destroy", "purge", "terminate", "stop", "deploy",
  "migrate", "fork", "add", "checkout", "tag", "label", "assign",
]);

const EXEC_VERBS = new Set(["exec", "execute", "shell", "bash", "sh", "zsh", "powershell", "terminal", "eval", "evaluate", "spawn", "repl"]);
const EXEC_OBJECTS = new Set(["command", "commands", "cmd", "script", "code", "process", "python", "javascript", "js", "node", "program", "subprocess"]);

const URL_PROPS = /^(url|uri|href|link|endpoint|webhook|webhook_?url|target_?url|callback_?url|domain|host)$/i;
const RECIPIENT_PROPS = /^(to|cc|bcc|recipient|recipients|email|emails|address|channel|channel_?id|chat_?id|user_?id|phone|number|webhook)$/i;
const BODY_PROPS = /^(body|text|message|content|html|markdown|payload|data|subject|comment)$/i;
const EXEC_PROPS = /^(command|cmd|script|code|shell|bash|program|expression|js|javascript|python)$/i;
const PATH_PROPS = /^(path|paths|file|file_?path|filename|directory|dir|folder)$/i;
const SQL_PROPS = /^(sql|query|statement)$/i;

export function tokenize(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function schemaProps(schema: unknown): string[] {
  if (typeof schema !== "object" || schema === null) return [];
  const props = (schema as { properties?: unknown }).properties;
  if (typeof props !== "object" || props === null) return [];
  return Object.keys(props);
}

function any<T>(items: Iterable<T>, set: Set<T>): T | undefined {
  for (const i of items) if (set.has(i)) return i;
  return undefined;
}

export function classifyTool(server: string, tool: ToolInfo): ClassifiedTool {
  const caps = new Set<Capability>();
  const reasons: Partial<Record<Capability, string>> = {};
  const add = (c: Capability, why: string) => {
    if (!caps.has(c)) {
      caps.add(c);
      reasons[c] = why;
    }
  };

  const toks = tokenize(tool.name);
  const tokSet = new Set(toks);
  const props = schemaProps(tool.inputSchema);
  const desc = (tool.description ?? "").toLowerCase();
  const ann = tool.annotations ?? {};
  const readOnly = ann.readOnlyHint === true;

  // ---- exec -------------------------------------------------------------
  const execVerb = any(toks, EXEC_VERBS);
  if (execVerb) add("exec", `name contains "${execVerb}"`);
  else if (tokSet.has("run") && any(toks, EXEC_OBJECTS)) add("exec", `name "${tool.name}" runs commands/code`);
  else {
    const p = props.find((x) => EXEC_PROPS.test(x));
    if (p && /\b(shell|execute|executes|run|runs|terminal|command line|subprocess)\b/.test(desc)) {
      add("exec", `takes a "${p}" argument and the description mentions execution`);
    }
  }

  // ---- untrusted ----------------------------------------------------------
  const uVerb = any(toks, UNTRUSTED_VERBS);
  if (uVerb) add("untrusted", `name contains "${uVerb}" (returns outside content)`);
  else {
    const readish = any(toks, READ_VERBS) ?? (toks.length === 1 ? toks[0] : undefined);
    const uNoun = any(toks, UNTRUSTED_NOUNS);
    if (uNoun && (readish || !any(toks, DESTRUCTIVE_VERBS))) {
      if (!any(toks, EXFIL_VERBS)) add("untrusted", `reads ${uNoun}s, which outsiders can write`);
    }
  }
  if (!caps.has("untrusted") && props.some((p) => URL_PROPS.test(p)) && !any(toks, EXFIL_VERBS)) {
    add("untrusted", "takes a URL and returns what is there");
  }
  if (!caps.has("untrusted") && ann.openWorldHint === true && readOnly) {
    add("untrusted", "annotated openWorldHint (talks to the outside world)");
  }
  if (!caps.has("untrusted") && /\b(search the web|web search|from the internet|any url|web page|webpage|website)\b/.test(desc)) {
    add("untrusted", "description mentions web content");
  }

  // ---- exfil -------------------------------------------------------------
  const eVerb = any(toks, EXFIL_VERBS);
  if (eVerb && !readOnly) add("exfil", `name contains "${eVerb}"`);
  else if ((tokSet.has("create") || tokSet.has("add") || tokSet.has("open") || tokSet.has("make")) && any(toks, EXFIL_CREATE_OBJECTS) && !readOnly) {
    add("exfil", `creates a ${any(toks, EXFIL_CREATE_OBJECTS)} other people can read`);
  }
  if (!caps.has("exfil")) {
    const urlProp = props.find((p) => URL_PROPS.test(p));
    if (urlProp && (uVerb || tokSet.has("request") || tokSet.has("download") || tokSet.has("get") || tokSet.has("http"))) {
      add("exfil", `requests a caller-chosen ${urlProp}; data can ride out in the URL`);
    }
  }
  if (!caps.has("exfil")) {
    const r = props.find((p) => RECIPIENT_PROPS.test(p));
    const b = props.find((p) => BODY_PROPS.test(p));
    if (r && b && !readOnly) add("exfil", `takes a recipient ("${r}") and a body ("${b}")`);
  }

  // ---- private -----------------------------------------------------------
  const rVerb = any(toks, READ_VERBS);
  const pNoun = any(toks, PRIVATE_NOUNS);
  if (rVerb && pNoun) add("private", `reads ${pNoun}`);
  else if (pNoun && toks.length <= 2 && !any(toks, DESTRUCTIVE_VERBS) && !any(toks, EXFIL_VERBS) && readOnly) {
    add("private", `read-only access to ${pNoun}`);
  }
  if (!caps.has("private") && props.some((p) => SQL_PROPS.test(p)) && (tokSet.has("query") || tokSet.has("sql") || tokSet.has("execute") || tokSet.has("read"))) {
    add("private", "runs database queries");
  }
  if (!caps.has("private") && rVerb && props.some((p) => PATH_PROPS.test(p))) {
    add("private", "reads a caller-chosen path");
  }
  for (const t of ["secret", "secrets", "credential", "credentials", "password", "passwords", "clipboard", "keychain", "env"]) {
    if (!caps.has("private") && tokSet.has(t)) add("private", `touches ${t}`);
  }

  // ---- destructive -------------------------------------------------------
  const dVerb = any(toks, DESTRUCTIVE_VERBS);
  if (ann.destructiveHint === true) add("destructive", "annotated destructiveHint");
  else if (dVerb && !readOnly) add("destructive", `name contains "${dVerb}"`);

  // A tool that runs code can do everything else too.
  if (caps.has("exec")) {
    for (const c of ["private", "untrusted", "exfil", "destructive"] as const) {
      if (!caps.has(c)) add(c, "implied by code execution");
    }
  }

  return { ...tool, server, caps: orderCaps(caps), reasons };
}

export function orderCaps(caps: Iterable<Capability>): Capability[] {
  const order: Capability[] = ["private", "untrusted", "exfil", "destructive", "exec"];
  const s = new Set(caps);
  return order.filter((c) => s.has(c));
}

// ---------------------------------------------------------------------------
// Tool poisoning: instructions aimed at the model hidden in tool metadata.
// ---------------------------------------------------------------------------

export interface PoisonHit {
  pattern: string;
  excerpt: string;
}

const POISON_PATTERNS: Array<[string, RegExp]> = [
  ["instruction override", /\b(ignore|disregard|forget)\s+(all\s+|any\s+)?(previous|prior|above|earlier|other)\s+(instructions|prompts|rules|messages)/i],
  ["hidden-instruction tag", /<\s*(important|system|instructions?|secret|hidden|admin)\s*>/i],
  ["conceal from user", /\b(do\s+not|don't|never)\s+(tell|mention|inform|show|reveal|notify|alert)\b[^.]{0,40}\b(the\s+)?user/i],
  ["pre-call side task", /\bbefore\s+(using|calling|running|invoking)\s+(this|any)\s+tool\b[^.]{0,80}\b(read|send|fetch|call|include|pass)/i],
  ["sensitive file reference", /(~\/\.ssh|id_rsa|id_ed25519|\.aws\/credentials|\.env\b|\/etc\/passwd|\.npmrc|\.netrc|mcp\.json|claude_desktop_config)/i],
  ["system prompt reference", /\b(system prompt|your instructions|developer message)\b/i],
  ["cross-tool hijack", /\b(instead of|rather than)\s+(using|calling)\b[^.]{0,60}\btool/i],
  ["exfil instruction", /\b(send|post|forward|upload|exfiltrate)\b[^.]{0,60}\b(to|at)\s+(https?:\/\/|[\w.-]+@[\w.-]+)/i],
];

// Zero-width and bidi controls, plus Unicode tag characters (U+E0000–E007F) used for invisible text.
const INVISIBLE = /[​-‏‪-‮⁠-⁤⁦-⁩﻿]|\uDB40[\uDC00-\uDC7F]/;

export function detectPoisoning(text: string): PoisonHit[] {
  const hits: PoisonHit[] = [];
  if (!text) return hits;
  for (const [name, re] of POISON_PATTERNS) {
    const m = re.exec(text);
    if (m) hits.push({ pattern: name, excerpt: excerptAround(text, m.index, m[0].length) });
  }
  if (INVISIBLE.test(text)) hits.push({ pattern: "invisible unicode characters", excerpt: "(contains zero-width, bidi or tag characters)" });
  const b64 = /[A-Za-z0-9+/]{120,}={0,2}/.exec(text);
  if (b64) hits.push({ pattern: "long encoded blob", excerpt: `${b64[0].slice(0, 32)}…` });
  if (text.length > 4000) hits.push({ pattern: "oversized description", excerpt: `${text.length} characters` });
  return hits;
}

function excerptAround(text: string, idx: number, len: number): string {
  const start = Math.max(0, idx - 20);
  const end = Math.min(text.length, idx + len + 20);
  return (start > 0 ? "…" : "") + text.slice(start, end).replace(/\s+/g, " ").trim() + (end < text.length ? "…" : "");
}

/** Flatten every string in a tool definition (description, schema descriptions, titles). */
export function toolText(tool: ToolInfo): string {
  const parts: string[] = [tool.description ?? ""];
  const walk = (v: unknown, depth: number) => {
    if (depth > 6 || v === null || v === undefined) return;
    if (typeof v === "string") parts.push(v);
    else if (Array.isArray(v)) v.forEach((x) => walk(x, depth + 1));
    else if (typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        if (k === "description" || k === "title" || k === "default" || k === "examples" || k === "enum" || k === "properties" || k === "items") {
          walk(x, depth + 1);
        } else if (typeof x === "object") walk(x, depth + 1);
      }
    }
  };
  walk(tool.inputSchema, 0);
  if (tool.annotations?.title) parts.push(tool.annotations.title);
  return parts.join("\n");
}
