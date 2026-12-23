#!/usr/bin/env python3
"""Builds the Raspberry Pi relay image: the official Raspberry Pi OS Lite
(64-bit) with this folder's setup written into its boot partition. No root
needed: the boot partition is FAT, edited in place with pyfatfs.

  python3 -m venv venv && venv/bin/pip install pyfatfs "setuptools<81"
  venv/bin/python build-image.py <raspios-lite-arm64.img(.xz)> <out.img.xz>

Flash the result like any Pi image, then fill in gd-relay.txt on the card's
bootfs drive (see README.md).
"""
import lzma, os, shutil, struct, subprocess, sys, tempfile
import warnings
warnings.filterwarnings("ignore")
from pyfatfs.PyFatFS import PyFatFS

HERE = os.path.dirname(os.path.abspath(__file__))
RELAY = os.path.dirname(HERE)
ON_CARD = {  # path on the boot partition: file here
    "/user-data": "user-data",
    "/gd-relay.txt": "gd-relay.txt",
    "/gd-relay/setup.sh": "setup.sh",
    "/gd-relay/update.sh": "update.sh",
    "/gd-relay/gd-relay.service": "gd-relay.service",
    "/gd-relay/gd-relay-ngrok.service": "gd-relay-ngrok.service",
    "/gd-relay/gd-relay-setup.service": "gd-relay-setup.service",
    "/gd-relay/gd-relay-update.service": "gd-relay-update.service",
    "/gd-relay/gd-relay-update.timer": "gd-relay-update.timer",
    "/gd-relay/gd-relay-dashboard.service": "gd-relay-dashboard.service",
    "/gd-relay/50-gd-relay-dashboard.rules": "50-gd-relay-dashboard.rules",
    "/gd-relay/dashboard.mjs": "dashboard.mjs",
    "/gd-relay/cache-watch.sh": "cache-watch.sh",
    "/gd-relay/gd-relay-cache-watch.service": "gd-relay-cache-watch.service",
    "/gd-relay/worker.js": "../worker.js",
    "/gd-relay/node-server.mjs": "../node-server.mjs",
    "/gd-relay/cache.mjs": "../cache.mjs",
}


def boot_partition(img):
    """(offset, size) in bytes of the first partition, from the MBR."""
    with open(img, "rb") as f:
        mbr = f.read(512)
    assert mbr[510:512] == b"\x55\xaa", "no partition table"
    entry = mbr[446:462]
    ptype = entry[4]
    assert ptype in (0x0B, 0x0C, 0x0E), f"first partition isn't FAT (type {ptype:#x})"
    start, sectors = struct.unpack("<II", entry[8:16])
    return start * 512, sectors * 512


def main(base, out):
    with tempfile.TemporaryDirectory() as tmp:
        img = os.path.join(tmp, "gd-relay.img")
        if base.endswith(".xz"):
            with lzma.open(base) as src, open(img, "wb") as dst:
                shutil.copyfileobj(src, dst, 1 << 22)
        else:
            shutil.copyfile(base, img)
        off, size = boot_partition(img)
        fat = os.path.join(tmp, "boot.fat")
        with open(img, "rb") as f, open(fat, "wb") as g:
            f.seek(off)
            g.write(f.read(size))
        fs = PyFatFS(fat)
        if not fs.exists("/gd-relay"):
            fs.makedir("/gd-relay")
        for dest, rel in ON_CARD.items():
            with open(os.path.join(HERE, rel), "rb") as src:
                data = src.read().replace(b"\r\n", b"\n")
            if fs.exists(dest):
                fs.remove(dest)
            with fs.openbin(dest, "w") as f:
                f.write(data)
        fs.close()
        # Read it all back, so a bad write fails here and not on the Pi.
        fs = PyFatFS(fat, read_only=True)
        for dest, rel in ON_CARD.items():
            with open(os.path.join(HERE, rel), "rb") as src:
                want = src.read().replace(b"\r\n", b"\n")
            assert fs.readbytes(dest) == want, f"{dest} didn't write back intact"
        fs.close()
        with open(fat, "rb") as g, open(img, "r+b") as f:
            f.seek(off)
            f.write(g.read())
        print("compressing…", flush=True)
        subprocess.run(["xz", "-T0", "-6", "-f", "-k", img], check=True)
        shutil.move(img + ".xz", out)
    print(out)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
