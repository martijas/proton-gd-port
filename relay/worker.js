// The relay every copy of the game reaches RobTop's servers through.
// Browsers won't read boomlings.com's replies from another site, so this
// Cloudflare Worker passes the game's requests on and answers with the header
// that lets them through. It does what server/serve.mjs's /api/robtop-server
// tunnel does, for a host with no server of its own.
//
// It runs on a Raspberry Pi behind ngrok (node-server.mjs, pi/), and the game
// always goes to it (src/online/hostConfig.ts):
//   https://boomlingsrelay.ngrok.app
// RobTop's servers refuse requests from Cloudflare Workers, so it can't run
// there.
//
// The game posts to <hostApi>/<endpoint>.php and fetches songs from
// <hostApi>/audio?url=<song address>.

const ROBTOP = "https://www.boomlings.com/database/";
/** The read-only endpoints the game uses; nothing else is passed on. */
const ENDPOINTS = new Set([
  "getGJLevels21.php",
  "downloadGJLevel22.php",
  "getGJMapPacks21.php",
  "getGJGauntlets21.php",
  "getGJSongInfo.php",
  "getGJUsers20.php",
  "getGJLevelLists.php",
  "getGJComments21.php",
]);
const AUDIO_HOSTS = [/(^|\.)ngfiles\.com$/, /^geometrydashfiles\.b-cdn\.net$/, /^geometrydashcontent\.b-cdn\.net$/];
/**
 * The sites allowed to use the relay: the Pages copy, Proton Catalog (its
 * ngrok address, or a machine on the home network), copies served through
 * CloudFront, and a local dev server.
 * Anything else gets no CORS header, so a browser there can't read the reply.
 */
const ORIGINS = [
  /^https:\/\/martijas\.github\.io$/,
  /^https:\/\/catalog\.ngrok\.app$/,
  // Copies of the page served through Amazon CloudFront.
  /^https:\/\/[a-z0-9-]+\.cloudfront\.net$/,
  /^https?:\/\/localhost(:\d+)?$/,
  /^https?:\/\/127\.0\.0\.1(:\d+)?$/,
  /^https?:\/\/(10(\.\d{1,3}){3}|192\.168(\.\d{1,3}){2}|172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2})(:\d+)?$/,
];
const MAX_FORM_BYTES = 8 * 1024;
const MAX_AUDIO_BYTES = 60 * 1024 * 1024;
const OFFLINE = "The level servers aren't answering right now. Try again in a bit.";

export function corsHeaders(request) {
  const origin = request.headers.get("Origin") ?? "";
  if (!ORIGINS.some((re) => re.test(origin))) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Expose-Headers": "X-Upstream-Status",
    Vary: "Origin",
  };
}

function fail(status, message, cors) {
  return new Response(JSON.stringify({ message }), { status, headers: { "Content-Type": "application/json", ...cors } });
}

async function tunnel(request, endpoint, cors) {
  if (!ENDPOINTS.has(endpoint)) return fail(404, "That isn't something the game asks for.", cors);
  if (request.method !== "POST") return fail(405, "Send the form as a POST.", cors);
  const form = await request.text();
  if (form.length > MAX_FORM_BYTES) return fail(413, "That request is too big.", cors);
  try {
    const upstream = await fetch(ROBTOP + endpoint, {
      method: "POST",
      // The servers refuse browser user agents; the game sends none.
      headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "", Accept: "*/*" },
      body: form,
      signal: AbortSignal.timeout(15_000),
    });
    const text = await upstream.text();
    // A refusal is an HTML page (Cloudflare's) or "error code: …", not a reply.
    // Its status goes back in a header and to the Worker's logs, so a relay
    // that RobTop's side has started turning away says so.
    const refused = !upstream.ok || text.trimStart().startsWith("<") || text.startsWith("error code");
    if (refused) {
      console.error(`${endpoint}: upstream ${upstream.status} ${text.slice(0, 120)}`);
      return fail(502, OFFLINE, { ...cors, "X-Upstream-Status": String(upstream.status) });
    }
    return new Response(text, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...cors } });
  } catch (e) {
    console.error(`${endpoint}: ${e}`);
    return fail(502, OFFLINE, { ...cors, "X-Upstream-Status": "unreachable" });
  }
}

async function audio(raw, cors) {
  let url;
  try {
    url = new URL(raw ?? "");
  } catch {
    return fail(400, "This sound isn't available.", cors);
  }
  url.protocol = "https:";
  if (!AUDIO_HOSTS.some((re) => re.test(url.hostname))) return fail(404, "This sound isn't available.", cors);
  try {
    const upstream = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    const length = Number(upstream.headers.get("content-length") ?? 0);
    if (!upstream.ok || !upstream.body || length > MAX_AUDIO_BYTES) return fail(404, "This sound isn't available.", cors);
    return new Response(upstream.body, {
      headers: {
        "Content-Type": upstream.headers.get("content-type") ?? "application/octet-stream",
        "Cache-Control": "public, max-age=604800",
        ...(length > 0 ? { "Content-Length": String(length) } : {}),
        ...cors,
      },
    });
  } catch {
    return fail(502, OFFLINE, cors);
  }
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const cors = corsHeaders(request);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const name = url.pathname.split("/").filter(Boolean).pop() ?? "";
    if (name === "audio") return audio(url.searchParams.get("url"), cors);
    return tunnel(request, name, cors);
  },
};
