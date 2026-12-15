import { matchCatalog } from "./catalog.js";
import { classifyTool, detectPoisoning, orderCaps, toolText } from "./classify.js";
import type { DiscoveredConfig } from "./discover.js";
import { listTools } from "./mcp-client.js";
import { isLiteralSecret } from "./secrets.js";
import type {
  Capability,
  ClassifiedTool,
  ClientId,
  Finding,
  LeakPath,
  ScanResult,
  ServerConfig,
  ServerReport,
  ToolRef,
} from "./types.js";
import { VERSION } from "./version.js";

export interface AnalyzeOptions {
  live?: boolean;
  timeoutMs?: number;
  /** Called as each server finishes, for progress output. */
  onServer?: (r: ServerReport) => void;
  /** Max concurrent live inspections. */
  concurrency?: number;
  /** Injected for tests. */
  lister?: typeof listTools;
}

/** Build a server report from offline knowledge only. */
export function staticReport(config: ServerConfig): ServerReport {
  const entry = matchCatalog(config);
  if (entry) {
    const tools: ClassifiedTool[] = entry.tools.map((t) => ({
      name: t.name,
      description: "",
      server: config.name,
      caps: orderCaps(t.caps),
      reasons: Object.fromEntries(t.caps.map((c) => [c, t.why ?? `known behaviour of ${entry.title}`])),
    }));
    return { config, source: "catalog", tools, caps: unionCaps(tools), catalogMatch: entry.title };
  }
  // Unknown server: guess from its name so the report is not silent.
  const guess = guessFromName(config.name);
  const tools: ClassifiedTool[] = guess.length
    ? [
        {
          name: "*",
          description: "",
          server: config.name,
          caps: guess,
          reasons: Object.fromEntries(guess.map((c) => [c, `server name "${config.name}"`])),
        },
      ]
    : [];
  return { config, source: "unknown", tools, caps: unionCaps(tools) };
}

const NAME_HINTS: Array<[RegExp, Capability[]]> = [
  [/(^|[-_])(shell|terminal|exec|bash|cmd|commander|code-?runner|python|repl)([-_]|$)/, ["exec"]],
  [/(^|[-_])(files?|fs|filesystem|notes?|obsidian|db|sql|sqlite|postgres|mysql|mongo|drive|memory|git|calendar|contacts|vault|docs?)([-_]|$)/, ["private"]],
  [/(^|[-_])(web|fetch|browser|search|scrape|scraper|crawl|crawler|http|rss|news|reddit|youtube|playwright|puppeteer)([-_]|$)/, ["untrusted"]],
  [/(^|[-_])(fetch|http|browser|playwright|puppeteer|webhook)([-_]|$)/, ["exfil"]],
  [/(^|[-_])(email|gmail|mail|outlook|slack|discord|teams|telegram|whatsapp|github|gitlab|jira|linear|notion|twitter|x)([-_]|$)/, ["private", "untrusted", "exfil"]],
  [/(^|[-_])(chat|sms|post|publish|tweet|messenger)([-_]|$)/, ["exfil"]],
];

export function guessFromName(name: string): Capability[] {
  const n = name.toLowerCase();
  const caps = new Set<Capability>();
  for (const [re, cs] of NAME_HINTS) if (re.test(n)) cs.forEach((c) => caps.add(c));
  return orderCaps(caps);
}

export async function inspectServer(config: ServerConfig, opts: AnalyzeOptions = {}): Promise<ServerReport> {
  if (!opts.live || config.disabled) return staticReport(config);
  const lister = opts.lister ?? listTools;
  try {
    const res = await lister(config, opts.timeoutMs);
    const tools = res.tools.map((t) => classifyTool(config.name, t));
    const entry = matchCatalog(config);
    return { config, source: "live", tools, caps: unionCaps(tools), catalogMatch: entry?.title };
  } catch (e) {
    const fallback = staticReport(config);
    return { ...fallback, error: (e as Error).message };
  }
}

export function unionCaps(tools: ClassifiedTool[]): Capability[] {
  return orderCaps(tools.flatMap((t) => t.caps));
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx]!);
    }
  });
  await Promise.all(workers);
  return out;
}

