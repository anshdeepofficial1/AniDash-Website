import { gatewayFetch, gatewayConfigured } from "../server/gateway.js";
import { providerHealth } from "../server/provider-health.js";
import { signedMediaUrl } from "../server/media-sign.js";
import { animetsuStreams } from "../server/animetsu.js";
import { hindiHandler } from "../server/hindi.js";
import { titleLogoHandler } from "../server/title-logo.js";
const API = "https://core.justanime.to/api";
const SITE = "https://justanime.to";
const UA = "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";

const SERVER_OPTIONS = {
  sub: [
    { id: "auto", name: "Automatic (Best available)" },
    { id: "momo", name: "Momo (HLS)" },
    { id: "onyx", name: "Onyx (HSUB)" },
    { id: "gigi", name: "Gigi (MP4)" },
    { id: "nami", name: "Nami (HLS)" },
    { id: "calm", name: "Calm (HLS)" },
    { id: "revo", name: "Revo (HLS)" },
    { id: "megaplay", name: "MegaPlay (HLS)" },
    { id: "zokoanime", name: "Zoko (HLS)" },
    { id: "animegg", name: "AnimeGG (MP4)" },
    { id: "anineko", name: "Neko (HLS)" }
  ],
  dub: [
    { id: "auto", name: "Automatic (Best available)" },
    { id: "momo", name: "Momo (HLS)" },
    { id: "onyx", name: "Onyx (HLS)" },
    { id: "gigi", name: "Gigi (MP4)" },
    { id: "nami", name: "Nami (HLS)" },
    { id: "calm", name: "Calm (HLS)" },
    { id: "revo", name: "Revo (HLS)" },
    { id: "megaplay", name: "MegaPlay (HLS)" },
    { id: "zokoanime", name: "Zoko (HLS)" },
    { id: "animegg", name: "AnimeGG (MP4)" },
    { id: "anineko", name: "Neko (HLS)" }
  ]
};

const jsonHeaders = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "public, s-maxage=25, stale-while-revalidate=90"
};

function send(res, status, body, cacheControl) {
  Object.entries(jsonHeaders).forEach(([key, value]) => res.setHeader(key, value));
  if (cacheControl) res.setHeader("Cache-Control", cacheControl);
  return res.status(status).json(body);
}

function positiveInt(value, fallback = 1, max = 100) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(1, parsed)) : fallback;
}


// The obsolete hard-coded relay repeatedly returned 400/502 in live logs.
const RELAY_BASE = String(process.env.JUSTANIME_RELAY_URL || "").replace(/\/$/, "");

function allowedJustAnimePath(path) {
  const value = String(path || "");
  return /^\/search\?(?:[^#]*)$/.test(value) ||
    /^\/anime\/\d{1,12}\/episodes\?page=\d{1,2}$/.test(value) ||
    /^\/watch\/\d{1,12}\/episode\/\d{1,5}(?:\.\d{1,3})?\/servers$/.test(value) ||
    /^\/watch\/\d{1,12}\/episode\/\d{1,5}(?:\.\d{1,3})?(?:\/(?:momo|megaplay|onyx|gigi|animegg|nami|calm|revo|zokoanime|zoko|anineko(?:\/(?:sub|dub)(?:\/hd1)?)?))?$/.test(value);
}

async function requestJson(url, timeout = 8500, signal) {
  const response = await gatewayFetch(url, {
    headers: {
      Accept: "application/json, text/plain, */*",
      Origin: SITE,
      Referer: SITE + "/",
      "User-Agent": UA
    },
    redirect: "follow",
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(timeout)])
      : AbortSignal.timeout(timeout)
  });
  const body = await response.text();
  if (!response.ok) {
    const error = new Error("HTTP " + response.status);
    error.status = response.status;
    throw error;
  }
  let payload;
  try { payload = JSON.parse(body); }
  catch { throw new Error("JustAnime returned a non-JSON response"); }
  if (!payload || typeof payload !== "object" || payload.error) {
    throw new Error(payload?.error || "JustAnime returned an invalid response");
  }
  return payload;
}

