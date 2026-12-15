// Example configs for the playground. Placeholders only, no real secrets.
window.LEAKPATH_EXAMPLES = {
  developer: {
    label: "Developer setup",
    client: "claude-code",
    text: `{
  "mcpServers": {
    "filesystem": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "~/"]
    },
    "github": {
      "command": "docker",
      "args": ["run", "-i", "--rm", "-e", "GITHUB_PERSONAL_ACCESS_TOKEN", "ghcr.io/github/github-mcp-server"],
      "env": { "GITHUB_PERSONAL_ACCESS_TOKEN": "\${GITHUB_TOKEN}" }
    },
    "fetch": {
      "command": "uvx",
      "args": ["mcp-server-fetch"]
    },
    "slack": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-slack"],
      "env": { "SLACK_BOT_TOKEN": "\${SLACK_BOT_TOKEN}", "SLACK_TEAM_ID": "T0000000" }
    }
  }
}`,
  },
  assistant: {
    label: "Personal assistant",
    client: "claude-desktop",
    text: `{
  "mcpServers": {
    "gmail": { "command": "npx", "args": ["-y", "@gongrzhe/server-gmail-autoauth-mcp"] },
    "gdrive": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-gdrive"] },
    "search": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-brave-search"] },
    "notion": { "url": "https://mcp.notion.com/mcp" }
  }
}`,
  },
  docs: {
    label: "Docs only",
    client: "cursor",
    text: `{
  "mcpServers": {
    "context7": { "url": "https://mcp.context7.com/mcp" },
    "memory": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-memory@2025.9.25"] }
  }
}`,
  },
};
