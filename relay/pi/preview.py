#!/usr/bin/env python3
"""Preview the relay Pi's status screen on this machine, with made-up traffic.

Opens a terminal window the size of the Pi's console and runs dashboard.mjs
in demo mode there: the same code the Pi runs, fed demo requests instead of
the relay's log. Close the window or press Ctrl+C to stop.

    python3 relay/pi/preview.py              # 1080p monitor (192 x 54)
    python3 relay/pi/preview.py --monitor 720p
    python3 relay/pi/preview.py --here       # in this terminal, at its size

The Pi draws with the Uni2-TerminusBold 20x10 console font, so a 1920 x 1080
monitor shows 192 x 54 characters and a 1280 x 720 one 128 x 36.
"""
import argparse
import os
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
DASHBOARD = os.path.join(HERE, "dashboard.mjs")
SIZES = {"1080p": (192, 54), "900p": (160, 45), "768p": (136, 38), "720p": (128, 36)}
TERMINALS = ["gnome-terminal", "kitty", "alacritty", "konsole", "xfce4-terminal", "foot", "xterm"]


def terminal_command(term, cols, rows, cmd):
    if term == "gnome-terminal":
        return [term, f"--geometry={cols}x{rows}", "--title=Relay status preview", "--wait", "--", *cmd]
    if term == "kitty":
        return [term, "-o", f"initial_window_width={cols}c", "-o", f"initial_window_height={rows}c", "--title", "Relay status preview", *cmd]
    if term == "alacritty":
        return [term, "-o", f"window.dimensions.columns={cols}", "-o", f"window.dimensions.lines={rows}", "-T", "Relay status preview", "-e", *cmd]
    if term == "konsole":
        return [term, "-p", f"TerminalColumns={cols}", "-p", f"TerminalRows={rows}", "-e", *cmd]
    if term == "xfce4-terminal":
        return [term, f"--geometry={cols}x{rows}", "--title=Relay status preview", "-x", *cmd]
    if term == "foot":
        return [term, f"--window-size-chars={cols}x{rows}", "--title=Relay status preview", *cmd]
    return [term, "-geometry", f"{cols}x{rows}", "-T", "Relay status preview", "-e", *cmd]


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--monitor", choices=SIZES, default="1080p", help="the Pi's monitor resolution (default 1080p)")
    ap.add_argument("--here", action="store_true", help="run in this terminal instead of opening a window")
    args = ap.parse_args()

    node = shutil.which("node")
    if not node:
        sys.exit("This needs Node.js (the dashboard is the same script the Pi runs).")
    cmd = [node, DASHBOARD, "--demo"]

    if args.here:
        try:
            subprocess.run(cmd)
        except KeyboardInterrupt:
            pass
        return

    cols, rows = SIZES[args.monitor]
    term = next((t for t in TERMINALS if shutil.which(t)), None)
    if not term:
        print("No terminal program found; showing it here instead.")
        subprocess.run(cmd)
        return
    print(f"Opening a {cols} x {rows} {term} window, as a {args.monitor} monitor shows it. Close it to stop.")
    subprocess.run(terminal_command(term, cols, rows, cmd))


if __name__ == "__main__":
    main()
