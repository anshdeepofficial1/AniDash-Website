import React from "react"
import { useQuery } from "@tanstack/react-query"
import { useRouter } from "@/lib/navigation"
import { LuArrowLeft, LuBookOpen, LuChevronLeft, LuChevronRight, LuRefreshCw, LuSearch } from "react-icons/lu"

/**
 * Online chapters through MangaDex's public API (api.mangadex.org).
 * - Title match is verified against AniList/MAL IDs published by MangaDex; no ID match = no chapters
 *   (we never silently show a different manga).
 * - Page images load straight from MangaDex's image network, not through Vercel or the Worker.
 * - Chapter numbers are kept as strings/decimals (74.5, 71.7 ...) and are never rounded.
 */
const API = "https://api.mangadex.org"
type MdChapter = { id: string; number: string; value: number; title: string; volume: string; pages: number; at: string; lang: string }
type MdProgress = { page: number; total: number; complete: boolean; updatedAt: number }
const progressKey = (id: number) => "anidash.manga.online.v1." + id
function readProgress(id: number): Record<string, MdProgress> { try { return JSON.parse(localStorage.getItem(progressKey(id)) || "{}") || {} } catch { return {} } }
function writeProgress(id: number, chapterId: string, p: MdProgress) {
  try { const all = readProgress(id); all[chapterId] = p; localStorage.setItem(progressKey(id), JSON.stringify(all)); window.dispatchEvent(new Event("anidash-manga-online")) } catch { /* storage unavailable */ }
}
function useProgress(id: number) {
  const [state, set] = React.useState(() => readProgress(id))
  React.useEffect(() => { const update = () => set(readProgress(id)); update(); window.addEventListener("anidash-manga-online", update); return () => window.removeEventListener("anidash-manga-online", update) }, [id])
  return state
}
async function md(path: string, signal?: AbortSignal): Promise<any> {
  const res = await fetch(API + path, { signal: signal || AbortSignal.timeout(15000) })
  if (!res.ok) throw new Error("MangaDex responded with HTTP " + res.status)
  return res.json()
}
const titlesOf = (m: any) => [m.title?.english, m.title?.romaji, m.title?.userPreferred, ...(m.synonyms || []).slice(0, 2)].filter(Boolean).filter((v: string, i: number, a: string[]) => a.indexOf(v) === i)

async function matchManga(media: any): Promise<string | null> {
  for (const title of titlesOf(media).slice(0, 3)) {
    const json = await md("/manga?limit=10&contentRating[]=safe&contentRating[]=suggestive&contentRating[]=erotica&title=" + encodeURIComponent(title))
    const hit = (json.data || []).find((item: any) => {
      const links = item.attributes?.links || {}
      return String(links.al || "") === String(media.id) || (media.idMal && String(links.mal || "") === String(media.idMal))
    })
    if (hit) return hit.id
  }
  return null
}
async function loadChapters(mangaId: string): Promise<MdChapter[]> {
  const out: MdChapter[] = []
  for (let offset = 0; offset < 4000; offset += 500) {
    const json = await md(`/manga/${mangaId}/feed?limit=500&offset=${offset}&translatedLanguage[]=en&includeExternalUrl=0&order[chapter]=asc&contentRating[]=safe&contentRating[]=suggestive&contentRating[]=erotica`)
    for (const c of json.data || []) {
      const a = c.attributes || {}
      if (a.externalUrl || !(a.pages > 0)) continue
      const value = a.chapter == null ? NaN : Number(a.chapter)
      out.push({ id: c.id, number: a.chapter ?? "Oneshot", value: Number.isFinite(value) ? value : -1, title: a.title || "", volume: a.volume || "", pages: a.pages, at: a.readableAt || a.publishAt || "", lang: a.translatedLanguage || "en" })
    }
    if (offset + (json.data || []).length >= (json.total || 0) || (json.data || []).length < 500) break
  }
  const seen = new Set<string>()
  return out.filter(c => (seen.has(c.number) ? false : (seen.add(c.number), true))).sort((a, b) => a.value - b.value)
}
export function useOnlineManga(media: any) {
  const id = Number(media.id)
  const match = useQuery({ queryKey: ["md-match", id], queryFn: () => matchManga(media), staleTime: 3600000, retry: 1 })
  const chapters = useQuery({ queryKey: ["md-chapters", match.data], queryFn: () => loadChapters(match.data as string), enabled: !!match.data, staleTime: 180000, retry: 1 })
  return { match, chapters }
}
const href = (id: number, chapterId: string) => "/manga?view=read&id=" + id + "&src=md&chapter=" + encodeURIComponent(chapterId)

