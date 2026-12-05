import { gatewayFetch } from "../server/gateway.js";
import { signedMediaUrl } from "../server/media-sign.js";
const DEFAULT_SITE_BASES = [
  // The hosts the AniDash app itself uses.
  "https://animepahe.pw",
  "https://anikoto.pw",
  "https://anikototv.to",
  "https://anikoto.cz",
  "https://anikoto.me",
  "https://anikoto.net",
  "https://anikototv.se"
];
const SITE_BASES = [
  process.env.ANIKOTO_BASE_URL
    ? String(process.env.ANIKOTO_BASE_URL).replace(/\/$/, "")
    : null,
  ...DEFAULT_SITE_BASES
].filter((value, index, rows) => value && rows.indexOf(value) === index);
const API_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Safari/537.36";
const ANIKOTO_API_BASE = String(process.env.ANIKOTO_API_URL || "https://anikototvapi.vercel.app/api").replace(/\/$/, "");
const KWIK_ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

const jsonHeaders = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "public, s-maxage=25, stale-while-revalidate=90"
};

function send(res, status, body, cacheControl) {
  Object.entries(jsonHeaders).forEach(([key, value]) => res.setHeader(key, value));
  if (cacheControl) res.setHeader("Cache-Control", cacheControl);
  return res.status(status).json(body);
}

function siteHost(url) {
  try { return new URL(url).hostname.toLowerCase(); } catch { return ""; }
}

function isAnikotoHost(url) {
  const host = siteHost(url);
  return SITE_BASES.some(base => {
    const domain = siteHost(base);
    return host === domain || host.endsWith("." + domain);
  });
}

async function requestText(url, headers = {}, timeout = 7000) {
  const response = await gatewayFetch(url, {
    headers: {
      "User-Agent": API_USER_AGENT,
      Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
      Cookie: "__ddg1=;__ddg2_=",
      Referer: SITE_BASES[0] + "/",
      ...headers
    },
    redirect: "follow",
    signal: AbortSignal.timeout(timeout)
  });
  if (!response.ok) throw new Error("AniKoto returned HTTP " + response.status);
  const finalUrl = response.url || url;
  if (!isAnikotoHost(finalUrl)) throw new Error("AniKoto redirected to an unsupported host");
  return { text: await response.text(), url: finalUrl };
}

async function requestJson(url, headers = {}, timeout = 7000) {
  const result = await requestText(url, { Accept: "application/json, text/plain, */*", ...headers }, timeout);
  const payload = JSON.parse(result.text);
  if (!payload || payload.error) throw new Error(payload?.error || "Invalid AniKoto response");
  return payload;
}

function makeApiUrl(base, params) {
  const url = new URL(base + "/api");
  Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, String(value)));
  return url.toString();
}

async function requestAcrossSites(params) {
  try {
    return await Promise.any(SITE_BASES.map(async base => {
      const payload = await requestJson(makeApiUrl(base, params), { Referer: base + "/" }, 4500);
      return { payload, base };
    }));
  } catch (error) {
    const reasons = Array.isArray(error?.errors) ? error.errors : [];
    const detail = reasons.map(item => item?.message).filter(Boolean).slice(0, 2).join("; ");
    throw new Error("All verified AniKoto mirrors failed" + (detail ? ": " + detail : ""));
  }
}

function normalizeTitle(item) {
  const id = item?.animeId ?? item?.id ?? item?.session ?? item?.slug ?? "";
  return {
    id: String(id),
    animeId: String(item?.animeId ?? item?.id ?? id),
    slug: String(item?.slug || ""),
    title: String(item?.title || item?.name || "Unknown"),
    image: String(item?.poster || item?.image || item?.cover || ""),
    type: String(item?.type || ""),
    year: item?.year ?? item?.premiered ?? "",
    episodes: item?.episodes ?? item?.total ?? null,
    anilistId: item?.anilistId ?? item?.anilist_id ?? null,
    malId: item?.malId ?? item?.mal_id ?? null
  };
}

