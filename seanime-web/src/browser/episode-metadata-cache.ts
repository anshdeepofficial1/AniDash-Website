import {publicApiUrl} from "./public-api-origin"
export type Metadata = {
  number: number
  title: string
  image?: string
  aired?: string
  filler?: boolean
  recap?: boolean
}

const metadataCache = new Map<string, Metadata[]>()
const metadataPending = new Map<string, Promise<Metadata[]>>()
const metadataStoragePrefix = "anidash.episodes.v3:"
export function cachedEpisodePage(id: number, page: number): Metadata[] | undefined {
  const key = id + ":" + page
  const memory = metadataCache.get(key)
  if (memory) return memory
  try {
    const item = JSON.parse(localStorage.getItem(metadataStoragePrefix + key) || "null") as {at: number; episodes: Metadata[]} | null
    if (item && Date.now() - item.at < 7 * 86400000 && Array.isArray(item.episodes)) {
      metadataCache.set(key, item.episodes)
      return item.episodes
    }
  } catch {}
}
// Episode numbers are stable selection keys, not provider-specific playback IDs.
const hasTitle = (items: Metadata[], episode?: number) =>
  episode ? items.some(item => item.number === episode && !!item.title?.trim()) : items.some(item => !!item.title?.trim())

export function loadEpisodePage(id: number, mal: number, page: number, fast = true, force = false, episode?: number): Promise<Metadata[]> {
  const key = id + ":" + page
  const requestKey = key + ":" + (episode || 0) + ":" + Number(force)
  const old = cachedEpisodePage(id, page)
  if (old?.length && !force && hasTitle(old, episode) && old.every(item => !!item.title?.trim())) return Promise.resolve(old)
  const pending = metadataPending.get(requestKey)
  if (pending) return pending
  const get = async <T>(path: string): Promise<T[]> => {
    const response = await fetch(publicApiUrl(path), {
      // Preview deployments require their own authentication cookie. Same-origin
      // credentials preserve it without sending cookies to the public metadata Worker.
      credentials: "same-origin", signal: AbortSignal.timeout(12000), ...(force ? { cache: "reload" as const } : {})
    })
    if (!response.ok) throw Error("Metadata unavailable")
    const items = ((await response.json()) as {episodes?: T[]}).episodes
    if (!Array.isArray(items) || !items.length) throw Error("Episode metadata empty")
    return items
  }
  const first = (page - 1) * 100 + 1, last = page * 100
  const request = (async () => {
    const byNumber = new Map<number, Metadata>((old || []).map(item => [item.number, item]))
    const merge = (items: Metadata[]) => {
      for (const item of items) {
        if (!Number.isSafeInteger(item.number) || item.number < first || item.number > last) continue
        const prior = byNumber.get(item.number)
        byNumber.set(item.number, { ...prior, ...item, title: item.title?.trim() || prior?.title || "", image: item.image || prior?.image, aired: item.aired || prior?.aired })
      }
    }
    try {
      merge(await get<Metadata>("/api/episode-metadata?anilist=" + id + "&id=" + mal + "&page=" + page + (fast ? "&fast=1" : "")))
    } catch {}
    // The existing independent public mapping route is a fallback for missing titles
    // or failed metadata requests. Never substitute a different episode.
    if (!hasTitle([...byNumber.values()], episode)) {
      try {
        const mapped = await get<{number: number; title?: string; thumbnail?: string; date?: string}>("/api/episode-map?anilistId=" + id)
        merge(mapped.map((item: {number: number; title?: string; thumbnail?: string; date?: string}) => ({
          number: item.number,
          title: item.title === "Episode " + item.number ? "" : item.title || "",
          image: item.thumbnail || undefined,
          aired: item.date || undefined
        })))
      } catch {}
    }
    // A prefetch may have completed while this request was in flight. Keep its
    // additional rows, but retain the fresher fields fetched here.
    for (const item of cachedEpisodePage(id, page) || []) {
      const current = byNumber.get(item.number)
      byNumber.set(item.number, current ? { ...item, ...current, title: current.title || item.title, image: current.image || item.image, aired: current.aired || item.aired } : item)
    }
    const merged = [...byNumber.values()].sort((a,b) => a.number - b.number)
    if (!merged.length) throw Error("Episode metadata empty")
    if (metadataCache.size >= 120) metadataCache.delete(metadataCache.keys().next().value!)
    metadataCache.set(key, merged)
    try {
      localStorage.setItem(metadataStoragePrefix + key, JSON.stringify({ at: Date.now(), episodes: merged }))
      const keys = Object.keys(localStorage).filter(k => k.startsWith(metadataStoragePrefix))
      while (keys.length > 50) localStorage.removeItem(keys.shift()!)
    } catch {}
    return merged
  })().finally(() => metadataPending.delete(requestKey))
  metadataPending.set(requestKey, request)
  return request
}
export function cachedEpisodeMetadata(id: number, pages: number[]) {
  return Object.fromEntries(pages.flatMap(page => cachedEpisodePage(id, page) || []).map(item => [item.number, item])) as Record<number, Metadata>
}
export function prefetchEpisodeMetadata(media: {id:number;idMal?:number|null},episode=1){
 if(!Number.isSafeInteger(media.id)||media.id<=0)return
 const page=Math.max(1,Math.ceil(episode/100))
 if(page<=30)void loadEpisodePage(media.id,media.idMal||0,page,true,false,episode).catch(()=>{})
}
