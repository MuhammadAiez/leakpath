/**
 * Browser entry for the playground (docs/). Everything here runs in the
 * visitor's browser: the pasted config is never sent anywhere.
 */
import { buildResult, staticReport } from "./analyze.js";
import { cardData, decodeCard, encodeCard, grade, GRADE_TEXT } from "./card.js";
import { extractServers, type ConfigLocation, type DiscoveredConfig } from "./discover.js";
import { parseJsonc } from "./jsonc.js";
import type { ClientId, ScanResult } from "./types.js";
import { VERSION } from "./version.js";

export { cardData, decodeCard, encodeCard, grade, GRADE_TEXT, VERSION };

const CLIENTS: ClientId[] = ["claude-desktop", "claude-code", "cursor", "vscode", "windsurf", "gemini-cli", "custom"];

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Analyze one pasted config file. Throws with a readable message on bad input. */
export function analyzeText(text: string, client: ClientId = "custom"): ScanResult {
  if (!CLIENTS.includes(client)) client = "custom";
  let raw: unknown;
  try {
    raw = parseJsonc(text);
  } catch (e) {
    throw new Error(`That is not valid JSON: ${(e as Error).message}`);
  }
  const location: ConfigLocation = { client, path: "pasted config", shape: "auto" };
  const configs: DiscoveredConfig[] = [];

  // ~/.claude.json keeps per-project servers under "projects".
  const maps: unknown[] = [raw];
  if (isObj(raw) && isObj(raw.projects)) {
    for (const p of Object.values(raw.projects)) if (isObj(p) && isObj(p.mcpServers)) maps.push({ mcpServers: p.mcpServers });
  }
  const servers = [];
  for (const m of maps) {
    try {
      servers.push(...extractServers(m, location, "/"));
    } catch (e) {
      if (m === raw && maps.length === 1) throw new Error(`No MCP servers found: ${(e as Error).message}`);
    }
  }
  const seen = new Set<string>();
  const unique = servers.filter((s) => (seen.has(s.name) ? false : (seen.add(s.name), true)));
  configs.push({ location, servers: unique });
  return buildResult(configs, unique.map(staticReport));
}
