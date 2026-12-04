import { spawn } from "node:child_process";
import type { ServerConfig, ToolInfo } from "./types.js";
import { VERSION } from "./version.js";

/**
 * Minimal MCP client: initialize, then page through tools/list.
 * Supports stdio and Streamable HTTP. No dependencies.
 */

export const PROTOCOL_VERSION = "2025-06-18";

export interface ListToolsResult {
  tools: ToolInfo[];
  serverName?: string;
  serverVersion?: string;
}

interface JsonRpcResponse {
  jsonrpc: "2.0";
  id?: number | string | null;
  result?: any;
  error?: { code: number; message: string };
  method?: string;
}

export async function listTools(server: ServerConfig, timeoutMs = 20000): Promise<ListToolsResult> {
  if (server.transport === "stdio") return listToolsStdio(server, timeoutMs);
  if (server.transport === "http") return listToolsHttp(server, timeoutMs);
  throw new Error("legacy SSE transport is not inspected live yet; using catalog data");
}

/** Strip a leakpath guard wrapper so we inspect the real server underneath. */
export function unwrapCommand(server: ServerConfig): { command: string; args: string[] } {
  const all = [server.command ?? "", ...server.args];
  if (server.guarded) {
    const dd = all.indexOf("--");
    if (dd !== -1 && dd + 1 < all.length) return { command: all[dd + 1]!, args: all.slice(dd + 2) };
  }
  return { command: server.command ?? "", args: server.args };
}

function listToolsStdio(server: ServerConfig, timeoutMs: number): Promise<ListToolsResult> {
  const { command, args } = unwrapCommand(server);
  if (!command) return Promise.reject(new Error("no command configured"));

  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: { ...process.env, ...server.env },
      stdio: ["pipe", "pipe", "pipe"],
      shell: process.platform === "win32",
      windowsHide: true,
    });

    let buf = "";
    let stderr = "";
    let nextId = 1;
    const pending = new Map<number, (r: JsonRpcResponse) => void>();
    let settled = false;

    const finish = (err: Error | null, value?: ListToolsResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.stdin.end();
      } catch {
        /* ignore */
      }
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 1000).unref();
      if (err) reject(err);
      else resolve(value!);
    };

    const timer = setTimeout(() => {
      const hint = stderr.trim().split("\n").slice(-2).join(" ").slice(0, 200);
      finish(new Error(`timed out after ${timeoutMs / 1000}s${hint ? ` (stderr: ${hint})` : ""}`));
    }, timeoutMs);

    child.on("error", (e) => finish(new Error(`could not start "${command}": ${e.message}`)));
    child.on("exit", (code) => {
      if (!settled) {
        const hint = stderr.trim().split("\n").slice(-2).join(" ").slice(0, 200);
        finish(new Error(`server exited with code ${code}${hint ? `: ${hint}` : ""}`));
      }
    });
    child.stderr.on("data", (d: Buffer) => {
      stderr += d.toString();
      if (stderr.length > 8192) stderr = stderr.slice(-8192);
    });
    child.stdout.on("data", (d: Buffer) => {
      buf += d.toString();
      let nl: number;
      while ((nl = buf.indexOf("\n")) !== -1) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let msg: JsonRpcResponse;
        try {
          msg = JSON.parse(line);
        } catch {
          continue; // servers sometimes log to stdout; ignore non-JSON
        }
        if (typeof msg.id === "number" && pending.has(msg.id) && msg.method === undefined) {
          const cb = pending.get(msg.id)!;
          pending.delete(msg.id);
          cb(msg);
        } else if (msg.method && msg.id !== undefined) {
          // Server-initiated request (e.g. roots/list, ping). Answer politely.
          const reply = msg.method === "ping" || msg.method === "roots/list"
            ? { jsonrpc: "2.0", id: msg.id, result: msg.method === "roots/list" ? { roots: [] } : {} }
            : { jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "not supported by leakpath scanner" } };
          child.stdin.write(JSON.stringify(reply) + "\n");
        }
      }
    });

    const request = (method: string, params: unknown): Promise<any> =>
      new Promise((res, rej) => {
        const id = nextId++;
        pending.set(id, (r) => (r.error ? rej(new Error(`${method}: ${r.error.message}`)) : res(r.result)));
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
      });

    (async () => {
      const init = await request("initialize", {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "leakpath", version: VERSION },
      });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
      const tools = await pageTools((cursor) => request("tools/list", cursor ? { cursor } : {}));
      finish(null, { tools, serverName: init?.serverInfo?.name, serverVersion: init?.serverInfo?.version });
    })().catch((e) => finish(e as Error));
  });
}

async function pageTools(call: (cursor?: string) => Promise<any>): Promise<ToolInfo[]> {
  const tools: ToolInfo[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 50; page++) {
    const res = await call(cursor);
    for (const t of res?.tools ?? []) {
      if (t && typeof t.name === "string") {
        tools.push({
          name: t.name,
          description: typeof t.description === "string" ? t.description : "",
          inputSchema: t.inputSchema,
          annotations: typeof t.annotations === "object" ? t.annotations : undefined,
        });
      }
    }
    cursor = typeof res?.nextCursor === "string" && res.nextCursor ? res.nextCursor : undefined;
    if (!cursor) break;
  }
  return tools;
}

async function listToolsHttp(server: ServerConfig, timeoutMs: number): Promise<ListToolsResult> {
  if (!server.url) throw new Error("no url configured");
  const url = server.url;
  let sessionId: string | undefined;
  let nextId = 1;
  const deadline = AbortSignal.timeout(timeoutMs);

  const post = async (body: unknown): Promise<JsonRpcResponse | undefined> => {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": PROTOCOL_VERSION,
      ...server.headers,
    };
    if (sessionId) headers["mcp-session-id"] = sessionId;
    const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal: deadline });
    const sid = res.headers.get("mcp-session-id");
    if (sid) sessionId = sid;
    if (res.status === 401 || res.status === 403) throw new Error(`HTTP ${res.status}: server requires authentication (OAuth); using catalog data`);
    if (res.status === 202 || res.status === 204) return undefined;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const ct = res.headers.get("content-type") ?? "";
    const text = await res.text();
    if (ct.includes("text/event-stream")) {
      for (const block of text.split(/\r?\n\r?\n/)) {
        const data = block
          .split(/\r?\n/)
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5).trimStart())
          .join("\n");
        if (!data) continue;
        try {
          const msg = JSON.parse(data) as JsonRpcResponse;
          if (msg.id !== undefined && msg.method === undefined) return msg;
        } catch {
          /* skip */
        }
      }
      throw new Error("no JSON-RPC response in event stream");
    }
    return JSON.parse(text) as JsonRpcResponse;
  };

  const request = async (method: string, params: unknown) => {
    const r = await post({ jsonrpc: "2.0", id: nextId++, method, params });
    if (!r) throw new Error(`${method}: empty response`);
    if (r.error) throw new Error(`${method}: ${r.error.message}`);
    return r.result;
  };

  const init = await request("initialize", {
    protocolVersion: PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: "leakpath", version: VERSION },
  });
  await post({ jsonrpc: "2.0", method: "notifications/initialized" });
  const tools = await pageTools((cursor) => request("tools/list", cursor ? { cursor } : {}));
  return { tools, serverName: init?.serverInfo?.name, serverVersion: init?.serverInfo?.version };
}
