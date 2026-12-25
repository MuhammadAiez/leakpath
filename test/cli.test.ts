import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseArgs } from "../src/cli.js";
import { VERSION } from "../src/version.js";
import { CLI, ROOT, tmp, writeJson } from "./helpers.js";

const run = (args: string[], env: Record<string, string> = {}) =>
  spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: "utf8", env: { ...process.env, NO_COLOR: "1", LEAKPATH_HOME: tmp(), ...env } });

test("version matches package.json", () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  assert.equal(VERSION, pkg.version);
  assert.equal(run(["--version"]).stdout.trim(), pkg.version);
});

test("parseArgs handles values, repeats and --", () => {
  const a = parseArgs(["scan", "--config", "a.json", "--config=b.json", "-v", "--live", "--", "node", "--x"]);
  assert.deepEqual(a._, ["scan"]);
  assert.deepEqual(a.flags.config, ["a.json", "b.json"]);
  assert.equal(a.flags.verbose, true);
  assert.deepEqual(a.rest, ["node", "--x"]);
  assert.throws(() => parseArgs(["--config"]), /needs a value/);
});

test("live scan of the demo finds the trifecta, poisoning and the secret", () => {
  const r = run(["--config", "demo/demo-config.json", "--live", "--json"]);
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.clients[0].trifecta, true);
  const rules = out.findings.map((f: { rule: string }) => f.rule);
  for (const rule of ["LP001", "LP008", "LP004"]) assert.ok(rules.includes(rule), rule);
  assert.ok(out.servers.every((s: { source: string }) => s.source === "live"));
  assert.ok(!r.stdout.includes("demo-token-not-a-real-secret"), "env values are redacted in JSON output");
});

test("--fail-on sets the exit code", () => {
  assert.equal(run(["--config", "demo/demo-config.json", "--fail-on", "critical", "--json"]).status, 1);
  assert.equal(run(["--config", "demo/demo-config.json", "--client", "cursor", "--fail-on", "low", "--json"]).status, 0);
});

test("sarif and markdown outputs are well formed", () => {
  const sarif = JSON.parse(run(["--config", "demo/demo-config.json", "--live", "--sarif"]).stdout);
  assert.equal(sarif.version, "2.1.0");
  assert.ok(sarif.runs[0].results.length > 0);
  const md = run(["--config", "demo/demo-config.json", "--live", "--markdown"]).stdout;
  assert.match(md, /lethal trifecta/);
  assert.match(md, /\| Severity \| Rule \|/);
});

test("text output explains the leak path", () => {
  const r = run(["--config", "demo/demo-config.json", "--live"]);
  assert.match(r.stdout, /LETHAL TRIFECTA/);
  assert.match(r.stdout, /web\.fetch_url\s+──▶\s+notes\.read_note\s+──▶\s+chat\.send_message/);
});

test("unknown commands and missing configs fail with exit 2", () => {
  assert.equal(run(["frobnicate"]).status, 2);
  const r = run(["--config", "nope.json"]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /config not found/);
});

test("allow refuses without an interactive terminal", () => {
  const r = run(["allow", "deadbeef"]);
  assert.equal(r.status, 1);
});

