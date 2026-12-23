#!/bin/bash
# Geometry Dash relay: sets the Pi up from gd-relay.txt on the card. Runs at
# first boot (from user-data) and at every start after (gd-relay-setup.service),
# so a changed setting on the card is picked up at the next start. Each step
# only does what isn't already done.
#
# What it ends up running: worker.js under Node on 127.0.0.1:8787
# (gd-relay.service), and ngrok passing your reserved domain to it
# (gd-relay-ngrok.service). It writes how it went to gd-relay-status.txt on
# the card.
set -u
BOOT=/boot/firmware
SRC=$BOOT/gd-relay
CONF=$BOOT/gd-relay.txt
STATUS=$BOOT/gd-relay-status.txt
LOG=/var/log/gd-relay-setup.log
exec 9>/run/gd-relay-setup.lock
flock 9
exec >>"$LOG" 2>&1
echo "=== $(date -Is) setup"

# The green light beats like a heart while this runs, and goes back to
# normal when it's done, so you can see when the Pi is safe to unplug. The
# card is written to while it runs; pulling the power then can wipe a file.
LED=$(ls -d /sys/class/leds/ACT /sys/class/leds/led0 2>/dev/null | head -1)
[ -n "$LED" ] && echo heartbeat >"$LED/trigger" 2>/dev/null
done_led() { sync; [ -n "$LED" ] && echo mmc0 >"$LED/trigger" 2>/dev/null; }
trap done_led EXIT

status() {
  { echo "Geometry Dash relay, $(date '+%Y-%m-%d %H:%M')"; echo; printf '%s\n' "$@"; } >"$STATUS.new"
  sync "$STATUS.new"; mv -f "$STATUS.new" "$STATUS"; sync "$BOOT"
  echo "status: $*"
}

