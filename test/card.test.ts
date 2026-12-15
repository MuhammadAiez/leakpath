import assert from "node:assert/strict";
import { test } from "node:test";
import { buildResult, staticReport } from "../src/analyze.js";
import { cardData, decodeCard, encodeCard, grade, publicType } from "../src/card.js";
import { extractServers } from "../src/discover.js";
import { analyzeText } from "../src/web.js";

const result = (servers: Record<string, unknown>) => {
  const location = { client: "custom" as const, path: "x.json", shape: "auto" as const };
  const s = extractServers({ mcpServers: servers }, location, "/");
  return buildResult([{ location, servers: s }], s.map(staticReport));
};

test("grades follow the worst finding", () => {
  assert.equal(grade(result({})), "A");
  assert.equal(grade(result({ mem: { command: "npx", args: ["-y", "@modelcontextprotocol/server-memory@1.0.0"] } })), "A");
  assert.equal(grade(result({ mem: { command: "npx", args: ["-y", "@modelcontextprotocol/server-memory"] } })), "B", "unpinned package is medium");
  const trifecta = result({
    fetch: { command: "uvx", args: ["mcp-server-fetch==1.0"] },
    files: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem@1.0.0", "/work"] },
  });
  assert.equal(grade(trifecta), "D");
});

test("card data is anonymous and round-trips through the URL", () => {
  const r = result({
    "my-secret-bot": { command: "node", args: ["/home/alice/bot.js"] },
    fetch: { command: "uvx", args: ["mcp-server-fetch"] },
    files: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "/home/alice"] },
  });
  const d = cardData(r);
  const raw = JSON.stringify(d);
  assert.ok(!/alice|secret|bot/.test(raw), raw);
  assert.deepEqual(d.x?.slice(0, 2), ["fetch", "filesystem"]);
  assert.deepEqual(decodeCard(encodeCard(d)), d);
  assert.equal(publicType(undefined), "custom");
});

test("decodeCard rejects anything malformed", () => {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const ok = { v: "0.2.0", g: "C", s: 1, c: 1, p: 0, f: [0, 1, 0], t: 0, q: false };
  assert.ok(decodeCard(enc(ok)));
  assert.equal(decodeCard("%%%"), undefined);
  assert.equal(decodeCard(enc({ ...ok, g: "Z" })), undefined);
  assert.equal(decodeCard(enc({ ...ok, s: -1 })), undefined);
  assert.equal(decodeCard(enc({ ...ok, x: ["<script>", "a", "b"] })), undefined);
  assert.equal(decodeCard(enc({ ...ok, f: [0, 0] })), undefined);
});

test("the playground engine reads pasted configs, including ~/.claude.json projects", () => {
  const r = analyzeText(
    JSON.stringify({
      mcpServers: { fetch: { command: "uvx", args: ["mcp-server-fetch"] } },
      projects: { "/p": { mcpServers: { files: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "/p"] } } } },
    }),
    "claude-code",
  );
  assert.deepEqual(r.servers.map((s) => s.config.name).sort(), ["fetch", "files"]);
  assert.ok(r.paths.length > 0);
  assert.throws(() => analyzeText("{ nope"), /not valid JSON/);
  assert.throws(() => analyzeText("[]"), /No MCP servers/);
});
