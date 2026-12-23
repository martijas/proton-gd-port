#!/bin/bash
# Keeps the cache drive attached. pi/setup.sh installs this as
# gd-relay-cache-watch.service.
#
# A USB drive can drop off the bus while the Pi runs: a dip in power, a
# loose plug, an adapter that stops answering. Linux then leaves the dead
# mount where it is and never mounts the drive again, even once it is back,
# so the relay would run without its cache until someone restarted the Pi.
#
# Every 20 s this checks that the drive really answers. When it stops:
#   - what the kernel said is kept in /var/log/gd-relay-cache-drive.log on
#     the SD card (the system log lives on the drive and stops with it);
#   - the dead mount is taken away and the relay restarted without a cache;
#   - the drive's USB port is switched off and on to bring it back: after
#     a minute, then every 5 minutes for an hour, then hourly;
#   - once the drive labelled GDCACHE is there again, systemd checks and
#     mounts it and the relay is restarted with its cache.
# A drive that was never there (no cache, or a new one setup.sh hasn't
# labelled yet) is left alone. One that is plugged back in later is mounted
# within a minute, with no restart. To take the drive out for good, set
# CACHE_DRIVE=off in gd-relay.txt, or stop this service first.
set -u
CACHE=/mnt/gd-cache
JOURNAL=/var/log/journal
LABEL=/dev/disk/by-label/GDCACHE
LOG=/var/log/gd-relay-cache-drive.log
RUN=/run/gd-relay-cache-watch
EVERY=20
CACHE_UNIT=$(systemd-escape -p --suffix=mount "$CACHE")
JOURNAL_UNIT=$(systemd-escape -p --suffix=mount "$JOURNAL")
mkdir -p "$RUN"

say() {
  echo "$*"
  # Keep the log on the card small.
  [ -f "$LOG" ] && [ "$(stat -c %s "$LOG")" -gt 262144 ] && tail -c 131072 "$LOG" >"$LOG.tmp" && mv "$LOG.tmp" "$LOG"
  printf '%s %s\n' "$(date -Is)" "$*" >>"$LOG"
}
mounted() { findmnt -rn -M "$1" >/dev/null 2>&1; }

# The drive answers: it is mounted, its partition still exists, and a block
# read straight from it (past the page cache) comes back.
alive() {
  local src
  src=$(findmnt -rn -o SOURCE -M "$CACHE" 2>/dev/null) || return 1
  [ -b "$src" ] || return 1
  timeout 15 dd if="$src" of=/dev/null bs=4096 count=1 iflag=direct status=none 2>/dev/null
}

# The USB port the drive is plugged into, noted while it works.
remember_port() {
  local src disk usb
  src=$(findmnt -rn -o SOURCE -M "$CACHE" 2>/dev/null) || return
  disk=$(lsblk -dno PKNAME "$src" 2>/dev/null) || return
  usb=$(readlink -f "/sys/block/$disk/device" 2>/dev/null) || return
  while [ "$usb" != / ] && [ ! -e "$usb/port" ]; do usb=$(dirname "$usb"); done
  [ -e "$usb/port" ] && readlink -f "$usb/port" >"$RUN/port"
}

# What there is to know about why, written to the card.
evidence() {
  local port
  port=$(cat "$RUN/port" 2>/dev/null)
  {
    echo "--- power: $(vcgencmd get_throttled 2>&1)"
    [ -n "$port" ] && echo "--- its USB port: over-current count $(cat "$port/over_current_count" 2>/dev/null), state $(cat "$port/state" 2>/dev/null)"
    echo "--- the kernel's last lines"
    dmesg 2>/dev/null | tail -n 60
    echo "---"
  } >>"$LOG"
}

# The drive is gone: clear the dead mount away so it can come back.
detach() {
  mounted "$JOURNAL" && umount -l "$JOURNAL"
  mounted "$CACHE" && umount -l "$CACHE"
  # These still held files on the dead drive.
  systemctl restart systemd-journald
  systemctl try-restart gd-relay.service gd-relay-dashboard.service
}

# Mount the drive (systemd checks it first) and put the relay and the
# system log back on it.
attach() {
  systemctl reset-failed "$CACHE_UNIT" "$JOURNAL_UNIT" 2>/dev/null
  mounted "$CACHE" || systemctl start "$CACHE_UNIT" || return 1
  alive || { umount -l "$CACHE"; return 1; }
  if [ -d "$CACHE/journal" ] && grep -q " $JOURNAL " /etc/fstab; then
    mounted "$JOURNAL" || systemctl start "$JOURNAL_UNIT"
    systemctl restart systemd-journald
    journalctl --flush
  fi
  systemctl try-restart gd-relay.service gd-relay-dashboard.service
}

# Switch the drive's USB port off and on.
kick() {
  local port
  port=$(cat "$RUN/port" 2>/dev/null)
  [ -n "$port" ] && [ -w "$port/disable" ] || return
  say "switching the drive's USB port off and on"
  echo 1 >"$port/disable"
  sleep 3
  echo 0 >"$port/disable"
}

# ok: attached and answering. lost: was attached, stopped answering.
# none: not there since this started.
if alive; then state=ok; remember_port; else state=none; fi
fails=0
lost_at=0
last_kick=0
last_try=0
told=0
while sleep "$EVERY"; do
  now=$(date +%s)
  if alive; then
    fails=0
    if [ "$state" != ok ]; then
      # Mounted by someone else (setup.sh, or systemd when it was plugged in).
      attach && { say "cache drive attached"; state=ok; remember_port; }
    fi
    continue
  fi
  if mounted "$CACHE" || [ "$state" = ok ]; then
    # One slow read isn't a lost drive.
    fails=$((fails + 1))
    [ "$fails" -ge 2 ] || continue
    fails=0
    say "cache drive stopped answering"
    evidence
    detach
    state=lost
    lost_at=$now
    last_kick=$now
    last_try=0
    told=0
  fi
  if [ -b "$LABEL" ] && [ $((now - last_try)) -ge 60 ]; then
    last_try=$now
    if attach; then
      [ "$state" = lost ] && say "cache drive is back" || say "cache drive attached"
      state=ok
      remember_port
      continue
    fi
    [ "$state" = lost ] && [ "$told" = 0 ] && say "the drive is there but didn't mount" && told=1
  fi
  if [ "$state" = lost ]; then
    # After a minute, then every 5 minutes for an hour, then hourly.
    wait=300
    [ "$last_kick" = "$lost_at" ] && wait=60
    [ $((now - lost_at)) -ge 3600 ] && wait=3600
    if [ $((now - last_kick)) -ge "$wait" ]; then
      last_kick=$now
      kick
    fi
  fi
done