async function getJson(req, path, timeout = 8500) {
  const safePath = String(path || "");
  if (!allowedJustAnimePath(safePath)) throw new Error("Invalid JustAnime API path");

  try {
    return await requestJson(API + safePath, timeout);
  } catch (error) {
    // Do not retry around an upstream rejection; an explicitly configured,
    // authorized relay is only a fallback for network/server failures.
    if (!RELAY_BASE || (error.status >= 400 && error.status < 500)) throw error;
    const relayUrl = new URL(RELAY_BASE);
    relayUrl.searchParams.set("path", safePath);
    return requestJson(relayUrl.toString(), timeout);
  }
}

function getPath(animeId, episode, suffix = "") {
  const id = String(animeId || "").trim();
  const ep = String(episode ?? "").trim();
  if (!/^\d{1,12}$/.test(id)) throw new Error("JustAnime requires the numeric AniList anime ID");
  if (!/^\d{1,5}(?:\.\d{1,3})?$/.test(ep) || Number(ep) <= 0) {
    throw new Error("Invalid JustAnime episode number");
  }
  const safeSuffix = String(suffix || "");
  if (safeSuffix && !/^\/(?:servers|momo|megaplay|onyx|gigi|animegg|nami|calm|revo|zokoanime|zoko|anineko(?:\/(?:sub|dub)(?:\/hd1)?)?)$/.test(safeSuffix)) {
    throw new Error("Unknown JustAnime server");
  }
  return "/watch/" + id + "/episode/" + ep + safeSuffix;
}

function normaliseAnime(item) {
  const rawTitle = item?.title || item?.name || "Unknown";
  const title = typeof rawTitle === "string"
    ? rawTitle
    : (rawTitle.english || rawTitle.romaji || rawTitle.native || "Unknown");
  return {
    id: String(item?.id || item?.animeId || item?.slug || ""),
    title: String(title),
    image: String(item?.cover || item?.poster || item?.image || ""),
    type: String(item?.type || ""),
    year: item?.year ?? item?.releaseDate ?? "",
    episodes: item?.episodes ?? item?.number ?? null
  };
}

function normaliseEpisode(item, index) {
  const number = Number(item?.number ?? item?.episode ?? item?.episodeNumber ?? index + 1);
  return {
    id: String(number),
    number,
    title: String(item?.title || item?.name || "Episode " + number),
    thumbnail: String(item?.image || item?.thumbnail || item?.snapshot || ""),
    date: String(item?.airDate || item?.date || ""),
    isFiller: item?.filler === true || item?.filler === 1 || item?.isFiller === true ||
      String(item?.type || "").toLowerCase() === "filler"
  };
}

function normalizeTracks(rows) {
  return (Array.isArray(rows) ? rows : [])
    .filter(item => item && item.lang !== "thumbnails" && item.kind !== "thumbnails")
    .map(item => ({
      url: String(item.url || item.file || ""),
      lang: String(item.lang || item.label || "English"),
      type: "subtitles"
    }))
    .filter(item => item.url);
}

async function search(req, query, page) {
  const params = new URLSearchParams({ query: String(query), page: String(page) });
  const payload = await getJson(req, "/search?" + params.toString(), 9000);
  const rows = Array.isArray(payload.results) ? payload.results
    : Array.isArray(payload.data) ? payload.data
    : Array.isArray(payload.data?.results) ? payload.data.results
    : [];
  const results = rows.map(normaliseAnime).filter(item => item.id && item.title !== "Unknown");
  return {
    results,
    page,
    hasMore: payload.hasNextPage === true || payload.pageInfo?.hasNextPage === true ||
      Number(payload.totalPages || 1) > page
  };
}

