#!/usr/bin/env node
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { scan } from "./analyze.js";
import { readAudit, verifyAudit, auditPath } from "./audit.js";
import { badgeMarkdown, cardData, cardUrl, grade, GRADE_TEXT } from "./card.js";
import { c, setColor } from "./color.js";
import { discover, discoverProject, loadExplicit, PROJECT_FILES, type DiscoveredConfig } from "./discover.js";
import { runProxy } from "./guard.js";
import { applyHookPlan, defaultHookCommand, hookInstalledFor, hookPost, hookPre, planHook, settingsPath, type HookInput, type HookScope } from "./hook.js";
import { EXAMPLE_POLICY, loadPolicy, policyPath } from "./policy.js";
import { renderJson, renderMarkdown, renderSarif, renderText, tildify } from "./report.js";
import { activeTaint, getState, listSessions, pinPath, resetSession, updateState } from "./state.js";
import { SEVERITY_ORDER, type Severity } from "./types.js";
import { VERSION } from "./version.js";
import { applyPlan, planWrap } from "./wrap.js";

const HELP = `${c.bold("leakpath")} ${c.gray(`v${VERSION}`)} — find the paths your AI agent could leak your data through

${c.bold("Usage")}
  leakpath [scan] [options]          Scan every MCP config on this machine (default)
  leakpath wrap [--write]            Put the runtime guard in front of each stdio server
  leakpath unwrap [--write]          Remove the guard again
  leakpath guard --name <n> -- <cmd> Run one MCP server behind the guard (used by wrap)
  leakpath hook install [--write]    Guard every MCP tool in Claude Code with its own hooks
  leakpath hook uninstall [--write]  Remove those hooks again
  leakpath status                    Show session taint and calls waiting for approval
  leakpath allow <id>                Approve one blocked call (interactive)
  leakpath reset [--session <s>]     Clear session taint
  leakpath audit [verify]            Show the audit log, or verify its hash chain
  leakpath policy init               Write an example policy to ~/.leakpath/policy.json
  leakpath pins accept <server>      Re-trust a server's changed tool definitions

${c.bold("Scan options")}
  --live                 Start each server and read its real tool list (runs the configured commands)
  --config <file>        Scan this config file instead of auto-discovery (repeatable)
  --client <id>          Only scan one client: claude-desktop, claude-code, cursor, vscode, windsurf, gemini-cli
  --json | --sarif | --markdown   Machine-readable output
  --card                 Print a link to a shareable image of your grade (no names or secrets in it)
  --badge                Grade this repository's MCP configs and print a README badge
  --fail-on <severity>   Exit 1 if any finding is at or above: critical, high, medium, low
  --timeout <seconds>    Per-server timeout for --live (default 20)
  -v, --verbose          Show every tool, the reason for each capability, and info findings
  --no-color             Disable colors (NO_COLOR is honoured too)

${c.bold("Wrap options")}
  --write                Apply changes (default is a dry run); backups are written next to each file
  --only <a,b>           Only these server names

${c.bold("Hook options")} (Claude Code)
  --write                Apply changes (default is a dry run); a backup is kept next to the file
  --project | --local    Install in .claude/settings.json or .claude/settings.local.json of this folder
                         instead of ~/.claude/settings.json
  --policy <file>        Policy file for the hook (default ~/.leakpath/policy.json)

${c.bold("Guard options")}
  --name <n>             Server name used in logs and policy rules
  --session <s>          Taint scope shared by all servers of one client (default: "default")
  --policy <file>        Policy file (default ~/.leakpath/policy.json)
  --monitor              Log what would be blocked, block nothing

Docs: https://github.com/MuhammadAiez/leakpath`;

interface Args {
  _: string[];
  flags: Record<string, string | boolean | string[]>;
  rest: string[];
}

const VALUE_FLAGS = new Set(["config", "client", "fail-on", "timeout", "only", "name", "session", "policy", "n", "guard-command"]);
const REPEATABLE = new Set(["config"]);

