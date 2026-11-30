#!/bin/sh
# Installs the chatlens binary for this Mac into ~/.local/bin and starts the guided setup.
# Usage: ./install.sh            (from a folder that holds dist/chatlens-darwin-arm64 or -x64)
set -eu
case "$(uname -m)" in
  arm64) ARCH=arm64 ;;
  x86_64) ARCH=x64 ;;
  *) echo "Unsupported Mac architecture: $(uname -m)"; exit 1 ;;
esac
SRC="$(cd "$(dirname "$0")" && pwd)/dist/chatlens-darwin-$ARCH"
[ -f "$SRC" ] || { echo "Missing $SRC. Build it first: bun run build"; exit 1; }
DEST="${CHATLENS_BIN_DIR:-$HOME/.local/bin}"
mkdir -p "$DEST"
# Copy then rename: overwriting a running/signed binary in place makes macOS kill it (cached code signature).
cp "$SRC" "$DEST/chatlens.new"
chmod 755 "$DEST/chatlens.new"
mv -f "$DEST/chatlens.new" "$DEST/chatlens"
echo "Installed $DEST/chatlens"
case ":$PATH:" in *":$DEST:"*) ;; *) echo "Add it to your PATH: echo 'export PATH=\"$DEST:\$PATH\"' >> ~/.zshrc" ;; esac
if [ "${CHATLENS_SKIP_SETUP:-}" = "1" ]; then exit 0; fi
echo "Next: grant Full Disk Access to $DEST/chatlens when asked."
exec "$DEST/chatlens" setup