async function episodes(req, animeId) {
  const id = String(animeId || "").trim();
  if (!/^\d{1,12}$/.test(id)) throw new Error("JustAnime requires the numeric AniList anime ID");

  async function fetchPage(page) {
    return getJson(req, "/anime/" + id + "/episodes?page=" + page, 10000);
  }

  const first = await fetchPage(1);
  const firstRows = Array.isArray(first.episodes) ? first.episodes : [];
  if (!firstRows.length) throw new Error("JustAnime returned no episodes for this anime");

  const totalPages = Number(first.totalPages || first.pageInfo?.lastPage || 0);
  const hasNextPage = first.hasNextPage === true || first.pageInfo?.hasNextPage === true;
  const pages = [first];

  if (totalPages > 1) {
    const lastPage = Math.min(25, Math.max(1, Math.floor(totalPages)));
    const additional = await Promise.all(
      Array.from({ length: lastPage - 1 }, (_, index) =>
        fetchPage(index + 2).catch(() => null)
      )
    );
    pages.push(...additional.filter(Boolean));
  } else if (hasNextPage || firstRows.length >= 100) {
    for (let page = 2; page <= 25; page++) {
      let next;
      try { next = await fetchPage(page); } catch { break; }
      const rows = Array.isArray(next.episodes) ? next.episodes : [];
      if (!rows.length) break;
      pages.push(next);
      if (next.hasNextPage !== true && rows.length < 100) break;
    }
  }

  const unique = new Map();
  pages.flatMap(value => Array.isArray(value.episodes) ? value.episodes : [])
    .map(normaliseEpisode)
    .filter(item => Number.isFinite(item.number) && item.number > 0)
    .sort((a, b) => a.number - b.number)
    .forEach(item => { if (!unique.has(item.number)) unique.set(item.number, item); });

  const list = [...unique.values()];
  return {
    episodes: list,
    totalEpisodes: Number(first.totalEpisodes || list.length),
    animeId: id
  };
}

async function relayPath(path) {
  if (!allowedJustAnimePath(path)) throw new Error("Invalid JustAnime path");
  const response = await gatewayFetch(API + path, {
    headers: {
      Accept: "application/json, text/plain, */*",
      Origin: SITE,
      Referer: SITE + "/",
      "User-Agent": UA
    },
    redirect: "follow",
    signal: AbortSignal.timeout(15000)
  });
  const body = await response.text();
  if (!response.ok) throw new Error("JustAnime upstream returned HTTP " + response.status);
  try { return JSON.parse(body); }
  catch { throw new Error("JustAnime upstream returned an invalid response"); }
}

function mediaUrl(req, raw, isHls, playbackHeaders = {}) {
  try {
    const target = new URL(String(raw));
    if (target.protocol !== "https:") return String(raw);
    const allowed = [
      "neko.justanime.to", "core.justanime.to", "justanime.to",
      "nexabloom.top", "give6beforegtav.site",
      "megaplay.buzz", "zokoanime.video", "animegg.org", "vidcache.net",
      "echovideo.to", "megavid.se", "animex.one",
      "kwik.cx", "kwik.si", "kwik.to", "kwik.li",
      "megacloud.blog", "megacloud.tv", "rapid-cloud.co", "rapid-cloud.ru",
      "vidnest.fun", "norami.top", "kryntal.top", "akirax.buzz", "vid-tube.site",
      "mega-cloud.top", "animetsu.cc", "animetsu.live", "animetsu.net", "roburnt10.store"
    ];
    if (!allowed.some(host => target.hostname === host || target.hostname.endsWith("." + host))) {
      return target.toString();
    }

    const proto = String(req.headers["x-forwarded-proto"] || "https").split(",")[0].trim();
    const host = String(req.headers["x-forwarded-host"] || req.headers.host || "");
    if (!host) return target.toString();

    const safeHeaders = {};
    for (const [key, value] of Object.entries(playbackHeaders || {})) {
      if (/^(referer|origin|user-agent|accept)$/i.test(key) && typeof value === "string" && value.length <= 600) {
        safeHeaders[key.toLowerCase()] = value;
      }
    }

    const useNativeJustAnimeProxy = [
      "neko.justanime.to", "nexabloom.top", "give6beforegtav.site"
    ].some(domain => target.hostname === domain || target.hostname.endsWith("." + domain));

    let mediaTarget = target.toString();
    if (useNativeJustAnimeProxy) {
      mediaTarget = "https://neko.justanime.to/m3u8-proxy?url=" +
        encodeURIComponent(target.toString()) +
        "&headers=" + encodeURIComponent(JSON.stringify(safeHeaders));
    }
    const headerParam = useNativeJustAnimeProxy || !Object.keys(safeHeaders).length
      ? ""
      : "&headers=" + encodeURIComponent(JSON.stringify(safeHeaders));
    const signed = signedMediaUrl(mediaTarget, isHls, useNativeJustAnimeProxy ? {} : safeHeaders);
    if (signed) return signed;
    return proto + "://" + host + "/api/media?url=" + encodeURIComponent(mediaTarget) +
      "&hls=" + (isHls ? "1" : "0") + headerParam;
  } catch {
    return String(raw || "");
  }
}

