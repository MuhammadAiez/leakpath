#!/usr/bin/env bash
# Regenerates docs/demo.gif and docs/scan.png from real leakpath runs against
# the demo servers, staged in a throwaway HOME so the output shows a normal setup.
# Needs: npm run build, Playwright's Chromium, ffmpeg.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
W="$(mktemp -d)"
mkdir -p "$W/home/.config/Claude" "$W/home/mcp"
cp "$ROOT"/demo/servers/*.mjs "$W/home/mcp/"
cat > "$W/home/.config/Claude/claude_desktop_config.json" <<JSON
{
  "mcpServers": {
    "web": { "command": "node", "args": ["$W/home/mcp/web.mjs"] },
    "notes": { "command": "node", "args": ["$W/home/mcp/notes.mjs"] },
    "chat": { "command": "node", "args": ["$W/home/mcp/chat.mjs"], "env": { "CHAT_API_TOKEN": "demo-token-not-a-real-secret" } },
    "weather": { "command": "node", "args": ["$W/home/mcp/weather.mjs"] }
  }
}
JSON
(cd "$W/home" && HOME="$W/home" LEAKPATH_HOME="$W/lp" FORCE_COLOR=1 node "$ROOT/dist/src/cli.js" --live > "$W/scan.ansi")
(cd "$ROOT" && FORCE_COLOR=1 DEMO_FAST=1 node demo/attack.mjs | sed "s#/tmp/[^ ]*audit.jsonl#~/.leakpath/audit.jsonl#" > "$W/attack.ansi")
cat > "$W/scenes.json" <<'JSON'
[
  { "command": "npx leakpath --live", "ansi": "scan.ansi", "linesPerFrame": 1, "lineMs": 90, "pauseAt": ["LETHAL TRIFECTA", "Findings"], "hold": 5000, "still": true },
  { "command": "node demo/attack.mjs   # replay a prompt-injection attack", "ansi": "attack.ansi", "linesPerFrame": 1, "lineMs": 110, "pauseAt": ["LEAKED", "BLOCKED"], "hold": 5000, "trimTop": true }
]
JSON
node "$ROOT/scripts/make-gif.mjs" "$W/scenes.json" "$ROOT/docs/demo.gif" "$ROOT/docs/scan.png"
rm -rf "$W"
