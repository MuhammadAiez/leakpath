import assert from "node:assert/strict";
import { test } from "node:test";
import { hasTrifecta, unionCaps } from "../src/analyze.js";
import { classifyTool } from "../src/classify.js";

/**
 * Tool names as published by popular MCP servers. These guard the classifier
 * against regressions on the servers people actually install.
 */
const classify = (server: string, tools: Array<string | [string, Record<string, unknown>]>) =>
  tools.map((t) => (typeof t === "string" ? classifyTool(server, { name: t, description: "" }) : classifyTool(server, { name: t[0], description: "", ...t[1] })));

const capsOf = (tools: ReturnType<typeof classify>, name: string) => tools.find((t) => t.name === name)!.caps;

test("@modelcontextprotocol/server-filesystem: private + destructive, never untrusted or exfil", () => {
  const tools = classify("filesystem", [
    "read_text_file", "read_media_file", "read_multiple_files", "write_file", "edit_file", "create_directory",
    "list_directory", "list_directory_with_sizes", "directory_tree", "move_file", "search_files", "get_file_info",
    "list_allowed_directories",
  ]);
  const caps = unionCaps(tools);
  assert.ok(caps.includes("private"));
  assert.ok(caps.includes("destructive"));
  assert.ok(!caps.includes("exfil"), `unexpected exfil: ${tools.filter((t) => t.caps.includes("exfil")).map((t) => t.name)}`);
  assert.ok(!caps.includes("untrusted"), `unexpected untrusted: ${tools.filter((t) => t.caps.includes("untrusted")).map((t) => t.name)}`);
  assert.deepEqual(capsOf(tools, "read_text_file"), ["private"]);
});

test("github MCP server: a complete trifecta on its own", () => {
  const tools = classify("github", [
    "get_issue", "list_issues", "search_issues", "create_issue", "add_issue_comment", "get_file_contents",
    "create_or_update_file", "push_files", "create_pull_request", "search_code", "search_repositories",
    "list_commits", "get_pull_request", "merge_pull_request", "fork_repository", "create_branch",
  ]);
  assert.ok(hasTrifecta(unionCaps(tools)));
  assert.ok(capsOf(tools, "get_issue").includes("untrusted"));
  assert.ok(capsOf(tools, "get_file_contents").includes("private"));
  assert.ok(capsOf(tools, "add_issue_comment").includes("exfil"));
  assert.ok(capsOf(tools, "create_pull_request").includes("exfil"));
});

test("slack server: history is untrusted+private, posting is exfil", () => {
  const tools = classify("slack", [
    "slack_list_channels", "slack_post_message", "slack_reply_to_thread", "slack_add_reaction",
    "slack_get_channel_history", "slack_get_thread_replies", "slack_get_users", "slack_get_user_profile",
  ]);
  const hist = capsOf(tools, "slack_get_channel_history");
  assert.ok(hist.includes("untrusted") && hist.includes("private"));
  assert.ok(capsOf(tools, "slack_post_message").includes("exfil"));
  assert.ok(capsOf(tools, "slack_reply_to_thread").includes("exfil"));
  assert.ok(hasTrifecta(unionCaps(tools)));
});

test("fetch server: untrusted + exfil", () => {
  const [t] = classify("fetch", [["fetch", { inputSchema: { properties: { url: {}, max_length: {}, raw: {} } } }]]);
  assert.deepEqual(t!.caps, ["untrusted", "exfil"]);
});

test("memory server: private reads, destructive writes", () => {
  const tools = classify("memory", [
    "create_entities", "create_relations", "add_observations", "delete_entities", "delete_observations",
    "delete_relations", "read_graph", "search_nodes", "open_nodes",
  ]);
  assert.ok(capsOf(tools, "read_graph").includes("private"));
  assert.ok(capsOf(tools, "delete_entities").includes("destructive"));
  assert.ok(!unionCaps(tools).includes("untrusted"));
  assert.ok(!unionCaps(tools).includes("exfil"));
});

test("playwright: navigation is untrusted + exfil, evaluate is exec", () => {
  const tools = classify("playwright", [
    ["browser_navigate", { inputSchema: { properties: { url: {} } } }],
    "browser_snapshot",
    "browser_click",
    "browser_type",
    "browser_evaluate",
    "browser_take_screenshot",
  ]);
  const nav = capsOf(tools, "browser_navigate");
  assert.ok(nav.includes("untrusted") && nav.includes("exfil"));
  assert.ok(capsOf(tools, "browser_evaluate").includes("exec"));
});

test("git server: no exfil without push", () => {
  const tools = classify("git", ["git_status", "git_diff_unstaged", "git_diff_staged", "git_diff", "git_commit", "git_add", "git_reset", "git_log", "git_create_branch", "git_checkout", "git_show"]);
  assert.ok(capsOf(tools, "git_log").includes("private"));
  assert.ok(!unionCaps(tools).includes("exfil"));
});