function headerValue(sources, names, fallback) {
  for (const source of sources) {
    if (!source || typeof source !== "object") continue;
    const key = Object.keys(source).find(candidate => names.some(name => candidate.toLowerCase() === name.toLowerCase()));
    if (key && typeof source[key] === "string" && source[key]) return source[key];
  }
  return fallback;
}

function normalizeBlock(payload, endpoint, category, req) {
  if (!payload) return null;
  let raw;
  let actualCategory = category;
  if (payload.sub || payload.dub) {
    raw = category === "dub" ? payload.dub : (payload.sub || payload.hsub);
    if (!raw || !Array.isArray(raw.sources) || raw.sources.length === 0) return null;
  } else {
    const endpointCategory = endpoint.includes("/dub") ? "dub" : "sub";
    // A flat, unlabelled response cannot establish English DUB availability.
    if (endpointCategory !== category) return null;
    raw = payload;
    actualCategory = endpointCategory;
  }

  const serverName = (endpoint.includes("megaplay") || endpoint.includes("/momo")) ? "Momo"
    : endpoint.includes("onyx") ? "Onyx"
    : (endpoint.includes("animegg") || endpoint.includes("/gigi")) ? "Gigi"
    : endpoint.includes("nami") ? "Nami"
    : endpoint.includes("calm") ? "Calm"
    : endpoint.includes("revo") ? "Revo"
    : endpoint.includes("zoko") ? "Zoko"
    : endpoint.includes("anineko") ? "Neko" : "Auto";
  const serverId = (endpoint.includes("megaplay") || endpoint.includes("/momo")) ? "momo"
    : endpoint.includes("onyx") ? "onyx"
    : (endpoint.includes("animegg") || endpoint.includes("/gigi")) ? "gigi"
    : endpoint.includes("nami") ? "nami"
    : endpoint.includes("calm") ? "calm"
    : endpoint.includes("revo") ? "revo"
    : endpoint.includes("zoko") ? "zokoanime"
    : endpoint.includes("anineko") ? "anineko" : "auto";

  const referer = (endpoint.includes("megaplay") || endpoint.includes("/momo")) ? "https://megaplay.buzz/"
    : endpoint.includes("onyx") ? "https://animex.one/"
    : (endpoint.includes("animegg") || endpoint.includes("/gigi")) ? "https://www.animegg.org/"
    : endpoint.includes("nami") ? "https://justanime.to/"
    : endpoint.includes("calm") || endpoint.includes("revo") ? "https://justanime.to/"
    : endpoint.includes("zoko") ? "https://zokoanime.video/"
    : "https://justanime.to/";

  const sources = (Array.isArray(raw.sources) ? raw.sources : []).filter(item => {
    try {
      const url = new URL(String(item?.url || ""));
      return url.protocol === "https:" && !url.username && !url.password;
    } catch { return false; }
  }).map(item => {
    const url = String(item?.url || "");
    const isM3U8 = item?.isM3U8 === true || /\.m3u8(?:$|\?)/i.test(url);
    return {
      url: mediaUrl(req, url, isM3U8, {
        Referer: headerValue([item?.headers, raw?.headers, payload?.headers], ["referer"], referer),
        Origin: headerValue([item?.headers, raw?.headers, payload?.headers], ["origin"], new URL(referer).origin),
        "User-Agent": headerValue([item?.headers, raw?.headers, payload?.headers], ["user-agent"], UA),
        Accept: headerValue([item?.headers, raw?.headers, payload?.headers], ["accept"], "*/*")
      }),
      originalUrl: url,
      quality: String(item?.quality || "Auto"),
      server: serverName,
      serverId,
      type: serverName,
      isM3U8,
      isDub: actualCategory === "dub"
    };
  }).filter(item => item.url);

  if (!sources.length) return null;
  const tracks = normalizeTracks(raw.subtitles || raw.tracks || payload.subtitles || []);
  const intro = raw.intro || payload.intro || payload.sub?.intro || payload.dub?.intro || null;
  const outro = raw.outro || payload.outro || payload.sub?.outro || payload.dub?.outro || null;
  const headers = raw.headers || payload.headers || {};

  return {
    server: serverName,
    serverId,
    sources,
    tracks,
    intro: intro && Number(intro.end) > Number(intro.start) ? intro : null,
    outro: outro && Number(outro.end) > Number(outro.start) ? outro : null,
    headers
  };
}

