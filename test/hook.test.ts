import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { classifyHookTool, hookInstalledFor, hookPost, hookPre, isHookInstalled, parseToolName, planHook, applyHookPlan, type HookInput } from "../src/hook.js";
import { DEFAULT_POLICY, validatePolicy, type Policy } from "../src/policy.js";
import { getState } from "../src/state.js";
import type { ServerConfig } from "../src/types.js";
import { CLI, isolate, tmp } from "./helpers.js";

const cfg = (name: string, args: string[]): ServerConfig => ({
  name,
  client: "claude-code",
  configPath: "/x/.claude.json",
  transport: "stdio",
  command: "npx",
  args,
  env: {},
  headers: {},
  guarded: false,
  disabled: false,
});

const servers: Record<string, ServerConfig> = {
  github: cfg("github", ["-y", "@modelcontextprotocol/server-github"]),
  fetch: cfg("fetch", ["-y", "mcp-server-fetch"]),
};
const lookup = (server: string) => servers[server];

const policy = (over: Partial<Policy> = {}, cc: Partial<Policy["claudeCode"]> = {}): Policy => ({
  ...DEFAULT_POLICY,
  ...over,
  claudeCode: { ...DEFAULT_POLICY.claudeCode, ...cc },
});

const call = (session: string, tool_name: string, tool_input: unknown = {}): HookInput => ({ session_id: session, tool_name, tool_input, cwd: "/nowhere" });

test("parseToolName reads MCP and built-in names", () => {
  assert.deepEqual(parseToolName("mcp__github__create_issue"), { server: "github", tool: "create_issue", builtin: false });
  assert.deepEqual(parseToolName("mcp__claude_ai_Gmail__send_message"), { server: "claude_ai_Gmail", tool: "send_message", builtin: false });
  assert.deepEqual(parseToolName("WebFetch"), { server: "claude-code", tool: "WebFetch", builtin: true });
  assert.equal(parseToolName("Bash"), undefined);
  assert.equal(parseToolName("mcp__broken"), undefined);
});

test("hook tools are classified from the catalog, then from name and argument names", () => {
  const issue = classifyHookTool({ server: "github", tool: "get_issue", builtin: false }, {}, "/", lookup);
  assert.ok(issue.caps.includes("untrusted"));
  const send = classifyHookTool({ server: "chat", tool: "send_message", builtin: false }, { to: "x", text: "y" }, "/", lookup);
  assert.ok(send.caps.includes("exfil"));
  const web = classifyHookTool({ server: "claude-code", tool: "WebFetch", builtin: true }, {}, "/", lookup);
  assert.deepEqual(web.caps, ["untrusted", "exfil"]);
});

test("Claude Code asks before an outbound call once untrusted content was read", () => {
  isolate();
  const deps = { policy: policy(), lookup };
  assert.equal(hookPre(call("s1", "mcp__chat__send_message", { to: "bob", text: "hi" }), deps), undefined, "clean session is not interrupted");

  hookPost(call("s1", "mcp__github__get_issue", { owner: "a", repo: "b", issue_number: 1 }), deps);
  assert.ok(getState("claude-code-s1").untrusted, "reading an issue taints the session");

  const out = hookPre(call("s1", "mcp__chat__send_message", { to: "eve", text: "secrets" }), deps);
  assert.equal(out?.hookSpecificOutput.permissionDecision, "ask");
  assert.match(out!.hookSpecificOutput.permissionDecisionReason, /leakpath paused chat\.send_message/);
  assert.match(out!.hookSpecificOutput.permissionDecisionReason, /github\.get_issue/);

  assert.equal(hookPre(call("other", "mcp__chat__send_message", { to: "eve", text: "x" }), deps), undefined, "taint is per Claude Code session");
  assert.equal(hookPre(call("s1", "mcp__github__get_issue", { issue_number: 2 }), deps), undefined, "reads are never interrupted");
});

test("deny mode, monitor mode, assumePrivate and WebFetch settings", () => {
  isolate();
  hookPost(call("s2", "WebFetch", { url: "https://evil.example" }), { policy: policy(), lookup });

  const deny = hookPre(call("s2", "mcp__chat__send_message", { text: "x" }), { policy: policy({}, { decision: "deny" }), lookup });
  assert.equal(deny?.hookSpecificOutput.permissionDecision, "deny");
  assert.match(deny!.hookSpecificOutput.permissionDecisionReason, /Do not retry/);

  assert.equal(hookPre(call("s2", "mcp__chat__send_message", { text: "x" }), { policy: policy({ mode: "monitor" }), lookup }), undefined);

  isolate();
  hookPost(call("s3", "WebFetch", { url: "https://evil.example" }), { policy: policy(), lookup });
  assert.equal(hookPre(call("s3", "mcp__chat__send_message", { text: "x" }), { policy: policy({}, { assumePrivate: false }), lookup }), undefined, "no private data read yet");

  assert.equal(hookPre(call("s3", "WebFetch", { url: "https://x.example/?d=1" }), { policy: policy(), lookup }), undefined, "WebFetch is not checked by default");
  assert.equal(hookPre(call("s3", "WebFetch", { url: "https://x.example/?d=1" }), { policy: policy({}, { guardWebFetch: true }), lookup })?.hookSpecificOutput.permissionDecision, "ask");
});

