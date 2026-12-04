import { createHash } from "node:crypto";
import { appendFileSync, closeSync, existsSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { sub, withLock } from "./home.js";

/**
 * Tamper-evident audit log. Each JSONL entry carries the SHA-256 of the
 * previous entry, so editing or deleting a line breaks the chain and
 * `leakpath audit verify` reports where.
 */

export interface AuditEvent {
  server: string;
  session: string;
  event: "call" | "blocked" | "would-block" | "taint" | "tool-hidden" | "tool-changed" | "start" | "allow";
  tool?: string;
  caps?: string[];
  reason?: string;
  /** SHA-256 of the call arguments; arguments themselves are not logged by default. */
  argsDigest?: string;
  argKeys?: string[];
  args?: unknown;
  callId?: string;
}

export interface AuditEntry extends AuditEvent {
  seq: number;
  ts: string;
  prev: string;
  hash: string;
}

const GENESIS = "0".repeat(64);

export function auditPath(): string {
  return process.env.LEAKPATH_AUDIT || sub("audit.jsonl");
}

/** Canonical JSON: sorted keys, so hashes are stable across runtimes. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

export function hashEntry(e: Omit<AuditEntry, "hash">): string {
  return createHash("sha256").update(canonical(e)).digest("hex");
}

export function digest(v: unknown): string {
  return createHash("sha256").update(canonical(v)).digest("hex");
}

function lastLine(path: string): string | undefined {
  if (!existsSync(path)) return undefined;
  const size = statSync(path).size;
  if (size === 0) return undefined;
  const len = Math.min(size, 65536);
  const buf = Buffer.alloc(len);
  const fd = openSync(path, "r");
  try {
    readSync(fd, buf, 0, len, size - len);
  } finally {
    closeSync(fd);
  }
  const lines = buf.toString("utf8").split("\n").filter((l) => l.trim());
  return lines[lines.length - 1];
}

export function appendAudit(ev: AuditEvent): AuditEntry {
  const path = auditPath();
  return withLock("audit", () => {
    let prev = GENESIS;
    let seq = 0;
    const last = lastLine(path);
    if (last) {
      try {
        const p = JSON.parse(last) as AuditEntry;
        prev = p.hash;
        seq = p.seq + 1;
      } catch {
        prev = createHash("sha256").update(last).digest("hex");
      }
    }
    const base = { ...ev, seq, ts: new Date().toISOString(), prev };
    const entry: AuditEntry = { ...base, hash: hashEntry(base) };
    appendFileSync(path, JSON.stringify(entry) + "\n", { mode: 0o600 });
    return entry;
  });
}

export interface VerifyResult {
  ok: boolean;
  entries: number;
  /** 1-based line number of the first broken entry. */
  brokenAt?: number;
  reason?: string;
}

export function verifyAudit(path = auditPath()): VerifyResult {
  if (!existsSync(path)) return { ok: true, entries: 0 };
  const lines = readFileSync(path, "utf8").split("\n").filter((l) => l.trim());
  let prev = GENESIS;
  for (let i = 0; i < lines.length; i++) {
    let e: AuditEntry;
    try {
      e = JSON.parse(lines[i]!);
    } catch {
      return { ok: false, entries: lines.length, brokenAt: i + 1, reason: "line is not valid JSON" };
    }
    if (e.prev !== prev) return { ok: false, entries: lines.length, brokenAt: i + 1, reason: "chain link does not match previous entry (line removed or reordered)" };
    const { hash, ...rest } = e;
    if (hashEntry(rest) !== hash) return { ok: false, entries: lines.length, brokenAt: i + 1, reason: "entry content was modified" };
    prev = hash;
  }
  return { ok: true, entries: lines.length };
}

export function readAudit(path = auditPath(), limit = 50): AuditEntry[] {
  if (!existsSync(path)) return [];
  const lines = readFileSync(path, "utf8").split("\n").filter((l) => l.trim());
  return lines.slice(-limit).flatMap((l) => {
    try {
      return [JSON.parse(l) as AuditEntry];
    } catch {
      return [];
    }
  });
}