export function parseArgs(argv: string[]): Args {
  const out: Args = { _: [], flags: {}, rest: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--") {
      out.rest = argv.slice(i + 1);
      break;
    }
    if (a === "-v") {
      out.flags.verbose = true;
      continue;
    }
    if (a === "-h") {
      out.flags.help = true;
      continue;
    }
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const key = eq === -1 ? a.slice(2) : a.slice(2, eq);
      let val: string | boolean = true;
      if (eq !== -1) val = a.slice(eq + 1);
      else if (VALUE_FLAGS.has(key)) {
        const next = argv[i + 1];
        if (next === undefined || next.startsWith("--")) throw new Error(`--${key} needs a value`);
        val = next;
        i++;
      }
      if (REPEATABLE.has(key)) {
        const prev = out.flags[key];
        out.flags[key] = [...(Array.isArray(prev) ? prev : []), String(val)];
      } else out.flags[key] = val;
      continue;
    }
    out._.push(a);
  }
  return out;
}

const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

function loadConfigs(a: Args): DiscoveredConfig[] {
  const explicit = a.flags.config;
  let configs = Array.isArray(explicit) && explicit.length ? explicit.map((p) => loadExplicit(p)) : discover();
  const client = str(a.flags.client);
  if (client) configs = configs.filter((cfg) => cfg.location.client === client);
  for (const cfg of configs) {
    if (cfg.error === "file not found") throw new Error(`config not found: ${cfg.location.path}`);
  }
  return configs;
}

async function cmdScan(a: Args): Promise<number> {
  const format = a.flags.json ? "json" : a.flags.sarif ? "sarif" : a.flags.markdown ? "markdown" : "text";
  const live = a.flags.live === true;
  const timeout = Number(str(a.flags.timeout) ?? 20) * 1000;
  const badge = a.flags.badge === true;
  // A badge grades the repository's own configs, never the user's personal setup.
  const configs = badge && !a.flags.config ? discoverProject() : loadConfigs(a);
  if (badge && configs.length === 0) {
    throw new Error(`no project MCP config here (looked for ${PROJECT_FILES.map((p) => p.file).join(", ")}). Run this in your repository root, or pass --config <file>.`);
  }
  // Claude Code servers are guarded by the hook when it is installed (it covers remote servers too).
  if (!badge && !a.flags.config && hookInstalledFor()) {
    for (const cfg of configs) if (cfg.location.client === "claude-code") for (const s of cfg.servers) s.guarded = true;
  }
  const interactive = format === "text" && process.stderr.isTTY;

  let done = 0;
  const total = configs.reduce((n, cfg) => n + cfg.servers.length, 0);
  const result = await scan(configs, {
    live,
    timeoutMs: timeout,
    onServer: (r) => {
      done++;
      if (interactive && live) process.stderr.write(`\r${c.gray(`inspecting ${done}/${total}: ${r.config.name}`)}\x1b[K`);
    },
  });
  if (interactive && live) process.stderr.write("\r\x1b[K");

  if (badge) {
    const g = grade(result);
    const files = result.configsFound.map((f) => (f.startsWith(process.cwd()) ? f.slice(process.cwd().length + 1) : tildify(f))).join(", ");
    console.log(`${c.bold("leakpath")} grade ${c.bold(g)} ${c.gray(`(${GRADE_TEXT[g]})`)} for ${files}\n`);
    console.log(`Add this to your README:\n\n  ${badgeMarkdown(g)}\n`);
    console.log(c.gray("The badge is a static image: re-run after you change your MCP config. The leakpath GitHub Action prints the current grade in each run's summary."));
    return 0;
  }

  if (a.flags.card === true) {
    const d = cardData(result);
    console.log(`${c.bold("leakpath")} grade ${c.bold(d.g)} ${c.gray(`(${GRADE_TEXT[d.g]})`)}: ${d.p} leak path${d.p === 1 ? "" : "s"} across ${d.s} MCP server${d.s === 1 ? "" : "s"}.\n`);
    console.log(`Your share card (open it, download the PNG, post it):\n\n  ${c.cyan(cardUrl(d))}\n`);
    console.log(c.gray("The link holds only counts and public server types such as \"github\" or \"custom\": no server names, paths, URLs or secrets.\nThe data sits after the # in the link, so browsers never send it to any server."));
    return 0;
  }

  const out =
    format === "json" ? renderJson(result) : format === "sarif" ? renderSarif(result) : format === "markdown" ? renderMarkdown(result) : renderText(result, { verbose: a.flags.verbose === true, live });
  process.stdout.write(out + "\n");

  const failOn = str(a.flags["fail-on"]) as Severity | undefined;
  if (failOn) {
    if (!(failOn in SEVERITY_ORDER)) throw new Error(`--fail-on must be one of ${Object.keys(SEVERITY_ORDER).join(", ")}`);
    const worst = Math.max(-1, ...result.findings.map((f) => SEVERITY_ORDER[f.severity]));
    if (worst >= SEVERITY_ORDER[failOn]) return 1;
  }
  return 0;
}

