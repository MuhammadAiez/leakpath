import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { ROOT } from "./helpers.js";

/**
 * The playground runs docs/assets/leakpath.js in a browser, where every node:*
 * module is a stub that throws when used. Load it in a bare context, with no
 * Node APIs, and run a scan: any Node call on the scan path fails here.
 */
test("the browser bundle loads and scans without Node APIs", () => {
  const ctx = createContext({ console, TextEncoder, TextDecoder, btoa, atob });
  runInContext(readFileSync(join(ROOT, "docs", "assets", "leakpath.js"), "utf8"), ctx);
  const lp = (ctx as { leakpath: any }).leakpath;
  const config = JSON.stringify({
    mcpServers: {
      web: { command: "uvx", args: ["mcp-server-fetch"] },
      files: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "/srv"] },
      chat: { command: "npx", args: ["-y", "@modelcontextprotocol/server-slack"] },
    },
  });
  const r = lp.analyzeText(config, "claude-desktop");
  assert.equal(r.servers.length, 3);
  assert.equal(r.paths.length, 8);
  const encoded = lp.encodeCard(lp.cardData(r));
  assert.match(encoded, /^[A-Za-z0-9_-]+$/);
  assert.equal(lp.decodeCard(encoded).g, "D");
});
