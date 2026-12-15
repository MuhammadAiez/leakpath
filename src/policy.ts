import { existsSync, readFileSync } from "node:fs";
import { parseJsonc } from "./jsonc.js";
import { sub } from "./home.js";
import type { Capability } from "./types.js";
import { ALL_CAPS } from "./types.js";

/**
 * Guard policy. Lives at ~/.leakpath/policy.json (JSONC allowed) or --policy.
 * Defaults are safe and quiet: block only when a leak is actually forming.
 */
export interface ToolRule {
  /** Server name or "*". */
  server?: string;
  /** Tool name, glob with * allowed. */
  tool: string;
  action?: "allow" | "deny";
  /** Override the classifier for this tool. */
  caps?: Capability[];
}

export interface Policy {
  /** enforce: block. monitor: log what would be blocked, block nothing. */
  mode: "enforce" | "monitor";
  /**
   * When to stop outbound (exfil) calls:
   *  - "trifecta": after the session has read untrusted content AND private data (default)
   *  - "strict":   after the session has read untrusted content at all
   *  - "off":      never on taint grounds
   */
  exfil: "trifecta" | "strict" | "off";
  /** Block outbound calls whose arguments contain credentials. */
  dlp: "block" | "warn" | "off";
  /** Hide tools whose descriptions look like prompt injection. */
  poisonedTools: "hide" | "warn" | "off";
  /** React when a server changes a tool definition after first sight (rug pull). */
  toolChanges: "block" | "warn" | "off";
  /** Block tools that execute code. */
  exec: "block" | "allow";
  /** Minutes a session stays tainted after the last untrusted/private read. */
  taintTtlMinutes: number;
  /** Log full (secret-redacted) arguments instead of a digest. */
  logArgs: boolean;
  rules: ToolRule[];
  /** Claude Code hook mode (`leakpath hook install`). */
  claudeCode: ClaudeCodePolicy;
}

export interface ClaudeCodePolicy {
  /** "ask": Claude Code asks you to approve the call. "deny": the call is refused and Claude is told why. */
  decision: "ask" | "deny";
  /** Claude Code can always read your files, so treat every session as already holding private data. */
  assumePrivate: boolean;
  /** Also check WebFetch, which can send data out in a URL. Off by default: it fires on every docs lookup once tainted. */
  guardWebFetch: boolean;
}

export const DEFAULT_POLICY: Policy = {
  mode: "enforce",
  exfil: "trifecta",
  dlp: "block",
  poisonedTools: "hide",
  toolChanges: "warn",
  exec: "allow",
  taintTtlMinutes: 30,
  logArgs: false,
  rules: [],
  claudeCode: { decision: "ask", assumePrivate: true, guardWebFetch: false },
};

export function policyPath(): string {
  return sub("policy.json");
}

export function loadPolicy(path?: string): Policy {
  const p = path ?? policyPath();
  if (!existsSync(p)) {
    if (path) throw new Error(`policy file not found: ${path}`);
    return { ...DEFAULT_POLICY };
  }
  const raw = parseJsonc(readFileSync(p, "utf8"));
  return validatePolicy(raw);
}

