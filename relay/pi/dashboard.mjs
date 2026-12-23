// Status screen for the relay Pi, drawn on its own monitor (tty1) by
// gd-relay-dashboard.service. Top half: whether the relay and ngrok are up,
// the Pi's health, request and error rates, and a per-minute chart. Bottom
// half: requests as they arrive.
//
// It reads the relay's "REQ {...}" and "CACHE {...}" lines (node-server.mjs)
// from the journal,
// so it never touches the relay itself: if this crashes, the relay keeps going.
//
//   node dashboard.mjs              (on the Pi, as the service runs it)
//   node dashboard.mjs --demo       (made-up traffic, to look at it anywhere)

import { spawn, execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import os from "node:os";

const DEMO = process.argv.includes("--demo");
const HOUR = 3600_000;
const MINUTE = 60_000;

/** Requests from the last hour, oldest first, for the rates and the chart. */
const recent = [];
/** The newest requests, for the live list. */
const feed = [];
const FEED_MAX = 200;
const total = { n: 0, err: 0, cached: 0, ms: 0, bytes: 0, first: 0 };
const health = { relay: "…", ngrok: "…", url: "", temp: "", wifi: "", throttled: "" };
/** The relay's last "CACHE {...}" line: whether there's a cache drive, and what's on it. */
let cacheInfo = null;
/** Answered from the cache drive, without downloading from RobTop. */
const fromCache = (r) => r.c === "hit" || r.c === "checked" || r.c === "stale";

// --- input -------------------------------------------------------------------

function add(r) {
  r.err = r.s >= 400 || r.s === 0;
  recent.push(r);
  feed.push(r);
  if (feed.length > FEED_MAX) feed.shift();
  total.n++;
  if (!total.first || r.t < total.first) total.first = r.t;
  if (r.err) total.err++;
  if (fromCache(r)) total.cached++;
  total.ms += r.ms;
  total.bytes += r.b;
}

function onLine(line) {
  const k = line.indexOf("CACHE {");
  if (k >= 0) {
    try {
      cacheInfo = JSON.parse(line.slice(k + 6));
    } catch {}
    return;
  }
  const i = line.indexOf("REQ {");
  if (i < 0) return;
  try {
    const r = JSON.parse(line.slice(i + 4));
    if (typeof r.t === "number" && typeof r.s === "number") add(r);
  } catch {}
}

function followJournal() {
  // The last hour first, so the rates are right straight after a restart.
  const j = spawn("journalctl", ["-u", "gd-relay.service", "-f", "-o", "cat", "--since", "-1h", "--no-pager"], {
    stdio: ["ignore", "pipe", "ignore"],
  });
  let buf = "";
  j.stdout.setEncoding("utf8");
  j.stdout.on("data", (d) => {
    buf += d;
    let n;
    while ((n = buf.indexOf("\n")) >= 0) {
      onLine(buf.slice(0, n));
      buf = buf.slice(n + 1);
    }
  });
  j.on("exit", () => setTimeout(followJournal, 5000));
}

function demoTraffic() {
  const paths = ["/getGJLevels21.php", "/downloadGJLevel22.php", "/getGJSongInfo.php", "/audio", "/getGJUsers20.php"];
  const tags = ["hit", "hit", "hit", "checked", "miss", "miss", "updated", "stale"];
  cacheInfo = { on: true, levels: 18342, songs: 2210, other: 940, bytes: 14.2 * 1024 ** 3, free: 207 * 1024 ** 3, size: 234 * 1024 ** 3 };
  const sites = ["martijas.github.io", "localhost:5199"];
  const one = (t) => {
    const p = paths[Math.floor(Math.random() * paths.length)];
    const bad = Math.random() < 0.04;
    let tag = bad ? "" : tags[Math.floor(Math.random() * tags.length)];
    if (tag === "checked" && p !== "/downloadGJLevel22.php") tag = "hit";
    if (tag === "updated" && p === "/audio") tag = "miss";
    const quick = tag === "hit" || tag === "stale";
    add({
      t, m: "POST", p, s: bad ? 502 : 200, u: bad ? "403" : "", c: tag,
      k: p === "/downloadGJLevel22.php" ? String(Math.floor(Math.random() * 1.2e8)) : p === "/audio" ? Math.floor(Math.random() * 1e6) + ".mp3" : "",
      ms: Math.round((quick ? 4 : tag === "checked" ? 160 : p === "/audio" ? 900 : 180) * (0.5 + Math.random())),
      b: p === "/audio" ? 4e6 + Math.random() * 4e6 : 300 + Math.random() * 20000,
      o: sites[Math.floor(Math.random() * sites.length)],
    });
  };
  for (let t = Date.now() - HOUR; t < Date.now(); t += Math.random() * 40_000) one(t);
  setInterval(() => Math.random() < 0.5 && one(Date.now()), 700);
}

// --- health ------------------------------------------------------------------

function run(cmd, args) {
  return new Promise((resolve) =>
    execFile(cmd, args, { timeout: 4000 }, (err, out) => resolve(err && !out ? "" : String(out).trim())),
  );
}

function read(path) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

async function checkHealth() {
  if (DEMO) {
    Object.assign(health, { relay: "active", ngrok: "active", url: "https://boomlingsrelay.ngrok.app", temp: "48.3°C", wifi: "-52 dBm", throttled: "ok" });
    return;
  }
  health.relay = (await run("systemctl", ["is-active", "gd-relay.service"])) || "unknown";
  health.ngrok = (await run("systemctl", ["is-active", "gd-relay-ngrok.service"])) || "unknown";
  try {
    const res = await fetch("http://127.0.0.1:4040/api/tunnels", { signal: AbortSignal.timeout(3000) });
    const j = await res.json();
    health.url = j.tunnels?.[0]?.public_url ?? "";
  } catch {
    health.url = "";
  }
  const t = Number(read("/sys/class/thermal/thermal_zone0/temp"));
  health.temp = t ? (t / 1000).toFixed(1) + "°C" : "";
  const w = read("/proc/net/wireless").split("\n").find((l) => l.trim().startsWith("wlan0:"));
  health.wifi = w ? Math.round(parseFloat(w.trim().split(/\s+/)[3])) + " dBm" : "cable";
  // Pi firmware: bit 0 = under-voltage now, bit 16 = under-voltage since boot.
  const th = await run("vcgencmd", ["get_throttled"]);
  const v = parseInt(th.split("=")[1] ?? "", 16);
  health.throttled = Number.isNaN(v) ? "" : v & 1 ? "LOW VOLTAGE" : v & 0x10000 ? "dipped since boot" : "ok";
}

// --- drawing -----------------------------------------------------------------

const ESC = "\x1b[";
const c = {
  reset: ESC + "0m", bold: ESC + "1m", dim: ESC + "2m",
  red: ESC + "31m", green: ESC + "32m", yellow: ESC + "33m", blue: ESC + "34m", cyan: ESC + "36m", white: ESC + "37m",
  inv: ESC + "7m",
};
const visible = (s) => s.replace(/\x1b\[[0-9;]*m/g, "");
function fit(s, w) {
  // Cut to w visible characters, keeping colour codes.
  let out = "", n = 0;
  for (let i = 0; i < s.length && n < w; i++) {
    if (s[i] === "\x1b") {
      const end = s.indexOf("m", i);
      out += s.slice(i, end + 1);
      i = end;
    } else {
      out += s[i];
      n++;
    }
  }
  return out + " ".repeat(Math.max(0, w - n)) + c.reset;
}
const pad = (s, w) => String(s).padStart(w);
const padR = (s, w) => String(s).slice(0, w).padEnd(w);

function bytes(n) {
  if (n < 1024) return Math.round(n) + " B";
  if (n < 1024 ** 2) return (n / 1024).toFixed(1) + " KB";
  if (n < 1024 ** 3) return (n / 1024 ** 2).toFixed(1) + " MB";
  return (n / 1024 ** 3).toFixed(2) + " GB";
}
function duration(ms) {
  const s = Math.floor(ms / 1000), d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m ${s % 60}s`;
}
const clock = (t) => new Date(t).toTimeString().slice(0, 8);
const state = (s) => (s === "active" ? c.green + "● running" : s === "activating" ? c.yellow + "● starting" : c.red + "● " + s) + c.reset;
const statusColour = (s) => (s >= 500 || s === 0 ? c.red : s >= 400 ? c.yellow : c.green);

function stats(ms) {
  const from = Date.now() - ms;
  let n = 0, err = 0, sum = 0, b = 0, cached = 0;
  const times = [];
  for (let i = recent.length - 1; i >= 0 && recent[i].t >= from; i--) {
    const r = recent[i];
    n++;
    if (r.err) err++;
    if (fromCache(r)) cached++;
    sum += r.ms;
    b += r.b;
    times.push(r.ms);
  }
  times.sort((x, y) => x - y);
  return { n, err, cached, avg: n ? Math.round(sum / n) : 0, p95: n ? times[Math.min(n - 1, Math.floor(n * 0.95))] : 0, b };
}

/** A bar of width w for an error rate; full at 20 %, green / yellow / red. */
function rateBar(frac, w) {
  const fill = frac > 0 ? Math.max(1, Math.round(Math.min(1, frac * 5) * w)) : 0;
  const col = frac >= 0.1 ? c.red : frac >= 0.02 ? c.yellow : c.green;
  return col + "█".repeat(fill) + c.dim + "░".repeat(w - fill) + c.reset;
}

/** Requests per minute for the last `cols` minutes, errors in red, `rows` tall. */
function chart(cols, rows) {
  const now = Date.now();
  const ok = new Array(cols).fill(0), bad = new Array(cols).fill(0);
  for (let i = recent.length - 1; i >= 0; i--) {
    const k = cols - 1 - Math.floor((now - recent[i].t) / MINUTE);
    if (k < 0) break;
    if (recent[i].err) bad[k]++;
    else ok[k]++;
  }
  const peak = Math.max(1, ...ok.map((v, i) => v + bad[i]));
  const lines = [];
  for (let row = rows; row >= 1; row--) {
    let line = "";
    for (let k = 0; k < cols; k++) {
      const cutoff = (row / rows) * peak, step = peak / rows;
      const all = ok[k] + bad[k];
      const cell = all >= cutoff ? "█" : all > cutoff - step ? "▄" : " ";
      // Red where this cell is within the errors' share of the column.
      line += (bad[k] && cutoff - step < bad[k] ? c.red : c.cyan) + cell;
    }
    lines.push(line + c.reset);
  }
  return { lines, peak };
}

/** Where a request's answer came from, 20 wide. */
function source(r) {
  const [col, text] = r.u ? [c.red, `RobTop ${r.u}`]
    : { hit: [c.green, "cache"], checked: [c.green, "cache, checked"], stale: [c.yellow, "cache, RobTop down"],
        miss: [c.cyan, "RobTop, kept"], updated: [c.cyan, "RobTop, newer"] }[r.c] ?? [c.dim, r.err ? "–" : "RobTop"];
  return col + padR("  " + text, 20) + c.reset;
}

/** The cache drive: on or off, what it holds, and how much room is left. */
function cacheLine() {
  if (!cacheInfo) return c.dim + "Cache …" + c.reset;
  if (!cacheInfo.on) return `Cache ${c.yellow}○ off${c.reset}  ${c.dim}no cache drive. One used here before reconnects when plugged in; a new one (ext4) needs REBOOT${c.reset}`;
  const used = cacheInfo.size ? 1 - cacheInfo.free / cacheInfo.size : 0;
  const h = stats(HOUR);
  return (
    `Cache ${c.green}● on${c.reset}   ${cacheInfo.levels.toLocaleString("en-US")} ${c.dim}levels${c.reset}  ${cacheInfo.songs.toLocaleString("en-US")} ${c.dim}songs${c.reset}  ` +
    `${cacheInfo.other.toLocaleString("en-US")} ${c.dim}other${c.reset}  ${bytes(cacheInfo.bytes)} ${c.dim}kept${c.reset}   ` +
    `${(used >= 0.95 ? c.red : "") + bytes(cacheInfo.free) + c.reset} ${c.dim}free of${c.reset} ${bytes(cacheInfo.size)}   ` +
    `${c.green}${h.n ? Math.round((h.cached / h.n) * 100) + "%" : "–"}${c.reset} ${c.dim}from cache (last hour)${c.reset}`
  );
}

function draw() {
  const W = process.stdout.columns || 120, H = process.stdout.rows || 40;
  // Forget what's older than the chart and the hour figures need.
  const keep = Date.now() - HOUR - MINUTE;
  while (recent.length && recent[0].t < keep) recent.shift();

  const out = [];
  const line = (s = "") => out.push(fit(s, W));
  const rule = (title) => line(c.dim + "── " + c.reset + c.bold + title + c.reset + c.dim + " " + "─".repeat(Math.max(0, W - title.length - 4)));

  line(c.inv + c.bold + fit(` Geometry Dash relay   ${health.url || "(no public address)"}`, W - 20) + c.inv + c.bold + pad(new Date().toLocaleString("en-GB", { hour12: false }).replace(",", ""), 19) + " ");
  line(
    `Relay ${state(health.relay)}   ngrok ${state(health.ngrok)}   ` +
      `${c.dim}Pi up${c.reset} ${duration(os.uptime() * 1000)}   ${c.dim}CPU${c.reset} ${health.temp}   ` +
      `${c.dim}Memory${c.reset} ${Math.round((1 - os.freemem() / os.totalmem()) * 100)}%   ${c.dim}Wi-Fi${c.reset} ${health.wifi}   ` +
      `${c.dim}Power${c.reset} ${health.throttled === "ok" ? c.green + "ok" : c.yellow + health.throttled}${c.reset}`,
  );
  line(cacheLine());
  line();

  const barW = Math.max(10, Math.min(40, W - 102));
  line(c.dim + padR("", 14) + pad("requests", 9) + pad("errors", 9) + "  " + padR("error rate", barW + 8) + pad("cached", 9) + pad("avg", 8) + pad("p95", 8) + pad("data", 11) + c.reset);
  for (const [label, w] of [["last minute", stats(MINUTE)], ["last 10 min", stats(10 * MINUTE)], ["last hour", stats(HOUR)]]) {
    const rate = w.n ? w.err / w.n : 0;
    line(
      padR(label, 14) + pad(w.n, 9) + (w.err ? c.red : "") + pad(w.err, 9) + c.reset + "  " + rateBar(rate, barW) + pad((rate * 100).toFixed(1) + "%", 8) +
        c.green + pad(w.n ? Math.round((w.cached / w.n) * 100) + "%" : "–", 9) + c.reset + pad(w.n ? w.avg + "ms" : "–", 8) + pad(w.n ? w.p95 + "ms" : "–", 8) + pad(bytes(w.b), 11),
    );
  }
  const allRate = total.n ? total.err / total.n : 0;
  line(
    c.dim + padR(total.first ? "since " + clock(total.first) : "in total", 14) + c.reset + pad(total.n, 9) + pad(total.err, 9) + "  " + rateBar(allRate, barW) + pad((allRate * 100).toFixed(1) + "%", 8) +
      c.green + pad(total.n ? Math.round((total.cached / total.n) * 100) + "%" : "–", 9) + c.reset + pad(total.n ? Math.round(total.ms / total.n) + "ms" : "–", 8) + pad("", 8) + pad(bytes(total.bytes), 11),
  );
  line();

  // The chart and the list share what's left; the chart gets a third of it.
  const free = H - out.length - 4;
  const chartRows = Math.max(3, Math.min(10, Math.floor(free / 3)));
  const cols = Math.min(60, W - 8);
  const { lines, peak } = chart(cols, chartRows);
  rule(`Requests per minute, last ${cols} minutes (peak ${peak}, errors in red)`);
  for (const l of lines) line("  " + l);
  line(c.dim + "  " + padR(`-${cols}m`, cols - 3) + "now" + c.reset);

  rule("Live requests" + (paused ? c.yellow + "  (paused — type RESUME)" : ""));
  line(c.dim + padR("time", 10) + padR("endpoint", 34) + pad("result", 7) + padR("  answered from", 20) + pad("took", 9) + pad("size", 11) + "   site" + c.reset);
  // Below the list: the last command's answer, then the command line.
  const answer = message.lines.slice(-Math.max(0, Math.min(10, H - out.length - 6)));
  const rows = H - out.length - (answer.length ? answer.length + 1 : 0) - 2;
  const shown = paused ? feed.slice(0, pausedAt) : feed;
  for (const r of shown.slice(-Math.max(0, rows))) {
    const sc = statusColour(r.s);
    line(
      c.dim + padR(clock(r.t), 10) + c.reset + padR(r.p.replace(/^\//, "").replace(/\.php$/, "") + (r.k ? c.dim + " " + r.k + c.reset : ""), 34 + (r.k ? c.dim.length + c.reset.length : 0)) +
        sc + pad(r.s, 7) + c.reset + source(r) + (r.ms > 3000 ? c.yellow : "") + pad(r.ms + "ms", 9) + c.reset +
        pad(bytes(r.b), 11) + c.dim + "   " + (r.o || "-") + (r.a ? c.yellow + "  (closed early)" : "") + c.reset,
    );
  }
  while (out.length < H - 2 - (answer.length ? answer.length + 1 : 0)) line();
  if (answer.length) {
    rule(message.title);
    for (const l of answer) line("  " + l);
  }
  line(c.dim + "─".repeat(W));
  const hint = typed ? "" : c.dim + "type HELP for commands" + c.reset;
  line(c.bold + c.cyan + "relay> " + c.reset + c.bold + typed + c.reset + c.inv + " " + c.reset + " " + hint);

  // Home, draw over the old frame (no flicker), no trailing newline.
  process.stdout.write(ESC + "H" + out.slice(0, H).join("\n"));
  spin();
}

// A spinner in the bottom-right corner: shows at a glance that the screen is
// live, not frozen. Second-to-last column, so the console never wraps.
const SPINNER = ["|", "/", "-", "\\"];
function spin() {
  const W = process.stdout.columns || 120, H = process.stdout.rows || 40;
  const frame = SPINNER[Math.floor(Date.now() / 250) % SPINNER.length];
  process.stdout.write(ESC + `${H};${W - 1}H` + c.cyan + frame + c.reset);
}

// --- commands ----------------------------------------------------------------
//
// Typed on the Pi's own keyboard. The service's user may only start, stop and
// restart the relay's own services and reboot or power off the Pi (granted in
// /etc/polkit-1/rules.d/50-gd-relay-dashboard.rules); everything else here only
// reads.

let typed = "";
let paused = false, pausedAt = 0;
const message = { title: "", lines: [] };
let confirm = null;
const UNITS = { relay: "gd-relay.service", ngrok: "gd-relay-ngrok.service" };

function say(title, lines) {
  message.title = title;
  message.lines = Array.isArray(lines) ? lines : String(lines).split("\n");
  draw();
}

const HELP = [
  `${c.bold}STATUS${c.reset}                      services, public address, network`,
  `${c.bold}START${c.reset} / ${c.bold}STOP${c.reset} / ${c.bold}RESTART${c.reset} [RELAY|NGROK]   the relay, ngrok, or both`,
  `${c.bold}TEST${c.reset}                        search for a level through the public address`,
  `${c.bold}CACHE${c.reset}                       what the cache drive holds and how it's doing`,
  `${c.bold}UPDATE${c.reset}                      fetch the latest relay from GitHub now`,
  `${c.bold}LOGS${c.reset} [RELAY|NGROK|SETUP|UPDATE]  the last lines a service logged`,
  `${c.bold}PAUSE${c.reset} / ${c.bold}RESUME${c.reset}              freeze or unfreeze the request list`,
  `${c.bold}RESET${c.reset}                       zero the totals      ${c.bold}CLEAR${c.reset}  hide this box (or Esc)`,
  `${c.bold}REBOOT${c.reset} / ${c.bold}SHUTDOWN${c.reset}           type twice to confirm`,
];

async function systemctl(verb, units) {
  if (DEMO) return "";
  const out = await new Promise((resolve) =>
    execFile("systemctl", [verb, "--no-ask-password", ...units], { timeout: 30_000 }, (err, so, se) => resolve(err ? String(se || err.message).trim() : "")),
  );
  return out;
}

async function command(raw) {
  const [cmd = "", arg = ""] = raw.trim().toLowerCase().split(/\s+/);
  if (!cmd) return;
  if (confirm && cmd !== confirm) confirm = null;
  switch (cmd) {
    case "help":
    case "?":
      return say("Commands", HELP);
    case "clear":
      return say("", []);
    case "pause":
      paused = true;
      pausedAt = feed.length;
      return say("", []);
    case "resume":
      paused = false;
      return say("", []);
    case "reset":
      Object.assign(total, { n: 0, err: 0, cached: 0, ms: 0, bytes: 0, first: 0 });
      recent.length = 0;
      return say("Reset", "Totals, rates and the chart start again from now.");
    case "start":
    case "stop":
    case "restart": {
      const which = arg ? [arg] : ["relay", "ngrok"];
      if (which.some((w) => !UNITS[w])) return say("Not sure what to " + cmd, `Use ${cmd.toUpperCase()}, ${cmd.toUpperCase()} RELAY or ${cmd.toUpperCase()} NGROK.`);
      say(cmd[0].toUpperCase() + cmd.slice(1), `${cmd === "stop" ? "Stopping" : cmd === "start" ? "Starting" : "Restarting"} ${which.join(" and ")}…`);
      const err = await systemctl(cmd, which.map((w) => UNITS[w]));
      await checkHealth();
      return say(
        cmd[0].toUpperCase() + cmd.slice(1),
        err ? c.red + "That didn't work: " + c.reset + err : which.map((w) => `${w}: ${state(health[w])}`).join("   "),
      );
    }
    case "cache": {
      if (!cacheInfo || !cacheInfo.on)
        return say("Cache", [
          `${c.yellow}Off:${c.reset} no cache drive. Levels and songs come from RobTop every time.`,
          "A drive used here before reconnects within a minute of being plugged in. If it dropped out by",
          "itself, check its cable and power.",
          "A new drive: plug one with an ext4 partition into the Pi and type REBOOT. Nothing on it is erased.",
        ]);
      const hour = stats(HOUR);
      const by = (tag) => recent.filter((r) => r.c === tag).length;
      const kinds = ["hit", "checked", "stale", "miss", "updated"].map(by);
      return say("Cache", [
        `Drive    /mnt/gd-cache, ${bytes(cacheInfo.free)} free of ${bytes(cacheInfo.size)}`,
        `Holding  ${cacheInfo.levels.toLocaleString("en-US")} levels, ${cacheInfo.songs.toLocaleString("en-US")} songs and sounds, ${cacheInfo.other.toLocaleString("en-US")} searches and lists: ${bytes(cacheInfo.bytes)}`,
        `Last hour  ${hour.n ? Math.round((hour.cached / hour.n) * 100) : 0}% from the cache: ${kinds[0]} straight away, ${kinds[1]} after checking the version with RobTop, ${kinds[2]} while RobTop was down`,
        `           ${kinds[3]} downloaded from RobTop and kept, ${kinds[4]} replaced by a newer version`,
        `${c.dim}A kept level is sent once its version is confirmed as the newest; songs are kept for good. When the drive gets`,
        `nearly full, the songs played longest ago make room.${c.reset}`,
      ]);
    }
    case "status": {
      await checkHealth();
      const addrs = Object.entries(os.networkInterfaces())
        .flatMap(([n, list]) => (list ?? []).filter((a) => a.family === "IPv4" && !a.internal).map((a) => `${a.address} (${n})`));
      const next = DEMO ? "tomorrow 04:00" : (await run("systemctl", ["show", "gd-relay-update.timer", "-p", "NextElapseUSecRealtime", "--value"])) || "unknown";
      return say("Status", [
        `Relay  ${state(health.relay)}    ngrok  ${state(health.ngrok)}`,
        `Public address   ${health.url || c.yellow + "none (ngrok isn't connected)" + c.reset}`,
        `On this network  ${addrs.join(", ") || c.yellow + "no connection" + c.reset}    Wi-Fi ${health.wifi}`,
        `Next update      ${next}`,
        `Pi               up ${duration(os.uptime() * 1000)}, CPU ${health.temp}, power ${health.throttled}`,
      ]);
    }
    case "test": {
      const url = health.url || "https://boomlingsrelay.ngrok.app";
      say("Test", `Searching for "stereo" through ${url}…`);
      const t0 = performance.now();
      try {
        const res = await fetch(url + "/getGJLevels21.php", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: "https://martijas.github.io" },
          body: "secret=Wmfd2893gb7&type=0&str=stereo&page=0",
          signal: AbortSignal.timeout(20_000),
        });
        const text = await res.text();
        const ms = Math.round(performance.now() - t0);
        const name = /(?:^|:)2:([^:]+)/.exec(text)?.[1];
        return say("Test", res.ok && name
          ? `${c.green}Working.${c.reset} Found "${name}" in ${ms}ms.`
          : `${c.red}Not working:${c.reset} answer ${res.status}${res.headers.get("x-upstream-status") ? ", RobTop answered " + res.headers.get("x-upstream-status") : ""} after ${ms}ms.`);
      } catch (e) {
        return say("Test", `${c.red}Not working:${c.reset} ${e.name === "TimeoutError" ? "no answer in 20 seconds" : e.message}.`);
      }
    }
    case "update":
      if (DEMO) return say("Update", "Started. The relay restarts by itself if anything changed.");
      {
        const err = await systemctl("start", ["--no-block", "gd-relay-update.service"]);
        return say("Update", err ? c.red + "That didn't work: " + c.reset + err : "Started. Type LOGS UPDATE in a minute to see what it did.");
      }
    case "logs": {
      const unit = { relay: "gd-relay.service", ngrok: "gd-relay-ngrok.service", setup: "gd-relay-setup.service", update: "gd-relay-update.service", "": "gd-relay.service" }[arg];
      if (!unit) return say("Logs", "Use LOGS, LOGS RELAY, LOGS NGROK, LOGS SETUP or LOGS UPDATE.");
      if (DEMO) return say(`Logs: ${unit}`, ["relay listening on http://127.0.0.1:8787"]);
      const out = await run("journalctl", ["-u", unit, "-n", "40", "-o", "short", "--no-pager", "--grep", "^(?!REQ )"]);
      return say(`Logs: ${unit} (Esc to hide)`, out.split("\n").slice(-10).map((l) => l.slice(0, (process.stdout.columns || 120) - 4)));
    }
    case "reboot":
    case "shutdown": {
      if (confirm !== cmd) {
        confirm = cmd;
        setTimeout(() => confirm === cmd && (confirm = null), 15_000);
        return say(cmd === "reboot" ? "Reboot" : "Shut down", `${c.yellow}Type ${cmd.toUpperCase()} again within 15 seconds to confirm.${c.reset}` +
          (cmd === "shutdown" ? " It stays off until you unplug it and plug it back in." : ""));
      }
      confirm = null;
      say(cmd === "reboot" ? "Reboot" : "Shut down", cmd === "reboot" ? "Restarting the Pi…" : "Shutting down. Wait for the green light to stop before unplugging.");
      if (!DEMO) await systemctl(cmd === "reboot" ? "reboot" : "poweroff", []);
      return;
    }
    default:
      return say("Unknown command", `"${raw.trim()}" isn't a command. Type HELP for the list.`);
  }
}

