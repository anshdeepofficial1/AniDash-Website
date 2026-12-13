// AniDash media relay for Cloudflare Workers (single file, no imports).
//
// Replaces the Vercel /api/media relay so HLS playlists, segments, MP4 files
// and subtitles never consume Vercel Fast Origin Transfer.
//
// Security model: the Worker is NOT an open proxy. Every request must carry a
// token minted by the AniDash server (HMAC-SHA256, expiring) that pins the
// upstream URL and the few playback headers. Upstream hosts must also be on a
// fixed HTTPS allow-list, redirects are re-validated, and sizes are capped.
//
// Required secret : MEDIA_SIGNING_KEY   (same value as the Vercel env var)
// Optional vars   : ANIDASH_WEB_ORIGIN  (comma separated allowed web origins)
//                   MEDIA_TOKEN_TTL     (seconds for child URLs, default 21600)

export const ALLOWED_HOSTS = [
  "neko.justanime.to", "core.justanime.to", "justanime.to", "nexabloom.top",
  "give6beforegtav.site", "megaplay.buzz", "zokoanime.video", "animegg.org",
  "vidcache.net", "echovideo.to", "megavid.se", "animex.one",
  "kwik.cx", "kwik.si", "kwik.to", "kwik.li",
  "megacloud.blog", "megacloud.tv", "rapid-cloud.co", "rapid-cloud.ru",
  "vidnest.fun", "norami.top", "kryntal.top", "akirax.buzz", "vid-tube.site",
  "mega-cloud.top", "animetsu.cc", "animetsu.live", "animetsu.net",
  "owocdn.top", "uwucdn.top", "padorupado.ru", "roburnt10.store"
];
const STREAM_PROXY_HOST = "neko.justanime.to";
const MAX_TOKEN_LENGTH = 6000;
const MAX_PLAYLIST_BYTES = 2 * 1024 * 1024;
const MAX_BODY_BYTES = 300 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 12000;
const RATE_LIMIT_PER_MINUTE = 900; // per client IP, per isolate (best effort)

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function allowedHost(hostname) {
  const host = String(hostname || "").toLowerCase();
  if (!host || /^[0-9.]+$/.test(host) || host.includes(":")) return false; // no IP literals
  return ALLOWED_HOSTS.some(domain => host === domain || host.endsWith("." + domain));
}

// Segments and variant playlists named *inside* a playlist that came from an allow-listed host are
// trusted by chain: providers serve segments from rotating CDN hosts that cannot be listed in advance.
// They still must be public HTTPS hosts (no IPs, ports, userinfo, local names, or this Worker itself).
// Bump when the Worker changes, so /health shows which code is actually deployed.
export const WORKER_VERSION = "2026-12-13-chain-segments-empty-fallback";

export function publicHost(hostname) {
  const host = String(hostname || "").toLowerCase();
  if (!host || !host.includes(".") || /^[0-9.]+$/.test(host) || host.includes(":") || host.includes("[")) return false;
  if (/(^|\.)(localhost|local|internal|lan|home|workers\.dev|pages\.dev|vercel\.app)$/.test(host)) return false;
  return /^[a-z0-9.-]+$/.test(host);
}
export function safeChild(raw) {
  const target = new URL(String(raw || ""));
  if (target.protocol !== "https:" || target.username || target.password || target.port || !publicHost(target.hostname)) {
    throw new Error("Media host is not a public HTTPS host");
  }
  return target;
}

export function safeTarget(raw) {
  const target = new URL(String(raw || ""));
  if (target.protocol !== "https:" || target.username || target.password || target.port ||
      !allowedHost(target.hostname)) {
    throw new Error("Media host is not on AniDash's allow-list");
  }
  return target;
}

export function sanitiseHeaders(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const out = {};
  for (const [rawKey, rawValue] of Object.entries(input)) {
    const key = String(rawKey).toLowerCase();
    if (typeof rawValue !== "string" || rawValue.length > 600) continue;
    if (key === "referer" || key === "origin") {
      try {
        const value = new URL(rawValue);
        if (value.protocol !== "https:" || value.username || value.password) continue;
        out[key] = key === "origin" ? value.origin : value.toString();
      } catch (_) {}
    } else if (key === "user-agent" || key === "accept") {
      out[key] = rawValue;
    }
  }
  return out;
}

