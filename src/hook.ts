import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { staticReport } from "./analyze.js";
import { classifyTool } from "./classify.js";
import { discover } from "./discover.js";
import { GuardEngine } from "./guard.js";
import { parseJsonc } from "./jsonc.js";
import type { Policy } from "./policy.js";
import { getState, updateState } from "./state.js";
import type { Capability, ClassifiedTool, ServerConfig } from "./types.js";
import { VERSION } from "./version.js";

/**
 * Claude Code hook mode. Claude Code runs `leakpath hook pre` before every
 * MCP tool call and `leakpath hook post` after it (PreToolUse/PostToolUse
 * hooks). That guards every MCP server Claude Code talks to, remote HTTP
 * ones included, without rewriting any MCP config. When a leak is forming,
 * the hook answers "ask", and Claude Code shows the user its own permission
 * prompt with leakpath's reason.
 */

export interface HookInput {
  session_id?: string;
  hook_event_name?: string;
  tool_name?: string;
  tool_input?: unknown;
  tool_response?: unknown;
  cwd?: string;
}

export interface ToolRef {
  server: string;
  tool: string;
  builtin: boolean;
}

/** `mcp__<server>__<tool>` (server names may contain single underscores). Built-ins we care about map to a pseudo server. */
export function parseToolName(name: string): ToolRef | undefined {
  if (name === "WebFetch" || name === "WebSearch") return { server: "claude-code", tool: name, builtin: true };
  const m = /^mcp__(.+?)__(.+)$/.exec(name);
  if (!m) return undefined;
  return { server: m[1]!, tool: m[2]!, builtin: false };
}

const BUILTIN_CAPS: Record<string, Capability[]> = {
  WebFetch: ["untrusted", "exfil"],
  WebSearch: ["untrusted"],
};

export function sessionKey(input: HookInput): string {
  return `claude-code-${(input.session_id ?? "default").slice(0, 64)}`;
}

/** Find the server's config in Claude Code's own config files, so catalog knowledge applies. */
function findServer(server: string, cwd: string): ServerConfig | undefined {
  try {
    for (const cfg of discover({ cwd })) {
      if (cfg.location.client !== "claude-code") continue;
      const hit = cfg.servers.find((s) => s.name === server);
      if (hit) return hit;
    }
  } catch {
    /* config unreadable: classify from the tool name alone */
  }
  return undefined;
}

/** Classify one tool from what a hook can see: the server's catalog entry, the tool name and its argument names. */
export function classifyHookTool(ref: ToolRef, toolInput: unknown, cwd: string, lookup = findServer): ClassifiedTool {
  if (ref.builtin) {
    const caps = BUILTIN_CAPS[ref.tool] ?? [];
    return { name: ref.tool, description: "", server: ref.server, caps, reasons: Object.fromEntries(caps.map((c) => [c, `Claude Code built-in ${ref.tool}`])) };
  }
  const config = lookup(ref.server, cwd);
  if (config) {
    const known = staticReport(config).tools.find((t) => t.name === ref.tool);
    if (known) return known;
  }
  const props = toolInput && typeof toolInput === "object" ? Object.fromEntries(Object.keys(toolInput).map((k) => [k, {}])) : {};
  return classifyTool(ref.server, { name: ref.tool, description: "", inputSchema: { type: "object", properties: props } });
}

export interface HookOutput {
  hookSpecificOutput: {
    hookEventName: "PreToolUse";
    permissionDecision: "ask" | "deny";
    permissionDecisionReason: string;
  };
}

export interface HookDeps {
  policy: Policy;
  lookup?: typeof findServer;
  warn?: (msg: string) => void;
}

function engineFor(ref: ToolRef, input: HookInput, deps: HookDeps, ct: ClassifiedTool): GuardEngine {
  const engine = new GuardEngine({ server: ref.server, session: sessionKey(input), policy: deps.policy, warn: deps.warn ?? (() => {}) });
  engine.tools.set(ref.tool, ct);
  return engine;
}

/** PreToolUse: returns a decision, or undefined to let Claude Code's normal permission flow run. */
export function hookPre(input: HookInput, deps: HookDeps): HookOutput | undefined {
  const ref = parseToolName(input.tool_name ?? "");
  if (!ref) return undefined;
  if (ref.tool === "WebSearch") return undefined;
  if (ref.tool === "WebFetch" && !deps.policy.claudeCode.guardWebFetch) return undefined;

  const cwd = input.cwd ?? process.cwd();
  const ct = classifyHookTool(ref, input.tool_input, cwd, deps.lookup);
  const session = sessionKey(input);

  // Claude Code can read any file in reach, so private data is always one step away.
  if (deps.policy.claudeCode.assumePrivate && ct.caps.includes("exfil")) {
    try {
      const s = getState(session);
      if (!s.private || Date.now() - s.private.at > 60_000) {
        updateState(session, (st) => {
          st.private = { at: Date.now(), server: "claude-code", tool: "file access" };
        });
      }
    } catch {
      /* state unavailable: the engine reports it */
    }
  }

  const verdict = engineFor(ref, input, deps, ct).onCall(ref.tool, input.tool_input);
  if (verdict.action !== "block") return undefined;

  const label = ref.builtin ? ref.tool : `${ref.server}.${ref.tool}`;
  verdict.reason = verdict.reason.replace(/private data \(claude-code\.file access, [^)]*\)/, "private data (Claude Code can read your files)");
  const hard = /denied by policy rule|poison|changed since|code execution/.test(verdict.reason);
  const decision = hard || deps.policy.claudeCode.decision === "deny" ? "deny" : "ask";
  const reason =
    decision === "ask"
      ? `leakpath paused ${label} (it can send data out): ${verdict.reason}. Approve only if you asked Claude to send this.`
      : verdict.message;
  return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: decision, permissionDecisionReason: reason } };
}