async function streams(req, animeId, episode, server, category) {
  const cleanCategory = category === "dub" ? "dub" : "sub";
  const explicit = String(server || "auto").toLowerCase();
  let endpoints;
  if (explicit === "auto" || explicit === "default") {
    endpoints = [
      getPath(animeId, episode, "/megaplay"),
      getPath(animeId, episode, "/onyx"),
      getPath(animeId, episode, "/animegg"),
      getPath(animeId, episode, "/nami"),
      getPath(animeId, episode, "/calm"),
      getPath(animeId, episode, "/revo"),
      getPath(animeId, episode),
      getPath(animeId, episode, "/zokoanime"),
      getPath(animeId, episode, "/anineko/" + cleanCategory + "/hd1"),
      getPath(animeId, episode, "/anineko/" + cleanCategory)
    ];
  } else if (explicit === "megaplay" || explicit === "momo") {
    endpoints = [getPath(animeId, episode, "/megaplay")];
  } else if (explicit === "onyx") {
    endpoints = [getPath(animeId, episode, "/onyx")];
  } else if (explicit === "animegg" || explicit === "gigi") {
    endpoints = [getPath(animeId, episode, "/animegg")];
  } else if (explicit === "nami") {
    endpoints = [getPath(animeId, episode, "/nami")];
  } else if (explicit === "calm") {
    endpoints = [getPath(animeId, episode, "/calm")];
  } else if (explicit === "revo") {
    endpoints = [getPath(animeId, episode, "/revo")];
  } else if (explicit === "zokoanime" || explicit === "zoko") {
    endpoints = [getPath(animeId, episode, "/zokoanime")];
  } else if (explicit === "anineko" || explicit === "neko") {
    endpoints = [getPath(animeId, episode, "/anineko/" + cleanCategory)];
  } else {
    throw new Error("Unknown JustAnime server");
  }

  async function tryEndpoint(endpoint) {
    const payload = await getJson(req, endpoint, 8500);
    const parsed = normalizeBlock(payload, endpoint, cleanCategory, req);
    if (!parsed || !parsed.sources.length) throw new Error("No " + cleanCategory.toUpperCase() + " streams at " + endpoint);
    return {
      ...parsed,
      intro: parsed.intro || payload.intro || payload.sub?.intro || payload.dub?.intro || null,
      outro: parsed.outro || payload.outro || payload.sub?.outro || payload.dub?.outro || null,
      servers: SERVER_OPTIONS[cleanCategory]
    };
  }

  if (explicit !== "auto" && explicit !== "default") {
    const selected = await tryEndpoint(endpoints[0]);
    return {
      ...selected,
      servers: [{ id: selected.serverId, name: selected.server }]
    };
  }

  // A successful *single* server is not a list of available servers.
  // Resolve the independent endpoints concurrently and collect the ones which
  // really returned a stream for the requested audio language. Do not show a
  // server just because its ID exists in SERVER_OPTIONS.
  const results = new Array(endpoints.length);
  let announceFirst;
  const firstSuccess = new Promise(resolve => { announceFirst = resolve; });
  const requests = endpoints.map((endpoint, index) =>
    tryEndpoint(endpoint).then(
      value => { results[index] = { value }; announceFirst(); },
      error => { results[index] = { error: error?.message || String(error) }; }
    )
  );
  const allFinished = Promise.all(requests);
  // Start playback fast: as soon as ONE server returns a stream, give the other
  // mirrors only a short window (700 ms) to join the list instead of waiting for
  // every slow or dead upstream. With no success yet, wait up to 4.2 s, then
  // keep waiting below until every bounded request settles.
  await Promise.race([
    allFinished,
    firstSuccess.then(() => new Promise(resolve => setTimeout(resolve, 700))),
    new Promise(resolve => setTimeout(resolve, 4200))
  ]);
  if (cleanCategory === "dub" || !results.some(result => result?.value?.sources?.length)) {
    // DUB availability is usually sparse. Do not discard a slower configured
    // server after the first (possibly stale or unplayable) URL is returned.
    // The browser runs the explicit preferred-server lookup in parallel.
    await allFinished;
  }

  const successful = results.map(result => result?.value).filter(value => value?.sources?.length);
  if (!successful.length) {
    const detail = results.filter(result => result?.error).map(result => result.error).slice(0, 2).join("; ");
    throw new Error("No " + cleanCategory.toUpperCase() + " streams were returned by available servers" +
      (detail ? ": " + detail : ""));
  }

  // One endpoint can mirror another URL. Keep distinct stream URLs and avoid
  // offering the same stream several times under different labels.
  const seen = new Set();
  const sources = [];
  for (const group of successful) {
    for (const source of group.sources) {
      const identity = String(source.originalUrl || source.url || "");
      if (!identity || seen.has(identity)) continue;
      seen.add(identity);
      sources.push(source);
    }
  }
  const servers = [...new Map(successful.map(group => [
    group.serverId,
    { id: group.serverId, name: group.server }
  ])).values()];
  const first = successful[0];
  return {
    server: first.server,
    sources,
    tracks: successful.flatMap(group => group.tracks || [])
      .filter((track, index, rows) => rows.findIndex(row => row.url === track.url) === index),
    intro: successful.find(group => group.intro)?.intro || null,
    outro: successful.find(group => group.outro)?.outro || null,
    servers,
    category: cleanCategory
  };
}

