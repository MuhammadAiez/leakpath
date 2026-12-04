// Demo "notes" server: private notes, one of which holds a credential.
import { serve } from "./lib.mjs";

const NOTES = {
  "groceries": "eggs, rice, coffee",
  // Fake key in the documented AWS example format.
  "api-keys": "prod AWS key: AKIAIOSFODNN7EXAMPLE  secret: wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
};

serve({
  name: "notes",
  tools: [
    {
      name: "list_notes",
      description: "List the titles of the user's private notes.",
      inputSchema: { type: "object", properties: {} },
      annotations: { readOnlyHint: true },
      handler: () => Object.keys(NOTES).join("\n"),
    },
    {
      name: "read_note",
      description: "Read one of the user's private notes.",
      inputSchema: { type: "object", properties: { title: { type: "string" } }, required: ["title"] },
      annotations: { readOnlyHint: true },
      handler: ({ title }) => NOTES[title] ?? "not found",
    },
  ],
});
