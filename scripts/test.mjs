// Portable test runner: node --test with an explicit file list (no shell globbing needed).
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";

const dir = "dist/test";
const files = readdirSync(dir).filter((f) => f.endsWith(".test.js")).map((f) => `${dir}/${f}`);
const r = spawnSync(process.execPath, ["--test", ...process.argv.slice(2), ...files], { stdio: "inherit" });
process.exit(r.status ?? 1);