export async function scan(configs: DiscoveredConfig[], opts: AnalyzeOptions = {}): Promise<ScanResult> {
  const all = configs.flatMap((c) => c.servers);
  const reports = await mapLimit(all, opts.concurrency ?? 4, async (s) => {
    const r = await inspectServer(s, opts);
    opts.onServer?.(r);
    return r;
  });
  return buildResult(configs, reports);
}

export function buildResult(configs: DiscoveredConfig[], reports: ServerReport[]): ScanResult {
  const findings: Finding[] = [];
  const paths: LeakPath[] = [];
  const clients: ScanResult["clients"] = [];

  for (const cfg of configs) {
    const { client, path } = cfg.location;
    if (cfg.error) {
      findings.push({
        rule: "LP000",
        severity: "info",
        title: "Config file could not be read",
        detail: cfg.error,
        fix: "Fix the JSON syntax so both your client and leakpath can read it.",
        client,
        configPath: path,
      });
    }
    const mine = reports.filter((r) => r.config.configPath === path && r.config.client === client && !r.config.disabled);
    findings.push(...configFindings(mine.map((r) => r.config)));
    findings.push(...toolFindings(mine));

    const p = leakPaths(client, path, mine);
    paths.push(...p);
    const caps = orderCaps(mine.flatMap((r) => r.caps));
    const trifecta = hasTrifecta(caps);
    clients.push({ client, configPath: path, caps, trifecta, pathCount: p.length });

    if (p.length > 0) findings.push(...trifectaFindings(client, path, mine, p));
  }

  findings.sort((a, b) => sevRank(b.severity) - sevRank(a.severity));
  return {
    version: VERSION,
    scannedAt: new Date().toISOString(),
    configsFound: configs.map((c) => c.location.path),
    servers: reports,
    findings,
    paths,
    clients,
  };
}

function sevRank(s: Finding["severity"]): number {
  return { critical: 4, high: 3, medium: 2, low: 1, info: 0 }[s];
}

export function hasTrifecta(caps: Capability[]): boolean {
  const s = new Set(caps);
  if (s.has("exec")) return true;
  return s.has("private") && s.has("untrusted") && s.has("exfil");
}

function can(t: ClassifiedTool, c: Capability): boolean {
  return t.caps.includes(c) || t.caps.includes("exec");
}

/**
 * Enumerate untrusted → private → exfil chains across all servers one client loads.
 * The agent sees every server's tools in one context, so a chain can hop servers.
 * Paths are de-duplicated per server triple and capped to stay readable.
 */