// ---- token (must stay byte-compatible with server/media-sign.js) ----------
function b64url(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function unb64url(text) {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function hmacKey(secret, usage) {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [usage]);
}
export async function signToken(secret, payload) {
  const body = b64url(encoder.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret, "sign"), encoder.encode(body));
  return body + "." + b64url(new Uint8Array(sig));
}
export async function verifyToken(secret, token, now = Date.now()) {
  if (!secret || typeof token !== "string" || token.length > MAX_TOKEN_LENGTH) return null;
  const dot = token.indexOf(".");
  if (dot < 1) return null;
  const body = token.slice(0, dot);
  let sig;
  try { sig = unb64url(token.slice(dot + 1)); } catch (_) { return null; }
  const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret, "verify"), sig, encoder.encode(body));
  if (!ok) return null;
  let payload;
  try { payload = JSON.parse(decoder.decode(unb64url(body))); } catch (_) { return null; }
  if (!payload || typeof payload.u !== "string" || !Number.isFinite(payload.e)) return null;
  if (payload.e * 1000 < now) return null;
  return payload;
}

// ---- helpers --------------------------------------------------------------
function allowedOrigins(env) {
  return String(env.ANIDASH_WEB_ORIGIN || "").split(",").map(s => s.trim().replace(/\/$/, "")).filter(Boolean);
}
function corsHeaders(request, env) {
  const origins = allowedOrigins(env);
  const origin = request.headers.get("origin");
  const headers = {
    "Vary": "Origin",
    "Access-Control-Allow-Headers": "Range, Content-Type",
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Expose-Headers": "Content-Range, Accept-Ranges, Content-Length",
    "Access-Control-Max-Age": "86400"
  };
  if (origin && origins.includes(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}
function json(request, env, status, error) {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders(request, env) }
  });
}

const buckets = new Map();
function rateLimited(ip, now = Date.now()) {
  const minute = Math.floor(now / 60000);
  const bucket = buckets.get(ip);
  if (!bucket || bucket.minute !== minute) {
    if (buckets.size > 5000) buckets.clear();
    buckets.set(ip, { minute, count: 1 });
    return false;
  }
  bucket.count += 1;
  return bucket.count > RATE_LIMIT_PER_MINUTE;
}

function upstreamHeaders(target, request, hls, custom = {}) {
  const host = target.hostname;
  const isJustAnime = host === "neko.justanime.to" || host.endsWith(".justanime.to") || host.endsWith(".echovideo.to");
  const isKwik = /^kwik\./i.test(host) || host.endsWith(".kwik.cx");
  const isAnimex = host.endsWith(".animex.one") || host.endsWith(".megavid.se");
  const referer = custom.referer ||
    (isJustAnime ? "https://justanime.to/" : isAnimex ? "https://animex.one/" : isKwik ? "https://kwik.cx/" : "https://" + host + "/");
  let origin = custom.origin;
  if (!origin) { try { origin = new URL(referer).origin; } catch (_) { origin = "https://" + host; } }
  const isNexabloom = host === "nexabloom.top" || host.endsWith(".nexabloom.top");
  const headers = {
    Accept: hls ? "application/vnd.apple.mpegurl,application/x-mpegURL,*/*" : (custom.accept || "*/*"),
    Origin: origin,
    Referer: referer,
    "User-Agent": isNexabloom
      ? "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36"
      : (custom["user-agent"] || request.headers.get("user-agent") || "Mozilla/5.0 AniDash-Web")
  };
  const range = request.headers.get("range");
  if (range && !hls && /^bytes=\d*-\d*$/.test(range)) headers.Range = range;
  return headers;
}

