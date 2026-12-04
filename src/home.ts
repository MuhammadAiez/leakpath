import { mkdirSync, rmdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** ~/.leakpath, overridable with LEAKPATH_HOME (used by tests and CI). */
export function leakpathHome(): string {
  const dir = process.env.LEAKPATH_HOME || join(homedir(), ".leakpath");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

export function sub(...parts: string[]): string {
  const dir = join(leakpathHome(), ...parts.slice(0, -1));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return join(leakpathHome(), ...parts);
}

const sleepBuf = new Int32Array(new SharedArrayBuffer(4));
function sleepSync(ms: number): void {
  Atomics.wait(sleepBuf, 0, 0, ms);
}

/**
 * Cross-process mutex using mkdir (atomic on every OS). Several guard
 * processes, one per MCP server, append to the same files.
 */
export function withLock<T>(name: string, fn: () => T, timeoutMs = 3000): T {
  const lock = sub("locks", `${name}.lock`);
  const start = Date.now();
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      try {
        if (Date.now() - statSync(lock).mtimeMs > 10_000) {
          rmdirSync(lock); // stale lock from a crashed process
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() - start > timeoutMs) break; // give up waiting; proceed rather than hang the agent
      sleepSync(10);
    }
  }
  try {
    return fn();
  } finally {
    try {
      rmdirSync(lock);
    } catch {
      /* already gone */
    }
  }
}
