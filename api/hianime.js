import { gatewayFetch } from "../server/gateway.js";
import { signedMediaUrl } from "../server/media-sign.js";
import crypto from "node:crypto";

const API_BASE = String(process.env.HIANIME_API_URL || "https://shonenx-aniwatch-instance.vercel.app/api/v2/hianime").replace(/\/$/, "");
const SITE_BASE = String(process.env.HIANIME_SITE_URL || "https://hianime.to").replace(/\/$/, "");
const VIDNEST_BASE = "https://new.vidnest.fun";
const VIDNEST_SECRET = process.env.VIDNEST_SECRET || "wSnEvGgWkkxb7nO1yyFgMxhDvogX_Q7Dr0Fi1E4qvn0";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

const jsonHeaders = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "public, s-maxage=20, stale-while-revalidate=60"
};

function send(res, status, body, cacheControl) {
  Object.entries(jsonHeaders).forEach(([key, value]) => res.setHeader(key, value));
  if (cacheControl) res.setHeader("Cache-Control", cacheControl);
  return res.status(status).json(body);
}

async function requestJson(url, timeout = 6000) {
  const response = await gatewayFetch(url, {
    headers: { Accept: "application/json, text/plain, */*", "User-Agent": UA },
    signal: AbortSignal.timeout(timeout)
  });
  if (!response.ok) throw new Error("HiAnime API returned HTTP " + response.status);
  return response.json();
}

async function requestText(url, timeout = 6000) {
  const response = await gatewayFetch(url, {
    headers: { Accept: "text/html,application/xhtml+xml,*/*", "User-Agent": UA, Referer: SITE_BASE + "/" },
    signal: AbortSignal.timeout(timeout)
  });
  if (!response.ok) throw new Error("HiAnime catalogue returned HTTP " + response.status);
  return { html: await response.text(), url: response.url || url };
}

function mediaUrl(req, raw, isHls, playbackHeaders = {}) {
  try {
    const target = new URL(String(raw));
    if (target.protocol !== "https:") return String(raw);
    const hosts = [
      "neko.justanime.to", "nexabloom.top", "give6beforegtav.site",
      "megaplay.buzz", "zokoanime.video", "animegg.org",
      "kwik.cx", "kwik.si", "kwik.to", "kwik.li",
      "megacloud.blog", "megacloud.tv", "rapid-cloud.co", "rapid-cloud.ru",
      "vidnest.fun", "norami.top", "kryntal.top", "akirax.buzz", "vid-tube.site", "roburnt10.store"
    ];
    if (!hosts.some(host => target.hostname === host || target.hostname.endsWith("." + host))) return target.toString();
    const proto = String(req.headers["x-forwarded-proto"] || "https").split(",")[0].trim();
    const host = String(req.headers["x-forwarded-host"] || req.headers.host || "");
    if (!host) return target.toString();
    const safeHeaders = {};
    for (const [key, value] of Object.entries(playbackHeaders || {})) {
      if (/^(referer|origin|user-agent|accept)$/i.test(key) && typeof value === "string" && value.length <= 600) {
        safeHeaders[key.toLowerCase()] = value;
      }
    }
    const headerParam = Object.keys(safeHeaders).length ? "&headers=" + encodeURIComponent(JSON.stringify(safeHeaders)) : "";
    const signed = signedMediaUrl(target.toString(), isHls, safeHeaders);
    if (signed) return signed;
    return proto + "://" + host + "/api/media?url=" + encodeURIComponent(target.toString()) + "&hls=" + (isHls ? "1" : "0") + headerParam;
  } catch {
    return String(raw || "");
  }
}

function extractArray(payload, candidates) {
  for (const path of candidates) {
    const value = path.split(".").reduce((obj, key) => obj?.[key], payload);
    if (Array.isArray(value)) return value;
  }
  return Array.isArray(payload) ? payload : [];
}

