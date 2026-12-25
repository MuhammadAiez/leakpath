import { existsSync, readFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { join, posix, resolve, win32 } from "node:path";
import { parseJsonc } from "./jsonc.js";
import type { ClientId, ServerConfig, Transport } from "./types.js";

export interface ConfigLocation {
  client: ClientId;
  path: string;
  /** Where the server map lives inside the file. */
  shape: "mcpServers" | "servers" | "vscode-settings" | "claude-code-user" | "auto";
}

export interface DiscoverOptions {
  home?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  os?: NodeJS.Platform;
}

/** Every config file leakpath knows how to read, for this OS. Existence is not checked. */
export function knownLocations(opts: DiscoverOptions = {}): ConfigLocation[] {
  const home = opts.home ?? homedir();
  const cwd = opts.cwd ?? process.cwd();
  const env = opts.env ?? process.env;
  const os = opts.os ?? platform();
  // Build paths with the target OS's separator, so results do not depend on the host running the code.
  const join = os === "win32" ? win32.join : posix.join;

  const appData =
    os === "win32"
      ? env.APPDATA ?? join(home, "AppData", "Roaming")
      : os === "darwin"
        ? join(home, "Library", "Application Support")
        : env.XDG_CONFIG_HOME ?? join(home, ".config");

  const locs: ConfigLocation[] = [
    // Claude Desktop
    { client: "claude-desktop", path: join(appData, "Claude", "claude_desktop_config.json"), shape: "mcpServers" },
    // Claude Code: user + local scopes live in ~/.claude.json; project scope in .mcp.json
    { client: "claude-code", path: join(home, ".claude.json"), shape: "claude-code-user" },
    { client: "claude-code", path: join(cwd, ".mcp.json"), shape: "mcpServers" },
    // Cursor
    { client: "cursor", path: join(home, ".cursor", "mcp.json"), shape: "mcpServers" },
    { client: "cursor", path: join(cwd, ".cursor", "mcp.json"), shape: "mcpServers" },
    // VS Code (user profile mcp.json, settings.json "mcp.servers", workspace .vscode/mcp.json)
    { client: "vscode", path: join(appData, "Code", "User", "mcp.json"), shape: "servers" },
    { client: "vscode", path: join(appData, "Code", "User", "settings.json"), shape: "vscode-settings" },
    { client: "vscode", path: join(appData, "Code - Insiders", "User", "mcp.json"), shape: "servers" },
    { client: "vscode", path: join(cwd, ".vscode", "mcp.json"), shape: "servers" },
    // Windsurf
    { client: "windsurf", path: join(home, ".codeium", "windsurf", "mcp_config.json"), shape: "mcpServers" },
    // Gemini CLI
    { client: "gemini-cli", path: join(home, ".gemini", "settings.json"), shape: "mcpServers" },
    { client: "gemini-cli", path: join(cwd, ".gemini", "settings.json"), shape: "mcpServers" },
  ];

  // De-duplicate (cwd may equal home).
  const seen = new Set<string>();
  return locs.filter((l) => {
    const key = `${l.client}:${resolve(l.path)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export interface DiscoveredConfig {
  location: ConfigLocation;
  servers: ServerConfig[];
  error?: string;
}

export function discover(opts: DiscoverOptions = {}): DiscoveredConfig[] {
  const out: DiscoveredConfig[] = [];
  for (const loc of knownLocations(opts)) {
    if (!existsSync(loc.path)) continue;
    const res = readConfig(loc, opts.cwd ?? process.cwd());
    // A VS Code settings.json without MCP servers is not an MCP config; skip silently.
    if (loc.shape === "vscode-settings" && !res.error && res.servers.length === 0) continue;
    if (loc.shape === "claude-code-user" && !res.error && res.servers.length === 0) continue;
    if (loc.client === "gemini-cli" && !res.error && res.servers.length === 0) continue;
    out.push(res);
  }
  return out;
}

/** The MCP config files a project commits, relative to its root. Plain strings: this module is also bundled for the browser, where node:path cannot be called at load time. */
export const PROJECT_FILES: ReadonlyArray<{ client: ClientId; file: string; shape: ConfigLocation["shape"] }> = [
  { client: "claude-code", file: ".mcp.json", shape: "mcpServers" },
  { client: "cursor", file: ".cursor/mcp.json", shape: "mcpServers" },
  { client: "vscode", file: ".vscode/mcp.json", shape: "servers" },
  { client: "gemini-cli", file: ".gemini/settings.json", shape: "mcpServers" },
];

/** Only the project's own MCP configs: what a repository badge should grade. */
export function discoverProject(cwd = process.cwd()): DiscoveredConfig[] {
  const out: DiscoveredConfig[] = [];
  for (const p of PROJECT_FILES) {
    const location: ConfigLocation = { client: p.client, path: join(cwd, p.file), shape: p.shape };
    if (!existsSync(location.path)) continue;
    const res = readConfig(location, cwd);
    if (p.client === "gemini-cli" && !res.error && res.servers.length === 0) continue;
    out.push(res);
  }
  return out;
}

export function readConfig(location: ConfigLocation, cwd = process.cwd()): DiscoveredConfig {
  let raw: unknown;
  try {
    raw = parseJsonc(readFileSync(location.path, "utf8"));
  } catch (e) {
    return { location, servers: [], error: `could not parse: ${(e as Error).message}` };
  }
  try {
    return { location, servers: extractServers(raw, location, cwd) };
  } catch (e) {
    return { location, servers: [], error: (e as Error).message };
  }
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function extractServers(raw: unknown, location: ConfigLocation, cwd = process.cwd()): ServerConfig[] {
  if (!isObj(raw)) throw new Error("config root is not an object");
  const maps: Record<string, unknown>[] = [];

  switch (location.shape) {
    case "mcpServers":
      if (isObj(raw.mcpServers)) maps.push(raw.mcpServers);
      break;
    case "servers":
      if (isObj(raw.servers)) maps.push(raw.servers);
      else if (isObj(raw.mcpServers)) maps.push(raw.mcpServers);
      break;
    case "vscode-settings": {
      const mcp = raw.mcp;
      if (isObj(mcp) && isObj(mcp.servers)) maps.push(mcp.servers);
      const dotted = raw["mcp.servers"];
      if (isObj(dotted)) maps.push(dotted);
      break;
    }
    case "claude-code-user": {
      if (isObj(raw.mcpServers)) maps.push(raw.mcpServers);
      // Local-scope servers for the project we are scanning from.
      const projects = raw.projects;
      if (isObj(projects)) {
        const here = projects[resolve(cwd)];
        if (isObj(here) && isObj(here.mcpServers)) maps.push(here.mcpServers);
      }
      break;
    }
    case "auto":
      if (isObj(raw.mcpServers)) maps.push(raw.mcpServers);
      if (isObj(raw.servers)) maps.push(raw.servers);
      if (isObj(raw.mcp) && isObj(raw.mcp.servers)) maps.push(raw.mcp.servers);
      if (maps.length === 0) throw new Error('no "mcpServers" or "servers" object found');
      break;
  }

  const servers: ServerConfig[] = [];
  for (const map of maps) {
    for (const [name, def] of Object.entries(map)) {
      if (!isObj(def)) continue;
      servers.push(normalizeServer(name, def, location));
    }
  }
  return servers;
}

function strRecord(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!isObj(v)) return out;
  for (const [k, val] of Object.entries(v)) {
    if (typeof val === "string") out[k] = val;
    else if (typeof val === "number" || typeof val === "boolean") out[k] = String(val);
  }
  return out;
}

export function normalizeServer(name: string, def: Record<string, unknown>, location: ConfigLocation): ServerConfig {
  const url =
    typeof def.url === "string"
      ? def.url
      : typeof def.serverUrl === "string"
        ? def.serverUrl
        : typeof def.httpUrl === "string"
          ? def.httpUrl
          : undefined;
  const command = typeof def.command === "string" ? def.command : undefined;
  const args = Array.isArray(def.args) ? def.args.filter((a): a is string => typeof a === "string") : [];

  let transport: Transport = "stdio";
  const declared = typeof def.type === "string" ? def.type.toLowerCase() : typeof def.transport === "string" ? def.transport.toLowerCase() : "";
  if (declared === "sse") transport = "sse";
  else if (declared === "http" || declared === "streamable-http" || declared === "streamablehttp") transport = "http";
  else if (!command && url) transport = url.replace(/\/+$/, "").endsWith("/sse") ? "sse" : "http";

  const server: ServerConfig = {
    name,
    client: location.client,
    configPath: location.path,
    transport,
    command,
    args,
    env: strRecord(def.env),
    url,
    headers: strRecord(def.headers),
    guarded: false,
    disabled: def.disabled === true || def.enabled === false,
  };
  server.guarded = isGuarded(server);
  return server;
}

/** Detects `leakpath guard -- ...` wrappers, invoked directly or through npx. */
export function isGuarded(s: Pick<ServerConfig, "command" | "args">): boolean {
  const parts = [s.command ?? "", ...s.args].map((p) => p.replace(/\\/g, "/"));
  const idx = parts.findIndex((p) => /(^|\/)leakpath(@[\w.^~-]+)?(\.js)?$/.test(p) || /(^|\/)leakpath\/dist\/src\/cli\.js$/.test(p));
  return idx !== -1 && parts[idx + 1] === "guard";
}

/** Load an explicit config file given by --config, auto-detecting its shape. */
export function loadExplicit(path: string, cwd = process.cwd()): DiscoveredConfig {
  const abs = resolve(cwd, path);
  if (!existsSync(abs)) return { location: { client: "custom", path: abs, shape: "auto" }, servers: [], error: "file not found" };
  return readConfig({ client: guessClient(abs), path: abs, shape: "auto" }, cwd);
}

function guessClient(path: string): ClientId {
  const p = path.replace(/\\/g, "/");
  if (p.endsWith("claude_desktop_config.json")) return "claude-desktop";
  if (p.endsWith("/.claude.json") || p.endsWith("/.mcp.json")) return "claude-code";
  if (p.includes("/.cursor/")) return "cursor";
  if (p.includes("/.vscode/") || p.includes("/Code/User/")) return "vscode";
  if (p.includes("windsurf")) return "windsurf";
  if (p.includes("/.gemini/")) return "gemini-cli";
  return "custom";
}
