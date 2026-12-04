/**
 * Core types for leakpath.
 *
 * The model follows Simon Willison's "lethal trifecta": an agent that can
 * (1) read private data, (2) ingest untrusted content, and (3) communicate
 * externally can be tricked by a prompt injection into leaking that data.
 * Each MCP tool is classified into zero or more of these capabilities.
 */

export type Capability =
  /** Reads data the user would not want published: files, mail, DBs, private repos, secrets. */
  | "private"
  /** Returns content an outsider can influence: web pages, issues, inbound mail, chat messages. */
  | "untrusted"
  /** Can move data off the machine: HTTP requests, sending mail/messages, pushing, posting. */
  | "exfil"
  /** Changes or deletes state: writes files, drops tables, closes issues. */
  | "destructive"
  /** Runs arbitrary code or shell commands. Implies every other capability. */
  | "exec";

export const ALL_CAPS: readonly Capability[] = ["private", "untrusted", "exfil", "destructive", "exec"];

export type Transport = "stdio" | "http" | "sse";

export type ClientId =
  | "claude-desktop"
  | "claude-code"
  | "cursor"
  | "vscode"
  | "windsurf"
  | "gemini-cli"
  | "custom";

export interface ServerConfig {
  /** Key of the server in the client's config file. */
  name: string;
  client: ClientId;
  configPath: string;
  transport: Transport;
  command?: string;
  args: string[];
  env: Record<string, string>;
  url?: string;
  headers: Record<string, string>;
  /** True when this entry is already wrapped by `leakpath guard`. */
  guarded: boolean;
  /** True when the client marks the server disabled. */
  disabled: boolean;
}

export interface ToolInfo {
  name: string;
  description: string;
  inputSchema?: unknown;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    openWorldHint?: boolean;
    idempotentHint?: boolean;
    title?: string;
  };
}

export interface ClassifiedTool extends ToolInfo {
  server: string;
  caps: Capability[];
  /** Human-readable evidence for each capability, e.g. "name matches /read_file/". */
  reasons: Partial<Record<Capability, string>>;
}

export type Severity = "critical" | "high" | "medium" | "low" | "info";

export const SEVERITY_ORDER: Record<Severity, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  info: 0,
};

export interface Finding {
  /** Stable rule id, e.g. LP001. */
  rule: string;
  severity: Severity;
  title: string;
  detail: string;
  fix: string;
  client: ClientId;
  configPath: string;
  server?: string;
  tool?: string;
}

export interface ToolRef {
  server: string;
  tool: string;
}

/** A concrete way an injected instruction could walk data out of the machine. */
export interface LeakPath {
  client: ClientId;
  configPath: string;
  untrusted: ToolRef;
  private: ToolRef;
  exfil: ToolRef;
  /** Number of distinct servers the path crosses (1..3). */
  servers: number;
}

export interface ServerReport {
  config: ServerConfig;
  /** How the tool list was obtained. */
  source: "live" | "catalog" | "unknown";
  tools: ClassifiedTool[];
  caps: Capability[];
  error?: string;
  /** Catalog entry name when matched. */
  catalogMatch?: string;
}

export interface ScanResult {
  version: string;
  scannedAt: string;
  configsFound: string[];
  servers: ServerReport[];
  findings: Finding[];
  paths: LeakPath[];
  /** Per-client capability union and trifecta status. */
  clients: Array<{
    client: ClientId;
    configPath: string;
    caps: Capability[];
    trifecta: boolean;
    pathCount: number;
  }>;
}
