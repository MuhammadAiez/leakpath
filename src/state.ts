import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { sub, withLock } from "./home.js";

/**
 * Session state shared by every guard process of one client (one guard runs
 * per MCP server). Taint is what makes cross-server blocking possible: the
 * fetch guard marks the session "untrusted", the filesystem guard marks it
 * "private", and the slack guard sees both and stops the outbound call.
 */

export interface TaintMark {
  at: number;
  server: string;
  tool: string;
}

export interface SessionState {
  untrusted?: TaintMark;
  private?: TaintMark;
  /** One-time approvals: callId -> expiry epoch ms. */
  approvals: Record<string, number>;
  /** Blocked calls awaiting a human decision: callId -> description. */
  pending: Record<string, { at: number; server: string; tool: string; reason: string }>;
}

function safe(name: string): string {
  return name.replace(/[^\w.-]+/g, "_").slice(0, 80) || "default";
}

function statePath(session: string): string {
  return sub("sessions", `${safe(session)}.json`);
}

function read(session: string): SessionState {
  const p = statePath(session);
  if (!existsSync(p)) return { approvals: {}, pending: {} };
  try {
    const s = JSON.parse(readFileSync(p, "utf8")) as SessionState;
    return { approvals: s.approvals ?? {}, pending: s.pending ?? {}, untrusted: s.untrusted, private: s.private };
  } catch {
    return { approvals: {}, pending: {} };
  }
}

function write(session: string, s: SessionState): void {
  const p = statePath(session);
  const tmp = `${p}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(s, null, 2), { mode: 0o600 });
  renameSync(tmp, p);
}

export function updateState<T>(session: string, fn: (s: SessionState) => T): T {
  return withLock(`session-${safe(session)}`, () => {
    const s = read(session);
    const now = Date.now();
    for (const [k, exp] of Object.entries(s.approvals)) if (exp < now) delete s.approvals[k];
    for (const [k, v] of Object.entries(s.pending)) if (now - v.at > 24 * 3600_000) delete s.pending[k];
    const out = fn(s);
    write(session, s);
    return out;
  });
}

export function getState(session: string): SessionState {
  return read(session);
}

/** Taint that is still within its time-to-live. */
export function activeTaint(s: SessionState, ttlMinutes: number, now = Date.now()) {
  const ttl = ttlMinutes * 60_000;
  return {
    untrusted: s.untrusted && now - s.untrusted.at < ttl ? s.untrusted : undefined,
    private: s.private && now - s.private.at < ttl ? s.private : undefined,
  };
}

export function resetSession(session: string): void {
  updateState(session, (s) => {
    delete s.untrusted;
    delete s.private;
    s.pending = {};
  });
}

export function listSessions(): string[] {
  const dir = dirname(statePath("x"));
  try {
    return readdirSync(dir)
      .filter((f) => f.endsWith(".json"))
      .map((f) => f.replace(/\.json$/, ""));
  } catch {
    return [];
  }
}

// ---- tool pinning (rug-pull detection) --------------------------------------

export function pinPath(server: string): string {
  return sub("pins", `${safe(server)}.json`);
}

/** Returns names of tools whose definition differs from the first one seen. Records new tools. */
export function checkPins(server: string, defs: Record<string, string>): string[] {
  return withLock(`pins-${safe(server)}`, () => {
    const p = pinPath(server);
    let pins: Record<string, string> = {};
    if (existsSync(p)) {
      try {
        pins = JSON.parse(readFileSync(p, "utf8"));
      } catch {
        pins = {};
      }
    }
    const changed: string[] = [];
    let dirty = false;
    for (const [name, hash] of Object.entries(defs)) {
      if (!(name in pins)) {
        pins[name] = hash;
        dirty = true;
      } else if (pins[name] !== hash) changed.push(name);
    }
    if (dirty) writeFileSync(p, JSON.stringify(pins, null, 2), { mode: 0o600 });
    return changed;
  });
}

export function acceptPins(server: string, defs: Record<string, string>): void {
  withLock(`pins-${safe(server)}`, () => writeFileSync(pinPath(server), JSON.stringify(defs, null, 2), { mode: 0o600 }));
}