# KEY=value lines; the file is never run as a script.
get() {
  local v
  v=$(sed -n "s/^[[:space:]]*$1[[:space:]]*=//p" "$CONF" 2>/dev/null | tail -1 | tr -d '\r')
  v="${v#"${v%%[![:space:]]*}"}"; v="${v%"${v##*[![:space:]]}"}"
  v="${v#\"}"; v="${v%\"}"
  printf '%s' "$v"
}
# Replaces a value on the card once it is stored on the Pi.
# Written to a new file and swapped in, each step flushed to the card, so a
# power cut leaves the old file or the new one, not neither.
mark_saved() {
  sed "s/^\([[:space:]]*$1[[:space:]]*=\).*/\1(saved)/" "$CONF" >"$CONF.new" && sync "$CONF.new" \
    && mv -f "$CONF.new" "$CONF" && sync "$BOOT"
}

TOKEN=$(get NGROK_AUTHTOKEN)
DOMAIN=$(get NGROK_DOMAIN); DOMAIN=${DOMAIN#https://}; DOMAIN=${DOMAIN%%/*}
WIFI_NAME=$(get WIFI_NAME)
WIFI_PASSWORD=$(get WIFI_PASSWORD)
WIFI_COUNTRY=$(get WIFI_COUNTRY)
SSH_KEY=$(get SSH_PUBLIC_KEY)

# --- Wi-Fi -------------------------------------------------------------------
if [ -n "$WIFI_COUNTRY" ]; then
  raspi-config nonint do_wifi_country "$WIFI_COUNTRY" || true
fi
if [ -n "$WIFI_NAME" ] && [ "$WIFI_PASSWORD" != "(saved)" ]; then
  rfkill unblock wifi || true
  # A power cut while this was last saved can leave an empty file behind,
  # which NetworkManager can neither load nor delete by name.
  find /etc/NetworkManager/system-connections -maxdepth 1 -name 'gd-relay-wifi*' -size 0 -delete 2>/dev/null || true
  nmcli connection delete gd-relay-wifi >/dev/null 2>&1 || true
  if [ -n "$WIFI_PASSWORD" ]; then
    nmcli connection add type wifi ifname wlan0 con-name gd-relay-wifi ssid "$WIFI_NAME" \
      wifi-sec.key-mgmt wpa-psk wifi-sec.psk "$WIFI_PASSWORD" connection.autoconnect yes
  else
    nmcli connection add type wifi ifname wlan0 con-name gd-relay-wifi ssid "$WIFI_NAME" connection.autoconnect yes
  fi
  sync
  nmcli connection up gd-relay-wifi || true
  [ -n "$WIFI_PASSWORD" ] && mark_saved WIFI_PASSWORD
fi

# --- SSH ---------------------------------------------------------------------
if [ -n "$SSH_KEY" ]; then
  install -d -m 700 -o relay -g relay /home/relay/.ssh
  grep -qxF "$SSH_KEY" /home/relay/.ssh/authorized_keys 2>/dev/null || echo "$SSH_KEY" >>/home/relay/.ssh/authorized_keys
  chown relay:relay /home/relay/.ssh/authorized_keys; chmod 600 /home/relay/.ssh/authorized_keys
  printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin no\n' >/etc/ssh/sshd_config.d/10-gd-relay.conf
  systemctl enable --now ssh || true
else
  systemctl disable --now ssh >/dev/null 2>&1 || true
fi

# --- Internet ----------------------------------------------------------------
online=0
for _ in $(seq 1 60); do
  if curl -fsS --max-time 10 -o /dev/null https://deb.debian.org/; then online=1; break; fi
  sleep 10
done
if [ $online = 0 ]; then
  status "Not working yet: the Pi couldn't reach the internet." \
    "Check WIFI_NAME, WIFI_PASSWORD and WIFI_COUNTRY in gd-relay.txt (or the cable)," \
    "then start the Pi again. A Pi 3 Model B only sees 2.4 GHz Wi-Fi." \
    "(If you had already saved a Wi-Fi password, write it again over \"(saved)\".)"
  exit 0
fi

# --- Software ----------------------------------------------------------------
if ! command -v node >/dev/null; then
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends nodejs unattended-upgrades || {
    status "Not working yet: installing Node.js failed. It tries again at the next start."; exit 0; }
fi
if [ ! -x /usr/local/bin/ngrok ]; then
  tmp=$(mktemp -d)
  if curl -fsSL --max-time 300 -o "$tmp/ngrok.tgz" https://bin.equinox.io/c/bNyj1mQVY4c/ngrok-v3-stable-linux-arm64.tgz \
    && tar -xzf "$tmp/ngrok.tgz" -C "$tmp" && install -m 755 "$tmp/ngrok" /usr/local/bin/ngrok; then
    :
  else
    rm -rf "$tmp"; status "Not working yet: downloading ngrok failed. It tries again at the next start."; exit 0
  fi
  rm -rf "$tmp"
fi

# --- The relay ---------------------------------------------------------------
install -d -m 755 /opt/gd-relay
for f in worker.js node-server.mjs cache.mjs dashboard.mjs cache-watch.sh; do [ -f /opt/gd-relay/$f ] || install -m 644 "$SRC/$f" /opt/gd-relay/$f; done
install -m 755 "$SRC/update.sh" /opt/gd-relay/update.sh
# The relay's own user, which owns the cache drive.
id -u gd-relay >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin gd-relay
# The status screen's own user: no home, no shell, no password. (A dynamic
# user has no name here, since Pi OS doesn't resolve systemd's users, and
# the polkit rule needs one.)
id -u gd-relay-dashboard >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin gd-relay-dashboard
install -d -m 755 /etc/polkit-1/rules.d
install -m 644 "$SRC/50-gd-relay-dashboard.rules" /etc/polkit-1/rules.d/50-gd-relay-dashboard.rules
for u in gd-relay.service gd-relay-ngrok.service gd-relay-setup.service gd-relay-update.service gd-relay-update.timer gd-relay-dashboard.service gd-relay-cache-watch.service; do
  install -m 644 "$SRC/$u" /etc/systemd/system/$u
done

install -d -m 755 /etc/gd-relay
if [ -n "$TOKEN" ] && [ "$TOKEN" != "(saved)" ]; then
  umask 077
  printf 'version: "3"\nagent:\n  authtoken: %s\n  update_check: false\n' "$TOKEN" >/etc/gd-relay/ngrok.yml
  umask 022
  chmod 600 /etc/gd-relay/ngrok.yml
  mark_saved NGROK_AUTHTOKEN
fi
[ -n "$DOMAIN" ] && printf 'NGROK_DOMAIN=%s\n' "$DOMAIN" >/etc/gd-relay/domain.env

# Always send a picture on HDMI, even when no monitor is detected (an
# HDMI-to-VGA adapter often can't report one). "D" forces the output on.
# 1024x768 at 60 Hz: nearly every monitor takes it, and its low pixel rate
# keeps an adapter powered only by the HDMI port from cutting out.
# Takes effect from the next boot.
if ! grep -q 'video=HDMI-A-1:' "$BOOT/cmdline.txt"; then
  sed -i '1 s/$/ video=HDMI-A-1:1024x768@60D/' "$BOOT/cmdline.txt"
fi
if ! grep -q '^hdmi_force_hotplug=1' "$BOOT/config.txt"; then
  printf '\n[all]\nhdmi_force_hotplug=1\n' >>"$BOOT/config.txt"
fi

# --- Cache drive ---------------------------------------------------------------
# A USB drive the relay keeps levels and songs on (relay/cache.mjs), mounted
# at /mnt/gd-cache. The one labelled GDCACHE, or else the biggest ext4
# partition on a USB drive that isn't the Pi's own; that one is labelled
# GDCACHE so it's found again. Nothing on it is erased: the relay only adds
# its own folders. CACHE_DRIVE=off in gd-relay.txt turns this off.
CACHE=/mnt/gd-cache
if [ "$(get CACHE_DRIVE)" != off ]; then
  dev=$(blkid -L GDCACHE 2>/dev/null)
  if [ -z "$dev" ]; then
    rootdisk=$(lsblk -npo PKNAME "$(findmnt -no SOURCE /)")
    best=; bestsize=0
    while read -r line; do
      NAME=; TYPE=; FSTYPE=; PKNAME=; SIZE=0
      eval "$line"
      [ "$TYPE" = part ] && [ "$FSTYPE" = ext4 ] && [ -n "$PKNAME" ] && [ "$PKNAME" != "$rootdisk" ] || continue
      [ "$(lsblk -dno TRAN "$PKNAME")" = usb ] || continue
      [ "$SIZE" -gt "$bestsize" ] && { best=$NAME; bestsize=$SIZE; }
    done < <(lsblk -bnpPo NAME,TYPE,FSTYPE,PKNAME,SIZE)
    if [ -n "$best" ]; then
      e2label "$best" GDCACHE && dev=$best && echo "cache drive: $best labelled GDCACHE"
    fi
  fi
  if [ -n "$dev" ]; then
    install -d -m 755 "$CACHE"
    grep -q '^LABEL=GDCACHE ' /etc/fstab ||
      echo 'LABEL=GDCACHE /mnt/gd-cache ext4 defaults,noatime,nofail,x-systemd.device-timeout=15s 0 2' >>/etc/fstab
    systemctl daemon-reload
    mountpoint -q "$CACHE" || mount "$CACHE"
    if mountpoint -q "$CACHE"; then
      touch "$CACHE/.gd-relay-cache"
      chown gd-relay:gd-relay "$CACHE" "$CACHE/.gd-relay-cache"
      for d in levels audio api; do [ -d "$CACHE/$d" ] && chown gd-relay:gd-relay "$CACHE/$d"; done
      # The system log, the relay's requests included, kept on the drive so a
      # reboot doesn't lose it (it was in memory only): /mnt/gd-cache/journal
      # is bound over /var/log/journal, at most 2 GB. That folder on the SD
      # card is made immutable, so with the drive missing the log stays in
      # memory rather than wearing the card.
      install -d -m 2755 -g systemd-journal "$CACHE/journal"
      install -d -m 2755 -g systemd-journal /var/log/journal
      # The card's own folder, reached through a bind of / that doesn't see
      # the drive mounted over it.
      sd=$(mktemp -d) && mount --bind / "$sd" && {
        chattr +i "$sd/var/log/journal"
        umount "$sd"
      }
      rmdir "$sd"
      grep -q ' /var/log/journal ' /etc/fstab ||
        echo '/mnt/gd-cache/journal /var/log/journal none bind,nofail,x-systemd.requires-mounts-for=/mnt/gd-cache 0 0' >>/etc/fstab
      install -d /etc/systemd/journald.conf.d
      printf '[Journal]\nStorage=persistent\nSystemMaxUse=2G\n' >/etc/systemd/journald.conf.d/gd-relay.conf
      systemctl daemon-reload
      mountpoint -q /var/log/journal || mount /var/log/journal
      systemctl restart systemd-journald
      journalctl --flush
    else
      echo "cache drive: $dev didn't mount"
    fi
  else
    echo "cache drive: none plugged in (an ext4 partition on a USB drive); running without a cache"
  fi
fi

systemctl daemon-reload
systemctl enable gd-relay-setup.service gd-relay-update.timer gd-relay-dashboard.service >/dev/null 2>&1
systemctl start gd-relay-update.timer
# The drive's minder (cache-watch.sh): if the drive drops off USB while the
# Pi runs, it is mounted again once it is back, with no restart.
if [ "$(get CACHE_DRIVE)" != off ]; then
  systemctl enable gd-relay-cache-watch.service >/dev/null 2>&1
  systemctl restart gd-relay-cache-watch.service
else
  systemctl disable --now gd-relay-cache-watch.service >/dev/null 2>&1
fi
systemctl enable gd-relay.service >/dev/null 2>&1
systemctl restart gd-relay.service
systemctl restart gd-relay-dashboard.service

if [ ! -f /etc/gd-relay/ngrok.yml ] || [ ! -s /etc/gd-relay/domain.env ]; then
  status "Not working yet: NGROK_AUTHTOKEN or NGROK_DOMAIN is empty in gd-relay.txt." \
    "Fill them in and start the Pi again."
  exit 0
fi
systemctl enable gd-relay-ngrok.service >/dev/null 2>&1
systemctl restart gd-relay-ngrok.service

# --- Check it from outside ---------------------------------------------------
sleep 15
code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 30 -H 'Origin: https://martijas.github.io' \
  --data 'secret=Wmfd2893gb7&type=0&str=stereo&page=0' "https://$DOMAIN/getGJLevels21.php")
if [ "$code" = 200 ]; then
  status "Working. The relay answers at https://$DOMAIN" \
    "Point the game's hostApi at that address."
else
  status "Started, but a test request through https://$DOMAIN failed (HTTP $code)." \
    "Check NGROK_DOMAIN and NGROK_AUTHTOKEN; the details are in /var/log/gd-relay-setup.log" \
    "and 'journalctl -u gd-relay-ngrok' on the Pi."
  journalctl -u gd-relay-ngrok -n 20 --no-pager
fi
exit 0
