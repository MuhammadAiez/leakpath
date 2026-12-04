import assert from "node:assert/strict";
import { test } from "node:test";
import { needsShell, quoteWin, winCommandLine } from "../src/spawn.js";

test("real executables start without a shell; npx-style shims need one on Windows", () => {
  assert.equal(needsShell("C:\\Program Files\\nodejs\\node.exe", "win32"), false);
  assert.equal(needsShell("C:\\TOOLS\\APP.EXE", "win32"), false);
  assert.equal(needsShell("npx", "win32"), true);
  assert.equal(needsShell("uvx", "win32"), true);
  assert.equal(needsShell("C:\\nvm\\npx.cmd", "win32"), true);
  assert.equal(needsShell("npx", "linux"), false);
  assert.equal(needsShell("/usr/bin/node", "darwin"), false);
});

test("cmd.exe command lines quote paths with spaces", () => {
  assert.equal(quoteWin("plain"), "plain");
  assert.equal(quoteWin(""), '""');
  assert.equal(quoteWin("C:\\Program Files\\nodejs\\node.exe"), '"C:\\Program Files\\nodejs\\node.exe"');
  assert.equal(quoteWin("C:\\My Dir\\"), '"C:\\My Dir\\\\"');
  assert.equal(quoteWin('say "hi"'), '"say \\"hi\\""');
  assert.equal(quoteWin("a&b"), '"a&b"');
  assert.equal(
    winCommandLine("npx", ["-y", "@modelcontextprotocol/server-filesystem", "C:\\Users\\Muhammad Aiez\\notes"]),
    'npx -y @modelcontextprotocol/server-filesystem "C:\\Users\\Muhammad Aiez\\notes"',
  );
});