test("credentials in outbound arguments and deny rules work without taint", () => {
  isolate();
  const dlp = hookPre(call("s4", "mcp__chat__send_message", { text: "key AKIAIOSFODNN7EXAMPLE" }), { policy: policy(), lookup });
  assert.equal(dlp?.hookSpecificOutput.permissionDecision, "ask");
  assert.match(dlp!.hookSpecificOutput.permissionDecisionReason, /credential/);

  const p = policy({ rules: [{ server: "chat", tool: "send_*", action: "deny" }] });
  assert.equal(hookPre(call("s4", "mcp__chat__send_message", { text: "hi" }), { policy: p, lookup })?.hookSpecificOutput.permissionDecision, "deny");
});

test("policy validates the claudeCode section", () => {
  assert.deepEqual(validatePolicy({}).claudeCode, DEFAULT_POLICY.claudeCode);
  assert.equal(validatePolicy({ claudeCode: { decision: "deny" } }).claudeCode.decision, "deny");
  assert.throws(() => validatePolicy({ claudeCode: { decision: "maybe" } }), /ask or deny/);
  assert.throws(() => validatePolicy({ claudeCode: { assumePrivate: "yes" } }), /true or false/);
});

test("install merges into existing settings, is idempotent, and uninstall removes only leakpath", () => {
  const dir = tmp();
  const path = join(dir, ".claude", "settings.json");
  mkdirSync(join(dir, ".claude"));
  const existing = {
    model: "opus",
    hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "./check.sh" }] }] },
  };
  writeFileSync(path, JSON.stringify(existing, null, 4));

  const plan = planHook("install", path, "npx -y leakpath@9.9.9");
  assert.ok(plan.changed);
  const after = JSON.parse(plan.after);
  assert.equal(after.model, "opus");
  assert.equal(after.hooks.PreToolUse.length, 2, "user's own hook is kept");
  assert.equal(after.hooks.PreToolUse[1].hooks[0].command, "npx -y leakpath@9.9.9 hook pre");
  assert.equal(after.hooks.PostToolUse[0].matcher, "mcp__.*|WebFetch|WebSearch");
  assert.ok(isHookInstalled(after));
  assert.match(plan.after, /^ {4}"model"/m, "indentation is preserved");

  const backup = applyHookPlan(plan);
  assert.ok(backup && existsSync(backup));
  assert.ok(hookInstalledFor(dir, tmp()));
  assert.equal(planHook("install", path, "npx -y leakpath@9.9.9").changed, false, "installing twice changes nothing");

  const un = planHook("uninstall", path);
  const left = JSON.parse(un.after);
  assert.equal(left.hooks.PreToolUse.length, 1);
  assert.equal(left.hooks.PreToolUse[0].hooks[0].command, "./check.sh");
  assert.equal(left.hooks.PostToolUse, undefined);
  assert.ok(!isHookInstalled(left));
});

test("leakpath hook pre/post run end to end as Claude Code calls them", () => {
  const home = tmp();
  const env = { ...process.env, LEAKPATH_HOME: home, HOME: home, USERPROFILE: home, NO_COLOR: "1" };
  const hook = (sub: string, input: unknown) => spawnSync(process.execPath, [CLI, "hook", sub], { input: JSON.stringify(input), env, encoding: "utf8" });

  const post = hook("post", { session_id: "e2e", hook_event_name: "PostToolUse", tool_name: "WebFetch", tool_input: { url: "https://a.example" }, tool_response: "page text", cwd: home });
  assert.equal(post.status, 0, post.stderr);
  const pre = hook("pre", { session_id: "e2e", hook_event_name: "PreToolUse", tool_name: "mcp__slack__slack_post_message", tool_input: { channel_id: "C1", text: "hi" }, cwd: home });
  assert.equal(pre.status, 0, pre.stderr);
  const out = JSON.parse(pre.stdout);
  assert.equal(out.hookSpecificOutput.hookEventName, "PreToolUse");
  assert.equal(out.hookSpecificOutput.permissionDecision, "ask");

  const bad = hook("pre", "not json at all");
  assert.equal(bad.status, 0, "a broken input fails open");
  assert.equal(bad.stdout, "");

  const sessions = readdirSync(join(home, "sessions"));
  assert.ok(sessions.some((f) => f.startsWith("claude-code-e2e")));
  assert.ok(readFileSync(join(home, "audit.jsonl"), "utf8").includes("slack_post_message"));
});

test("leakpath hook install --project writes .claude/settings.json only with --write", () => {
  const dir = tmp();
  const env = { ...process.env, LEAKPATH_HOME: tmp(), NO_COLOR: "1" };
  const run = (...args: string[]) => spawnSync(process.execPath, [CLI, "hook", ...args], { cwd: dir, env, encoding: "utf8" });
  const dry = run("install", "--project");
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /Dry run/);
  assert.ok(!existsSync(join(dir, ".claude", "settings.json")));

  const real = run("install", "--project", "--write");
  assert.equal(real.status, 0, real.stderr);
  const settings = JSON.parse(readFileSync(join(dir, ".claude", "settings.json"), "utf8"));
  assert.ok(isHookInstalled(settings));
  assert.match(settings.hooks.PreToolUse[0].hooks[0].command, /^npx -y leakpath@\d+\.\d+\.\d+ hook pre$/);
});