/** PostToolUse: record taint once a tool has actually returned content. */
export function hookPost(input: HookInput, deps: HookDeps): void {
  const ref = parseToolName(input.tool_name ?? "");
  if (!ref) return;
  const ct = classifyHookTool(ref, input.tool_input, input.cwd ?? process.cwd(), deps.lookup);
  const res = input.tool_response;
  const failed = res && typeof res === "object" && (res as { isError?: unknown }).isError === true;
  engineFor(ref, input, deps, ct).onResult(ref.tool, failed ? { isError: true } : { content: [] });
}

// ---------------------------------------------------------------------------
// Installing the hooks into Claude Code settings

export type HookScope = "user" | "project" | "local";

export function settingsPath(scope: HookScope, home = homedir(), cwd = process.cwd()): string {
  if (scope === "user") return join(home, ".claude", "settings.json");
  return join(cwd, ".claude", scope === "project" ? "settings.json" : "settings.local.json");
}

export const PRE_MATCHER = "mcp__.*|WebFetch";
export const POST_MATCHER = "mcp__.*|WebFetch|WebSearch";

export function defaultHookCommand(): string {
  return `npx -y leakpath@${VERSION}`;
}

const OURS = /(^|[\s/\\])leakpath(@[\w.^~-]+)?(\.js)?["']?\s+hook\s+(pre|post)\b|cli\.js["']?\s+hook\s+(pre|post)\b/;

type Json = Record<string, any>;

function stripOurs(settings: Json): number {
  let removed = 0;
  const hooks = settings.hooks;
  if (!hooks || typeof hooks !== "object") return 0;
  for (const event of ["PreToolUse", "PostToolUse"]) {
    const groups = hooks[event];
    if (!Array.isArray(groups)) continue;
    const kept = [];
    for (const g of groups) {
      if (g && Array.isArray(g.hooks)) {
        const before = g.hooks.length;
        g.hooks = g.hooks.filter((h: Json) => !(h && typeof h.command === "string" && OURS.test(h.command)));
        removed += before - g.hooks.length;
        if (g.hooks.length === 0) continue;
      }
      kept.push(g);
    }
    if (kept.length) hooks[event] = kept;
    else delete hooks[event];
  }
  if (Object.keys(hooks).length === 0) delete settings.hooks;
  return removed;
}

export function isHookInstalled(settings: unknown): boolean {
  const pre = (settings as Json | undefined)?.hooks?.PreToolUse;
  return Array.isArray(pre) && pre.some((g: Json) => Array.isArray(g?.hooks) && g.hooks.some((h: Json) => typeof h?.command === "string" && OURS.test(h.command) && /\bpre\b/.test(h.command)));
}

export interface HookPlan {
  path: string;
  before: string | undefined;
  after: string;
  changed: boolean;
}

/** Compute the new settings file. Pure apart from reading the current file. */
export function planHook(mode: "install" | "uninstall", path: string, command = defaultHookCommand()): HookPlan {
  const before = existsSync(path) ? readFileSync(path, "utf8") : undefined;
  let settings: Json = {};
  if (before !== undefined && before.trim()) {
    const parsed = parseJsonc(before);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error(`${path} is not a JSON object`);
    settings = parsed as Json;
  }
  stripOurs(settings);
  if (mode === "install") {
    settings.hooks ??= {};
    const add = (event: string, matcher: string, sub: string) => {
      const list = Array.isArray(settings.hooks[event]) ? settings.hooks[event] : [];
      list.push({ matcher, hooks: [{ type: "command", command: `${command} hook ${sub}`, timeout: 60 }] });
      settings.hooks[event] = list;
    };
    add("PreToolUse", PRE_MATCHER, "pre");
    add("PostToolUse", POST_MATCHER, "post");
  }
  const indent = before?.match(/^[ \t]+(?=")/m)?.[0] ?? "  ";
  const after = JSON.stringify(settings, null, indent) + "\n";
  return { path, before, after, changed: after !== before };
}

export function applyHookPlan(plan: HookPlan): string | undefined {
  if (!plan.changed) return undefined;
  mkdirSync(dirname(plan.path), { recursive: true });
  let backup: string | undefined;
  if (plan.before !== undefined) {
    backup = `${plan.path}.leakpath-backup-${new Date().toISOString().replace(/[:.]/g, "-")}`;
    writeFileSync(backup, plan.before);
  }
  writeFileSync(plan.path, plan.after);
  return backup;
}

/** Is the hook installed anywhere Claude Code would load it for this folder? */
export function hookInstalledFor(cwd = process.cwd(), home = homedir()): boolean {
  for (const scope of ["user", "project", "local"] as const) {
    const p = settingsPath(scope, home, cwd);
    if (!existsSync(p)) continue;
    try {
      if (isHookInstalled(parseJsonc(readFileSync(p, "utf8")))) return true;
    } catch {
      /* unreadable settings: not ours to judge */
    }
  }
  return false;
}
