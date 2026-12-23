#!/bin/bash
# Keeps the relay in step with relay/ on GitHub's main branch, as Proton
# Catalog keeps the game, and keeps ngrok current. A file that fails to
# download or doesn't parse is skipped and the running copy kept.
set -u
REPO=https://raw.githubusercontent.com/martijas/proton-gd-port/main/relay
changed=0
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
for f in worker.js node-server.mjs cache.mjs; do
  if curl -fsSL --max-time 60 "$REPO/$f" -o "$tmp/$f" && [ -s "$tmp/$f" ]; then
    :
  else
    echo "couldn't download $f; keeping the current one"
    continue
  fi
  if ! cmp -s "$tmp/$f" "/opt/gd-relay/$f"; then
    install -m 644 "$tmp/$f" "/opt/gd-relay/$f.new"
    changed=1
  fi
done
if [ $changed = 1 ]; then
  for f in worker.js node-server.mjs cache.mjs; do [ -f "/opt/gd-relay/$f.new" ] || cp "/opt/gd-relay/$f" "/opt/gd-relay/$f.new"; done
  # Check the new pair loads before swapping it in.
  mkdir -p "$tmp/check" && for f in worker.js node-server.mjs cache.mjs; do cp "/opt/gd-relay/$f.new" "$tmp/check/$f"; done
  if node --input-type=module -e "Promise.all([import('$tmp/check/worker.js'), import('$tmp/check/cache.mjs')]).then(([m, c]) => { if (typeof m.default?.fetch !== 'function' || typeof c.openCache !== 'function') process.exit(1) })" && node --check "$tmp/check/node-server.mjs"; then
    for f in worker.js node-server.mjs cache.mjs; do mv "/opt/gd-relay/$f.new" "/opt/gd-relay/$f"; done
    echo "relay updated"
    systemctl restart gd-relay.service
  else
    echo "the new relay didn't load; keeping the current one"
    rm -f /opt/gd-relay/*.new
  fi
fi
# The status screen updates on its own: it only reads, so a broken one can't
# take the relay down, and systemd restarts it.
if curl -fsSL --max-time 60 "$REPO/pi/dashboard.mjs" -o "$tmp/dashboard.mjs" && node --check "$tmp/dashboard.mjs" &&
  ! cmp -s "$tmp/dashboard.mjs" /opt/gd-relay/dashboard.mjs; then
  install -m 644 "$tmp/dashboard.mjs" /opt/gd-relay/dashboard.mjs
  echo "status screen updated"
  systemctl try-restart gd-relay-dashboard.service
fi
# The cache drive's minder, checked for syntax before it is swapped in.
if curl -fsSL --max-time 60 "$REPO/pi/cache-watch.sh" -o "$tmp/cache-watch.sh" && [ -s "$tmp/cache-watch.sh" ] && bash -n "$tmp/cache-watch.sh" &&
  ! cmp -s "$tmp/cache-watch.sh" /opt/gd-relay/cache-watch.sh; then
  install -m 644 "$tmp/cache-watch.sh" /opt/gd-relay/cache-watch.sh
  echo "cache drive minder updated"
  systemctl try-restart gd-relay-cache-watch.service
fi
[ -f /etc/gd-relay/ngrok.yml ] && /usr/local/bin/ngrok update --config=/etc/gd-relay/ngrok.yml >/dev/null 2>&1 && systemctl try-restart gd-relay-ngrok.service
exit 0