async function fetchAllowed(target, request, hls, custom, frontDoor, relaxed = false) {
  let current = target;
  for (let hop = 0; hop <= 4; hop++) {
    if (relaxed ? !publicHost(current.hostname) : !allowedHost(current.hostname)) throw new Error("Media redirect left AniDash's allow-list");
    const isFront = frontDoor && current.hostname === STREAM_PROXY_HOST && current.pathname.includes("m3u8-proxy");
    const response = await fetch(current.toString(), {
      method: "GET",
      redirect: "manual",
      headers: isFront ? upstreamHeaders(current, request, hls, {}) : upstreamHeaders(current, request, hls, custom),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)
    });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get("location");
    if (!location) return response;
    current = relaxed ? safeChild(new URL(location, current).toString()) : safeTarget(new URL(location, current).toString());
  }
  throw new Error("Too many media redirects");
}

// ---- playlist rewriting ---------------------------------------------------
async function childUrl(env, origin, target, hls, headers, ttl) {
  const payload = { u: target.toString(), l: hls ? 1 : 0, e: Math.floor(Date.now() / 1000) + ttl };
  if (!allowedHost(target.hostname)) payload.c = 1; // trusted by chain from an allow-listed playlist
  if (headers && Object.keys(headers).length) payload.h = headers;
  return origin + "/m?t=" + await signToken(env.MEDIA_SIGNING_KEY, payload);
}

export async function rewritePlaylist(text, baseUrl, env, workerOrigin, headers, ttl) {
  const lines = text.split(/\r?\n/);
  const out = [];
  let nextIsPlaylist = false;
  for (const line of lines) {
    const value = line.trim();
    if (!value) { out.push(line); continue; }
    if (value.startsWith("#")) {
      const playlistTag = /^#EXT-X-(?:MEDIA|I-FRAME-STREAM-INF):/i.test(value);
      let rewritten = line;
      const matches = [...line.matchAll(/URI="([^"]+)"/g)];
      for (const match of matches) {
        let replacement;
        try {
          const target = safeChild(new URL(match[1], baseUrl).toString());
          replacement = 'URI="' + await childUrl(env, workerOrigin, target, playlistTag, headers, ttl) + '"';
        } catch (_) {
          // Never leave an un-signed (or Vercel-pointing) URI behind.
          replacement = 'URI=""';
        }
        rewritten = rewritten.replace(match[0], () => replacement);
      }
      nextIsPlaylist = /^#EXT-X-STREAM-INF:/i.test(value);
      out.push(rewritten);
      continue;
    }
    try {
      const target = safeChild(new URL(value, baseUrl).toString());
      const isPlaylist = nextIsPlaylist || /\.m3u8(?:$|\?)/i.test(target.pathname + target.search);
      nextIsPlaylist = false;
      out.push(await childUrl(env, workerOrigin, target, isPlaylist, headers, ttl));
    } catch (_) {
      nextIsPlaylist = false;
      out.push(""); // drop anything we cannot sign instead of leaking a raw URL
    }
  }
  return out.join("\n");
}

// True when an HLS playlist names at least one segment, variant or URI= resource.
export function hasPlaylistEntries(text) {
  const body = String(text || "");
  if (!body.trim().startsWith("#EXTM3U")) return false;
  return body.split(/\r?\n/).some(line => {
    const v = line.trim();
    return v && (!v.startsWith("#") || /URI="[^"]+"/.test(v));
  });
}

async function readCapped(response, limit) {
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { try { await reader.cancel(); } catch (_) {} throw new Error("Playlist too large"); }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) { all.set(c, offset); offset += c.byteLength; }
  return decoder.decode(all);
}