async function anikotoApiRequest(path, params = {}, timeout = 6500) {
  const url = new URL(ANIKOTO_API_BASE + path);
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
  });
  const response = await gatewayFetch(url.toString(), {
    headers: { Accept: "application/json", "User-Agent": API_USER_AGENT },
    signal: AbortSignal.timeout(timeout)
  });
  if (!response.ok) throw new Error("AniKotoAPI returned HTTP " + response.status);
  const payload = await response.json();
  if (!payload || payload.success === false || payload.error) {
    throw new Error(payload?.message || payload?.error || "AniKotoAPI returned an invalid response");
  }
  return payload;
}

async function search(query, page = 1) {
  const clean = String(query || "").replace(/-/g, " ").replace(/[^a-zA-Z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  if (!clean) return { results: [] };
  try {
    const payload = await anikotoApiRequest("/search", { keyword: clean, page });
    const result = payload.results || payload.data || payload;
    const rows = Array.isArray(result?.data) ? result.data
      : Array.isArray(result?.anime) ? result.anime
      : Array.isArray(result) ? result : [];
    const results = rows.map(normalizeTitle).filter(item => item.id && item.title !== "Unknown");
    if (results.length) return { results, page, hasMore: Number(result?.totalPages || 1) > page };
  } catch (_) {}

  // Legacy website mirror search remains a fallback when the API catalogue is unavailable.
  const { payload, base } = await requestAcrossSites({ m: "search", q: clean });
  const rows = Array.isArray(payload.data) ? payload.data : [];
  return { results: rows.map(normalizeTitle).filter(item => item.id && item.title !== "Unknown"), base };
}

async function episodes(animeId, bases = SITE_BASES) {
  const id = String(animeId || "").trim();
  if (!/^[\w-]{1,160}$/.test(id)) throw new Error("Invalid AniKoto anime ID");

  try {
    const payload = await anikotoApiRequest("/episodes/" + encodeURIComponent(id), {}, 7000);
    const result = payload.results || payload.data || payload;
    const rows = Array.isArray(result?.episodes) ? result.episodes
      : Array.isArray(result?.data?.episodes) ? result.data.episodes
      : [];
    const list = rows.map((item, index) => {
      const number = Number(item?.episode_no ?? item?.episodeNumber ?? item?.number ?? item?.episode ?? index + 1);
      const episodeId = item?.id ?? item?.episodeId ?? item?.session ?? number;
      return {
        id: String(episodeId),
        number,
        title: String(item?.title || item?.name || "Episode " + number).trim() || "Episode " + number,
        thumbnail: String(item?.snapshot || item?.image || item?.thumbnail || ""),
        date: String(item?.date || item?.airDate || ""),
        isFiller: item?.isFiller === true || item?.filler === true || Number(item?.filler || 0) !== 0,
        serverIds: String(item?.server_ids || item?.serverIds || ""),
        malId: String(item?.mal_id || item?.malId || result?.malId || ""),
        anilistId: String(item?.anilist_id || item?.anilistId || result?.anilistId || "")
      };
    }).filter(item => Number.isFinite(item.number) && item.number > 0)
      .sort((a, b) => a.number - b.number);
    if (list.length) return { episodes: list, totalEpisodes: Number(result?.totalEpisodes || list.length), animeId: String(result?.animeId || id) };
  } catch (_) {}

  // Older session-based release endpoint fallback.
  let firstResult;
  try {
    firstResult = await Promise.any(bases.map(async base => {
      const payload = await requestJson(
        makeApiUrl(base, { m: "release", id, sort: "episode_asc" }),
        { Referer: base + "/" },
        4500
      );
      if (!Array.isArray(payload.data)) throw new Error("AniKoto mirror did not return an episode array");
      return { payload, base };
    }));
  } catch (error) {
    const reasons = Array.isArray(error?.errors) ? error.errors : [];
    const detail = reasons.map(item => item?.message).filter(Boolean).slice(0, 2).join("; ");
    throw new Error("AniKoto episode API and legacy mirrors failed" + (detail ? ": " + detail : ""));
  }

  const allRows = [...firstResult.payload.data];
  const lastPage = Math.min(30, Math.max(1, Number(firstResult.payload.last_page || 1)));
  if (lastPage > 1) {
    const pages = await Promise.all(Array.from({ length: lastPage - 1 }, (_, index) =>
      requestJson(makeApiUrl(firstResult.base, { m: "release", id, sort: "episode_asc", page: index + 2 }), { Referer: firstResult.base + "/" }, 4500).catch(() => null)
    ));
    pages.filter(Boolean).forEach(page => { if (Array.isArray(page.data)) allRows.push(...page.data); });
  }
  const flattened = allRows.flat();
  const unique = new Map();
  flattened.forEach((item, index) => {
    const epSession = String(item?.session || "");
    const rawNumber = Number(item?.episode);
    const number = Number.isFinite(rawNumber) && rawNumber > 0 ? rawNumber : index + 1;
    if (!epSession || unique.has(number)) return;
    unique.set(number, {
      id: id + "+" + epSession,
      number,
      title: String(item?.title || "").trim() || "Episode " + number,
      thumbnail: String(item?.snapshot || ""),
      date: "",
      isFiller: Number(item?.filler || 0) !== 0
    });
  });
  const episodes = [...unique.values()].sort((a, b) => a.number - b.number);
  return { episodes, totalEpisodes: episodes.length };
}

function readAttribute(tag, name) {
  const escaped = name.replace(/[.*+?^{}()|[\]\\]/g, "\\$&");
  const match = String(tag).match(new RegExp("(?:^|\\s)" + escaped + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))", "i"));
  return match ? (match[1] ?? match[2] ?? match[3] ?? "") : "";
}

function decodeHtml(value) {
  return String(value || "").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}

function base62ToNumber(value) {
  let number = 0;
  for (const char of String(value)) {
    const index = KWIK_ALPHABET.indexOf(char);
    if (index < 0) return Number.NaN;
    number = number * KWIK_ALPHABET.length + index;
  }
  return number;
}

function unpackPacker(script) {
  const match = String(script).match(/\}\s*\(\s*'([\s\S]*?)'\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*'([\s\S]*?)'\.split\('\|'\)/);
  if (!match) throw new Error("The Kwik player no longer uses the expected packed-script format");
  const payload = match[1].replace(/\\\\/g, "\\").replace(/\\'/g, "'");
  const symbolTable = match[4].split("|");
  return payload.replace(/\b\w+\b/g, word => {
    const index = base62ToNumber(word);
    return Number.isFinite(index) && index < symbolTable.length && symbolTable[index] ? symbolTable[index] : word;
  });
}

async function extractKwik(link, base) {
  let parsed;
  try { parsed = new URL(link, base); } catch { throw new Error("The AniKoto player returned an invalid Kwik URL"); }
  const kwikHosts = ["kwik.cx", "kwik.si", "kwik.to", "kwik.li"];
  const isKwikHost = host => kwikHosts.some(domain => host === domain || host.endsWith("." + domain));
  if (parsed.protocol !== "https:" || !isKwikHost(parsed.hostname)) {
    if (/\.(?:m3u8|mp4)(?:$|\?)/i.test(parsed.pathname + parsed.search)) {
      return { url: parsed.toString(), isM3U8: /\.m3u8/i.test(parsed.pathname), quality: "Auto" };
    }
    throw new Error("AniKoto returned a video host that is not in the Kwik allow-list");
  }
  const response = await gatewayFetch(parsed.toString(), {
    headers: { "User-Agent": API_USER_AGENT, Accept: "text/html,*/*", Referer: "https://animepahe.pw/" },
    redirect: "follow",
    signal: AbortSignal.timeout(5000)
  });
  if (!response.ok) throw new Error("Kwik returned HTTP " + response.status);
  const pageUrl = response.url || parsed.toString();
  const finalUrl = new URL(pageUrl);
  if (finalUrl.protocol !== "https:" || !isKwikHost(finalUrl.hostname)) {
    throw new Error("Kwik redirected to an unsupported host");
  }
  const pageHtml = await response.text();
  const scripts = [...pageHtml.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(match => match[1]);
  let streamUrl = "";
  for (const script of scripts) {
    if (!/eval\s*\(\s*function\s*\(p,a,c,k,e,d\)/.test(script)) continue;
    try {
      const unpacked = unpackPacker(script);
      const found = unpacked.match(/(?:const|let|var)\s+source\s*=\s*['"]([^'"]+\.m3u8(?:\?[^'"]*)?)['"]/i)
        || unpacked.match(/(?:file|src)\s*:\s*['"]([^'"]+\.m3u8(?:\?[^'"]*)?)['"]/i);
      if (found) { streamUrl = decodeHtml(found[1]).replace(/[{}]/g, ""); break; }
    } catch (_) {}
  }
  if (!streamUrl) throw new Error("Could not extract a browser-playable stream from Kwik");
  const source = new URL(streamUrl, pageUrl);
  if (source.protocol !== "https:") throw new Error("Kwik returned an insecure media URL");
  return { url: source.toString(), isM3U8: /\.m3u8(?:$|\?)/i.test(source.toString()), quality: "Auto" };
}


function mediaUrl(req, raw, isHls, playbackHeaders = {}) {
  try {
    const target = new URL(String(raw));
    if (target.protocol !== "https:") return target.toString();
    const hosts = ["neko.justanime.to", "nexabloom.top", "give6beforegtav.site", "megaplay.buzz", "zokoanime.video", "animegg.org", "kwik.cx", "kwik.si", "kwik.to", "kwik.li", "megacloud.blog", "megacloud.tv", "rapid-cloud.co", "rapid-cloud.ru", "vidnest.fun", "norami.top", "kryntal.top", "akirax.buzz", "vid-tube.site", "owocdn.top", "uwucdn.top", "padorupado.ru", "roburnt10.store"];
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

async function streams(req, animeSession, episodeId, category, bases = SITE_BASES) {
  const parts = String(episodeId || "").split("+");
  if (parts.length !== 2 || parts[0] !== String(animeSession) || !parts[1]) {
    throw new Error("AniKoto episode session is missing. Reload the episode list and try again.");
  }
  const pageResult = await Promise.any(bases.map(async candidateBase => {
    const playUrl = new URL(candidateBase + "/play/" + encodeURIComponent(parts[0]) + "/" + encodeURIComponent(parts[1]));
    const page = await requestText(playUrl.toString(), { Referer: candidateBase + "/" }, 3500);
    return { base: candidateBase, page };
  })).catch(error => {
    const reasons = Array.isArray(error?.errors) ? error.errors : [];
    const detail = reasons.map(item => item?.message).filter(Boolean).slice(0, 2).join("; ");
    throw new Error("AniKoto player page unavailable on verified mirrors" + (detail ? ": " + detail : ""));
  });
  const base = pageResult.base;
  const page = pageResult.page;
  const menu = page.text;
  const buttons = [...menu.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/gi)].map(match => ({
    tag: match[0].match(/^<button\b[^>]*>/i)?.[0] || match[0],
    text: match[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
  }));
  const requestDub = category === "dub";
  const candidates = buttons.map(button => {
    const link = decodeHtml(readAttribute(button.tag, "data-src"));
    const audio = String(readAttribute(button.tag, "data-audio")).toLowerCase();
    const resolution = readAttribute(button.tag, "data-resolution");
    return { link, isDub: audio === "eng", quality: resolution ? resolution + "p" : (button.text || "Auto") };
  }).filter(item => item.link && item.isDub === requestDub);
  if (!candidates.length) throw new Error("AniKoto has no " + (requestDub ? "DUB" : "SUB") + " stream listed for this episode");

  const resolved = await Promise.allSettled(candidates.map(async candidate => {
    const extracted = await extractKwik(candidate.link, base);
    const isM3U8 = extracted.isM3U8;
    return {
      url: mediaUrl(req, extracted.url, isM3U8, {
        Referer: "https://kwik.cx/",
        Origin: "https://kwik.cx",
        "User-Agent": API_USER_AGENT,
        Accept: "*/*"
      }),
      originalUrl: extracted.url,
      quality: candidate.quality || extracted.quality || "Auto",
      type: "Kwik",
      isM3U8,
      isDub: requestDub
    };
  }));
  const sources = resolved.filter(item => item.status === "fulfilled").map(item => item.value);
  if (!sources.length) {
    const failure = resolved.find(item => item.status === "rejected")?.reason;
    throw new Error(failure?.message || "AniKoto stream extraction failed");
  }
  return {
    sources,
    tracks: [],
    servers: [{ id: "anikoto", name: "AniKoto • Kwik" }],
    intro: null,
    outro: null
  };
}

function buildDirectAniKotoEmbeds(anilistId, malId, episode, category) {
  const safeAniList = /^\d{1,12}$/.test(String(anilistId || "")) ? String(anilistId) : "";
  const safeMal = /^\d{1,12}$/.test(String(malId || "")) ? String(malId) : "";
  const safeEpisode = Math.max(1, Math.min(9999, Number.parseInt(episode, 10) || 1));
  const lang = category === "dub" ? "dub" : "sub";
  const results = [];
  const add = (id, name, url) => results.push({
    id,
    name,
    url,
    type: "embed",
    isEmbed: true,
    // A constructed URL does not prove that the provider has a playable episode.
    iframeReady: false,
    availability: "unverified",
    isDub: lang === "dub"
  });

  // These URL builders mirror the provider registry documented by AniKotoAPI.
  // They let playback continue even while the shared AniKoto API is paused.
  if (safeMal) {
    add("megaplay", "MegaPlay", "https://megaplay.buzz/stream/mal/" + safeMal + "/" + safeEpisode + "/" + lang);
    add("megavid", "Megavid", "https://megavid.buzz/mal/" + safeMal + "/" + safeEpisode + "/" + lang + "?color=%23e63946&autoplay=true");
  } else if (safeAniList) {
    add("megaplay", "MegaPlay", "https://megaplay.buzz/stream/ani/" + safeAniList + "/" + safeEpisode + "/" + lang);
    add("megavid", "Megavid", "https://megavid.buzz/ani/" + safeAniList + "/" + safeEpisode + "/" + lang + "?color=%23e63946&autoplay=true");
  }

  if (safeAniList) {
    add("anixo", "AniXo", "https://anixo.buzz/embed/ani/" + safeAniList + "/" + safeEpisode + "/" + lang + "?color=%23e63946");
  }
  return results;
}

async function getAniKotoEmbedFallback(anilistId, malId, episode, category) {
  // These provider URLs are deterministic from AniList/MAL IDs. Do not wait
  // on the shared API: its own documentation warns that it may be rate-limited
  // or paused, while these local URL builders are enough to start the iframe.
  return buildDirectAniKotoEmbeds(anilistId, malId, episode, category);
}


const normName = value => String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Finds the show on AniKoto from its AniList data, picks the episode and returns playable Kwik streams. */
async function autoStreams(req, { anilistId, titles, episode, category, year, eps, movie }) {
  const reasons = [];
  let found = null;
  let pinned = null;
  for (const title of titles.filter(Boolean).slice(0, 2)) {
    let rows = [];
    let rowsBase = null;
    try { const found2 = await search(title); rows = found2.results; rowsBase = found2.base || null; } catch (error) { reasons.push("search: " + (error?.message || error)); continue; }
    const wanted = normName(title);
    const scored = rows.map(row => {
      const name = normName(row.title);
      let score = 0;
      if (anilistId && String(row.anilistId || "") === String(anilistId)) score += 100;
      if (name === wanted) score += 40; else if (name.startsWith(wanted)) score += 15; else if (wanted.startsWith(name)) score += 5;
      const isMovie = /movie/i.test(row.type);
      if (isMovie === movie) score += 10;
      if (year && String(row.year) === String(year)) score += 20;
      if (eps && Number(row.episodes) === Number(eps)) score += 15;
      return { row, score };
    }).sort((a, b) => b.score - a.score);
    if (scored[0] && scored[0].score >= 40) { found = scored[0].row; pinned = rowsBase; break; }
  }
  if (!found) throw new Error("AniKoto: show not found" + (reasons.length ? " (" + reasons[0] + ")" : ""));
  // Sessions only work on the site that issued them, so stay on the mirror that found the show.
  const bases = pinned ? [pinned] : SITE_BASES;
  const list = await episodes(found.id, bases);
  const item = list.episodes.find(entry => entry.number === episode) || (movie && episode === 1 && list.episodes.length === 1 ? list.episodes[0] : null);
  if (!item) throw new Error("AniKoto: episode " + episode + " not listed");
  const episodeId = String(item.id).includes("+") ? String(item.id) : found.id + "+" + item.id;
  return streams(req, found.id, episodeId, category, bases);
}

export default async function handler(req, res) {
  if (req.method !== "GET") return send(res, 405, { error: "Use GET" });
  try {
    const action = String(req.query.action || "");
    if (action === "search") {
      const query = String(req.query.query || "").trim().slice(0, 100);
      if (!query) return send(res, 400, { error: "A search query is required" });
      return send(res, 200, await search(query, Math.max(1, Math.min(20, Number.parseInt(req.query.page || "1", 10) || 1))));
    }
    if (action === "episodes") {
      return send(res, 200, await episodes(req.query.id));
    }
    if (action === "auto") {
      const episode = Number(req.query.episode);
      if (!Number.isSafeInteger(episode) || episode < 1) {
        return send(res, 400, { error: "A valid episode number is required" }, "no-store");
      }
      const resolved = await autoStreams(req, {
        anilistId: String(req.query.anilistId || ""),
        titles: [req.query.title, req.query.alt].map(v => String(v || "").slice(0, 120)),
        episode,
        category: req.query.category === "dub" ? "dub" : "sub",
        year: String(req.query.year || ""),
        eps: Number(req.query.eps) || 0,
        movie: req.query.fmt === "MOVIE"
      });
      return send(res, 200, resolved, "no-store");
    }
    if (action === "servers") {
      return send(res, 200, { servers: [{ id: "anikoto-embeds", name: "AniKoto direct embeds" }] });
    }
    if (action === "streams") {
      const category = req.query.category === "dub" ? "dub" : "sub";
      const episodeNumber = String(req.query.episode || req.query.episodeId || "1").split("+").pop().replace(/[^0-9]/g, "") || "1";
      const embeds = await getAniKotoEmbedFallback(
        String(req.query.anilistId || ""),
        String(req.query.malId || ""),
        episodeNumber,
        category
      ).catch(() => []);

      // The current AniKotoAPI recommends direct iframe embeds because its
      // source site's server-side AJAX/stream endpoints can be blocked.
      if (embeds.length && !String(req.query.episodeId || "").includes("+")) {
        return send(res, 200, {
          sources: [],
          embeds,
          fallback: true,
          mode: "direct-embed-api",
          servers: [{ id: "anikoto-embeds", name: "AniKoto direct embeds" }]
        }, "no-store");
      }

      try {
        const resolved = await streams(req, req.query.id, req.query.episodeId, category);
        return send(res, 200, { ...resolved, embeds }, "no-store");
      } catch (streamError) {
        if (embeds.length) {
          return send(res, 200, {
            sources: [],
            embeds,
            fallback: true,
            fallbackReason: streamError?.message || "AniKoto native stream extraction was blocked"
          }, "no-store");
        }
        throw streamError;
      }
    }
    return send(res, 400, { error: "Unknown AniKoto action" });
  } catch (error) {
    return send(res, 502, { error: error?.message || "AniKoto is temporarily unavailable" });
  }
}
