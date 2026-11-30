#!/bin/sh
# Try ChatLens without WhatsApp: installs chatlens and makes FAKE chats in ~/chatlens-demo.
# Your real chats are not touched. Remove with: rm -rf ~/chatlens-demo
set -eu
cd "$(dirname "$0")/.."
D="$HOME/chatlens-demo"
BIN="$HOME/.local/bin/chatlens"
if [ ! -x "$BIN" ]; then
  bun scripts/build.ts "$(uname -m | sed 's/x86_64/x64/')" >/dev/null 2>&1
  CHATLENS_SKIP_SETUP=1 ./install.sh
fi
rm -rf "$D"
mkdir -p "$D"
bun scripts/make-fixture.ts "$D" >/dev/null
HOME="$D" "$BIN" sync >/dev/null
HOME="$D" "$BIN" allow "Client Alpha" "Project Delta Group" >/dev/null
echo "Demo ready: fake chats in $D. Allowed: Client Alpha, Project Delta Group."
echo "Connect it to Claude Code with:"
echo "  claude mcp add --scope user chatlens-demo -e CHATLENS_HOME=$D/.chatlens -- $BIN mcp"
