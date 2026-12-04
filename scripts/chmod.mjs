// Make the CLI entry point executable after tsc (tsc does not preserve modes).
import { chmodSync, existsSync } from "node:fs";

const entry = new URL("../dist/src/cli.js", import.meta.url);
if (existsSync(entry)) chmodSync(entry, 0o755);
