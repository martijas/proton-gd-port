// How whoever hosts this copy of the game set it up: host-config.json beside
// the page, read once at boot. Players can see it (Settings > Server) but not
// change it.
//
// Every copy reaches RobTop's servers the same way: through the relay at
// RELAY (relay/worker.js, running on a Raspberry Pi behind ngrok). Browsers
// can't read boomlings.com's replies from another site, so a copy can't go
// there itself. An older host-config.json's "server" block is ignored.

export interface HostConfig {
  /** Shown under the home screen's play button; empty hides it. */
  hostedBy: string;
}

/** The relay every server request, song and news file goes through. */
export const RELAY = "https://boomlingsrelay.ngrok.app";

export const DEFAULT_HOST_CONFIG: HostConfig = { hostedBy: "" };

let current: HostConfig = DEFAULT_HOST_CONFIG;

/** Turns whatever the file holds into a config; anything unusable falls back to the default. */
export function parseHostConfig(raw: unknown): HostConfig {
  if (!raw || typeof raw !== "object") return DEFAULT_HOST_CONFIG;
  const r = raw as { hostedBy?: unknown };
  const hostedBy = typeof r.hostedBy === "string" ? r.hostedBy.trim().slice(0, 40) : "";
  return { hostedBy };
}

/** Reads host-config.json. A missing or broken file leaves the default in place. */
export async function loadHostConfig(): Promise<HostConfig> {
  try {
    const res = await fetch("host-config.json", { cache: "no-store" });
    current = res.ok ? parseHostConfig(await res.json()) : DEFAULT_HOST_CONFIG;
  } catch {
    current = DEFAULT_HOST_CONFIG;
  }
  return current;
}

export function hostConfig(): HostConfig {
  return current;
}

/** For tests. */
export function setHostConfig(config: HostConfig): void {
  current = config;
}

let base = RELAY;

/** The base every server request is made against, without a trailing slash. */
export function serverBase(): string {
  return base;
}

/** For tools run outside a browser, which may go to another relay or RobTop itself. */
export function setServerBase(url: string): void {
  base = url.replace(/\/+$/, "");
}