export function OnlineChapters({ media }: { media: any }) {
  const id = Number(media.id), { match, chapters } = useOnlineManga(media), progress = useProgress(id), router = useRouter()
  const [search, setSearch] = React.useState(""), [desc, setDesc] = React.useState(true)
  const list = chapters.data || []
  const last = list.filter(c => progress[c.id]).sort((a, b) => progress[b.id].updatedAt - progress[a.id].updatedAt)[0]
  const resume = last ? (progress[last.id].complete ? list.find(c => c.value > last.value) || last : last) : list[0]
  const shown = list.filter(c => ("chapter " + c.number + " " + c.title).toLowerCase().includes(search.toLowerCase()))
  if (desc) shown.reverse()
  return <section className="min-w-0 space-y-4 rounded-xl border bg-[--paper] p-3 sm:p-5" aria-label="Online chapters">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-xl font-semibold">Read online</h2><p className="text-xs text-[--muted]">English chapters from MangaDex{list.length ? " · " + list.length + " chapters" : ""}</p></div>
      {resume && <button type="button" onClick={() => router.push(href(id, resume.id))} className="flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-black"><LuBookOpen />{last ? "Continue Chapter " + resume.number : "Start Chapter " + resume.number}</button>}
    </div>
    {match.isPending || (match.data && chapters.isPending) ? <p role="status" className="text-sm text-[--muted]">Looking for chapters…</p>
      : match.isError || chapters.isError ? <p role="alert" className="text-sm">Chapters could not be loaded. <button type="button" className="underline" onClick={() => { void match.refetch(); void chapters.refetch() }}>Try again</button></p>
      : !match.data ? <p className="text-sm text-[--muted]">No verified online source for this title. You can still import your own CBZ chapters below.</p>
      : !list.length ? <p className="text-sm text-[--muted]">No readable English chapters are available for this title.</p>
      : <>
        <div className="flex min-w-0 flex-wrap gap-2">
          <label className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border px-3"><LuSearch className="shrink-0" /><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search chapters" aria-label="Search online chapters" className="w-full min-w-0 bg-transparent py-2 text-sm outline-none" /></label>
          <button type="button" onClick={() => setDesc(v => !v)} className="rounded-lg border px-3 py-2 text-sm">{desc ? "Newest first" : "Oldest first"}</button>
        </div>
        <div className="max-h-[520px] divide-y overflow-y-auto">{shown.map(c => { const p = progress[c.id]; return <button key={c.id} type="button" onClick={() => router.push(href(id, c.id))} className="flex w-full min-w-0 items-center gap-3 p-2 text-left hover:bg-[--subtle]">
          <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">Chapter {c.number}{c.title ? " · " + c.title : ""}</span><span className="block text-xs text-[--muted]">{[c.volume ? "Vol " + c.volume : "", c.pages + " pages", c.at ? new Date(c.at).toLocaleDateString() : ""].filter(Boolean).join(" · ")}</span></span>
          {p && <span className="shrink-0 text-xs text-[--muted]">{p.complete ? "Read" : "Page " + (p.page + 1) + "/" + p.total}</span>}<LuChevronRight className="shrink-0" /></button> })}</div>
      </>}
  </section>
}

