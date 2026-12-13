// Routes provider API/playlist requests through the optional Cloudflare gateway (worker/gateway.js).
// Enabled only when GATEWAY_URL and GATEWAY_KEY are set in Vercel. If the gateway itself is down, falls back to a direct request.
const FORWARD = ["referer", "origin", "user-agent", "accept", "accept-language", "range"]

export function gatewayConfigured(env = process.env) { return !!(env.GATEWAY_URL && env.GATEWAY_KEY) }

const usable = res => res.status < 400 || res.status === 404

// Gateway first; direct is the safety net with its own fresh time budget:
// - the gateway itself fails, or answers with a provider error (403/429/5xx): try direct too and keep the better answer;
// - the gateway is merely slow (no answer within GATEWAY_HEDGE_MS, default 3.5 s): race direct against it.
// A slow gateway must never consume the whole budget and leave the direct route with an already-expired signal.
export async function gatewayFetch(url, init = {}, env = process.env, doFetch = fetch) {
  if (!gatewayConfigured(env)) return doFetch(url, init)
  let base
  try { base = new URL(env.GATEWAY_URL); if (base.protocol !== "https:") throw new Error("not https") } catch { return doFetch(url, init) }
  const headers = { "x-anidash-key": env.GATEWAY_KEY }
  const given = init.headers instanceof Headers ? Object.fromEntries(init.headers.entries()) : (init.headers || {})
  for (const [k, v] of Object.entries(given)) if (FORWARD.includes(k.toLowerCase()) && typeof v === "string") headers["x-fwd-" + k.toLowerCase()] = v
  base.searchParams.set("url", String(url))
  const hedgeMs = Number(env.GATEWAY_HEDGE_MS) > 0 ? Number(env.GATEWAY_HEDGE_MS) : 3500

  const viaGateway = async () => {
    const res = await doFetch(base.toString(), { method: "GET", headers, signal: init.signal, redirect: "follow" })
    // x-gw-error marks a failure of the gateway itself (not of the provider).
    if (res.headers.get("x-gw-error") && res.status !== 400) throw new Error("gateway error")
    return res
  }
  const direct = () => doFetch(url, { ...init, signal: AbortSignal.timeout(8000) })
  const settle = p => p.then(r => ({ r }), e => ({ e }))

  const gw = settle(viaGateway())
  let dp = null
  const startDirect = () => (dp ||= settle(direct()))
  let timer
  const slow = new Promise(resolve => { timer = setTimeout(resolve, hedgeMs, "slow") })
  const first = await Promise.race([gw, slow])
  clearTimeout(timer)

  if (first !== "slow") {
    if (first.r && usable(first.r)) return first.r
    const d = await startDirect()
    if (d.r && usable(d.r)) return d.r
    if (first.r) return first.r
    if (d.r) return d.r
    throw first.e || d.e
  }
  // Gateway is slow: race both and take the first usable answer.
  startDirect()
  const winner = await new Promise(resolve => {
    let n = 0
    const done = () => { if (++n === 2) resolve(null) }
    for (const p of [gw, dp]) p.then(x => { if (x.r && usable(x.r)) resolve(x); done() })
  })
  if (winner) return winner.r
  const [a, b] = await Promise.all([gw, dp])
  if (a.r || b.r) return a.r || b.r
  throw a.e || b.e
}
