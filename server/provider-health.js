// Served as /api/justanime?action=health (Vercel Hobby allows at most 12 serverless functions, so this is not its own api/ file).
// Reports whether each upstream provider is reachable right now, both through the Cloudflare gateway and directly from Vercel.
// Status codes and timings only: no keys, URLs of streams, or response bodies are returned.
import { gatewayConfigured } from "./gateway.js"

const TARGETS = [
  ["justanime", "https://core.justanime.to/api/watch/21/episode/525"],
  ["justanime-site", "https://justanime.to/"],
  ["animetsu", "https://animetsu.net/v2/api/anime/search?query=one%20piece"],
  ["hianime", "https://shonenx-aniwatch-instance.vercel.app/"],
  ["anikoto", "https://anikoto.pw/"],
  ["animehindi", "https://animehindi.fun/"],
]
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"

async function probe(url, viaGateway, env, timeoutMs = 9000) {
  const t = Date.now()
  try {
    let target = url
    const headers = { "user-agent": UA, accept: "*/*" }
    if (viaGateway) {
      const base = new URL(env.GATEWAY_URL)
      base.searchParams.set("url", url)
      target = base.toString()
      headers["x-anidash-key"] = env.GATEWAY_KEY
    }
    const res = await fetch(target, { headers, redirect: "follow", signal: AbortSignal.timeout(timeoutMs) })
    await res.arrayBuffer().catch(() => null)
    return { status: res.status, ms: Date.now() - t, gatewayError: viaGateway ? !!res.headers.get("x-gw-error") : undefined, upstream: viaGateway ? res.headers.get("x-gw-upstream") || undefined : undefined }
  } catch (e) {
    return { status: 0, ms: Date.now() - t, error: (e && e.name === "TimeoutError") ? "timeout " + Math.round(timeoutMs / 1000) + "s" : String((e && e.message) || e).slice(0, 80) }
  }
}

export async function providerHealth(req, res) {
  res.setHeader("Cache-Control", "public, s-maxage=20")
  const env = process.env
  // ?timeout=25000 waits longer (max 25 s) to tell a slow provider from a dead one.
  const timeoutMs = Math.min(25000, Math.max(3000, Number(req.query?.timeout) || 9000))
  const gw = gatewayConfigured(env)
  const rows = await Promise.all(TARGETS.map(async ([name, url]) => {
    const [direct, gateway] = await Promise.all([probe(url, false, env, timeoutMs), gw ? probe(url, true, env, timeoutMs) : Promise.resolve(null)])
    return { name, direct, gateway }
  }))
  // The media relay Worker shares the Cloudflare free quota (100k requests/day): if it is exhausted, everything slows or fails.
  let mediaRelay = null
  const origin = String(env.MEDIA_ORIGIN || "").replace(/\/+$/, "")
  if (/^https:\/\//.test(origin) && !env.ANIDASH_DISABLE_MEDIA_RELAY) {
    const t = Date.now()
    try {
      const r = await fetch(origin + "/health", { signal: AbortSignal.timeout(6000) })
      mediaRelay = { status: r.status, ms: Date.now() - t, body: (await r.text().catch(() => "")).slice(0, 120) }
    } catch (e) { mediaRelay = { status: 0, ms: Date.now() - t, error: String((e && e.message) || e).slice(0, 80) } }
  }
  res.status(200).json({ gatewayConfigured: gw, mediaRelay, checkedAt: new Date().toISOString(), providers: rows })
}
