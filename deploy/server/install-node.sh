#!/usr/bin/env bash
# Installs Node.js 22 into ~/node without sudo, and puts it on PATH in ~/.bashrc.
set -euo pipefail
VERSION="${NODE_VERSION:-v22.24.0}"
case "$(uname -m)" in
  x86_64) ARCH=x64 ;;
  aarch64|arm64) ARCH=arm64 ;;
  *) echo "unsupported CPU: $(uname -m)"; exit 1 ;;
esac
NAME="node-$VERSION-linux-$ARCH"
TMP="$(mktemp -d)"
curl -fSL "https://nodejs.org/dist/$VERSION/$NAME.tar.xz" -o "$TMP/node.tar.xz"
curl -fsSL "https://nodejs.org/dist/$VERSION/SHASUMS256.txt" | grep " $NAME.tar.xz\$" | sed "s#$NAME.tar.xz#$TMP/node.tar.xz#" | sha256sum -c -
rm -rf "$HOME/node" && mkdir -p "$HOME/node"
tar -xJf "$TMP/node.tar.xz" -C "$HOME/node" --strip-components=1
rm -rf "$TMP"
grep -q 'HOME/node/bin' "$HOME/.bashrc" || echo 'export PATH="$HOME/node/bin:$PATH"' >> "$HOME/.bashrc"
"$HOME/node/bin/node" -v
echo "Node installed. Open a new terminal (or run: source ~/.bashrc)."
