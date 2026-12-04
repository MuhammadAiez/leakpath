import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { loadExplicit, readConfig } from "../src/discover.js";
import { applyPlan, defaultGuardCommand, planWrap } from "../src/wrap.js";
import { tmp, writeJson } from "./helpers.js";

const original = {
  mcpServers: {
    fs: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem@1.0.0", "/p"], env: { A: "1" } },
    remote: { url: "https://x.example.com/mcp" },
  },
  otherSetting: true,
};

test("wrap is a dry run until applied, then round-trips through unwrap", () => {
  const p = writeJson(join(tmp(), "claude_desktop_config.json"), original);
  const before = readFileSync(p, "utf8");

  const plan = planWrap([loadExplicit(p)], { mode: "wrap", platform: "linux" });
  assert.equal(plan.changes.length, 1);
  assert.equal(plan.changes[0]!.server, "fs");
  assert.ok(plan.skipped.some((s) => s.server === "remote" && /remote/.test(s.reason)));
  assert.equal(readFileSync(p, "utf8"), before, "planning does not touch the file");

  const backups = applyPlan(plan);
  assert.equal(backups.length, 1);
  assert.equal(readFileSync(backups[0]!, "utf8"), before, "backup holds the original");
  assert.ok(readdirSync(dirname(p)).some((f) => f.includes(".leakpath-backup-")));

  const wrapped = JSON.parse(readFileSync(p, "utf8"));
  assert.equal(wrapped.mcpServers.fs.command, "npx");
  assert.deepEqual(wrapped.mcpServers.fs.args.slice(0, 7), ["-y", defaultGuardCommand("linux")[2], "guard", "--name", "fs", "--session", "claude-desktop"]);
  assert.deepEqual(wrapped.mcpServers.fs.env, { A: "1" }, "env is preserved");
  assert.equal(wrapped.otherSetting, true, "unrelated settings are preserved");

  const again = planWrap([loadExplicit(p)], { mode: "wrap" });
  assert.equal(again.changes.length, 0, "wrap is idempotent");
  assert.ok(readConfig(loadExplicit(p).location).servers.find((s) => s.name === "fs")!.guarded);

  applyPlan(planWrap([loadExplicit(p)], { mode: "unwrap" }));
  assert.deepEqual(JSON.parse(readFileSync(p, "utf8")), original);
});

test("windows wrapping goes through cmd /c", () => {
  assert.deepEqual(defaultGuardCommand("win32").slice(0, 3), ["cmd", "/c", "npx"]);
});

test("--only limits which servers are wrapped and indentation is kept", () => {
  const p = join(tmp(), "mcp.json");
  writeFileSync(p, JSON.stringify({ mcpServers: { a: { command: "x" }, b: { command: "y" } } }, null, 4) + "\n");
  const plan = planWrap([loadExplicit(p)], { mode: "wrap", only: ["b"], guardCommand: ["leakpath"] });
  assert.deepEqual(plan.changes.map((c) => c.server), ["b"]);
  applyPlan(plan);
  const text = readFileSync(p, "utf8");
  assert.ok(text.startsWith('{\n    "mcpServers"'), "4-space indent kept");
  assert.equal(JSON.parse(text).mcpServers.a.command, "x");
});

test("vscode servers shape is supported", () => {
  const p = writeJson(join(tmp(), ".vscode", "mcp.json"), { servers: { gh: { type: "stdio", command: "docker", args: ["run", "img:1"] } }, inputs: [] });
  const plan = planWrap([loadExplicit(p)], { mode: "wrap", guardCommand: ["leakpath"] });
  assert.equal(plan.changes.length, 1);
  applyPlan(plan);
  const v = JSON.parse(readFileSync(p, "utf8"));
  assert.equal(v.servers.gh.command, "leakpath");
  assert.equal(v.servers.gh.type, "stdio");
});
