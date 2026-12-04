# leakpath rules

Every finding has a stable rule id. Severities are defaults; `--fail-on` decides what breaks CI.

## Capabilities

| Capability | Meaning | Typical tools |
|---|---|---|
| `untrusted` | Returns content an outsider can influence | `fetch`, `browser_navigate`, `get_issue`, `search_emails`, `slack_get_channel_history` |
| `private` | Reads data you would not publish | `read_file`, `query`, `get_file_contents`, `read_graph` |
| `exfil` | Can move data off the machine | `send_email`, `slack_post_message`, `create_issue`, `fetch` (data rides in the URL) |
| `destructive` | Changes or deletes state | `write_file`, `delete_*`, `git_commit` |
| `exec` | Runs arbitrary code; implies all of the above | `run_command`, `execute_sql` on some servers, `browser_evaluate` |

Signals, strongest first: MCP tool annotations (`readOnlyHint`, `destructiveHint`, `openWorldHint`), name tokens, input-schema property names (`url`, `to` + `body`, `command`, `sql`, `path`), description keywords. Override any tool with a policy rule: `{ "server": "x", "tool": "y", "caps": ["private"] }`.

## lp000
**Config file could not be parsed** (info). The JSON is invalid; your client probably ignores the file too.

## lp001
**Lethal trifecta** (critical; low when every outbound server is guarded). Across all servers one client loads, there is a tool that reads untrusted content, a tool that reads private data and a tool that sends data out. The report lists concrete paths, cross-server ones first.
*Fix:* `leakpath wrap --write`, or split servers across separate clients/profiles, or narrow tokens so the "private" side holds nothing valuable.

## lp002
**Single-server trifecta** (high). One server has all three capabilities, e.g. GitHub with a token that can read private repos and comment on public issues. Exploitable with no other server installed.

## lp003
**Code execution** (high). Any instruction that reaches the model can run commands. Use client-side approval, a container, or policy `"exec": "block"`.

## lp004
**Plain-text secret** (medium). A credential is written into the config file (env, headers, or a `--token=` argument). Any process or MCP server that can read the file can read the secret. Values are never printed, only their kind. Use `${input:...}` (VS Code) or an env var set outside the file, and rotate.

## lp005
**Unpinned package** (medium). `npx -y pkg`, `uvx pkg` or a docker image without a tag/digest fetches whatever is latest on every launch. A compromised or transferred package silently changes the tools your agent sees (rug pull). Pin `pkg@1.2.3`, `pkg==1.2.3` or `image@sha256:…`.

## lp006
**Plain HTTP** (medium). A remote server over `http://` (not localhost). Use HTTPS.

## lp007
**Tool shadowing** (medium, `--live`). Two servers expose the same tool name; the model may call the wrong one, and a malicious server can impersonate a trusted one.

## lp008
**Tool poisoning** (high, `--live`). Tool metadata contains instructions aimed at the model: `<IMPORTANT>` tags, "ignore previous instructions", "do not tell the user", references to `~/.ssh` or `.env`, invisible Unicode, long encoded blobs. The guard hides such tools by default.

## lp009
**Unisolated container** (medium). `--privileged`, `--network host`, the Docker socket, or `/` / home mounted into the container.

## lp010
**Not inspected** (info). Live inspection failed (needs auth, crashed, timed out) or the server is unknown offline; leakpath fell back to catalog data or a name-based guess.

## lp011
**Broad filesystem root** (medium). A filesystem server was granted `/`, `~` or your home directory, which includes SSH keys, cloud credentials and every other MCP config.

## lp012
**Guarded** (info). The server runs behind `leakpath guard`.
