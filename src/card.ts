import { matchCatalog } from "./catalog.js";
import type { ScanResult, ServerConfig } from "./types.js";
import { VERSION } from "./version.js";

/**
 * Shareable scan card. Holds only counts and the public type of each server
 * on an example leak path (e.g. "github", or "custom" for anything leakpath
 * does not recognise): no server names, paths, URLs, arguments or secrets.
 */
export interface CardData {
  v: string;
  /** Grade A (best) to F. */
  g: Grade;
  /** MCP servers scanned, clients with servers, leak paths. */
  s: number;
  c: number;
  p: number;
  /** critical, high, medium findings. */
  f: [number, number, number];
  /** Poisoned tool descriptions found. */
  t: number;
  /** Example path as public server types: [untrusted, private, exfil]. */
  x?: [string, string, string];
  /** All exfil servers guarded. */
  q: boolean;
}

export type Grade = "A" | "B" | "C" | "D" | "F";

export const GRADE_TEXT: Record<Grade, string> = {
  A: "No leak paths found",
  B: "Minor issues",
  C: "Risky tools installed",
  D: "Leak paths open",
  F: "Wide open",
};

export const PAGE_URL = "https://muhammadaiez.github.io/leakpath/";
export const REPO_URL = "https://github.com/MuhammadAiez/leakpath";

/** shields.io colours, green to red. */
const BADGE_COLOR: Record<Grade, string> = { A: "2ea44f", B: "97ca00", C: "dfb317", D: "fe7d37", F: "e05d44" };

/** Static shields.io badge: no request carries anything but the grade letter. */
export function badgeUrl(g: Grade): string {
  return `https://img.shields.io/badge/leakpath-grade%20${g}-${BADGE_COLOR[g]}`;
}

export function badgeMarkdown(g: Grade): string {
  return `[![leakpath grade ${g}](${badgeUrl(g)})](${REPO_URL})`;
}

export function grade(r: ScanResult): Grade {
  const n = (sev: string) => r.findings.filter((f) => f.severity === sev).length;
  if (n("critical")) return r.paths.length >= 10 ? "F" : "D";
  if (n("high")) return "C";
  if (n("medium") || r.findings.some((f) => f.rule === "LP001")) return "B";
  return "A";
}

export function publicType(config: ServerConfig | undefined): string {
  if (!config) return "custom";
  return matchCatalog(config)?.id ?? "custom";
}

export function cardData(r: ScanResult): CardData {
  const byName = new Map(r.servers.map((s) => [`${s.config.client}\u0000${s.config.name}`, s.config]));
  const ex = r.paths[0];
  const type = (server: string) => publicType(ex ? byName.get(`${ex.client}\u0000${server}`) : undefined);
  const lp001 = r.findings.filter((f) => f.rule === "LP001");
  return {
    v: VERSION,
    g: grade(r),
    s: r.servers.filter((s) => !s.config.disabled).length,
    c: new Set(r.servers.map((s) => s.config.client)).size,
    p: r.paths.length,
    f: [
      r.findings.filter((f) => f.severity === "critical").length,
      r.findings.filter((f) => f.severity === "high").length,
      r.findings.filter((f) => f.severity === "medium").length,
    ],
    t: r.findings.filter((f) => f.rule === "LP008").length,
    x: ex ? [type(ex.untrusted.server), type(ex.private.server), type(ex.exfil.server)] : undefined,
    q: lp001.length > 0 && lp001.every((f) => f.severity === "low"),
  };
}

const b64url = (s: string) => {
  const b = typeof btoa === "function" ? btoa(s) : Buffer.from(s, "binary").toString("base64");
  return b.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const fromB64url = (s: string) => {
  const b = s.replace(/-/g, "+").replace(/_/g, "/");
  return typeof atob === "function" ? atob(b) : Buffer.from(b, "base64").toString("binary");
};

export function encodeCard(d: CardData): string {
  return b64url(JSON.stringify(d));
}

const TYPE_RE = /^[a-z0-9-]{1,32}$/;

/** Parse and validate card data from a URL; returns undefined for anything malformed. */
export function decodeCard(s: string): CardData | undefined {
  try {
    const d = JSON.parse(fromB64url(s)) as Partial<CardData>;
    const int = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v < 100000;
    if (!d || !["A", "B", "C", "D", "F"].includes(d.g as string)) return undefined;
    if (![d.s, d.c, d.p, d.t].every(int)) return undefined;
    if (!Array.isArray(d.f) || d.f.length !== 3 || !d.f.every(int)) return undefined;
    if (d.x !== undefined && (!Array.isArray(d.x) || d.x.length !== 3 || !d.x.every((x) => typeof x === "string" && TYPE_RE.test(x)))) return undefined;
    return {
      v: typeof d.v === "string" && /^[\d.]{1,12}$/.test(d.v) ? d.v : "",
      g: d.g as Grade,
      s: d.s!,
      c: d.c!,
      p: d.p!,
      f: d.f as [number, number, number],
      t: d.t!,
      x: d.x as CardData["x"],
      q: d.q === true,
    };
  } catch {
    return undefined;
  }
}

export function cardUrl(d: CardData): string {
  return `${PAGE_URL}#card=${encodeCard(d)}`;
}