function cmdWrap(a: Args, mode: "wrap" | "unwrap"): number {
  const configs = loadConfigs(a);
  const only = str(a.flags.only)?.split(",").map((s) => s.trim()).filter(Boolean);
  const guardCommand = str(a.flags["guard-command"])?.split(" ").filter(Boolean);
  const plan = planWrap(configs, { mode, only, guardCommand });

  if (plan.changes.length === 0) {
    console.log(mode === "wrap" ? "Nothing to wrap: every stdio server is already guarded (or none were found)." : "Nothing to unwrap.");
    for (const s of plan.skipped) console.log(`  ${c.gray("skip")} ${s.server}: ${c.gray(s.reason)}`);
    return 0;
  }
  let lastPath = "";
  for (const ch of plan.changes) {
    if (ch.configPath !== lastPath) {
      console.log(`\n${c.bold(c.cyan(ch.client))} ${c.gray(tildify(ch.configPath))}`);
      lastPath = ch.configPath;
    }
    console.log(`  ${c.bold(ch.server)}`);
    console.log(`    ${c.red("-")} ${c.gray(tildifyAll(ch.before))}`);
    console.log(`    ${c.green("+")} ${tildifyAll(ch.after)}`);
  }
  for (const s of plan.skipped) console.log(`  ${c.gray("skip")} ${s.server}: ${c.gray(s.reason)}`);
  for (const w of plan.warnings) console.log(`${c.yellow("warning:")} ${w}`);
  console.log();
  if (a.flags.write !== true) {
    console.log(`${c.yellow("Dry run.")} Re-run with ${c.cyan(`leakpath ${mode} --write`)} to apply. Backups are kept next to each file.`);
    return 0;
  }
  const backups = applyPlan(plan);
  console.log(`${c.green("✓")} Updated ${plan.files.size} file${plan.files.size === 1 ? "" : "s"}. Backups:`);
  for (const b of backups) console.log(`  ${c.gray(tildify(b))}`);
  console.log(`Restart your MCP clients to pick up the change.${mode === "wrap" ? ` Undo with ${c.cyan("leakpath unwrap --write")}.` : ""}`);
  return 0;
}

function readStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (d) => (data += d));
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", reject);
  });
}

async function cmdHook(a: Args): Promise<number> {
  const sub = a._[1];
  if (sub === "pre" || sub === "post") {
    // Called by Claude Code. Fail open: a broken hook must never break the user's session.
    try {
      const input = JSON.parse((await readStdin()) || "{}") as HookInput;
      const policy = loadPolicy(str(a.flags.policy));
      if (sub === "pre") {
        const out = hookPre(input, { policy });
        if (out) process.stdout.write(JSON.stringify(out) + "\n");
      } else hookPost(input, { policy });
    } catch (e) {
      process.stderr.write(`[leakpath] hook ${sub} failed open: ${(e as Error).message}\n`);
    }
    return 0;
  }
  if (sub !== "install" && sub !== "uninstall") throw new Error("usage: leakpath hook install|uninstall [--write] [--project|--local]");

  const scope: HookScope = a.flags.project === true ? "project" : a.flags.local === true ? "local" : "user";
  const command = str(a.flags["guard-command"]) ?? defaultHookCommand();
  const plan = planHook(sub, settingsPath(scope), command);
  const write = a.flags.write === true;
  console.log(`${c.bold(`Claude Code hooks (${sub})`)} ${c.gray(tildify(plan.path))}`);
  if (!plan.changed) {
    console.log(c.gray(sub === "install" ? "  already installed; nothing to change." : "  no leakpath hooks found; nothing to change."));
    return 0;
  }
  if (sub === "install") {
    console.log(`  ${c.green("+")} PreToolUse  ${c.gray("mcp__.*|WebFetch")}             → ${command} hook pre`);
    console.log(`  ${c.green("+")} PostToolUse ${c.gray("mcp__.*|WebFetch|WebSearch")}   → ${command} hook post`);
  } else console.log(`  ${c.red("-")} leakpath PreToolUse and PostToolUse hooks`);
  if (!write) {
    console.log(c.gray(`\nDry run. Re-run with --write to apply${plan.before !== undefined ? " (a backup of the file is kept)" : ""}.`));
    return 0;
  }
  const backup = applyHookPlan(plan);
  console.log(`\n${c.green("✓")} ${sub === "install" ? "installed" : "removed"}${backup ? c.gray(`  backup: ${tildify(backup)}`) : ""}`);
  if (sub === "install") {
    console.log(
      `\nEvery MCP tool call in Claude Code now passes through leakpath. When a call could leak data\n` +
        `(untrusted content was read and the tool can send data out), Claude Code asks you first.\n` +
        `Restart Claude Code, or run /hooks in it, to load the hooks.`,
    );
  }
  return 0;
}

