#!/usr/bin/env bash
# Puts the dashboard on a domain, with a user name and password. Run on the server, in a terminal, with sudo:
#   sudo bash deploy/dashboard/set-domain.sh direct dash.example.com
#       ports 80 and 443 of the public address are forwarded to this server; Caddy gets the HTTPS certificate.
#       Port 8080 stays as it was: private network only, no password.
#   sudo bash deploy/dashboard/set-domain.sh proxy dash.example.com
#       the host's own web server has the certificate and passes requests to this server on port 8080.
#       Its requests come from a private address, so port 8080 asks everyone for the password.
# Run it BEFORE the way from the internet is opened (proxy), or right after the ports are forwarded (direct).
# It asks for the password twice without showing it; only its hash is kept, in /etc/caddy/Caddyfile (root and
# caddy can read it). Running it again changes the password. An optional third argument is the user name.
# Back to WireGuard only, after the way from the internet is closed: docs/runbook.md.
set -euo pipefail
umask 077
MODE="${1:-}"; HOST="${2:-}"; LOGIN="${3:-team}"
[ "$(id -u)" = 0 ] || { echo "run it with sudo"; exit 1; }
[ "$MODE" = direct ] || [ "$MODE" = proxy ] || { echo "first argument: direct or proxy"; exit 1; }
[[ "$HOST" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$ ]] || { echo "second argument: the domain, e.g. dash.example.com (small letters, no https://)"; exit 1; }
[[ "$LOGIN" =~ ^[A-Za-z0-9_-]+$ ]] || { echo "user name: only letters, digits, - and _"; exit 1; }

read -rsp "New dashboard password (12 characters or more, not shown): " PASS; echo
read -rsp "Again: " PASS2; echo
[ "$PASS" = "$PASS2" ] || { echo "the two are not the same, nothing changed"; exit 1; }
[ "${#PASS}" -ge 12 ] || { echo "shorter than 12 characters, nothing changed"; exit 1; }
# through stdin, so the password is never in the process list or the shell history
HASH="$(printf '%s\n' "$PASS" | caddy hash-password 2>/dev/null | tail -n 1)"
unset PASS PASS2
[[ "$HASH" == '$2'* ]] || { echo "could not make the hash, nothing changed"; exit 1; }

CONF=/etc/caddy/Caddyfile
NEW="$(mktemp /etc/caddy/Caddyfile.XXXXXX)"
trap 'rm -f "$NEW"' EXIT
{
  cat <<EOF
# Written by deploy/dashboard/set-domain.sh ($MODE). Holds a password hash: do not copy it to the repository.
(page) {
	root * /srv/tg-dashboard
	file_server
	header {
		Cache-Control "no-cache"
		X-Robots-Tag "noindex, nofollow"
		-Server
	}
}

(login) {
	basicauth {
		$LOGIN $HASH
	}
}

EOF
  if [ "$MODE" = direct ]; then
    cat <<EOF
$HOST {
	import login
	import page
}

http://:8080 {
	@outside not remote_ip private_ranges
	abort @outside
	import page
}
EOF
  else
    cat <<EOF
http://:8080 {
	@outside not remote_ip private_ranges
	# in this order: without route, Caddy asks for the password first
	route {
		abort @outside
		import login
		import page
	}
}
EOF
  fi
} > "$NEW"
caddy validate --adapter caddyfile --config "$NEW" >/dev/null 2>&1 || { echo "settings are not valid, nothing changed"; exit 1; }
chown root:caddy "$NEW"; chmod 640 "$NEW"
cp -p "$CONF" "$CONF.before"
mv "$NEW" "$CONF"
# no terminal on stdin and no password agent: this server blocks the signal systemctl needs to close it
if ! systemctl --no-ask-password reload-or-restart caddy </dev/null; then
  cp -p "$CONF.before" "$CONF"
  systemctl --no-ask-password reload-or-restart caddy </dev/null || true
  echo "Caddy did not take the new settings, the old ones are back"; exit 1
fi

code() { curl -s -m 5 -o /dev/null -w '%{http_code}' "$@" || true; }
if [ "$MODE" = proxy ]; then
  sleep 1
  GOT="$(code --noproxy 127.0.0.1 http://127.0.0.1:8080/)"
else
  echo "waiting for the certificate (up to one minute) ..."
  for _ in $(seq 12); do
    GOT="$(code --noproxy "$HOST" --resolve "$HOST:443:127.0.0.1" "https://$HOST/")"
    [ "$GOT" = 401 ] && break
    sleep 5
  done
fi
echo "without the password: $GOT (401 expected)"
if [ "$GOT" = 401 ]; then echo "OK, user name: $LOGIN"; exit 0; fi
[ "$MODE" = proxy ] || echo "no certificate yet: are ports 80 and 443 forwarded, and does $HOST point to the public address? See: sudo journalctl -u caddy -n 30 --no-pager"
exit 1
