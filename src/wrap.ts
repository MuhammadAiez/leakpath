import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { DiscoveredConfig } from "./discover.js";
import { isGuarded } from "./discover.js";
import { parseJsonc, stripJsonc } from "./jsonc.js";
import { VERSION } from "./version.js";

/**
 * `leakpath wrap` rewrites MCP client configs so each stdio server is launched
 * through `leakpath guard`. `leakpath unwrap` restores the original command.
 * Both are dry runs unless --write is given, and always keep a backup.
 */

export interface WrapChange {
  configPath: string;
  client: string;
  server: string;
  before: string;
  after: string;
}

export interface WrapSkip {
  configPath: string;
  server: string;
  reason: string;
}

export interface WrapPlan {
  changes: WrapChange[];
  skipped: WrapSkip[];
  /** New file contents keyed by path. */
  files: Map<string, string>;
  warnings: string[];
}

export interface WrapOptions {
  mode: "wrap" | "unwrap";
  /** Command prefix used to launch the guard. Default: npx -y leakpath@<version>. */
  guardCommand?: string[];
  only?: string[];
  cwd?: string;
  platform?: NodeJS.Platform;
}

function isObj(v: unknown): v is Record<string, any> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function serverMaps(raw: Record<string, any>, shape: string, cwd: string): Record<string, any>[] {
  const maps: Record<string, any>[] = [];
  if (shape === "servers" || shape === "auto") {
    if (isObj(raw.servers)) maps.push(raw.servers);
  }
  if (shape === "mcpServers" || shape === "auto" || shape === "claude-code-user" || (shape === "servers" && !isObj(raw.servers))) {
    if (isObj(raw.mcpServers)) maps.push(raw.mcpServers);
  }
  if (shape === "vscode-settings" || shape === "auto") {
    if (isObj(raw.mcp) && isObj(raw.mcp.servers)) maps.push(raw.mcp.servers);
    if (isObj(raw["mcp.servers"])) maps.push(raw["mcp.servers"]);
  }
  if (shape === "claude-code-user" && isObj(raw.projects)) {
    const here = raw.projects[resolve(cwd)];
    if (isObj(here) && isObj(here.mcpServers)) maps.push(here.mcpServers);
  }
  return maps;
}

function detectIndent(text: string): string | number {
  const m = /^[ \t]+(?=")/m.exec(text);
  if (!m) return 2;
  return m[0].includes("\t") ? "\t" : m[0].length;
}

const show = (cmd: unknown, args: unknown) => [cmd, ...(Array.isArray(args) ? args : [])].join(" ");

export function defaultGuardCommand(platform: NodeJS.Platform = process.platform): string[] {
  const base = ["npx", "-y", `leakpath@${VERSION}`];
  return platform === "win32" ? ["cmd", "/c", ...base] : base;
}

export function planWrap(configs: DiscoveredConfig[], opts: WrapOptions): WrapPlan {
  const plan: WrapPlan = { changes: [], skipped: [], files: new Map(), warnings: [] };
  const cwd = opts.cwd ?? process.cwd();
  const guard = opts.guardCommand ?? defaultGuardCommand(opts.platform);

  for (const cfg of configs) {
    if (cfg.error) continue;
    const { path, shape, client } = cfg.location;
    const text = readFileSync(path, "utf8");
    const raw = parseJsonc(text);
    if (!isObj(raw)) continue;
    let touched = false;

    for (const map of serverMaps(raw, shape, cwd)) {
      for (const [name, def] of Object.entries(map)) {
        if (!isObj(def)) continue;
        if (opts.only && opts.only.length && !opts.only.includes(name)) continue;
        const command = typeof def.command === "string" ? def.command : undefined;
        const args: string[] = Array.isArray(def.args) ? def.args.filter((a: unknown) => typeof a === "string") : [];
        const guarded = isGuarded({ command, args });

        if (opts.mode === "wrap") {
          if (!command) {
            plan.skipped.push({ configPath: path, server: name, reason: "remote (HTTP/SSE) server: the stdio guard cannot sit in front of it" });
            continue;
          }
          if (guarded) {
            plan.skipped.push({ configPath: path, server: name, reason: "already guarded" });
            continue;
          }
          const [gcmd, ...gargs] = guard;
          const newArgs = [...gargs, "guard", "--name", name, "--session", client, "--", command, ...args];
          plan.changes.push({ configPath: path, client, server: name, before: show(command, args), after: show(gcmd, newArgs) });
          def.command = gcmd;
          def.args = newArgs;
          touched = true;
        } else {
          if (!guarded) continue;
          const all = [command ?? "", ...args];
          const dd = all.indexOf("--");
          if (dd === -1 || dd + 1 >= all.length) {
            plan.skipped.push({ configPath: path, server: name, reason: "guard wrapper has no original command after --" });
            continue;
          }
          const origCmd = all[dd + 1]!;
          const origArgs = all.slice(dd + 2);
          plan.changes.push({ configPath: path, client, server: name, before: show(command, args), after: show(origCmd, origArgs) });
          def.command = origCmd;
          def.args = origArgs;
          touched = true;
        }
      }
    }

    if (touched) {
      if (stripJsonc(text).trim() !== text.trim() && /\/\/|\/\*/.test(text)) {
        plan.warnings.push(`${path} contains comments; they will not survive the rewrite (a backup is kept).`);
      }
      plan.files.set(path, JSON.stringify(raw, null, detectIndent(text)) + (text.endsWith("\n") ? "\n" : ""));
    }
  }
  return plan;
}

export function applyPlan(plan: WrapPlan): string[] {
  const backups: string[] = [];
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  for (const [path, content] of plan.files) {
    const backup = `${path}.leakpath-backup-${stamp}`;
    copyFileSync(path, backup);
    backups.push(backup);
    writeFileSync(path, content);
  }
  return backups;
}
