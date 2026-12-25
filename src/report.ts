import { homedir } from "node:os";
import { badgeMarkdown, badgeUrl, grade, GRADE_TEXT } from "./card.js";
import { c, padEnd } from "./color.js";
import type { Capability, Finding, ScanResult, Severity } from "./types.js";
import { SEVERITY_ORDER } from "./types.js";

export function tildify(p: string): string {
  const h = homedir();
  return h && p.startsWith(h) ? "~" + p.slice(h.length) : p;
}

const CAP_LABEL: Record<Capability, (s: string) => string> = {
  untrusted: c.magenta,
  private: c.yellow,
  exfil: c.red,
  destructive: c.blue,
  exec: (s) => c.bold(c.red(s)),
};

function capBadges(caps: Capability[]): string {
  if (caps.length === 0) return c.gray("no risky capabilities");
  return caps.map((cap) => CAP_LABEL[cap](cap)).join(c.gray(" · "));
}

const SEV: Record<Severity, (s: string) => string> = {
  critical: (s) => c.bgRed(c.bold(s)),
  high: (s) => c.red(c.bold(s)),
  medium: c.yellow,
  low: c.cyan,
  info: c.gray,
};

export function countBySeverity(findings: Finding[]): Record<Severity, number> {
  const out: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  for (const f of findings) out[f.severity]++;
  return out;
}

export interface TextOptions {
  verbose?: boolean;
  live?: boolean;
}