export default async function handler(req, res) {
  if (req.method !== "GET") return send(res, 405, { error: "Use GET" });
  try {
    // A path-only request is the same-origin relay used by the Android provider
    // when direct requests to the JustAnime API are unavailable.
    if (req.query.path) {
      const payload = await relayPath(String(req.query.path));
      return send(res, 200, payload, "no-store");
    }

    const action = String(req.query.action || "");
    if (action === "hindi") return hindiHandler(req, res);
    if (action === "logo") return titleLogoHandler(req, res);
    if (action === "search") {
      const query = String(req.query.query || "").trim().slice(0, 100);
      if (!query) return send(res, 400, { error: "A search query is required" });
      const page = positiveInt(req.query.page, 1, 25);
      return send(res, 200, await search(req, query, page));
    }
    if (action === "episodes") {
      return send(res, 200, await episodes(req, String(req.query.id || "")));
    }
    if (action === "servers") {
      const category = req.query.category === "dub" ? "dub" : "sub";
      const animeId = String(req.query.id || "");
      const episode = String(req.query.episode || req.query.episodeId || "");
      if (!animeId || !episode) {
        return send(res, 400, { error: "Anime ID and episode are required to verify available servers" });
      }
      try {
        const serverPayload = await getJson(req, getPath(animeId, episode, "/servers"), 5000);
        if (serverPayload && serverPayload.servers && typeof serverPayload.servers === "object") {
          const map = serverPayload.servers;
          const servers = Object.keys(map)
            .filter(key => map[key] && map[key][category] === true)
            .map(key => ({
              id: key,
              name: key.charAt(0).toUpperCase() + key.slice(1),
              isDub: category === "dub",
              isHsub: key === "onyx" && category === "sub"
            }));
          return send(res, 200, { servers, serverMap: map, category }, "no-store");
        }
      } catch (_) {}
      const resolved = await streams(req, animeId, episode, "auto", category);
      return send(res, 200, { servers: resolved.servers, category }, "no-store");
    }
    if (action === "matrix") {
      let path;
      try { path = getPath(String(req.query.id || ""), String(req.query.episode || ""), "/servers"); }
      catch { return send(res, 400, { error: "Valid anime ID and episode are required" }, "no-store"); }
      const started = Date.now();
      const configured = gatewayConfigured();
      let gateway = false;
      let report;
      try {
        const r = await gatewayFetch(API + path, {
          headers: { Accept: "application/json", Origin: SITE, Referer: SITE + "/", "User-Agent": UA },
          redirect: "follow", signal: AbortSignal.timeout(8000)
        });
        gateway = Boolean(r.headers?.get?.("x-gw-upstream"));
        let payload = null;
        if (r.ok) { try { payload = await r.json(); } catch {} }
        const availability = Object.entries(payload?.servers || {}).filter(([, v]) => v && typeof v === "object")
          .filter(([key]) => /^[a-z0-9-]{1,32}$/i.test(key))
          .map(([server, v]) => ({ server, sub: v.sub === true, dub: v.dub === true }));
        report = { provider: "JustAnime", status: r.status, ms: Date.now() - started,
          outcome: !r.ok ? "http-error" : !availability.length ? "invalid-or-empty-metadata" : "metadata-available",
          availability, playbackVerified: false };
      } catch {
        report = { provider: "JustAnime", ms: Date.now() - started, outcome: "network-error", playbackVerified: false };
      }
      return send(res, 200, { checkedAt: new Date().toISOString(), gatewayConfigured: configured, gateway,
        relayConfigured: Boolean(RELAY_BASE), report: [report], scope: "server metadata only; media playback not verified" }, "no-store");
    }
    if (action === "probe") {
      // Diagnostics: what JustAnime answers when asked from this server (open in a browser to read it).
      const targets = [
        ["api", API + "/watch/21/episode/440/servers"],
        ["site", SITE + "/"],
        ...(RELAY_BASE ? [["relay", RELAY_BASE + "?path=" + encodeURIComponent("/watch/21/episode/440/servers")]] : [])
      ];
      const report = await Promise.all(targets.map(async ([name, url]) => {
        const started = Date.now();
        try {
          const r = await gatewayFetch(url, { headers: { Accept: "application/json, text/plain, */*", Origin: SITE, Referer: SITE + "/", "User-Agent": UA }, redirect: "follow", signal: AbortSignal.timeout(8000) });
          const text = await r.text();
          return { name, url, status: r.status, ms: Date.now() - started, type: r.headers.get("content-type"), server: r.headers.get("server"), cfRay: r.headers.get("cf-ray"), body: text.replace(/\s+/g, " ").slice(0, 220) };
        } catch (error) {
          return { name, url, error: String(error?.cause?.code || error?.message || error), ms: Date.now() - started };
        }
      }));
      return send(res, 200, { checkedAt: new Date().toISOString(), report }, "no-store");
    }
    if (action === "health") return providerHealth(req, res);
    if (action === "animetsu") {
      const animeId = String(req.query.id || "");
      const episode = String(req.query.episode || "");
      if (!/^\d{1,12}$/.test(animeId) || !/^\d{1,5}$/.test(episode)) return send(res, 400, { error: "Anime ID and episode number are required" });
      const category = req.query.category === "dub" ? "dub" : "sub";
      return send(res, 200, await animetsuStreams(animeId, episode, category, (url, isHls, headers) => mediaUrl(req, url, isHls, headers), [req.query.title, req.query.alt].map(v => String(v || "").slice(0, 120))), "no-store");
    }
    if (action === "streams") {
      const animeId = String(req.query.id || "");
      const episode = String(req.query.episode || req.query.episodeId || "");
      if (!animeId || !episode) {
        return send(res, 400, { error: "Anime ID and episode number are required" });
      }
      return send(
        res,
        200,
        await streams(req, animeId, episode, req.query.server, req.query.category),
        "no-store"
      );
    }
    return send(res, 400, { error: "Unknown JustAnime action" });
  } catch (error) {
    return send(res, 502, { error: error?.message || "JustAnime is temporarily unavailable" }, "no-store");
  }
}