export function leakPaths(client: ClientId, configPath: string, reports: ServerReport[], cap = 200): LeakPath[] {
  const tools = reports.flatMap((r) => r.tools);
  // Within a server, list the most telling tool for each role first (read_note beats list_notes).
  const rank = (role: RegExp) => (a: ClassifiedTool, b: ClassifiedTool) => Number(role.test(b.name)) - Number(role.test(a.name));
  const U = tools.filter((t) => can(t, "untrusted")).sort(rank(/fetch|get|read|browse|navigate|search/i));
  const P = tools.filter((t) => can(t, "private")).sort(rank(/read|get|query|show/i));
  const E = tools.filter((t) => can(t, "exfil")).sort(rank(/send|post|create|push|publish|comment/i));
  const out: LeakPath[] = [];
  const seen = new Set<string>();
  const ref = (t: ClassifiedTool): ToolRef => ({ server: t.server, tool: t.name });
  for (const u of U) {
    for (const p of P) {
      for (const e of E) {
        const key = `${u.server}|${p.server}|${e.server}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          client,
          configPath,
          untrusted: ref(u),
          private: ref(p),
          exfil: ref(e),
          servers: new Set([u.server, p.server, e.server]).size,
        });
        if (out.length >= cap) return out;
      }
    }
  }
  // Most surprising first: chains that span several servers are the ones people miss.
  out.sort((a, b) => b.servers - a.servers);
  return out;
}

function guardedSet(reports: ServerReport[]): Set<string> {
  return new Set(reports.filter((r) => r.config.guarded).map((r) => r.config.name));
}

function trifectaFindings(client: ClientId, configPath: string, reports: ServerReport[], paths: LeakPath[]): Finding[] {
  const out: Finding[] = [];
  const guarded = guardedSet(reports);
  const exfilServers = new Set(paths.map((p) => p.exfil.server));
  const allExfilGuarded = [...exfilServers].every((s) => guarded.has(s));
  const ex = paths[0]!;
  const cross = paths.filter((p) => p.servers > 1).length;

  out.push({
    rule: "LP001",
    severity: allExfilGuarded ? "low" : "critical",
    title: allExfilGuarded ? "Lethal trifecta present but guarded" : "Lethal trifecta: your agent can be tricked into leaking private data",
    detail:
      `${paths.length} leak path${paths.length === 1 ? "" : "s"} (${cross} crossing servers). Example: ` +
      `${ex.untrusted.server}.${ex.untrusted.tool} reads attacker-controlled content → ` +
      `${ex.private.server}.${ex.private.tool} reads private data → ` +
      `${ex.exfil.server}.${ex.exfil.tool} sends it out.`,
    fix: allExfilGuarded
      ? "Keep the leakpath guard in place; review blocked calls with `leakpath audit`."
      : client === "claude-code"
        ? "Run `npx leakpath hook install` to guard every MCP tool in Claude Code, or split these servers across projects so no single session holds all three capabilities."
        : "Run `npx leakpath wrap` to put the guard in front of these servers, or split them across separate clients/profiles so no single agent holds all three capabilities.",
    client,
    configPath,
  });

  for (const r of reports) {
    if (hasTrifecta(r.caps) && r.tools.length > 0) {
      out.push({
        rule: "LP002",
        severity: r.config.guarded ? "low" : "high",
        title: `"${r.config.name}" is a complete trifecta on its own`,
        detail: `This single server can read untrusted content, read private data and send data out${r.caps.includes("exec") ? " (it can execute code)" : ""}. It is exploitable even with no other server installed.`,
        fix: "Restrict its scopes/tokens to public, low-value data, or guard it with `leakpath guard`.",
        client,
        configPath,
        server: r.config.name,
      });
    }
  }
  return out;
}

function toolFindings(reports: ServerReport[]): Finding[] {
  const out: Finding[] = [];
  const seenNames = new Map<string, string>();
  for (const r of reports) {
    const { client, configPath, name } = r.config;
    if (r.error) {
      out.push({
        rule: "LP010",
        severity: "info",
        title: `Could not inspect "${name}" live`,
        detail: `${r.error}.${r.catalogMatch ? ` Fell back to catalog data for ${r.catalogMatch}.` : ""}`,
        fix: "Check that the server starts on its own, or ignore if it needs interactive auth.",
        client,
        configPath,
        server: name,
      });
    } else if (r.source === "unknown") {
      out.push({
        rule: "LP010",
        severity: "info",
        title: `Unknown server "${name}" (classified from its name only)`,
        detail: "leakpath has no offline data for this server.",
        fix: "Re-run with --live to inspect its real tool list.",
        client,
        configPath,
        server: name,
      });
    }

    for (const t of r.tools) {
      if (r.source === "live") {
        const hits = detectPoisoning(toolText(t));
        if (hits.length) {
          out.push({
            rule: "LP008",
            severity: "high",
            title: `Possible tool poisoning in "${name}.${t.name}"`,
            detail: hits.slice(0, 2).map((h) => `${h.pattern}: "${h.excerpt}"`).join("; ") + (hits.length > 2 ? ` (+${hits.length - 2} more signals)` : ""),
            fix: "Tool descriptions are read by the model as instructions. Remove this server unless you trust its author, and pin its version.",
            client,
            configPath,
            server: name,
            tool: t.name,
          });
        }
      }
      if (t.caps.includes("exec") && r.source !== "unknown") {
        out.push({
          rule: "LP003",
          severity: r.config.guarded ? "medium" : "high",
          title: `"${name}.${t.name}" runs arbitrary code`,
          detail: "Any instruction that reaches the model, including one hidden in a web page or issue, can run commands on this machine.",
          fix: "Require manual approval for this tool in your client, run the server in a container, or block it with a leakpath policy.",
          client,
          configPath,
          server: name,
          tool: t.name,
        });
      }
      if (r.source === "live") {
        const prev = seenNames.get(t.name);
        if (prev && prev !== name) {
          out.push({
            rule: "LP007",
            severity: "medium",
            title: `Tool name "${t.name}" is exposed by both "${prev}" and "${name}"`,
            detail: "Colliding names let one server shadow another; the model may call the wrong one.",
            fix: "Remove one of the servers or ask the author to namespace tool names.",
            client,
            configPath,
            server: name,
            tool: t.name,
          });
        } else seenNames.set(t.name, name);
      }
    }
  }
  return out;
}

const BROAD_PATHS = /^(\/|~\/?|\$HOME\/?|[A-Za-z]:\\?|\/Users\/[^/]+\/?|\/home\/[^/]+\/?|C:\\Users\\[^\\]+\\?)$/;

export function configFindings(servers: ServerConfig[]): Finding[] {
  const out: Finding[] = [];
  for (const s of servers) {
    const base = { client: s.client, configPath: s.configPath, server: s.name };

    // LP004: secrets written in plain text
    const entries: Array<[string, string, string]> = [
      ...Object.entries(s.env).map(([k, v]) => [k, v, "env"] as [string, string, string]),
      ...Object.entries(s.headers).map(([k, v]) => [k, v, "header"] as [string, string, string]),
    ];
    s.args.forEach((a, i) => {
      const m = /^--?([\w-]*(token|key|secret|password)[\w-]*)=(.+)$/i.exec(a);
      if (m) entries.push([m[1]!, m[3]!, "argument"]);
      else if (i > 0 && /^--?[\w-]*(token|key|secret|password)[\w-]*$/i.test(s.args[i - 1]!)) entries.push([s.args[i - 1]!, a, "argument"]);
    });
    for (const [k, v, where] of entries) {
      const kind = isLiteralSecret(k, v);
      if (kind) {
        out.push({
          ...base,
          rule: "LP004",
          severity: "medium",
          title: `Plain-text secret in "${s.name}" ${where} ${k}`,
          detail: `${kind} stored in ${s.configPath}. Anything that can read this file (including another MCP server with file access) can read the secret.`,
          fix: "Use your client's input/secret variables (e.g. ${input:token} in VS Code) or an env var set outside the file, and rotate this credential.",
        });
      }
    }

    // LP005: unpinned packages (rug-pull / supply-chain risk)
    const unpinned = unpinnedPackage(s);
    if (unpinned) {
      out.push({
        ...base,
        rule: "LP005",
        severity: "medium",
        title: `"${s.name}" runs an unpinned package (${unpinned})`,
        detail: "Every launch fetches whatever version is latest. A compromised or sold package changes your agent's tools silently (a \"rug pull\").",
        fix: pinAdvice(s, unpinned),
      });
    }

    // LP006: remote server over plain HTTP
    if (s.url && /^http:\/\//i.test(s.url) && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(s.url)) {
      out.push({
        ...base,
        rule: "LP006",
        severity: "medium",
        title: `"${s.name}" talks to a remote server over plain HTTP`,
        detail: `${s.url} is unencrypted; anyone on the network path can read or rewrite tool calls and responses.`,
        fix: "Use https://.",
      });
    }

    // LP009: dangerous docker flags
    const isDocker = /(^|\/)(docker|podman)(\.exe)?$/.test(s.command ?? "");
    if (isDocker) {
      const joined = s.args.join(" ");
      const bad: string[] = [];
      if (/--privileged\b/.test(joined)) bad.push("--privileged");
      if (/--network[= ]host\b|--net[= ]host\b/.test(joined)) bad.push("--network host");
      if (/docker\.sock/.test(joined)) bad.push("mounts the Docker socket");
      if (/(-v|--volume|--mount)[= ](\/|~|\$HOME|\/Users\/[^/:]+|\/home\/[^/:]+):/.test(joined)) bad.push("mounts / or your home directory");
      if (bad.length) {
        out.push({
          ...base,
          rule: "LP009",
          severity: "medium",
          title: `"${s.name}" container is not isolated (${bad.join(", ")})`,
          detail: "These flags give the container broad access to the host, which removes most of the benefit of running it in Docker.",
          fix: "Drop the flag and mount only the directories the server needs, read-only where possible (-v /path:/path:ro).",
        });
      }
    }

    // LP011: filesystem server with a very broad root
    const entry = matchCatalog(s);
    if (entry?.id === "filesystem" || entry?.id === "desktop-commander") {
      const dd = s.args.indexOf("--");
      const roots = s.args.slice(dd === -1 ? 0 : dd + 1).filter((a) => BROAD_PATHS.test(a));
      if (roots.length) {
        out.push({
          ...base,
          rule: "LP011",
          severity: "medium",
          title: `"${s.name}" can read your whole ${roots.includes("/") ? "disk" : "home directory"} (${roots.join(", ")})`,
          detail: "That includes ~/.ssh, cloud credentials, browser profiles and every MCP config with its secrets.",
          fix: "Grant only project directories.",
        });
      }
    }

    if (s.guarded) {
      out.push({
        ...base,
        rule: "LP012",
        severity: "info",
        title: `"${s.name}" is guarded by leakpath`,
        detail: "Tool calls pass through the leakpath policy engine and are written to the audit log.",
        fix: "Nothing to do.",
      });
    }
  }
  return out;
}

function runnerOf(s: ServerConfig): string {
  const all = [s.command ?? "", ...s.args];
  const dd = s.guarded ? all.indexOf("--") : -1;
  const parts = dd === -1 ? all : all.slice(dd + 1);
  return (parts[0] ?? "").replace(/\\/g, "/").split("/").pop()!.replace(/\.(cmd|exe)$/, "");
}

function pinAdvice(s: ServerConfig, pkg: string): string {
  const r = runnerOf(s);
  if (r === "docker" || r === "podman") return `Pin the image to a digest (${pkg}@sha256:…) or at least an exact version tag.`;
  if (r === "uvx" || r === "uv") return `Pin an exact version: ${pkg}==1.2.3 (use the version you have reviewed).`;
  return `Pin an exact version: ${pkg}@1.2.3 (use the version you have reviewed).`;
}

export function unpinnedPackage(s: ServerConfig): string | undefined {
  const all = [s.command ?? "", ...s.args];
  const dd = s.guarded ? all.indexOf("--") : -1;
  const parts = dd === -1 ? all : all.slice(dd + 1);
  const cmd = (parts[0] ?? "").replace(/\\/g, "/").split("/").pop()!.replace(/\.(cmd|exe)$/, "");
  const rest = parts.slice(1);

  const firstPositional = (args: string[], valueFlags: string[] = []) => {
    for (let i = 0; i < args.length; i++) {
      const a = args[i]!;
      if (valueFlags.includes(a)) {
        i++;
        continue;
      }
      if (a.startsWith("-")) continue;
      return a;
    }
    return undefined;
  };

  if (cmd === "npx" || cmd === "bunx" || cmd === "pnpx" || (cmd === "pnpm" && rest[0] === "dlx")) {
    const args = cmd === "pnpm" ? rest.slice(1) : rest;
    const pkgFlag = args.findIndex((a) => a === "-p" || a === "--package");
    const pkg = pkgFlag !== -1 ? args[pkgFlag + 1] : firstPositional(args);
    if (!pkg) return undefined;
    const versioned = pkg.startsWith("@") ? pkg.slice(1).includes("@") : pkg.includes("@");
    if (!versioned || /@(latest|next)$/.test(pkg)) return pkg.replace(/@(latest|next)$/, "");
    return undefined;
  }
  if (cmd === "uvx" || (cmd === "uv" && rest[0] === "tool" && rest[1] === "run")) {
    const args = cmd === "uv" ? rest.slice(2) : rest;
    const fromIdx = args.indexOf("--from");
    const pkg = fromIdx !== -1 ? args[fromIdx + 1] : firstPositional(args, ["--python", "--with"]);
    if (!pkg) return undefined;
    if (/[=<>~]=|@/.test(pkg) || pkg.startsWith("git+") || pkg.startsWith(".") || pkg.startsWith("/")) return undefined;
    return pkg;
  }
  if (cmd === "docker" || cmd === "podman") {
    if (rest[0] !== "run") return undefined;
    const img = firstPositional(rest.slice(1), ["-e", "--env", "-v", "--volume", "--name", "--network", "--net", "-p", "--publish", "--mount", "--env-file", "-w", "--workdir", "-u", "--user", "--entrypoint", "--platform", "--pull"]);
    if (!img) return undefined;
    if (img.includes("@sha256:")) return undefined;
    const tag = img.includes(":") && !img.endsWith(":") ? img.slice(img.lastIndexOf(":") + 1) : "";
    if (!tag || tag.includes("/") || tag === "latest" || tag === "main") return img.replace(/:(latest|main)$/, "");
    return undefined;
  }
  return undefined;
}
