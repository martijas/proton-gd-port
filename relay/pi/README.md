# The relay on a Raspberry Pi

The GitHub Pages copy of the game can't reach RobTop's servers itself:
boomlings.com refuses browsers, and it also refuses Cloudflare Workers, so
`../worker.js` can't run on Cloudflare. This runs the same relay on a
Raspberry Pi at home, which RobTop's servers answer like any home connection.
ngrok carries the Pages copy's requests to it at a fixed address.

Any Pi that runs 64-bit Raspberry Pi OS works: a Pi 3 with 1 GB is plenty.

## Setting it up

1. **Flash the image** `gd-relay-pi3-<date>.img.xz` to a microSD card (8 GB or
   more) with Raspberry Pi Imager: *Choose OS > Use custom*, pick the file.
   When it offers OS customisation, choose **No**. The image sets itself up,
   and Imager's settings would replace that.
2. **Fill in `gd-relay.txt`.** After flashing, take the card out and put it
   back in. A drive called **bootfs** appears; open `gd-relay.txt` there and
   fill in:
   - `NGROK_AUTHTOKEN`: from dashboard.ngrok.com > *Your Authtoken*.
   - `NGROK_DOMAIN`: your reserved domain, such as `my-relay.ngrok.app`.
   - `WIFI_NAME`, `WIFI_PASSWORD`, `WIFI_COUNTRY`, unless the Pi is on a
     cable. A Pi 3 Model B only sees 2.4 GHz Wi-Fi.
   - Optionally `SSH_PUBLIC_KEY`, to log in as `relay` over your network.
3. **Start the Pi** with the card in. The first start takes about 10 minutes:
   it installs Node.js and ngrok and starts the relay. After that it starts by
   itself whenever the Pi has power. **While the green light beats like a
   heart, it is still setting up: don't unplug it until that stops.** Pulling
   the power while it writes to the card can wipe a file there.
4. **Check it.** Open `https://<your domain>/getGJLevels21.php` in a browser.
   *That request is a POST* means the relay is up. You can also read
   `gd-relay-status.txt` on the bootfs drive (turn the Pi off first), which
   says whether it works and what to fix if it doesn't.

Then set `hostApi` in `.github/pages/host-config.json` to
`https://<your domain>` and push.

## What runs on the Pi

- `gd-relay.service`: `node-server.mjs` running `worker.js` on
  127.0.0.1:8787, so only ngrok on the Pi can reach it.
- `gd-relay-ngrok.service`: ngrok, passing your domain to port 8787.
- The cache (`../cache.mjs`): levels, songs and recent answers kept on a
  USB drive mounted at `/mnt/gd-cache` (setup finds an ext4 partition on a
  USB drive and labels it `GDCACHE`; nothing on it is erased). A kept level
  is sent again once its version is confirmed as the newest (from a recent
  search, or a one-level listing from RobTop), and downloaded again when a
  newer one is out. Without a drive the relay runs uncached.
- `gd-relay-cache-watch.service` (`cache-watch.sh`): checks every 20 s that
  the cache drive still answers. If it drops off USB while the Pi runs, the
  dead mount is cleared, the relay carries on uncached, the drive's USB port
  is switched off and on, and the drive is mounted again once it is back,
  with no restart. What the kernel said when it dropped is kept in
  `/var/log/gd-relay-cache-drive.log` on the SD card.
- `gd-relay-update.timer`: once a day, fetches `worker.js`,
  `node-server.mjs` and `cache.mjs` from this repository's `main` and updates ngrok. A
  version that doesn't load is not swapped in.
- `gd-relay-setup.service`: reads `gd-relay.txt` at every start, so a change
  there (new Wi-Fi, new token) takes effect at the next start. Once it has
  stored the Wi-Fi password and the token on the Pi, it replaces them in the
  file with `(saved)`.

Both services run as throwaway users with no access to the rest of the system.
Debian's security updates install by themselves.

## Rebuilding the image

```sh
python3 -m venv venv && venv/bin/pip install pyfatfs "setuptools<81"
venv/bin/python build-image.py <raspios-trixie-arm64-lite.img.xz> gd-relay-pi3-<date>.img.xz
```

It copies the official Raspberry Pi OS Lite (64-bit) image and writes this
folder's files into its boot partition; the system partition is untouched.
