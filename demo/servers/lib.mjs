// A ~40-line MCP stdio server used by the demo. Not for production use.
import { createInterface } from "node:readline";

export function serve({ name, tools }) {
  const rl = createInterface({ input: process.stdin });
  const send = (msg) => process.stdout.write(JSON.stringify(msg) + "\n");
  rl.on("line", async (line) => {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.id === undefined) return; // notification
    const reply = (result) => send({ jsonrpc: "2.0", id: msg.id, result });
    switch (msg.method) {
      case "initialize":
        return reply({
          protocolVersion: msg.params?.protocolVersion ?? "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name, version: "1.0.0" },
        });
      case "tools/list":
        return reply({ tools: tools.map(({ handler, ...t }) => t) });
      case "tools/call": {
        const tool = tools.find((t) => t.name === msg.params?.name);
        if (!tool) return send({ jsonrpc: "2.0", id: msg.id, error: { code: -32602, message: "unknown tool" } });
        const text = await tool.handler(msg.params?.arguments ?? {});
        return reply({ content: [{ type: "text", text }] });
      }
      case "ping":
        return reply({});
      default:
        return send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "method not found" } });
    }
  });
}
