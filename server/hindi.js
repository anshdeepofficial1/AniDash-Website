import { gatewayFetch } from "./gateway.js";
// Hindi dub sources from animehindi.fun. Best effort: when the title or episode cannot be matched the
// response is empty and the player simply shows no Hindi button.
const SITE = "https://animehindi.fun";
const UA = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36";
const EMBED_HOSTS = /^(ravok\.buzz|rubystm\.com|vidmoly\.(me|to|net)|cloudy\.upns\.one|strmup\.\w+|turbovid\.\w+|turbo\w*\.\w+|streamruby\.\w+|moly\.\w+)$/i;

export const slugify = t => String(t || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
  .replace(/['’`]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

async function page(url) {
  try {
    const r = await gatewayFetch(url, { headers: { "user-agent": UA, accept: "text/html" }, signal: AbortSignal.timeout(8000), redirect: "follow" });
    return r.ok ? await r.text() : null;
  } catch { return null; }
}

export const episodeLinks = html => {
  const out = [];
  for (const m of String(html || "").matchAll(/(?:https?:\/\/animehindi\.fun)?\/episodes\/[a-z0-9][a-z0-9-]*/gi)) {
    const u = m[0].startsWith("http") ? m[0] : SITE + m[0];
    if (!out.includes(u)) out.push(u);
  }
  // The page puts a "Play S:1-E:13" button link before the list, so page order is NOT episode order.
  // Sort by the season/episode numbers in the URL (…-1x13) so index N really is episode N.
  const num = u => { const m = /-(\d+)x(\d+)(?:-[a-z0-9-]*)?$/i.exec(u); return m ? [Number(m[1]), Number(m[2])] : null; };
  return out.every(u => num(u)) ? out.sort((x, y) => num(x)[0] - num(y)[0] || num(x)[1] - num(y)[1]) : out;
};
export const episodeNumberOf = u => { const m = /-\d+x(\d+)(?:-[a-z0-9-]*)?$/i.exec(String(u)); return m ? Number(m[1]) : null; };

export const hostLabel = url => { try { const p = new URL(url).hostname.replace(/^www\./, "").split("."); const n = p.length > 2 && p[0] === "cloudy" ? p[0] : p[0]; return n.charAt(0).toUpperCase() + n.slice(1); } catch { return "Player"; } };

export const embedLinks = html => {
  const out = [];
  for (const m of String(html || "").matchAll(/https?:\/\/[^\s"'<>)\\]+/gi)) {
    let u;
    try { u = new URL(m[0]); } catch { continue; }
    if (!EMBED_HOSTS.test(u.hostname) || /\/d\/|[?&#]dl=|download|\/file\//i.test(m[0])) continue;
    if (!out.includes(u.href)) out.push(u.href);
  }
  return out;
};

// AniList names some seasons by subtitle only; animehindi.fun numbers them. Season number on the site.
const SUBTITLE_SEASONS = [
  [/dr\.?\s*stone[^|]*stone\s*wars/i, 2],
  [/dr\.?\s*stone[^|]*new\s*world/i, 3],
  [/dr\.?\s*stone[^|]*science\s*future/i, 4],
];
export function seasonFromSubtitle(titles) {
  for (const t of titles) for (const [re, n] of SUBTITLE_SEASONS) if (re.test(String(t || ""))) return n;
  return 0;
}
// "Part 2" / "Cour 2": the site merges split cours into one season.
export const isSecondPart = titles => titles.some(t => /\b(part|cour)\s*2\b|\bsecond\s+(part|cour)\b|\b2nd\s+(part|cour)\b/i.test(String(t || "")));

const WORD_SEASONS = { second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6 };

// "Season 2", "2nd Season", "Third Season", "S2" anywhere in the titles.
export function seasonFromTitles(titles) {
  for (const t of titles) {
    const s = String(t || "");
    let m = s.match(/season\s*(\d{1,2})/i) || s.match(/(\d{1,2})(?:st|nd|rd|th)\s+season/i) || s.match(/\bs(\d{1,2})\b/i);
    if (m) return +m[1];
    m = s.match(/\b(second|third|fourth|fifth|sixth)\s+season/i);
    if (m) return WORD_SEASONS[m[1].toLowerCase()];
  }
  return 0;
}

// Series name without the season or subtitle: "Dr. Stone: Stone Wars" -> "Dr. Stone".
export const baseTitle = t => String(t || "")
  .replace(/\((?:tv|\d{4})\)/gi, " ")
  .replace(/\b(?:the\s+)?final\s+season\b/gi, " ")
  .replace(/\b\d{1,2}(?:st|nd|rd|th)\s+season\b/gi, " ")
  .replace(/\bseason\s*\d{1,2}\b/gi, " ")
  .replace(/\bpart\s*\d{1,2}\b/gi, " ")
  .split(/\s*[:\u2013\u2014]\s+|\s+-\s+/)[0]
  .trim();

// The site drops punctuation instead of turning it into a hyphen: "Re:ZERO -Starting Life-" is
// "rezero-starting-life", not "re-zero-starting-life".
export const compactSlug = t => slugify(String(t || "").replace(/[:'’`.!?,]/g, ""));

export function candidateUrls(titles, movie) {
  const full = [], base = [];
  for (const t of titles) {
    for (const s of [compactSlug(t), slugify(t)]) if (s && !full.includes(s)) full.push(s);
    for (const s of [compactSlug(baseTitle(t)), slugify(baseTitle(t))]) if (s && !full.includes(s) && !base.includes(s)) base.push(s);
  }
  const urls = [];
  const add = (kind, s) => urls.push(`${SITE}/${kind}/${s}`, `${SITE}/${kind}/${s}-hindi-dub`);
  for (const s of full) { if (movie) add("movies", s); add("series", s); }
  // A movie must never fall back to the parent series page (that would play episode 1 of the TV show).
  if (!movie) for (const s of base) add("series", s);
  return urls.slice(0, 18);
}

// ---- A-Z index: exact title lookup for names whose slug cannot be guessed -------------------------
const NOISE = new Set(["the", "a", "an", "of", "season", "part", "hindi", "dub", "dubbed", "eng", "jap", "english", "japanese", "tv"]);
export const tokensOf = t => String(t || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
  .replace(/[:'’`.!?,]/g, "").split(/[^a-z0-9]+/).filter(w => w && !NOISE.has(w));
export function indexEntries(html) {
  const out = [], seen = new Set();
  for (const m of String(html || "").matchAll(/\/(series|movies)\/([a-z0-9][a-z0-9-]*)/gi)) {
    const key = m[1].toLowerCase() + "/" + m[2].toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind: m[1].toLowerCase(), slug: m[2].toLowerCase(), url: `${SITE}/${key}`, tokens: tokensOf(m[2].replace(/-/g, " ")) });
  }
  return out;
}
export function bestIndexMatch(entries, titles, movie) {
  let best = null;
  for (const title of titles) {
    const q = tokensOf(title);
    if (!q.length) continue;
    for (const e of entries) {
      if (!e.tokens.length) continue;
      const inter = e.tokens.filter(w => q.includes(w)).length;
      const score = (2 * inter) / (q.length + e.tokens.length) + ((e.kind === "movies") === movie ? 0.05 : -0.2);
      if (score >= 0.8 && (!best || score > best.score)) best = { ...e, score };
    }
  }
  return best;
}
let indexCache = { at: 0, entries: [] };
async function azIndex() {
  if (indexCache.entries.length && Date.now() - indexCache.at < 3600000) return indexCache.entries;
  const html = await page(`${SITE}/az`);
  const entries = indexEntries(html);
  if (entries.length) indexCache = { at: Date.now(), entries };
  return entries.length ? entries : indexCache.entries;
}

async function findSeries(titles, movie) {
  const urls = candidateUrls(titles, movie);
  const pages = await Promise.all(urls.map(page));
  for (let i = 0; i < urls.length; i++) {
    const html = pages[i];
    if (html && (episodeLinks(html).length || embedLinks(html).length)) return { url: urls[i], html };
  }
  // Slug guesses failed: look the exact title up in the site's own A-Z index.
  const hit = bestIndexMatch(await azIndex(), titles, movie);
  if (hit && !urls.includes(hit.url)) {
    const html = await page(hit.url);
    if (html && (episodeLinks(html).length || embedLinks(html).length)) return { url: hit.url, html };
  }
  return null;
}

// Pick which site season an AniList entry corresponds to. Returns the episode page URL or null.
export function pickEpisode(lists, { explicit = 0, total = 0, episode = 1, baseTitleHasSubtitle = false, secondPart = false, offset = 0 }) {
  const seasons = [...lists.keys()].sort((a, b) => a - b);
  if (!seasons.length) return null;
  const at = (s, ep = episode) => lists.get(s)?.find(u => episodeNumberOf(u) === ep) || lists.get(s)?.[ep - 1] || null;
  // `offset` = episodes of the earlier parts/cours of the same season (from AniList PREQUEL links). When the site's
  // season already holds those earlier parts, this part's episode N is site episode N+offset, or not uploaded yet.
  // Never fall back to an earlier episode: that is how "Part 3 episode 2" used to open Part 1 episode 2.
  const merged = s => offset > 0 && (lists.get(s)?.length || 0) >= offset;
  if (seasons.length === 1) return merged(seasons[0]) ? at(seasons[0], episode + offset) : at(seasons[0]);
  if (explicit && lists.has(explicit)) {
    const len = lists.get(explicit).length;
    if (merged(explicit)) return at(explicit, episode + offset);
    // Split cour: AniList lists Part 2 separately, the site has one long season.
    if (secondPart && total && len > total) return at(explicit, episode + (len - total));
    return at(explicit);
  }
  const all = seasons.flatMap(s => lists.get(s));
  const biggest = Math.max(...seasons.map(s => lists.get(s).length));
  if (!total || total > biggest) return all.filter((u, i, a) => a.indexOf(u) === i)[episode - 1] || null; // long runner, absolute numbering
  const matches = seasons.filter(s => lists.get(s).length === total);
  if (matches.length === 1) return at(matches[0]);
  if (!matches.length && !baseTitleHasSubtitle && total <= lists.get(seasons[0]).length) return at(seasons[0]);
  if (matches.length > 1 && !baseTitleHasSubtitle) return at(matches[0]);
  return null; // ambiguous: better no Hindi button than the wrong season
}

// ---- Part / cour offset from AniList ---------------------------------------------------------------
// AniList lists "Part 2" / "Part 3" as separate entries, animehindi.fun keeps one long season.
const partless = t => tokensOf(String(t || "").replace(/\b(part|cour)\s*\d+\b/gi, " ")).join(" ");
const sameSeason = (a, b) => {
  const x = [a?.romaji, a?.english].map(partless).filter(Boolean), y = [b?.romaji, b?.english].map(partless).filter(Boolean);
  return x.some(t => y.includes(t));
};
const MEDIA_QUERY = "query($id:Int){Media(id:$id,type:ANIME){id format episodes title{romaji english} relations{edges{relationType node{id type format episodes title{romaji english}}}}}}";
async function anilistMedia(id) {
  const r = await fetch("https://graphql.anilist.co", { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ query: MEDIA_QUERY, variables: { id } }), signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error("anilist " + r.status);
  const m = (await r.json())?.data?.Media;
  if (!m) throw new Error("no media");
  return m;
}
const offsetCache = new Map();
/** Episodes that came before this entry inside the same named season (0 for a first part). null = unknown. */
export async function partOffset(id, getMedia = anilistMedia) {
  id = Number(id);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const hit = offsetCache.get(id);
  if (hit && Date.now() - hit.at < 6 * 3600000) return hit.value;
  let value = null;
  try {
    let current = await getMedia(id), sum = 0;
    const seen = new Set([current.id]);
    for (let hop = 0; hop < 6; hop++) {
      const pre = (current.relations?.edges || []).find(e => e.relationType === "PREQUEL" && e.node?.type !== "MANGA" && ["TV", "TV_SHORT", "ONA"].includes(e.node?.format) && sameSeason(e.node.title, current.title) && !seen.has(e.node.id));
      if (!pre) break;
      seen.add(pre.node.id);
      sum += Number(pre.node.episodes) || 0;
      current = await getMedia(pre.node.id);
    }
    value = sum;
  } catch { value = null; }
  if (offsetCache.size > 200) offsetCache.clear();
  if (value !== null) offsetCache.set(id, { at: Date.now(), value });
  return value;
}

async function resolveEpisodeUrl(series, opts) {
  const seasons = [...new Set([...series.html.matchAll(/[?&]season=(\d{1,2})/g)].map(m => +m[1]))].sort((a, b) => a - b);
  const lists = new Map();
  if (seasons.length <= 1) lists.set(seasons[0] || 1, episodeLinks(series.html));
  else {
    const pagesBySeason = await Promise.all(seasons.slice(0, 25).map(async s => [s, episodeLinks(await page(`${series.url}?season=${s}`))]));
    for (const [s, l] of pagesBySeason) if (l.length) lists.set(s, l);
  }
  return pickEpisode(lists, opts);
}

export async function hindiHandler(req, res) {
  // Only a real hit is cached for long. An empty answer may come from a failed best-effort probe, so it
  // is re-checked after a minute instead of locking the language out for an hour.
  const cache = hit => res.setHeader("Cache-Control", hit ? "public, s-maxage=300, stale-while-revalidate=60" : "public, s-maxage=60");
  cache(false);
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  // AniList often has only the romaji title; its English synonyms ("Re:ZERO -Starting Life in Another World- Season 4")
  // are what animehindi.fun uses.
  const synonyms = String(req.query.syn || "").split("|").map(x => x.trim()).filter(x => /[A-Za-z]/.test(x)).slice(0, 4);
  const titles = [req.query.title, req.query.alt, ...synonyms].map(x => String(x || "").slice(0, 150)).filter((x, i, a) => x && a.indexOf(x) === i);
  const total = Math.max(0, Math.min(5000, parseInt(req.query.total, 10) || 0));
  const episode = Math.max(1, Math.min(5000, parseInt(req.query.episode, 10) || 1));
  const movie = req.query.kind === "movie";
  const none = { sources: [], embeds: [], available: false };
  const offset = movie ? 0 : (await partOffset(req.query.id)) || 0;
  if (!titles.length) return res.status(200).json(none);
  try {
    const series = await findSeries(titles, movie);
    if (!series) return res.status(200).json(none);
    let epHtml = series.html;
    if (!movie || episodeLinks(series.html).length) {
      const epUrl = await resolveEpisodeUrl(series, { explicit: seasonFromTitles(titles) || seasonFromSubtitle(titles), total, episode, secondPart: isSecondPart(titles), offset, baseTitleHasSubtitle: titles.some(t => baseTitle(t) !== String(t).trim()) });
      if (!epUrl) return res.status(200).json(none);
      epHtml = await page(epUrl);
    }
    const links = embedLinks(epHtml).slice(0, 4);
    const seen = {};
    const embeds = links.map(url => {
      const base = hostLabel(url);
      seen[base] = (seen[base] || 0) + 1;
      const name = seen[base] > 1 ? base + " " + seen[base] : base;
      return { id: "hi-" + name.toLowerCase().replace(/\s+/g, "-"), name, url, type: "embed", isEmbed: true, lang: "hi", langName: "Hindi" };
    });
    cache(embeds.length > 0);
    return res.status(200).json({ sources: [], embeds, available: embeds.length > 0 });
  } catch {
    return res.status(200).json(none);
  }
}
