import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { discover, isGuarded, knownLocations, loadExplicit } from "../src/discover.js";
import { parseJsonc } from "../src/jsonc.js";
import { tmp, writeJson } from "./helpers.js";

test("parseJsonc handles comments, trailing commas and strings with slashes", () => {
  const v = parseJsonc(`{
    // comment
    "url": "https://example.com/a//b", /* block */
    "list": [1, 2, 3,],
  }`) as { url: string; list: number[] };
  assert.equal(v.url, "https://example.com/a//b");
  assert.deepEqual(v.list, [1, 2, 3]);
});

test("knownLocations covers every client on each OS", () => {
  for (const os of ["darwin", "linux", "win32"] as const) {
    const clients = new Set(knownLocations({ home: "/h", cwd: "/p", os, env: { APPDATA: "C:/AppData" } }).map((l) => l.client));
    for (const c of ["claude-desktop", "claude-code", "cursor", "vscode", "windsurf", "gemini-cli"]) assert.ok(clients.has(c as never), `${os}: ${c}`);
  }
  const mac = knownLocations({ home: "/Users/a", cwd: "/p", os: "darwin" });
  assert.ok(mac.some((l) => l.path === "/Users/a/Library/Application Support/Claude/claude_desktop_config.json"));
});

test("discover reads every client format", () => {
  const home = tmp();
  const cwd = join(home, "project");
  writeJson(join(home, ".config", "Claude", "claude_desktop_config.json"), {
    mcpServers: { fs: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"] } },
  });
  writeJson(join(home, ".claude.json"), {
    mcpServers: { userwide: { type: "http", url: "https://mcp.example.com/mcp" } },
    projects: { [cwd]: { mcpServers: { localone: { command: "node", args: ["x.js"] } } }, "/other": { mcpServers: { nope: { command: "x" } } } },
  });
  writeJson(join(cwd, ".mcp.json"), { mcpServers: { proj: { command: "uvx", args: ["mcp-server-fetch"] } } });
  writeJson(join(home, ".cursor", "mcp.json"), { mcpServers: { remote: { url: "https://x.example.com/sse" } } });
  writeJson(join(cwd, ".vscode", "mcp.json"), `{ // vscode allows comments
    "servers": { "gh": { "type": "stdio", "command": "docker", "args": ["run", "-i", "ghcr.io/github/github-mcp-server"] } },
    "inputs": [],
  }`);
  writeJson(join(home, ".config", "Code", "User", "settings.json"), `{ "editor.fontSize": 14, "mcp": { "servers": { "fromSettings": { "command": "node" } } } }`);
  writeJson(join(home, ".codeium", "windsurf", "mcp_config.json"), { mcpServers: { wind: { serverUrl: "https://w.example.com/mcp" } } });
  writeJson(join(home, ".gemini", "settings.json"), { theme: "x", mcpServers: { gem: { command: "node", args: ["g.js"], disabled: true } } });

  const found = discover({ home, cwd, os: "linux", env: {} });
  const byName = Object.fromEntries(found.flatMap((f) => f.servers).map((s) => [s.name, s]));
  assert.equal(byName.fs!.client, "claude-desktop");
  assert.equal(byName.userwide!.transport, "http");
  assert.equal(byName.localone!.client, "claude-code");
  assert.equal(byName.nope, undefined, "other projects' local servers are not included");
  assert.equal(byName.proj!.command, "uvx");
  assert.equal(byName.remote!.transport, "sse");
  assert.equal(byName.gh!.client, "vscode");
  assert.equal(byName.fromSettings!.client, "vscode");
  assert.equal(byName.wind!.url, "https://w.example.com/mcp");
  assert.equal(byName.gem!.disabled, true);
});

test("discover skips settings files without MCP servers and reports broken JSON", () => {
  const home = tmp();
  writeJson(join(home, ".config", "Code", "User", "settings.json"), `{ "editor.fontSize": 14 }`);
  writeJson(join(home, ".cursor", "mcp.json"), `{ "mcpServers": { broken `);
  const found = discover({ home, cwd: join(home, "p"), os: "linux", env: {} });
  assert.equal(found.length, 1);
  assert.match(found[0]!.error!, /could not parse/);
});

test("isGuarded recognises direct, npx and local wrappers", () => {
  assert.ok(isGuarded({ command: "npx", args: ["-y", "leakpath@0.1.0", "guard", "--name", "x", "--", "node", "a.js"] }));
  assert.ok(isGuarded({ command: "leakpath", args: ["guard", "--", "node"] }));
  assert.ok(isGuarded({ command: "node", args: ["/opt/leakpath/dist/src/cli.js", "guard", "--", "x"] }));
  assert.ok(isGuarded({ command: "cmd", args: ["/c", "npx", "-y", "leakpath", "guard", "--", "x"] }));
  assert.ok(!isGuarded({ command: "npx", args: ["-y", "leakpath"] }));
  assert.ok(!isGuarded({ command: "node", args: ["server.js", "guard"] }));
});

test("loadExplicit auto-detects shape and errors on missing file", () => {
  const dir = tmp();
  const p = writeJson(join(dir, "anything.json"), { servers: { a: { command: "x" } } });
  assert.equal(loadExplicit(p).servers.length, 1);
  assert.equal(loadExplicit(join(dir, "missing.json")).error, "file not found");
});
