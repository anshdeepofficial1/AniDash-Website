import React from "react"
import { useQuery } from "@tanstack/react-query"
import { LuChevronLeft, LuChevronRight, LuCalendarDays } from "react-icons/lu"
import { SeaLink } from "@/components/shared/sea-link"
import { mangaLists } from "./transport"

type Release = { id:string; mangaId:string; title:string; chapter:string; at:string; anilistId:number|null }
const dayKey=(d:Date)=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-")
const first=(d:Date)=>new Date(d.getFullYear(),d.getMonth(),1)
async function releases(start:Date,end:Date,signal:AbortSignal):Promise<{rows:Release[];partial:boolean}>{
  const now=new Date()
  if(start>now)return {rows:[],partial:false}
  const rows=new Map<string,Release>()
  let partial=false
  // This is a bounded public release feed, not a prediction of future chapter dates.
  for(let offset=0;offset<1000;offset+=100){
    const params=new URLSearchParams({limit:"100",offset:String(offset),"translatedLanguage[]":"en","includes[]":"manga","order[readableAt]":"desc",readableAtSince:start.toISOString().slice(0,19),"includeExternalUrl":"0"})
    const response=await fetch("https://api.mangadex.org/chapter?"+params,{signal})
    if(!response.ok)throw Error("Chapter feed HTTP "+response.status)
    const j=await response.json()
    for(const c of j.data||[]){
      const a=c.attributes||{},r=(c.relationships||[]).find((x:any)=>x.type==="manga"),m=r?.attributes
      const date=new Date(a.readableAt||a.publishAt)
      if(!r||!m||a.externalUrl||!(a.pages>0)||!Number.isFinite(date.getTime())||date<start||date>=end||date>now)continue
      const title=m.title?.en||m.title?.["ja-ro"]||Object.values(m.title||{})[0]||"Manga"
      const id=Number(m.links?.al)||null,chapter=a.chapter??"Oneshot",key=r.id+":"+chapter+":"+dayKey(date)
      if(!rows.has(key))rows.set(key,{id:c.id,mangaId:r.id,title:String(title),chapter,at:date.toISOString(),anilistId:id})
    }
    if((j.data||[]).length<100||offset+100>=j.total)break
    if(offset===900)partial=true
  }
  return {rows:[...rows.values()],partial}
}
export function MangaSchedule(){
  const [month,setMonth]=React.useState(()=>first(new Date())),[selected,setSelected]=React.useState(()=>new Date()),[personal,setPersonal]=React.useState(false)
  const end=new Date(month.getFullYear(),month.getMonth()+1,1)
  const q=useQuery({queryKey:["manga-release-calendar",dayKey(month)],queryFn:({signal})=>releases(month,end,signal),retry:1,staleTime:300000})
  const library=useQuery({queryKey:["manga-calendar-library"],queryFn:()=>mangaLists(),enabled:personal,staleTime:60000})
  const ids=new Set((library.data||[]).flatMap(g=>g.entries.map((e:any)=>Number(e.media?.id))))
  const rows=(q.data?.rows||[]).filter(r=>!personal||r.anilistId!==null&&ids.has(r.anilistId))
  const grouped=new Map<string,Release[]>()
  for(const r of rows){const key=dayKey(new Date(r.at));grouped.set(key,[...(grouped.get(key)||[]),r])}
  const days=Array.from({length:Math.ceil((month.getDay()+new Date(month.getFullYear(),month.getMonth()+1,0).getDate())/7)*7},(_,i)=>new Date(month.getFullYear(),month.getMonth(),1-month.getDay()+i))
  const today=dayKey(new Date()),chosen=dayKey(selected),shown=grouped.get(chosen)||[]
  function move(n:number){const d=new Date(month.getFullYear(),month.getMonth()+n,1);setMonth(d);setSelected(d)}
  return <section className="space-y-5" aria-label="Manga release calendar">
    <div><h2 className="flex items-center gap-2 text-xl font-semibold"><LuCalendarDays/>Chapter release calendar</h2><p className="text-sm text-[--muted]">Confirmed English chapter releases from MangaDex, in your local time. Future dates are not predicted.</p></div>
    <div className="flex gap-2"><button type="button" aria-pressed={!personal} className={"rounded-full border px-4 py-2 text-sm "+(!personal?"bg-white text-black":"")} onClick={()=>setPersonal(false)}>All releases</button><button type="button" aria-pressed={personal} className={"rounded-full border px-4 py-2 text-sm "+(personal?"bg-white text-black":"")} onClick={()=>setPersonal(true)}>My Manga</button></div>
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="rounded-2xl border bg-[--paper] p-4">
        <div className="mb-4 flex items-center justify-between"><button aria-label="Previous month" type="button" onClick={()=>move(-1)} className="rounded-full border p-2"><LuChevronLeft/></button><h3 className="font-semibold">{month.toLocaleDateString(undefined,{month:"long",year:"numeric"})}</h3><button aria-label="Next month" type="button" onClick={()=>move(1)} className="rounded-full border p-2"><LuChevronRight/></button></div>
        <div className="grid grid-cols-7 gap-1 text-center text-xs">{["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].map(d=><span className="py-2" key={d}>{d}</span>)}{days.map(d=>{const key=dayKey(d),count=grouped.get(key)?.length||0;return <button type="button" key={key} aria-pressed={key===chosen} aria-current={key===today?"date":undefined} aria-label={d.toLocaleDateString(undefined,{dateStyle:"full"})+", "+count+" chapter releases"} onClick={()=>{setSelected(d);if(d.getMonth()!==month.getMonth())setMonth(first(d))}} className={"flex min-h-14 flex-col items-center justify-center rounded-lg border "+(key===chosen?"bg-white text-black":key===today?"border-brand-500":d.getMonth()!==month.getMonth()?"opacity-40":"border-transparent")}><span>{d.getDate()}</span><span className="h-4 text-[10px]">{count?count+" ch":""}</span></button>})}</div>
        <button type="button" onClick={()=>{const d=new Date();setMonth(first(d));setSelected(d)}} className="mt-4 w-full rounded-lg border py-2 text-sm">Today</button>
      </section>
      <section className="min-w-0 rounded-2xl border bg-[--paper] p-4"><h3 className="font-semibold">{selected.toLocaleDateString(undefined,{dateStyle:"full"})}</h3>
        {q.isError?<p role="alert" className="py-4">Unable to load chapter releases. <button className="underline" onClick={()=>q.refetch()}>Retry</button></p>:q.isPending||(personal&&library.isPending)?<p role="status" className="py-4">Loading manga releases…</p>:personal&&library.isError?<p role="alert" className="py-4">Unable to load My Manga. <button className="underline" onClick={()=>library.refetch()}>Retry</button></p>:!shown.length?<p className="py-4 text-sm text-[--muted]">No confirmed releases found in the available feed for this date.</p>:<div className="mt-3 divide-y">{shown.map(r=><div key={r.id} className="flex items-center justify-between gap-3 py-3"><div className="min-w-0"><p className="font-semibold">{r.title}</p><p className="text-xs text-[--muted]">Chapter {r.chapter} · {new Date(r.at).toLocaleTimeString(undefined,{hour:"numeric",minute:"2-digit"})}</p></div>{r.anilistId?<SeaLink className="shrink-0 rounded-lg border px-3 py-2 text-xs" href={"/manga?view=detail&id="+r.anilistId}>Details</SeaLink>:<a className="shrink-0 rounded-lg border px-3 py-2 text-xs" href={"https://mangadex.org/title/"+r.mangaId} target="_blank" rel="noreferrer">Source</a>}</div>)}</div>}
      </section>
    </div>
    {q.data?.partial&&<p role="status" className="text-xs text-[--muted]">Showing a limited recent release feed (up to 1,000 chapter records). Older dates may be incomplete.</p>}
    <p className="text-xs text-[--muted]">This calendar records published chapters only. My Manga uses verified AniList links in the available feed; unlinked titles may not appear.</p>
  </section>
}
