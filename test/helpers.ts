import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const CLI = join(ROOT, "dist", "src", "cli.js");

export function tmp(prefix = "leakpath-test-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** Point all leakpath state at a fresh temp dir. */
export function isolate(): string {
  const dir = tmp("leakpath-home-");
  process.env.LEAKPATH_HOME = dir;
  delete process.env.LEAKPATH_AUDIT;
  return dir;
}

export function writeJson(path: string, value: unknown): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value, null, 2));
  return path;
}