function onKey(data) {
  // Arrow and function keys arrive as ESC + more; only a lone ESC means Esc.
  if (data.length > 1 && data[0] === "\x1b") return;
  for (const ch of data) {
    if (ch === "\r" || ch === "\n") {
      const line = typed;
      typed = "";
      command(line).catch((e) => say("Error", String(e.message ?? e)));
    } else if (ch === "\x7f" || ch === "\b") typed = typed.slice(0, -1);
    else if (ch === "\x15") typed = "";
    else if (ch === "\x1b") {
      typed = "";
      say("", []);
    } else if (ch === "\x03") {
      if (DEMO) restore();
      typed = "";
    } else if (ch >= " " && typed.length < 60) typed += ch;
  }
  draw();
}

// --- start -------------------------------------------------------------------

// Hide the cursor and stop the console blanking the screen after 10 minutes.
process.stdout.write(ESC + "?25l" + ESC + "9;0]" + ESC + "2J");
const restore = () => {
  if (process.stdin.isTTY) process.stdin.setRawMode(false);
  process.stdout.write(ESC + "?25h" + ESC + "0m" + ESC + "2J" + ESC + "H");
  process.exit(0);
};
process.on("SIGINT", restore);
process.on("SIGTERM", restore);
if (process.stdin.isTTY) {
  process.stdin.setRawMode(true);
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", onKey);
}

if (DEMO) demoTraffic();
else followJournal();
checkHealth();
setInterval(checkHealth, 5000);
setInterval(draw, 1000);
setInterval(spin, 250);
process.stdout.on("resize", () => process.stdout.write(ESC + "2J"));
draw();
