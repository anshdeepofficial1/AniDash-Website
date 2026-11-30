const ALLOWED_HOSTS = new Set([
  "neko.justanime.to",
  "core.justanime.to",
  "justanime.to",
  "nexabloom.top",
  "give6beforegtav.site",
  "megaplay.buzz",
  "zokoanime.video",
  "animegg.org",
  "vidcache.net",
  "echovideo.to",
  "megavid.se",
  "animex.one",
  "kwik.cx",
  "kwik.si",
  "kwik.to",
  "kwik.li",
  "megacloud.blog",
  "megacloud.tv",
  "rapid-cloud.co",
  "rapid-cloud.ru",
  "vidnest.fun",
  "norami.top",
  "kryntal.top",
  "akirax.buzz",
  "vid-tube.site",
  "mega-cloud.top",
  "animetsu.cc",
  "animetsu.live",
  "animetsu.net",
  "owocdn.top",
  "uwucdn.top",
  "padorupado.ru",
  "roburnt10.store"
]);
const STREAM_PROXY_HOST = "neko.justanime.to";

function allowedHost(hostname) {
  const host = String(hostname || "").toLowerCase();
  return [...ALLOWED_HOSTS].some(domain => host === domain || host.endsWith("." + domain));
}

function safeTarget(raw) {
  const target = new URL(String(raw || ""));
  if (target.protocol !== "https:" || !allowedHost(target.hostname)) {
    throw new Error("Media host is not on AniDash's allow-list");
  }
  return target;
}

function proxyContext(target) {
  if (target.hostname !== STREAM_PROXY_HOST || !target.pathname.includes("m3u8-proxy")) {
    return { original: null, headers: {} };
  }
  const raw = target.searchParams.get("url");
  if (!raw) throw new Error("The JustAnime relay URL is missing its source URL");
  const original = safeTarget(raw);
  const headers = sanitisePlaybackHeaders(target.searchParams.get("headers") || "{}");
  return { original, headers };
}


function headersFor(target, req, custom = {}) {
  const isJustAnime = target.hostname === "neko.justanime.to" || target.hostname.endsWith(".justanime.to") || target.hostname.endsWith(".echovideo.to");
  const isKwik = /^kwik\./i.test(target.hostname) || target.hostname.endsWith(".kwik.cx");
  const isAnimex = target.hostname.endsWith(".animex.one") || target.hostname.endsWith(".megavid.se");
  const referer = custom.referer || custom.Referer || (isJustAnime ? "https://justanime.to/" : isAnimex ? "https://animex.one/" : isKwik ? "https://kwik.cx/" : "https://" + target.hostname + "/");
  const origin = custom.origin || custom.Origin || (() => {
    try { return new URL(referer).origin; } catch { return "https://" + target.hostname; }
  })();
  const isNexabloom = target.hostname === "nexabloom.top" ||
    target.hostname.endsWith(".nexabloom.top");
  const headers = {
    // Nexabloom serves a real M3U8 to desktop browser fetches, while mobile
    // Android UA / generic Accept can receive a non-playlist HTML response.
    Accept: req.query?.hls === "1"
      ? "application/vnd.apple.mpegurl,application/x-mpegURL,*/*"
      : (custom.accept || custom.Accept || "*/*"),
    Origin: origin,
    Referer: referer,
    "User-Agent": isNexabloom
      ? "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36"
      : (custom["user-agent"] || custom["User-Agent"] || req.headers["user-agent"] || "Mozilla/5.0 AniDash-Web")
  };
  // HLS manifest requests must be complete text; a 0–0 byte range would
  // truncate #EXTM3U and make a healthy playlist look broken.
  if (req.headers.range && req.query?.hls !== "1") headers.Range = req.headers.range;
  return headers;
}

