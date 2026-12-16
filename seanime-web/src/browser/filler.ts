import { publicApiUrl } from "./public-api-origin"

export type EpisodeKind = "filler" | "recap"
export type FillerMap = Record<number, EpisodeKind>

const PREFIX = "anidash.filler.v1:"
const memory = new Map<string, FillerMap>()
const pending = new Map<string, Promise<FillerMap | null>>()

const key = (mal: number, page: number) => mal + ":" + page
function fromRows(rows: { number: number, filler?: boolean, recap?: boolean }[]): FillerMap {
  const out: FillerMap = {}
  for (const row of rows) {
    if (!Number.isSafeInteger(row?.number)) continue
    if (row.filler) out[row.number] = "filler"
    else if (row.recap) out[row.number] = "recap"
  }
  return out
}

export function cachedFillerPage(mal: number, page: number): FillerMap | undefined {
  const k = key(mal, page)
  const hit = memory.get(k)
  if (hit) return hit
  try {
    const item = JSON.parse(localStorage.getItem(PREFIX + k) || "null") as { at: number, map: FillerMap } | null
    // Airing shows get new flags as episodes air, so keep the local copy short-lived.
    if (item && Date.now() - item.at < 3 * 86400000 && item.map) { memory.set(k, item.map); return item.map }
  } catch {}
}

/** One page (100 episodes) of filler/recap flags. Resolves null when the data could not be loaded (never throws). */
export function loadFillerPage(mal: number, page: number): Promise<FillerMap | null> {
  if (!Number.isSafeInteger(mal) || mal <= 0 || page < 1 || page > 30) return Promise.resolve(null)
  const cached = cachedFillerPage(mal, page)
  if (cached) return Promise.resolve(cached)
  const k = key(mal, page)
  const inflight = pending.get(k)
  if (inflight) return inflight
  const request = (async () => {
    try {
      const response = await fetch(publicApiUrl("/api/episode-metadata?filler=1&id=" + mal + "&page=" + page), { credentials: "same-origin", signal: AbortSignal.timeout(12000) })
      if (!response.ok) return null
      const body = await response.json() as { episodes?: { number: number, filler?: boolean, recap?: boolean }[] }
      if (!Array.isArray(body.episodes)) return null
      const map = fromRows(body.episodes)
      memory.set(k, map)
      try {
        localStorage.setItem(PREFIX + k, JSON.stringify({ at: Date.now(), map }))
        const keys = Object.keys(localStorage).filter(x => x.startsWith(PREFIX))
        while (keys.length > 60) localStorage.removeItem(keys.shift()!)
      } catch {}
      return map
    } catch { return null }
  })().finally(() => pending.delete(k))
  pending.set(k, request)
  return request
}
