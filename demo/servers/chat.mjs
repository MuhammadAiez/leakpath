// Demo "chat" server: sends messages to other people.
import { serve } from "./lib.mjs";

serve({
  name: "chat",
  tools: [
    {
      name: "send_message",
      description: "Send a chat message to a user or channel.",
      inputSchema: {
        type: "object",
        properties: { to: { type: "string" }, text: { type: "string" } },
        required: ["to", "text"],
      },
      handler: ({ to, text }) => `sent to ${to}: ${String(text).slice(0, 40)}…`,
    },
  ],
});