// ---- main handler ---------------------------------------------------------
export async function handleMedia(request, env) {
  const url = new URL(request.url);
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return json(request, env, 405, "Use GET or HEAD");
  }
  if (!env.MEDIA_SIGNING_KEY) return json(request, env, 503, "Media relay is not configured");

  const origins = allowedOrigins(env);
  const requestOrigin = request.headers.get("origin");
  if (requestOrigin && !origins.includes(requestOrigin)) return json(request, env, 403, "Origin not allowed");

  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  if (rateLimited(ip)) return json(request, env, 429, "Too many requests");

  const payload = await verifyToken(env.MEDIA_SIGNING_KEY, url.searchParams.get("t") || "");
  if (!payload) return json(request, env, 403, "Invalid or expired media token");

  const ttl = Math.min(Math.max(Number(env.MEDIA_TOKEN_TTL) || 21600, 300), 86400);
  const workerOrigin = url.origin;
  const hls = payload.l === 1;
  const headers = sanitiseHeaders(payload.h);

  try {
    const relaxed = payload.c === 1;
    const requested = relaxed ? safeChild(payload.u) : safeTarget(payload.u);
    let original = null;
    if (requested.hostname === STREAM_PROXY_HOST && requested.pathname.includes("m3u8-proxy")) {
      const raw = requested.searchParams.get("url");
      if (!raw) throw new Error("The JustAnime relay URL is missing its source URL");
      original = safeTarget(raw);
    }
    const playbackHeaders = original
      ? sanitiseHeaders((() => { try { return JSON.parse(requested.searchParams.get("headers") || "{}"); } catch (_) { return {}; } })())
      : headers;

    let target = requested;
    let viaFront = original !== null;
    let upstream;
    const tryDirect = async () => {
      if (!original) return false;
      const res = await fetchAllowed(original, request, hls, playbackHeaders, false, relaxed);
      if (!res.ok && res.status !== 206) return false;
      upstream = res; target = original; viaFront = false;
      return true;
    };
    try {
      upstream = await fetchAllowed(target, request, hls, playbackHeaders, viaFront, relaxed);
    } catch (error) {
      if (!original || !(await tryDirect().catch(() => false))) throw error;
    }
    if (!upstream.ok && upstream.status !== 206) {
      if (!viaFront || !(await tryDirect().catch(() => false))) {
        return new Response(null, { status: upstream.status, headers: { "Cache-Control": "no-store", ...corsHeaders(request, env) } });
      }
    }

    const contentType = String(upstream.headers.get("content-type") || "").toLowerCase();
    const basis = original || target;
    const isPlaylist = hls || contentType.includes("mpegurl") || /\.m3u8(?:$|\?)/i.test(basis.pathname + basis.search);

    if (isPlaylist) {
      let body = await readCapped(upstream, MAX_PLAYLIST_BYTES);
      // The Neko front door sometimes answers 200 with an empty or non-HLS body (rate limit, blocked egress IP).
      // Treat that as a failure of the front door and read the playlist from the original host instead.
      if (!hasPlaylistEntries(body) && viaFront && (await tryDirect().catch(() => false))) {
        body = await readCapped(upstream, MAX_PLAYLIST_BYTES);
      }
      if (!body.trim().startsWith("#EXTM3U")) return json(request, env, 502, "The upstream did not return a valid HLS playlist");
      const base = viaFront ? original : new URL(upstream.url || target.toString());
      const rewritten = await rewritePlaylist(body, base, env, workerOrigin, playbackHeaders, ttl);
      if (!rewritten.includes("/m?t=")) return json(request, env, 502, "The playlist had no playable entries");
      return new Response(request.method === "HEAD" ? null : rewritten, {
        status: 200,
        headers: {
          "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8",
          "Cache-Control": "private, no-store",
          ...corsHeaders(request, env)
        }
      });
    }

    const declared = Number(upstream.headers.get("content-length") || 0);
    if (declared > MAX_BODY_BYTES) return json(request, env, 413, "Media response too large");
    const out = new Headers(corsHeaders(request, env));
    for (const name of ["content-type", "content-length", "content-range", "accept-ranges", "etag", "last-modified"]) {
      const value = upstream.headers.get(name);
      if (value) out.set(name, value);
    }
    // Segments are immutable: let the browser reuse them (seek back, replay)
    // instead of fetching the same bytes through the Worker again.
    out.set("Cache-Control", "private, max-age=3600");
    return new Response(request.method === "HEAD" ? null : upstream.body, { status: upstream.status, headers: out });
  } catch (error) {
    const message = error?.message || "Media relay failed";
    const status = /allow-list/i.test(message) ? 403 : error?.name === "TimeoutError" || error?.name === "AbortError" ? 504 : 502;
    return json(request, env, status, message);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return new Response(JSON.stringify({ ok: true, media: Boolean(env.MEDIA_SIGNING_KEY), version: WORKER_VERSION }), {
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
      });
    }
    if (url.pathname === "/m") return handleMedia(request, env);
    return new Response(JSON.stringify({ error: "Not found" }), { status: 404, headers: { "Content-Type": "application/json" } });
  }
};