async function cmdGuard(a: Args): Promise<number> {
  const [command, ...args] = a.rest;
  if (!command) throw new Error("usage: leakpath guard --name <server> -- <command> [args...]");
  const policy = loadPolicy(str(a.flags.policy));
  if (a.flags.monitor === true) policy.mode = "monitor";
  const name = str(a.flags.name) ?? command;
  const session = str(a.flags.session) ?? "default";
  const code = await runProxy({ server: name, session, policy, command, args });
  process.exit(code);
}

function tildifyAll(s: string): string {
  return s.split(" ").map(tildify).join(" ");
}

function ago(ms: number): string {
  if (ms < 60_000) return `${Math.round(ms / 1000)}s ago`;
  if (ms < 3600_000) return `${Math.round(ms / 60_000)}m ago`;
  return `${Math.round(ms / 3600_000)}h ago`;
}

function cmdStatus(): number {
  const policy = loadPolicy();
  const sessions = listSessions();
  console.log(`${c.bold("leakpath status")}  ${c.gray(`policy: ${existsSync(policyPath()) ? tildify(policyPath()) : "defaults"} · mode ${policy.mode} · exfil ${policy.exfil}`)}`);
  if (sessions.length === 0) {
    console.log(c.gray("No guarded sessions yet. Run `leakpath wrap --write` and restart your client."));
    return 0;
  }
  const now = Date.now();
  for (const s of sessions) {
    const st = getState(s);
    const t = activeTaint(st, policy.taintTtlMinutes, now);
    const flags = [
      t.untrusted ? c.magenta(`untrusted via ${t.untrusted.server}.${t.untrusted.tool} (${ago(now - t.untrusted.at)})`) : "",
      t.private ? c.yellow(`private via ${t.private.server}.${t.private.tool} (${ago(now - t.private.at)})`) : "",
    ].filter(Boolean);
    console.log(`\n  ${c.bold(s)}  ${flags.length ? flags.join(c.gray(" + ")) : c.green("clean")}`);
    for (const [id, p] of Object.entries(st.pending)) {
      console.log(`    ${c.red("blocked")} ${c.bold(id)} ${p.server}.${p.tool} ${c.gray(`${ago(now - p.at)} — ${p.reason}`)}`);
    }
  }
  console.log(`\n${c.gray("Approve one call:")} leakpath allow <id>   ${c.gray("Clear taint:")} leakpath reset --session <s>`);
  return 0;
}

async function confirm(question: string): Promise<boolean> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise<string>((res) => rl.question(question, res));
  rl.close();
  return /^y(es)?$/i.test(answer.trim());
}

async function cmdAllow(a: Args): Promise<number> {
  const id = a._[1];
  if (!id) throw new Error("usage: leakpath allow <id>   (ids are shown by `leakpath status` and in the blocked message)");
  const sessions = str(a.flags.session) ? [str(a.flags.session)!] : listSessions();
  const owner = sessions.find((s) => getState(s).pending[id]);
  if (!owner) {
    console.error(`No blocked call with id ${id}. See \`leakpath status\`.`);
    return 1;
  }
  const p = getState(owner).pending[id]!;
  console.log(`${c.bold(p.server + "." + p.tool)} in session ${owner}\n  ${c.gray(p.reason)}`);
  // Approval must come from a human at a terminal. An agent with a shell tool
  // usually has no TTY, so it cannot approve its own blocked calls.
  const ok = process.env.LEAKPATH_ALLOW_NONINTERACTIVE === "1" || (await confirm("Allow this call once (valid 5 minutes)? [y/N] "));
  if (!ok) {
    console.log(process.stdin.isTTY ? "Not approved." : "Not approved: `leakpath allow` must be run in an interactive terminal.");
    return 1;
  }
  updateState(owner, (s) => {
    s.approvals[id] = Date.now() + 5 * 60_000;
  });
  console.log(`${c.green("✓")} Approved. Ask the agent to retry.`);
  return 0;
}