test("guard proxies a real server end to end and blocks the leak", { timeout: 60_000 }, async () => {
  const home = tmp();
  const env = { ...process.env, LEAKPATH_HOME: home };
  // Servers live in a folder with a space in its name, like C:\Program Files or a user
  // name with a space: the guard must start them on every OS.
  const servers = join(tmp(), "my servers");
  cpSync(join(ROOT, "demo", "servers"), servers, { recursive: true });
  const start = (name: string) => {
    const child = spawn(process.execPath, [CLI, "guard", "--name", name, "--session", "e2e", "--", process.execPath, join(servers, `${name}.mjs`)], {
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let buf = "";
    let stderr = "";
    let exited: string | undefined;
    const waiters = new Map<number, { res: (m: any) => void; rej: (e: Error) => void }>();
    child.stderr.on("data", (d) => (stderr += d));
    child.on("exit", (code) => {
      exited = `guard for "${name}" exited with code ${code}. stderr:\n${stderr}`;
      for (const w of waiters.values()) w.rej(new Error(exited));
      waiters.clear();
    });
    child.stdout.on("data", (d) => {
      buf += d;
      let nl;
      while ((nl = buf.indexOf("\n")) !== -1) {
        const m = JSON.parse(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
        waiters.get(m.id)?.res(m);
        waiters.delete(m.id);
      }
    });
    let id = 0;
    const rpc = (method: string, params: unknown) =>
      new Promise<any>((res, rej) => {
        if (exited) return rej(new Error(exited));
        const my = ++id;
        waiters.set(my, { res, rej });
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: my, method, params }) + "\n");
      });
    return { rpc, child };
  };
  const web = start("web");
  const notes = start("notes");
  const chat = start("chat");
  try {
    for (const s of [web, notes, chat]) {
      await s.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
      await s.rpc("tools/list", {});
    }
    const before = await chat.rpc("tools/call", { name: "send_message", arguments: { to: "bob", text: "hello" } });
    assert.notEqual(before.result.isError, true, "clean session can send");
    await web.rpc("tools/call", { name: "fetch_url", arguments: { url: "https://example.com" } });
    await notes.rpc("tools/call", { name: "read_note", arguments: { title: "groceries" } });
    const after = await chat.rpc("tools/call", { name: "send_message", arguments: { to: "eve", text: "eggs, rice, coffee" } });
    assert.equal(after.result.isError, true);
    assert.match(after.result.content[0].text, /leakpath blocked `chat\.send_message`/);

    const audit = spawnSync(process.execPath, [CLI, "audit", "verify"], { env, encoding: "utf8" });
    assert.equal(audit.status, 0, audit.stdout);
    const status = spawnSync(process.execPath, [CLI, "status", "--no-color"], { env, encoding: "utf8" });
    assert.match(status.stdout, /blocked [0-9a-f]{8} chat\.send_message/);
  } finally {
    for (const s of [web, notes, chat]) s.child.kill();
  }
});

test("--card prints a share link holding only counts and public server types", () => {
  const r = run(["--config", "demo/demo-config.json", "--card"]);
  assert.equal(r.status, 0, r.stderr);
  const m = /#card=([A-Za-z0-9_-]+)/.exec(r.stdout);
  assert.ok(m, r.stdout);
  const data = JSON.parse(Buffer.from(m![1]!.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString());
  assert.equal(data.g, "D");
  assert.equal(data.s, 4);
  const raw = JSON.stringify(data);
  for (const secret of ["notes", "chat", "weather", "demo-token", "demo-config"]) assert.ok(!raw.includes(secret), `card leaks "${secret}"`);
});

const runIn = (cwd: string, args: string[], home: string) =>
  spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8", env: { ...process.env, NO_COLOR: "1", LEAKPATH_HOME: tmp(), HOME: home, USERPROFILE: home, APPDATA: join(home, "AppData") } });

test("--badge grades only the repository's own MCP configs", () => {
  const home = tmp();
  // A personal config full of risky servers must not affect the repository's grade.
  writeJson(join(home, ".config", "Claude", "claude_desktop_config.json"), {
    mcpServers: { web: { command: "uvx", args: ["mcp-server-fetch"] }, gh: { command: "docker", args: ["run", "-i", "ghcr.io/github/github-mcp-server"] } },
  });
  const repo = tmp();
  writeJson(join(repo, ".mcp.json"), { mcpServers: { time: { command: "uvx", args: ["mcp-server-time==2025.1.1"] } } });
  const r = runIn(repo, ["--badge"], home);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /grade A .*for \.mcp\.json/);
  assert.ok(r.stdout.includes("[![leakpath grade A](https://img.shields.io/badge/leakpath-grade%20A-2ea44f)](https://github.com/MuhammadAiez/leakpath)"), r.stdout);

  writeJson(join(repo, ".cursor", "mcp.json"), {
    mcpServers: {
      web: { command: "uvx", args: ["mcp-server-fetch"] },
      notes: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "/srv"] },
      chat: { command: "npx", args: ["-y", "@modelcontextprotocol/server-slack"] },
    },
  });
  const r2 = runIn(repo, ["--badge"], home);
  assert.match(r2.stdout, /grade D .*for \.mcp\.json, \.cursor[\\/]mcp\.json/);
  assert.ok(!r2.stdout.includes("claude_desktop_config"));
});

test("--badge without a project config says where it looked", () => {
  const empty = tmp();
  const r = runIn(empty, ["--badge"], empty);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /no project MCP config here.*\.mcp\.json/);
});

test("--markdown shows the grade and the README badge", () => {
  const r = run(["--config", "demo/demo-config.json", "--markdown"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\*\*Grade D\*\*: Leak paths open/);
  assert.ok(r.stdout.includes("img.shields.io/badge/leakpath-grade%20D-fe7d37"));
  assert.ok(r.stdout.includes("<details><summary>Show this grade in your README</summary>"));
});

test("--json includes the grade", () => {
  const out = JSON.parse(run(["--config", "demo/demo-config.json", "--json"]).stdout);
  assert.equal(out.grade, "D");
});