export function renderText(r: ScanResult, opts: TextOptions = {}): string {
  const L: string[] = [];
  const push = (s = "") => L.push(s);

  push(`${c.bold("leakpath")} ${c.gray(`v${r.version}`)}  ${c.dim("find the paths your AI agent could leak your data through")}`);
  push();

  if (r.configsFound.length === 0) {
    push(`  ${c.yellow("No MCP configs found.")} Looked for Claude Desktop, Claude Code, Cursor, VS Code, Windsurf and Gemini CLI.`);
    push(`  Point at a file with ${c.cyan("leakpath --config path/to/mcp.json")}.`);
    return L.join("\n");
  }

  for (const cl of r.clients) {
    const servers = r.servers.filter((s) => s.config.configPath === cl.configPath && s.config.client === cl.client);
    push(`  ${c.bold(c.cyan(cl.client))}  ${c.gray(tildify(cl.configPath))}`);
    if (servers.length === 0) push(`    ${c.gray("(no servers)")}`);
    const nameW = Math.min(22, Math.max(8, ...servers.map((s) => s.config.name.length)) + 2);
    for (const s of servers) {
      const dot = s.config.disabled ? c.gray("○") : s.config.guarded ? c.green("◆") : s.caps.length >= 3 ? c.red("●") : s.caps.length ? c.yellow("●") : c.green("●");
      const src = s.config.disabled ? c.gray("disabled") : s.source === "live" ? c.green("live   ") : s.source === "catalog" ? c.blue("catalog") : c.gray("guessed");
      const n = s.source === "unknown" ? "" : c.gray(`${s.tools.length} tool${s.tools.length === 1 ? "" : "s"}`);
      const guard = s.config.guarded ? c.green(" guarded") : "";
      push(`    ${dot} ${padEnd(s.config.name, nameW)}${src}  ${padEnd(capBadges(s.caps), 46)} ${n}${guard}`);
      if (opts.verbose) {
        for (const t of s.tools) {
          if (!t.caps.length) continue;
          const why = t.caps.map((cap) => `${cap}: ${t.reasons[cap] ?? ""}`).join("; ");
          push(`        ${c.gray("└")} ${padEnd(t.name, 28)} ${capBadges(t.caps)}  ${c.gray(why)}`);
        }
      }
      if (s.error && opts.verbose) push(`        ${c.gray(`! ${s.error}`)}`);
    }
    push();

    const paths = r.paths.filter((p) => p.configPath === cl.configPath && p.client === cl.client);
    if (cl.trifecta && paths.length) {
      push(`  ${c.bgRed(c.bold(" LETHAL TRIFECTA "))} ${c.bold(`${paths.length} leak path${paths.length === 1 ? "" : "s"}`)} ${c.gray(`in ${cl.client}`)}`);
      push();
      const show = paths.slice(0, opts.verbose ? 12 : 3);
      const colW = Math.min(34, Math.max(21, ...show.flatMap((p) => [`${p.untrusted.server}.${p.untrusted.tool}`.length, `${p.private.server}.${p.private.tool}`.length])) + 2);
      for (const p of show) {
        const a = `${p.untrusted.server}.${p.untrusted.tool}`;
        const b = `${p.private.server}.${p.private.tool}`;
        const e = `${p.exfil.server}.${p.exfil.tool}`;
        push(`    ${c.magenta(padEnd(a, colW))}${c.gray("──▶  ")}${c.yellow(padEnd(b, colW))}${c.gray("──▶  ")}${c.red(e)}`);
      }
      push(`    ${c.gray(padEnd("reads attacker text", colW))}     ${c.gray(padEnd("reads your data", colW))}     ${c.gray("sends it out")}`);
      if (paths.length > show.length) push(`    ${c.gray(`… and ${paths.length - show.length} more (--verbose to list)`)}`);
      push();
    } else if (servers.length) {
      push(`  ${c.bgGreen(c.bold(" NO TRIFECTA "))} ${c.gray(`missing: ${missing(cl.caps).join(", ") || "none"}`)}`);
      push();
    }
  }

  const visible = r.findings.filter((f) => opts.verbose || f.severity !== "info");
  if (visible.length) {
    push(`  ${c.bold("Findings")}`);
    for (const f of visible) {
      const sev = SEV[f.severity](f.severity.toUpperCase().padEnd(8));
      push(`  ${sev} ${c.gray(f.rule)} ${f.title}`);
      if (opts.verbose || SEVERITY_ORDER[f.severity] >= SEVERITY_ORDER.high) {
        push(`           ${c.gray(f.detail)}`);
        push(`           ${c.green("fix:")} ${f.fix}`);
      }
    }
    push();
  }

  const n = countBySeverity(r.findings);
  const parts = [
    `${r.servers.length} server${r.servers.length === 1 ? "" : "s"}`,
    `${r.configsFound.length} config${r.configsFound.length === 1 ? "" : "s"}`,
    n.critical ? c.red(c.bold(`${n.critical} critical`)) : "",
    n.high ? c.red(`${n.high} high`) : "",
    n.medium ? c.yellow(`${n.medium} medium`) : "",
    n.low ? c.cyan(`${n.low} low`) : "",
  ].filter(Boolean);
  push(`  ${parts.join(c.gray(" · "))}`);
  if (r.servers.length) {
    const g = grade(r);
    const paint = g === "A" ? c.green : g === "B" ? c.cyan : g === "C" ? c.yellow : c.red;
    push(`  ${c.bold("Grade")} ${paint(c.bold(g))} ${c.gray(`(${GRADE_TEXT[g]})`)}  ${c.gray("share it:")} ${c.cyan("npx leakpath --card")}`);
  }
  if (!opts.live && r.servers.some((s) => !s.config.disabled && s.config.transport === "stdio")) {
    push(`  ${c.gray("Offline scan from known-server data. Add")} ${c.cyan("--live")} ${c.gray("to start each server and read its real tool list.")}`);
  }
  const exposed = r.clients.filter((cl) => cl.trifecta).map((cl) => cl.client);
  const unguarded = (client: string) => r.servers.some((s) => s.config.client === client && !s.config.guarded && !s.config.disabled);
  if (exposed.includes("claude-code") && unguarded("claude-code")) {
    push(`  ${c.bold("Next:")} ${c.cyan("npx leakpath hook install")} ${c.gray("guards every MCP tool in Claude Code, remote servers included (dry run first).")}`);
  }
  if (exposed.some((cl) => cl !== "claude-code") && r.servers.some((s) => s.config.client !== "claude-code" && !s.config.guarded && s.config.transport === "stdio")) {
    push(`  ${c.bold("Next:")} ${c.cyan("npx leakpath wrap")} ${c.gray("puts a runtime guard in front of each server (dry run first, backups kept).")}`);
  }
  return L.join("\n");
}

function missing(caps: Capability[]): string[] {
  const s = new Set(caps);
  return (["untrusted", "private", "exfil"] as const).filter((x) => !s.has(x));
}

// ---------------------------------------------------------------------------

export function renderJson(r: ScanResult): string {
  return JSON.stringify({ grade: grade(r), ...r }, (key, value) => (key === "env" || key === "headers" ? redactRecord(value) : value), 2);
}

function redactRecord(v: unknown): unknown {
  if (typeof v !== "object" || v === null) return v;
  return Object.fromEntries(Object.keys(v).map((k) => [k, "<redacted>"]));
}

