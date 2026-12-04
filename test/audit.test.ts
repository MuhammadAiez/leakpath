import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { appendAudit, auditPath, canonical, readAudit, verifyAudit } from "../src/audit.js";
import { isolate } from "./helpers.js";

beforeEach(() => {
  isolate();
});

const add = (n: number) => {
  for (let i = 0; i < n; i++) appendAudit({ server: "s", session: "x", event: "call", tool: `t${i}` });
};

test("canonical JSON sorts keys and drops undefined", () => {
  assert.equal(canonical({ b: 1, a: [2, { d: undefined, c: 3 }] }), '{"a":[2,{"c":3}],"b":1}');
});

test("entries chain and verify", () => {
  add(5);
  const entries = readAudit();
  assert.equal(entries.length, 5);
  assert.equal(entries[0]!.prev, "0".repeat(64));
  for (let i = 1; i < entries.length; i++) assert.equal(entries[i]!.prev, entries[i - 1]!.hash);
  assert.deepEqual(entries.map((e) => e.seq), [0, 1, 2, 3, 4]);
  assert.deepEqual(verifyAudit(), { ok: true, entries: 5 });
});

test("editing an entry is detected", () => {
  add(3);
  const p = auditPath();
  const lines = readFileSync(p, "utf8").trim().split("\n");
  lines[1] = lines[1]!.replace('"t1"', '"tX"');
  writeFileSync(p, lines.join("\n") + "\n");
  const r = verifyAudit();
  assert.equal(r.ok, false);
  assert.equal(r.brokenAt, 2);
  assert.match(r.reason!, /modified/);
});

test("deleting an entry is detected", () => {
  add(4);
  const p = auditPath();
  const lines = readFileSync(p, "utf8").trim().split("\n");
  lines.splice(1, 1);
  writeFileSync(p, lines.join("\n") + "\n");
  const r = verifyAudit();
  assert.equal(r.ok, false);
  assert.equal(r.brokenAt, 2);
  assert.match(r.reason!, /removed or reordered/);
});

test("an empty or missing log verifies", () => {
  assert.deepEqual(verifyAudit(), { ok: true, entries: 0 });
});