function normaliseAnime(item) {
  const title = item?.name || item?.title?.english || item?.title?.romaji || item?.title || "Unknown";
  return {
    id: String(item?.id || item?.animeId || item?.slug || ""),
    title: String(title),
    image: item?.poster || item?.cover || item?.image || "",
    type: item?.type || "",
    year: item?.releaseDate || item?.year || "",
    episodes: item?.episodes?.sub || item?.episodes?.total || item?.episodes || null,
    anilistId: item?.anilistId || item?.anilist_id || null
  };
}

// Layout-agnostic reader for the newer HiAnime markup (".hk-tile" and friends): every link to an anime page
// becomes a result, with the title taken from a title/aria-label/alt attribute or the link text.
function parseTileSearch(html) {
  const out = [];
  const seen = new Set();
  for (const match of String(html).matchAll(/<a\b([^>]*)href=["'](\/(?:watch\/)?([a-z0-9][a-z0-9-]*-\d{1,7}))(?:\?[^"']*)?["']([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const attrs = match[1] + " " + match[4];
    const inner = match[5];
    const id = match[3];
    if (seen.has(id)) continue;
    const title = (attrs.match(/\b(?:title|aria-label|data-jname)=["']([^"']+)["']/i)?.[1]
      || inner.match(/\balt=["']([^"']+)["']/i)?.[1]
      || inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()).replace(/&amp;/g, "&").replace(/&#0?39;/g, "'");
    if (!title || title.length > 200) continue;
    const poster = inner.match(/(?:data-src|data-lazy-src|src)=["'](https?:[^"']+)["']/i)?.[1] || "";
    seen.add(id);
    out.push({ id, title, image: poster, type: "", year: "", episodes: null, anilistId: null });
  }
  return out;
}

function parseHtmlSearch(html) {
  const legacy = parseLegacySearch(html);
  return legacy.length ? legacy : parseTileSearch(html);
}

function parseLegacySearch(html) {
  const cards = html.match(/<div[^>]+class=["'][^"']*flw-item[^"']*["'][\s\S]*?<\/div>\s*<\/div>/gi) || [];
  const out = [];
  const seen = new Set();
  for (const card of cards) {
    const anchor = card.match(/<a\b[^>]*href=["']([^"']+)["'][^>]*class=["'][^"']*film-name|<a\b[^>]*class=["'][^"']*film-name[^"']*["'][^>]*href=["']([^"']+)/i);
    const href = anchor?.[1] || anchor?.[2] || card.match(/<a\b[^>]*href=["']([^"']+)["']/i)?.[1] || "";
    const title = card.match(/class=["'][^"']*film-name[^"']*["'][^>]*>([\s\S]*?)<\/a>/i)?.[1]?.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() || "";
    const poster = card.match(/(?:data-src|data-lazy-src|src)=["']([^"']+)["']/i)?.[1] || "";
    if (!href || !title) continue;
    let id = href.replace(/\/$/, "").split("/").pop().split("?")[0];
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, title, image: poster, type: "", year: "", episodes: null, anilistId: null });
  }
  return out;
}

async function search(query, page) {
  const url = new URL(API_BASE + "/search");
  url.searchParams.set("keyword", query);
  url.searchParams.set("page", String(page));
  let payload;
  try {
    payload = await requestJson(url.toString());
  } catch (error) {
    throw new Error("HiAnime's legacy API is unavailable: " + error.message);
  }
  const rows = extractArray(payload, ["data.animes", "data.results", "animes", "results", "data"]);
  const results = rows.map(normaliseAnime).filter(item => item.id && item.title !== "Unknown");
  if (!results.length) throw new Error("HiAnime's legacy API returned no catalogue results. Try another built-in source.");
  return { results, page, hasMore: payload?.data?.hasNextPage === true || payload?.data?.pageInfo?.hasNextPage === true };
}

function normaliseEpisode(item, index) {
  const number = Number(item?.number ?? item?.episodeNumber ?? item?.episode ?? index + 1);
  return {
    id: String(item?.episodeId || item?.id || item?.idEpisode || number),
    number,
    title: String(item?.title || item?.name || "Episode " + number),
    thumbnail: String(item?.image || item?.thumbnail || ""),
    date: String(item?.airDate || item?.date || ""),
    isFiller: item?.isFiller === true || item?.filler === true || item?.filler === 1,
    anilistId: item?.anilistId || null
  };
}

async function resolveAniListId(animeId, givenId) {
  if (givenId && /^\d+$/.test(String(givenId))) return String(givenId);
  if (/^\d+$/.test(String(animeId))) return String(animeId);
  // Never scrape a similarly named, unverified HiAnime copy to infer IDs.
  // AniDash's AniList catalogue supplies the mapping for its built-in flow.
  return null;
}

async function episodes(animeId, anilistId) {
  try {
    const payload = await requestJson(API_BASE + "/anime/" + encodeURIComponent(animeId) + "/episodes");
    const rows = extractArray(payload, ["data.episodes", "episodes", "data"]);
    if (rows.length) {
      const list = rows.map(normaliseEpisode).filter(item => Number.isFinite(item.number) && item.number > 0).sort((a, b) => a.number - b.number);
      return { episodes: list, totalEpisodes: Number(payload?.data?.totalEpisodes || list.length) };
    }
  } catch (_) {}
  const mappedId = await resolveAniListId(animeId, anilistId);
  if (!mappedId) throw new Error("HiAnime episode API is unavailable and no AniList mapping could be resolved.");
  const mapping = await requestJson("https://api.ani.zip/mappings?anilist_id=" + encodeURIComponent(mappedId), 5500);
  const raw = mapping?.episodes && typeof mapping.episodes === "object" ? mapping.episodes : {};
  const list = Object.entries(raw).map(([numberText, value]) => {
    const number = Number(numberText);
    const title = value?.title || {};
    return {
      id: String(number),
      number,
      title: String(title.en || title["x-jat"] || title.ja || "Episode " + number),
      thumbnail: String(value?.image || ""),
      date: "",
      isFiller: false,
      anilistId: mappedId
    };
  }).filter(item => Number.isFinite(item.number) && item.number > 0).sort((a, b) => a.number - b.number);
  return { episodes: list, totalEpisodes: list.length, anilistId: mappedId };
}

function safeEpisodeId(animeId, episodeId) {
  const anime = String(animeId || "");
  const value = String(episodeId || "");
  if (!value) return anime;
  if (value.startsWith(anime + "?")) return value;
  if (value.startsWith("?")) return anime + value;
  if (value.includes("?ep=")) {
    const suffix = value.slice(value.indexOf("?"));
    return anime + suffix;
  }
  return anime + "?ep=" + encodeURIComponent(value);
}

async function servers(animeId, episodeId, category) {
  const key = category === "dub" ? "dub" : "sub";
  try {
    const actual = safeEpisodeId(animeId, episodeId);
    const url = new URL(API_BASE + "/episode/servers");
    url.searchParams.set("animeEpisodeId", actual);
    const payload = await requestJson(url.toString());
    const rows = Array.isArray(payload?.data?.[key]) ? payload.data[key] : [];
    const result = rows.map(item => {
      const id = String(item?.serverName || item?.serverId || "");
      return { id, name: id ? id.toUpperCase() : "Server" };
    }).filter(item => item.id);
    return { servers: result, category: key };
  } catch (_) {
    return { servers: [], category: key };
  }
}
function fallbackServers() {
  return [
    { id: "aniwave", name: "AniWave • HLS" },
    { id: "hianime-hd-2", name: "HiAnime HD-2" },
    { id: "megaplay", name: "MegaPlay" }
  ];
}

function decodeBase64Url(value) {
  return Buffer.from(String(value).replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

async function fetchVidNest(path) {
  const nonceParam = crypto.randomBytes(16).toString("base64url");
  const url = VIDNEST_BASE + "/" + path + "?_n=" + encodeURIComponent(nonceParam);
  const envelope = await requestJson(url, 4000);
  if (envelope?.v !== 2 || !envelope?.d) return envelope;
  const nonce = String(envelope.n || "");
  const encrypted = decodeBase64Url(envelope.d);
  if (encrypted.length <= 28) throw new Error("HiAnime returned an invalid encrypted stream envelope");
  const iv = encrypted.subarray(0, 12);
  const encryptedBody = encrypted.subarray(12, encrypted.length - 16);
  const authTag = encrypted.subarray(encrypted.length - 16);
  const key = crypto.createHash("sha256").update(nonce + "|" + VIDNEST_SECRET).digest();
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  const plain = Buffer.concat([decipher.update(encryptedBody), decipher.final()]);
  return JSON.parse(plain.toString("utf8"));
}

function upstreamHeader(sources, names, fallback) {
  for (const source of sources) {
    if (!source || typeof source !== "object") continue;
    const key = Object.keys(source).find(candidate => names.some(name => candidate.toLowerCase() === name.toLowerCase()));
    if (key && typeof source[key] === "string" && source[key]) return source[key];
  }
  return fallback;
}

function normaliseSources(req, rawSources, category, label, inheritedHeaders = {}) {
  return (Array.isArray(rawSources) ? rawSources : []).map(item => {
    const url = String(item?.url || item?.file || "");
    const isM3U8 = item?.isM3U8 === true || /\.m3u8(?:$|\?)/i.test(url);
    return {
      url: mediaUrl(req, url, isM3U8, {
        Referer: upstreamHeader([item?.headers, inheritedHeaders], ["referer"], item?.referer || ""),
        Origin: upstreamHeader([item?.headers, inheritedHeaders], ["origin"], ""),
        "User-Agent": upstreamHeader([item?.headers, inheritedHeaders], ["user-agent"], UA),
        Accept: upstreamHeader([item?.headers, inheritedHeaders], ["accept"], "*/*")
      }),
      originalUrl: url,
      quality: String(item?.quality || "Auto"),
      server: String(item?.serverName || item?.server || (label === "hd-1" ? "HD-1" : label === "hd-2" ? "HD-2" : label)),
      type: String(item?.type || label),
      isM3U8,
      isDub: category === "dub"
    };
  }).filter(item => item.url);
}

function normaliseTracks(rows) {
  return (Array.isArray(rows) ? rows : []).filter(item => item && item.lang !== "thumbnails" && item.kind !== "thumbnails").map(item => ({
    url: String(item.url || item.file || ""),
    lang: String(item.lang || item.label || "Subtitles"),
    type: "subtitles"
  })).filter(item => item.url);
}

async function streams(req, animeId, episodeId, anilistId, serverName, category, episodeNumber) {
  const lang = category === "dub" ? "dub" : "sub";
  const actualEpisodeId = safeEpisodeId(animeId, episodeId);
  const server = String(serverName || "hd-1");
  try {
    const url = new URL(API_BASE + "/episode/sources");
    url.searchParams.set("animeEpisodeId", actualEpisodeId);
    url.searchParams.set("server", server);
    url.searchParams.set("category", lang);
    const payload = await requestJson(url.toString(), 3500);
    const data = payload?.data;
    const sources = normaliseSources(req, data?.sources, lang, server, data?.headers || {});
    if (sources.length) {
      return {
        sources,
        tracks: normaliseTracks(data.tracks || data.subtitles),
        servers: [{ id: server, name: server === "hd-1" ? "HD-1" : server === "hd-2" ? "HD-2" : server }],
        intro: data.intro || null,
        outro: data.outro || null
      };
    }
  } catch (_) {}

  const mappedId = await resolveAniListId(animeId, anilistId);
  if (!mappedId) throw new Error("HiAnime source API is unavailable and the episode could not be mapped to AniList.");
  // A legacy episodeId may be an opaque provider ID, not an episode ordinal.
  const episodeNo = String(episodeNumber || (/^\d{1,5}(?:\.\d{1,3})?$/.test(episodeId) ? episodeId : ""));
  if (!/^\d{1,5}(?:\.\d{1,3})?$/.test(episodeNo) || Number(episodeNo) <= 0) {
    throw new Error("HiAnime: an explicit episode number is required for fallback mapping");
  }
  const requested = server.toLowerCase();
  const paths = [];
  if (requested.includes("hianime") || requested.includes("hd-2")) {
    paths.push("hianime/anime/" + mappedId + "/" + episodeNo + "/" + lang + "/hd-2");
  } else if (requested.includes("megaplay")) {
    paths.push("animehub/" + mappedId + "/" + episodeNo + "/" + lang);
  } else {
    paths.push("aniwave_hls/" + mappedId + "/" + episodeNo + "/" + lang);
  }
  paths.push("aniwave_hls/" + mappedId + "/" + episodeNo + "/" + lang);
  paths.push("hianime/anime/" + mappedId + "/" + episodeNo + "/" + lang + "/hd-2");
  paths.push("animehub/" + mappedId + "/" + episodeNo + "/" + lang);

  try {
    return await Promise.any([...new Set(paths)].map(async path => {
      const data = await fetchVidNest(path);
      const raw = data?.sources || data?.multiSrc || [];
      const parsed = normaliseSources(req, raw, lang, path.startsWith("aniwave") ? "AniWave" : path.startsWith("hianime") ? "HiAnime HD-2" : "MegaPlay", data?.headers || {});
      if (!parsed.length) throw new Error("No streams returned");
      return {
        sources: parsed,
        tracks: normaliseTracks(data.subtitles || data.tracks),
        servers: [{ id: path, name: path.startsWith("aniwave") ? "AniWave" : path.startsWith("hianime") ? "HD-2" : "MegaPlay" }],
        intro: data.intro || null,
        outro: data.outro || null
      };
    }));
  } catch (error) {
    const reasons = Array.isArray(error?.errors) ? error.errors : [];
    const detail = reasons.map(item => item?.message).filter(Boolean).slice(0, 2).join("; ");
    throw new Error("HiAnime stream resolution failed" + (detail ? ": " + detail : ""));
  }
}

export default async function handler(req, res) {
  if (req.method !== "GET") return send(res, 405, { error: "Use GET" });
  try {
    const action = String(req.query.action || "");
    if (action === "search") {
      const query = String(req.query.query || "").trim().slice(0, 100);
      if (!query) return send(res, 400, { error: "A search query is required" });
      const page = Math.max(1, Math.min(20, Number.parseInt(req.query.page || "1", 10) || 1));
      return send(res, 200, await search(query, page));
    }
    if (action === "episodes") {
      return send(res, 200, await episodes(String(req.query.id || ""), String(req.query.anilistId || "")));
    }
    if (action === "servers") {
      const result = await servers(String(req.query.id || ""), String(req.query.episodeId || ""), String(req.query.category || "sub"));
      return send(res, 200, result, "no-store");
    }
    if (action === "streams") {
      const episode = String(req.query.episode || "");
      const episodeId = String(req.query.episodeId || "");
      if (!episodeId && (!/^\d{1,5}(?:\.\d{1,3})?$/.test(episode) || Number(episode) <= 0)) {
        return send(res, 400, { error: "A valid episode number or episode ID is required" }, "no-store");
      }
      if (episode && (!/^\d{1,5}(?:\.\d{1,3})?$/.test(episode) || Number(episode) <= 0)) {
        return send(res, 400, { error: "Invalid episode number" }, "no-store");
      }
      const result = await streams(
        req,
        String(req.query.id || ""),
        episodeId || episode,
        String(req.query.anilistId || ""),
        String(req.query.server || "hd-1"),
        String(req.query.category || "sub"),
        episode
      );
      return send(res, 200, result, "no-store");
    }
    return send(res, 400, { error: "Unknown HiAnime action" });
  } catch (error) {
    return send(res, 502, { error: error?.message || "HiAnime is temporarily unavailable" });
  }
}