type AtHome = { base: string; hash: string; data: string[]; saver: string[] }
async function atHome(chapterId: string): Promise<AtHome> {
  const j = await md("/at-home/server/" + chapterId)
  if (!j.baseUrl || !j.chapter?.hash) throw new Error("MangaDex did not return page servers for this chapter")
  return { base: j.baseUrl, hash: j.chapter.hash, data: j.chapter.data || [], saver: j.chapter.dataSaver || [] }
}
function Page({ src, index, onVisible, onFail, eager=false, zoom=1 }: { src: string; index: number; onVisible: (i: number) => void; onFail: () => void; eager?: boolean; zoom?: number }) {
  const ref = React.useRef<HTMLDivElement>(null), [near, setNear] = React.useState(eager || index < 3), [attempt, setAttempt] = React.useState(0), [failed, setFailed] = React.useState(false), [loaded, setLoaded] = React.useState(false)
  React.useEffect(() => { const el = ref.current; if (!el) return; const lazy = new IntersectionObserver(e => { if (e.some(x => x.isIntersecting)) { setNear(true); lazy.disconnect() } }, { rootMargin: "1500px 0px" }); lazy.observe(el); return () => lazy.disconnect() }, [])
  React.useEffect(() => { const el = ref.current; if (!el) return; const seen = new IntersectionObserver(e => { if (loaded && e.some(x => x.isIntersecting)) onVisible(index) }, { rootMargin: "-40% 0px -40% 0px" }); seen.observe(el); return () => seen.disconnect() }, [index, onVisible, loaded])
  React.useEffect(() => { setFailed(false); setLoaded(false); setAttempt(0) }, [src])
  return <div ref={ref} id={"md-page-" + index} style={{width: (zoom*100)+"%",maxWidth:900*zoom}} className="mx-auto flex min-h-[320px] scroll-mt-32 items-center justify-center bg-neutral-950">
    {near && !failed && <img src={src} alt={"Page " + (index + 1)} decoding="async" onLoad={() => setLoaded(true)} onError={() => { if (attempt < 2) setTimeout(() => setAttempt(a => a + 1), 800 * (attempt + 1)); else { setFailed(true); onFail() } }} key={attempt} className={"h-auto w-full " + (loaded ? "" : "min-h-[320px]")} />}
    {failed && <div className="p-6 text-center"><p role="alert" className="text-red-400">Page {index + 1} failed to load.</p><button type="button" onClick={() => { setFailed(false); setAttempt(0) }} className="mt-2 inline-flex items-center gap-2 rounded border px-3 py-1 text-sm"><LuRefreshCw />Retry</button></div>}
    {!near && <span className="text-xs text-white/40">Page {index + 1}</span>}
  </div>
}
export function OnlineReader({ media, chapterId }: { media: any; chapterId: string }) {
  const id = Number(media.id), router = useRouter(), { match, chapters } = useOnlineManga(media), list = chapters.data || []
  const idx = list.findIndex(c => c.id === chapterId), chapter = list[idx], prev = idx > 0 ? list[idx - 1] : undefined, next = idx >= 0 ? list[idx + 1] : undefined
  const [saver, setSaver] = React.useState(() => { try { return localStorage.getItem("anidash.manga.data-saver") === "1" } catch { return false } })
  const [nonce, setNonce] = React.useState(0), [page, setPage] = React.useState(()=>readProgress(id)[chapterId]?.page||0)
  const [mode,setMode]=React.useState<"vertical"|"rtl"|"ltr"|"double">(()=>{try{const v=localStorage.getItem("anidash.manga.reader-mode");return v==="rtl"||v==="ltr"||v==="double"?v:"vertical"}catch{return "vertical"}})
  const [zoom,setZoom]=React.useState(1)
  const pinch=React.useRef<{distance:number;zoom:number}|null>(null)
  const restored=React.useRef(false)
  const stage=React.useRef<HTMLElement>(null)
  const pages = useQuery({ queryKey: ["md-pages", chapterId, nonce], queryFn: () => atHome(chapterId), enabled: !!chapter, staleTime: 600000, retry: 1 })
  const files = pages.data ? (saver && pages.data.saver.length ? pages.data.saver : pages.data.data) : []
  const folder = saver && pages.data?.saver.length ? "data-saver" : "data"
  const total = files.length
  const save = React.useCallback((n: number, complete = false) => { if (!total) return; const i = Math.max(0, Math.min(total - 1, n)); const previous=readProgress(id)[chapterId]; setPage(i); if(previous?.page!==i||complete&&!previous.complete)writeProgress(id, chapterId, { page: i, total, complete: complete||!!previous?.complete, updatedAt: Date.now() }) }, [id, chapterId, total])
  const jump=React.useCallback((n:number)=>{if(!total)return;const i=Math.max(0,Math.min(total-1,n));setPage(i);if(mode==="vertical")requestAnimationFrame(()=>document.getElementById("md-page-"+i)?.scrollIntoView({block:"start"}))},[mode,total])
  const step=React.useCallback((direction:number)=>jump(page+direction*(mode==="double"?2:1)),[jump,page,mode])
  React.useEffect(()=>{function key(e:KeyboardEvent){if(mode==="vertical"||e.altKey||e.ctrlKey||e.metaKey||(e.target as HTMLElement)?.closest("input,select,textarea,button"))return;if(e.key==="ArrowLeft"||e.key==="ArrowRight"){e.preventDefault();step((e.key==="ArrowRight"?1:-1)*(mode==="rtl"?-1:1))}}window.addEventListener("keydown",key);return()=>window.removeEventListener("keydown",key)},[mode,step])
  function switchMode(value:typeof mode){setMode(value);try{localStorage.setItem("anidash.manga.reader-mode",value)}catch{}if(value==="vertical")setTimeout(()=>document.getElementById("md-page-"+page)?.scrollIntoView({block:"start"}),100)}
  const visible=mode==="vertical"?files.map((_,i)=>i):mode==="double"?[page,page+1].filter(i=>i<total):[page].filter(i=>i<total)
  React.useEffect(() => { if (!total||restored.current) return; restored.current=true;const start=readProgress(id)[chapterId];const i=Math.max(0,Math.min(total-1,start?.page||0));setPage(i);const timer=window.setTimeout(()=>{if(mode==="vertical")document.getElementById("md-page-"+i)?.scrollIntoView({block:"start"})},300);return()=>clearTimeout(timer) }, [id, chapterId, total, mode])
  const back = () => router.push("/manga?view=detail&id=" + id)
  const go = (c?: { id: string }) => c && router.push(href(id, c.id))
  return <section ref={stage} className="min-w-0 bg-black text-white">
    <header className="sticky top-0 z-50 flex min-w-0 flex-wrap items-center gap-2 border-b border-white/10 bg-neutral-950/95 p-3">
      <button type="button" aria-label="Back to chapters" onClick={back} className="rounded border border-white/20 p-2"><LuArrowLeft /></button>
      <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold">{media.title?.english || media.title?.romaji}</p><p className="text-xs text-white/60">{chapter ? "Chapter " + chapter.number : "Chapter"}{total ? " · Page " + (page + 1) + "/" + total : ""}</p></div>
      <button type="button" disabled={!prev} onClick={() => go(prev)} aria-label="Previous chapter" className="rounded border border-white/20 p-2 disabled:opacity-30"><LuChevronLeft /></button>
      <button type="button" disabled={!next} onClick={() => go(next)} aria-label="Next chapter" className="rounded border border-white/20 p-2 disabled:opacity-30"><LuChevronRight /></button>
      <select aria-label="Reading mode" value={mode} onChange={e=>switchMode(e.target.value as typeof mode)} className="rounded border border-white/20 bg-neutral-900 p-1 text-xs"><option value="vertical">Vertical</option><option value="rtl">Right to left</option><option value="ltr">Left to right</option><option value="double">Double page</option></select>
      <button type="button" aria-label="Zoom out" onClick={()=>setZoom(v=>Math.max(1,v-.25))} className="rounded border border-white/20 px-2">−</button><span className="text-xs">{Math.round(zoom*100)}%</span><button type="button" aria-label="Zoom in" onClick={()=>setZoom(v=>Math.min(3,v+.25))} className="rounded border border-white/20 px-2">+</button>
      <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={saver} onChange={e => { setSaver(e.target.checked); try { localStorage.setItem("anidash.manga.data-saver", e.target.checked ? "1" : "0") } catch { /* ignore */ } }} />Data saver</label>
      {total > 1 && <select aria-label="Jump to page" value={page} onChange={e => { const n = Number(e.target.value); jump(n) }} className="rounded border border-white/20 bg-neutral-900 p-1 text-xs">{files.map((_, i) => <option key={i} value={i}>Page {i + 1}</option>)}</select>}
    </header>
    {match.isError || chapters.isError ? <div className="p-6" role="alert">Unable to verify chapter. <button onClick={()=>{if(match.isError)void match.refetch();else void chapters.refetch()}} className="underline">Retry</button></div> : match.isPending || (match.data&&chapters.isPending) ? <p role="status" className="p-6">Verifying chapter…</p> : !chapter ? <p role="alert" className="p-6">This chapter is not available for this title.</p> : pages.isPending ? <p role="status" className="p-6">Opening chapter…</p>
      : pages.isError ? <div className="p-6"><p role="alert" className="text-red-400">This chapter could not be loaded. {(pages.error as Error)?.message}</p><button type="button" className="mt-2 rounded border p-2" onClick={() => setNonce(n => n + 1)}>Try again</button></div>
      : <div>{mode!=="vertical"&&<div className="flex items-center justify-center gap-3 py-3"><button type="button" aria-label="Previous page" disabled={page<=0} onClick={()=>step(-1)} className="rounded border px-4 py-2 disabled:opacity-30">Previous</button><button type="button" aria-label="Next page" disabled={page>=total-(mode==="double"?2:1)} onClick={()=>step(1)} className="rounded border px-4 py-2 disabled:opacity-30">Next</button></div>}
        <div className="overflow-auto" onTouchStart={e=>{if(e.touches.length===2)pinch.current={distance:Math.hypot(e.touches[0].clientX-e.touches[1].clientX,e.touches[0].clientY-e.touches[1].clientY),zoom}}} onTouchMove={e=>{if(e.touches.length===2&&pinch.current&&pinch.current.distance>0){const distance=Math.hypot(e.touches[0].clientX-e.touches[1].clientX,e.touches[0].clientY-e.touches[1].clientY);setZoom(Math.max(1,Math.min(3,pinch.current.zoom*distance/pinch.current.distance)))}}} onTouchEnd={()=>{pinch.current=null}} onTouchCancel={()=>{pinch.current=null}} style={{touchAction:"pan-x pan-y"}}><div className={mode==="double"?"grid grid-cols-2 gap-1":"block"} style={{direction:mode==="double"?"rtl":"ltr"}}>{visible.map(i=><Page key={chapterId+folder+files[i]} src={pages.data!.base+"/"+folder+"/"+pages.data!.hash+"/"+files[i]} index={i} eager={mode!=="vertical"} zoom={zoom} onVisible={mode==="double"?(n)=>{if(n===page)save(n)}:save} onFail={()=>{}}/>)}</div></div>
        <div className="flex items-center justify-center gap-3 p-6">{next ? <button type="button" onClick={() => { if(page>=total-(mode==="double"?2:1))save(total - 1, true); go(next) }} className="rounded-lg bg-white px-5 py-3 font-semibold text-black">Next chapter {next.number}</button> : <button type="button" onClick={()=>save(total-1,true)} className="rounded-lg border px-5 py-3">Mark chapter as read</button>}</div></div>}
  </section>
}