async function fetchAllowed(target, req, custom = {}, externalProxyHop = false) {
  let current = target;
  for (let redirects = 0; redirects <= 4; redirects++) {
    if (!allowedHost(current.hostname)) throw new Error("Media redirect left AniDash's allow-list");
    const isProxyFrontDoor = externalProxyHop &&
      current.hostname === STREAM_PROXY_HOST &&
      current.pathname.includes("m3u8-proxy");
    const response = await fetch(current, {
      method: "GET",
      redirect: "manual",
      headers: isProxyFrontDoor ? headersFor(current, req) : headersFor(current, req, custom),
      signal: AbortSignal.timeout(8500)
    });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get("location");
    if (!location) return response;
    current = safeTarget(new URL(location, current).toString());
  }
  throw new Error("Too many media redirects");
}

function getPublicBase(req) {
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "");
  const protocol = String(req.headers["x-forwarded-proto"] || "https").split(",")[0].trim();
  if (!host || !/^[a-z0-9.-]+(?::\d+)?$/i.test(host)) throw new Error("Could not determine the AniDash media proxy host");
  return protocol + "://" + host;
}

function sanitisePlaybackHeaders(raw) {
  if (!raw) return {};
  let input = raw;
  if (typeof raw === "string") {
    try { input = JSON.parse(raw); } catch (_) { return {}; }
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const output = {};
  for (const [rawKey, rawValue] of Object.entries(input)) {
    const key = String(rawKey).toLowerCase();
    if (typeof rawValue !== "string" || rawValue.length > 600) continue;
    if (key === "referer" || key === "origin") {
      try {
        const value = new URL(rawValue);
        if (value.protocol !== "https:" || value.username || value.password) continue;
        output[key] = key === "origin" ? value.origin : value.toString();
      } catch (_) {}
    } else if (key === "user-agent" || key === "accept") {
      output[key] = rawValue;
    }
  }
  return output;
}

function directProxyUrl(publicBase, target, hls, headers = {}) {
  let url = publicBase + "/api/media?url=" + encodeURIComponent(target.toString()) + "&hls=" + (hls ? "1" : "0");
  const safe = sanitisePlaybackHeaders(headers);
  if (Object.keys(safe).length) url += "&headers=" + encodeURIComponent(JSON.stringify(safe));
  return url;
}

function externalProxyUrl(target, headers = {}) {
  const safe = sanitisePlaybackHeaders(headers);
  return "https://neko.justanime.to/m3u8-proxy?url=" +
    encodeURIComponent(target.toString()) +
    "&headers=" + encodeURIComponent(JSON.stringify(safe));
}

function proxyUrl(publicBase, target, hls, headers = {}, useExternalProxy = false) {
  const mediaTarget = useExternalProxy ? externalProxyUrl(target, headers) : target.toString();
  let url = publicBase + "/api/media?url=" + encodeURIComponent(mediaTarget) + "&hls=" + (hls ? "1" : "0");
  if (!useExternalProxy) {
    const safe = sanitisePlaybackHeaders(headers);
    if (Object.keys(safe).length) url += "&headers=" + encodeURIComponent(JSON.stringify(safe));
  }
  return url;
}

function rewritePlaylist(playlist, baseUrl, publicBase, headers = {}, useExternalProxy = false) {
  let nextIsPlaylist = false;
  return playlist.split(/\r?\n/).map(line => {
    const value = line.trim();
    if (!value) return line;
    if (value.startsWith("#")) {
      const playlistTag = /^#EXT-X-(?:MEDIA|I-FRAME-STREAM-INF):/i.test(value);
      const rewritten = line.replace(/URI="([^"]+)"/g, (_, raw) => {
        let target;
        try { target = safeTarget(new URL(raw, baseUrl).toString()); }
        catch { return 'URI="' + raw.replace(/"/g, "") + '"'; }
        return 'URI="' + proxyUrl(publicBase, target, playlistTag, headers, useExternalProxy) + '"';
      });
      nextIsPlaylist = /^#EXT-X-STREAM-INF:/i.test(value);
      return rewritten;
    }
    let target;
    try { target = safeTarget(new URL(value, baseUrl).toString()); }
    catch { return line; }
    const isPlaylist = nextIsPlaylist || /\.m3u8(?:$|\?)/i.test(target.pathname + target.search);
    nextIsPlaylist = false;
    return proxyUrl(publicBase, target, isPlaylist, headers, useExternalProxy);
  }).join("\n");
}

