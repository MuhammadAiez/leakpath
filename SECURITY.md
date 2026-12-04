# Security policy

leakpath is a security tool, so bugs that let a leak through are security bugs.

## Reporting

Please report privately through GitHub: **Security → Report a vulnerability** on this repository. Do not open a public issue for:

- a way to get an outbound call past `leakpath guard` once the trifecta has formed,
- a way for an agent to approve its own blocked call,
- a way to edit the audit log without `leakpath audit verify` noticing,
- anything that makes leakpath itself leak data (it should never send anything off your machine).

Include the policy you used, the MCP messages involved (redact your data), and the leakpath version. You should get a first response within 72 hours.

Misclassified tools (a tool that should count as `untrusted`, `private` or `exfil` but does not) are welcome as normal public issues.

## Threat model, briefly

- **In scope:** prompt-injected models calling MCP tools through the guard; malicious or changed tool descriptions; credentials leaving through outbound tools; tampering with the audit log after the fact.
- **Out of scope:** an attacker who already runs code as your user (they can edit configs and remove the guard), MCP servers that bypass the protocol to send data themselves, and remote HTTP/SSE servers (scanned, not guarded, in v0.1).