export function validatePolicy(raw: unknown): Policy {
  if (typeof raw !== "object" || raw === null) throw new Error("policy must be a JSON object");
  const r = raw as Record<string, unknown>;
  const pick = <T extends string>(key: string, allowed: readonly T[], def: T): T => {
    const v = r[key];
    if (v === undefined) return def;
    if (typeof v !== "string" || !allowed.includes(v as T)) throw new Error(`policy.${key} must be one of: ${allowed.join(", ")}`);
    return v as T;
  };
  const rules: ToolRule[] = [];
  if (r.rules !== undefined) {
    if (!Array.isArray(r.rules)) throw new Error("policy.rules must be an array");
    r.rules.forEach((x, i) => {
      if (typeof x !== "object" || x === null || typeof (x as ToolRule).tool !== "string") throw new Error(`policy.rules[${i}].tool is required`);
      const rule = x as ToolRule;
      if (rule.action && rule.action !== "allow" && rule.action !== "deny") throw new Error(`policy.rules[${i}].action must be allow or deny`);
      if (rule.caps && (!Array.isArray(rule.caps) || rule.caps.some((c) => !ALL_CAPS.includes(c)))) {
        throw new Error(`policy.rules[${i}].caps must be a list of: ${ALL_CAPS.join(", ")}`);
      }
      rules.push({ server: rule.server ?? "*", tool: rule.tool, action: rule.action, caps: rule.caps });
    });
  }
  const ttl = r.taintTtlMinutes;
  if (ttl !== undefined && (typeof ttl !== "number" || ttl <= 0)) throw new Error("policy.taintTtlMinutes must be a positive number");
  return {
    mode: pick("mode", ["enforce", "monitor"] as const, DEFAULT_POLICY.mode),
    exfil: pick("exfil", ["trifecta", "strict", "off"] as const, DEFAULT_POLICY.exfil),
    dlp: pick("dlp", ["block", "warn", "off"] as const, DEFAULT_POLICY.dlp),
    poisonedTools: pick("poisonedTools", ["hide", "warn", "off"] as const, DEFAULT_POLICY.poisonedTools),
    toolChanges: pick("toolChanges", ["block", "warn", "off"] as const, DEFAULT_POLICY.toolChanges),
    exec: pick("exec", ["block", "allow"] as const, DEFAULT_POLICY.exec),
    taintTtlMinutes: (ttl as number | undefined) ?? DEFAULT_POLICY.taintTtlMinutes,
    logArgs: r.logArgs === true,
    rules,
    claudeCode: validateClaudeCode(r.claudeCode),
  };
}

function validateClaudeCode(raw: unknown): ClaudeCodePolicy {
  const def = DEFAULT_POLICY.claudeCode;
  if (raw === undefined) return { ...def };
  if (typeof raw !== "object" || raw === null) throw new Error("policy.claudeCode must be an object");
  const r = raw as Record<string, unknown>;
  if (r.decision !== undefined && r.decision !== "ask" && r.decision !== "deny") throw new Error("policy.claudeCode.decision must be ask or deny");
  for (const k of ["assumePrivate", "guardWebFetch"]) {
    if (r[k] !== undefined && typeof r[k] !== "boolean") throw new Error(`policy.claudeCode.${k} must be true or false`);
  }
  return {
    decision: (r.decision as ClaudeCodePolicy["decision"] | undefined) ?? def.decision,
    assumePrivate: (r.assumePrivate as boolean | undefined) ?? def.assumePrivate,
    guardWebFetch: (r.guardWebFetch as boolean | undefined) ?? def.guardWebFetch,
  };
}

function glob(pattern: string, value: string): boolean {
  if (pattern === "*") return true;
  const re = new RegExp("^" + pattern.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$");
  return re.test(value);
}

/** Last matching rule wins, like most firewalls' "most specific last" convention. */
export function matchRule(policy: Policy, server: string, tool: string): ToolRule | undefined {
  let hit: ToolRule | undefined;
  for (const r of policy.rules) {
    if (glob(r.server ?? "*", server) && glob(r.tool, tool)) hit = r;
  }
  return hit;
}

export const EXAMPLE_POLICY = `// leakpath guard policy — https://github.com/MuhammadAiez/leakpath#policy
{
  // "enforce" blocks; "monitor" only logs what it would have blocked.
  "mode": "enforce",

  // Stop outbound calls once a session has read untrusted content AND private data.
  // "strict" stops them after any untrusted read; "off" disables taint blocking.
  "exfil": "trifecta",

  "dlp": "block",            // credentials in outbound arguments
  "poisonedTools": "hide",   // prompt injection in tool descriptions
  "toolChanges": "warn",     // a server silently changed a tool (rug pull)
  "exec": "allow",           // set to "block" to refuse shell/code tools
  "taintTtlMinutes": 30,
  "logArgs": false,

  // Claude Code hook mode (\`leakpath hook install\`).
  "claudeCode": {
    "decision": "ask",         // "ask": Claude Code asks you; "deny": refuse and tell Claude why
    "assumePrivate": true,     // Claude Code can read your files, so private data is always in reach
    "guardWebFetch": false     // also check WebFetch (can leak data in a URL); noisy for docs lookups
  },

  "rules": [
    // { "server": "github", "tool": "create_issue", "action": "allow" },
    // { "server": "*", "tool": "delete_*", "action": "deny" },
    // { "server": "notes", "tool": "search", "caps": ["private"] }
  ]
}
`;