async function pipeBody(response, res) {
  if (!response.body) return res.end();
  try {
    const { Readable } = await import("node:stream");
    Readable.fromWeb(response.body).pipe(res);
  } catch (_) {
    res.end(Buffer.from(await response.arrayBuffer()));
  }
}

export default async function handler(req, res) {
  // Emergency stop: prevent ANY upstream video fetch when the relay is disabled.
  // Enable only after a verified authorized direct-delivery replacement, or
  // explicitly as a quota-protection measure that may interrupt relay playback.
  if (process.env.ANIDASH_DISABLE_MEDIA_RELAY === "1") {
    res.setHeader("Cache-Control", "no-store");
    return res.status(503).json({ error: "Relayed playback is temporarily unavailable.", code: "MEDIA_RELAY_DISABLED" });
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    return res.status(405).json({ error: "Use GET or HEAD" });
  }
  try {
    const requested = safeTarget(req.query.url);
    const context = proxyContext(requested);
    const original = context.original;
    const playbackHeaders = original ? context.headers : sanitisePlaybackHeaders(req.query.headers);
    let target = requested;
    let usesExternalProxy = original !== null;
    let upstream;

    // The remote Neko relay is a useful fallback, not a single point of
    // failure. If that relay fails from the current region, retry the original
    // vetted host directly with its real Referer/Origin headers.
    async function tryDirectOrigin() {
      if (!original) return false;
      const response = await fetchAllowed(original, req, playbackHeaders, false);
      if (!response.ok && response.status !== 206) return false;
      upstream = response;
      target = original;
      usesExternalProxy = false;
      return true;
    }
    try {
      upstream = await fetchAllowed(target, req, playbackHeaders, usesExternalProxy);
    } catch (error) {
      if (!original) throw error;
      const worked = await tryDirectOrigin();
      if (!worked) throw error;
    }
    if (!upstream.ok && upstream.status !== 206) {
      if (!usesExternalProxy || !(await tryDirectOrigin().catch(() => false))) {
        return res.status(upstream.status).end();
      }
    }

    const contentType = String(upstream.headers.get("content-type") || "").toLowerCase();
    const originalTarget = original || target;
    const isPlaylist = req.query.hls === "1" ||
      contentType.includes("mpegurl") ||
      /\.m3u8(?:$|\?)/i.test(originalTarget.pathname + originalTarget.search);

    if (isPlaylist) {
      let body = await upstream.text();
      if (!body.trim().startsWith("#EXTM3U") && usesExternalProxy) {
        // Some relays return a success status with an HTML challenge page.
        // The direct origin may still return a valid manifest.
        if (await tryDirectOrigin().catch(() => false)) body = await upstream.text();
      }
      if (!body.trim().startsWith("#EXTM3U")) {
        return res.status(502).json({ error: "The upstream did not return a valid HLS playlist" });
      }
      res.setHeader("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8");
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Access-Control-Allow-Headers", "Range, Content-Type");
      const playlistBase = usesExternalProxy ? original : new URL(upstream.url || target.toString());
      return res.status(200).send(
        rewritePlaylist(body, playlistBase, getPublicBase(req), playbackHeaders, usesExternalProxy)
      );
    }

    for (const name of ["content-type", "content-length", "content-range", "accept-ranges", "etag", "last-modified"]) {
      const value = upstream.headers.get(name);
      if (value) res.setHeader(name, value);
    }
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "Range, Content-Type");
    res.setHeader("Access-Control-Expose-Headers", "Content-Range, Accept-Ranges, Content-Length");
    res.setHeader("Cache-Control", "private, no-store");
    res.status(upstream.status);
    if (req.method === "HEAD") return res.end();
    return pipeBody(upstream, res);
  } catch (error) {
    const status = /allow-list|invalid URL|protocol/i.test(error?.message || "") ? 403
      : error?.name === "TimeoutError" || error?.name === "AbortError" ? 504
      : 502;
    return res.status(status).json({ error: error?.message || "Media proxy failed" });
  }
}