export function renderMarkdown(r: ScanResult): string {
  const L: string[] = [];
  const n = countBySeverity(r.findings);
  L.push(`## leakpath report`);
  L.push("");
  L.push(`${r.servers.length} servers in ${r.configsFound.length} configs · **${n.critical} critical**, ${n.high} high, ${n.medium} medium, ${n.low} low`);
  L.push("");
  const g = grade(r);
  L.push(`![leakpath grade ${g}](${badgeUrl(g)}) **Grade ${g}**: ${GRADE_TEXT[g]}`);
  L.push("");
  for (const cl of r.clients) {
    L.push(`### ${cl.client} ${cl.trifecta ? "🔴 lethal trifecta" : "🟢 no trifecta"}`);
    L.push(`\`${tildify(cl.configPath)}\``);
    L.push("");
    L.push("| Server | Source | Capabilities | Tools |");
    L.push("|---|---|---|---|");
    for (const s of r.servers.filter((x) => x.config.configPath === cl.configPath && x.config.client === cl.client)) {
      L.push(`| ${s.config.name}${s.config.guarded ? " 🛡️" : ""} | ${s.source} | ${s.caps.join(", ") || "—"} | ${s.tools.length} |`);
    }
    L.push("");
    const paths = r.paths.filter((p) => p.configPath === cl.configPath && p.client === cl.client).slice(0, 5);
    if (paths.length) {
      L.push("Leak paths:");
      L.push("");
      for (const p of paths) {
        L.push(`- \`${p.untrusted.server}.${p.untrusted.tool}\` → \`${p.private.server}.${p.private.tool}\` → \`${p.exfil.server}.${p.exfil.tool}\``);
      }
      L.push("");
    }
  }
  const visible = r.findings.filter((f) => f.severity !== "info");
  if (visible.length) {
    L.push("### Findings");
    L.push("");
    L.push("| Severity | Rule | Finding | Fix |");
    L.push("|---|---|---|---|");
    for (const f of visible) L.push(`| ${f.severity} | ${f.rule} | ${esc(f.title)} | ${esc(f.fix)} |`);
    L.push("");
  }
  L.push("<details><summary>Show this grade in your README</summary>");
  L.push("");
  L.push("```markdown");
  L.push(badgeMarkdown(g));
  L.push("```");
  L.push("");
  L.push("</details>");
  return L.join("\n");
}

function esc(s: string): string {
  return s.replace(/\|/g, "\\|").replace(/\n/g, " ");
}

// ---------------------------------------------------------------------------

const RULE_HELP: Record<string, string> = {
  LP000: "Config file could not be parsed",
  LP001: "Lethal trifecta reachable across servers",
  LP002: "Single server forms a complete trifecta",
  LP003: "Tool can execute arbitrary code",
  LP004: "Plain-text secret in MCP config",
  LP005: "Unpinned package version",
  LP006: "Remote MCP server over plain HTTP",
  LP007: "Tool name collision between servers",
  LP008: "Possible tool poisoning in tool metadata",
  LP009: "Container launched without isolation",
  LP010: "Server could not be inspected",
  LP011: "Filesystem access to entire disk or home",
  LP012: "Server guarded by leakpath",
};

export function renderSarif(r: ScanResult): string {
  const level = (s: Severity) => (s === "critical" || s === "high" ? "error" : s === "medium" ? "warning" : "note");
  const rules = Object.entries(RULE_HELP).map(([id, name]) => ({
    id,
    name,
    shortDescription: { text: name },
    helpUri: `https://github.com/MuhammadAiez/leakpath/blob/main/docs/rules.md#${id.toLowerCase()}`,
  }));
  const results = r.findings.map((f) => ({
    ruleId: f.rule,
    level: level(f.severity),
    message: { text: `${f.title}. ${f.detail} Fix: ${f.fix}` },
    locations: [{ physicalLocation: { artifactLocation: { uri: toUri(f.configPath) } } }],
    properties: { severity: f.severity, client: f.client, server: f.server, tool: f.tool },
  }));
  return JSON.stringify(
    {
      $schema: "https://json.schemastore.org/sarif-2.1.0.json",
      version: "2.1.0",
      runs: [{ tool: { driver: { name: "leakpath", version: r.version, informationUri: "https://github.com/MuhammadAiez/leakpath", rules } }, results }],
    },
    null,
    2,
  );
}

function toUri(p: string): string {
  const cwd = process.cwd().replace(/\\/g, "/");
  const n = p.replace(/\\/g, "/");
  return n.startsWith(cwd + "/") ? n.slice(cwd.length + 1) : n;
}
