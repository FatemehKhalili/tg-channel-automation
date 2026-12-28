#!/usr/bin/env bash
# Installs Caddy for the dashboard without apt, for a server that cannot reach the Ubuntu mirrors: the official
# .deb from Caddy's GitHub releases, checked against the SHA-512 pinned below. Run with sudo:
#   sudo bash ~/tg-channel-automation/deploy/server/install-dashboard-proxy.sh
# If Caddy is already installed (by apt or this script), it only applies the settings. Safe to run again.
# Caddy runs as its own user "caddy" with no extra rights, and systemd starts it at every boot.
set -euo pipefail
umask 022
[ "$(id -u)" = 0 ] || { echo "run it with sudo"; exit 1; }

VERSION=2.11.9
case "$(dpkg --print-architecture)" in
  amd64) ARCH=amd64; SHA=3379dbb17ecce723b6cb07a3341a9b921bd38548b370df65f6cdae0eb8b6424d1fd1db37cb4ee02649d253d06cba0580e9d649d3f54e895ae10066e88ae127f9 ;;
  arm64) ARCH=arm64; SHA=ee0cb331e8d7e4306b56e2ff874cfdc467245115727be18fea0b0212af74c520cd6fea1fa895e7ebf55472ee9604b3e866816913f10f66ee92212de874650a03 ;;
  *) echo "unsupported CPU: $(dpkg --print-architecture)"; exit 1 ;;
esac
CONFIG="$(cd "$(dirname "$0")/../dashboard" && pwd)/Caddyfile.wireguard"

# settings go in before the package, so Caddy's very first start already serves only the dashboard
install -D -m 644 "$CONFIG" /etc/caddy/Caddyfile
# port 8080 needs no special rights, so drop the ones the package gives Caddy
mkdir -p /etc/systemd/system/caddy.service.d
printf '[Service]\nAmbientCapabilities=\nCapabilityBoundingSet=\nNoNewPrivileges=true\n' > /etc/systemd/system/caddy.service.d/dashboard.conf

if [ ! -x /usr/bin/caddy ]; then
  TMP="$(mktemp -d)"
  trap 'rm -rf "$TMP"' EXIT
  DEB="$TMP/caddy.deb"
  curl -fL --connect-timeout 20 --retry 3 -o "$DEB" \
    "https://github.com/caddyserver/caddy/releases/download/v$VERSION/caddy_${VERSION}_linux_$ARCH.deb"
  echo "$SHA  $DEB" | sha512sum -c -
  dpkg --force-confold -i "$DEB"
fi

systemctl daemon-reload
systemctl enable caddy
if systemctl is-active --quiet caddy; then systemctl reload caddy; else systemctl start caddy; fi
sleep 2
systemctl is-active caddy
echo "page:  $(curl -s --noproxy 127.0.0.1 -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/)  (200 expected)"
echo ".env:  $(curl -s --noproxy 127.0.0.1 -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/.env)  (404 expected)"