function cmdAudit(a: Args): number {
  if (a._[1] === "verify") {
    const r = verifyAudit();
    if (r.ok) {
      console.log(`${c.green("✓")} audit chain intact: ${r.entries} entries in ${tildify(auditPath())}`);
      return 0;
    }
    console.log(`${c.red("✗")} audit chain broken at line ${r.brokenAt}: ${r.reason}`);
    return 1;
  }
  const n = Number(str(a.flags.n) ?? 30);
  const entries = readAudit(undefined, n);
  if (a.flags.json) {
    console.log(JSON.stringify(entries, null, 2));
    return 0;
  }
  if (!entries.length) {
    console.log(c.gray(`No audit entries yet (${tildify(auditPath())}).`));
    return 0;
  }
  for (const e of entries) {
    const color = e.event === "blocked" ? c.red : e.event === "would-block" || e.event === "tool-changed" || e.event === "tool-hidden" ? c.yellow : e.event === "taint" ? c.magenta : c.gray;
    console.log(`${c.gray(e.ts.replace("T", " ").slice(0, 19))} ${color(e.event.padEnd(12))} ${e.server}${e.tool ? "." + e.tool : ""} ${c.gray(e.reason ?? (e.caps?.join(",") ?? ""))}`);
  }
  return 0;
}

function cmdPolicy(a: Args): number {
  if (a._[1] !== "init") {
    console.log(JSON.stringify(loadPolicy(str(a.flags.policy)), null, 2));
    return 0;
  }
  const p = policyPath();
  if (existsSync(p) && a.flags.force !== true) {
    console.error(`${tildify(p)} already exists (use --force to overwrite).`);
    return 1;
  }
  writeFileSync(p, EXAMPLE_POLICY, { mode: 0o600 });
  console.log(`${c.green("✓")} wrote ${tildify(p)}`);
  return 0;
}

function cmdPins(a: Args): number {
  const server = a._[2];
  if (a._[1] !== "accept" || !server) throw new Error("usage: leakpath pins accept <server>");
  const p = pinPath(server);
  if (existsSync(p)) rmSync(p);
  console.log(`${c.green("✓")} cleared pins for ${server}; current tool definitions will be trusted on next start.`);
  return 0;
}

export async function main(argv: string[]): Promise<number> {
  const a = parseArgs(argv);
  if (a.flags["no-color"] === true) setColor(false);
  if (a.flags.version === true) {
    console.log(VERSION);
    return 0;
  }
  if (a.flags.help === true) {
    console.log(HELP);
    return 0;
  }
  const cmd = a._[0] ?? "scan";
  switch (cmd) {
    case "scan":
      return cmdScan(a);
    case "wrap":
      return cmdWrap(a, "wrap");
    case "unwrap":
      return cmdWrap(a, "unwrap");
    case "guard":
      return cmdGuard(a);
    case "hook":
      return cmdHook(a);
    case "status":
      return cmdStatus();
    case "allow":
      return cmdAllow(a);
    case "reset": {
      const s = str(a.flags.session);
      for (const x of s ? [s] : listSessions()) resetSession(x);
      console.log(`${c.green("✓")} cleared taint for ${s ?? "all sessions"}`);
      return 0;
    }
    case "audit":
      return cmdAudit(a);
    case "policy":
      return cmdPolicy(a);
    case "pins":
      return cmdPins(a);
    case "help":
      console.log(HELP);
      return 0;
    default:
      throw new Error(`unknown command "${cmd}". Run leakpath --help`);
  }
}

// Run when executed directly (not when imported by tests).
const invokedDirectly = (() => {
  const arg = process.argv[1] ?? "";
  return /(^|[\\/])(cli\.js|leakpath)$/.test(arg) || arg.includes(`${"node_modules"}/.bin/leakpath`);
})();

if (invokedDirectly) {
  main(process.argv.slice(2)).then(
    (code) => {
      // Let stdout drain before exiting (important when piped).
      process.exitCode = code;
    },
    (err: Error) => {
      process.stderr.write(`${c.red("error:")} ${err.message}\n`);
      process.exitCode = 2;
    },
  );
}

