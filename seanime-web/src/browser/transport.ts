import webRelease from "./web-release.json"
// SPDX-License-Identifier: GPL-3.0-only
// Browser transport for original Seanime screens. Public metadata is fetched
// from AniList; lists and preferences belong to the current browser only.
// No Go server, shared administrator, fake streaming provider or hosted files.
import { DEFAULT_HOME_ITEMS } from "@/app/(main)/_features/home/home-items.utils"
import { THEME_DEFAULT_VALUES } from "@/lib/theme/theme-hooks"
const BROWSER_HOME_ITEMS=[
 {id:"discover-header",type:"discover-header",schemaVersion:1},
 {id:"anime-continue-watching",type:"anime-continue-watching",schemaVersion:1},
 {id:"trending",type:"anime-carousel",schemaVersion:3,options:{name:"Trending right now",sorting:"TRENDING_DESC"}},
 {id:"aired-recently",type:"aired-recently",schemaVersion:1},
 {id:"popular",type:"anime-carousel",schemaVersion:3,options:{name:"Popular anime",sorting:"POPULARITY_DESC"}},
 {id:"top-rated",type:"anime-carousel",schemaVersion:3,options:{name:"Top rated",sorting:"SCORE_DESC"}},
 {id:"upcoming",type:"anime-carousel",schemaVersion:3,options:{name:"Coming soon",sorting:"POPULARITY_DESC",status:["NOT_YET_RELEASED"]}},
 {id:"movies",type:"anime-carousel",schemaVersion:3,options:{name:"Anime movies",sorting:"TRENDING_DESC",format:"MOVIE"}},
 {id:"anime-library",type:"anime-library",schemaVersion:1,options:{statuses:["CURRENT","PAUSED","PLANNING","COMPLETED","DROPPED"],layout:"grid"}}
]
const STORAGE="anidash.watch.web.v1"
const w=window as any
const read=()=>{try{return JSON.parse(localStorage.getItem(STORAGE)||"{}")}catch{return {}}}
function save(s:any){s.updatedAt=Date.now();localStorage.setItem(STORAGE,JSON.stringify(s));w.AniDashStorage?.save(s).catch(()=>{});}
const fields="tags{name} id idMal siteUrl status season type format seasonYear bannerImage episodes synonyms isAdult countryOfOrigin meanScore averageScore description genres duration trailer{id site thumbnail} title{english native romaji userPreferred} coverImage{color extraLarge large medium} startDate{day month year} endDate{day month year} nextAiringEpisode{airingAt episode timeUntilAiring}"
const mangaFields="id idMal siteUrl status type format bannerImage chapters volumes synonyms isAdult countryOfOrigin meanScore description genres title{english native romaji userPreferred} coverImage{color extraLarge large medium} startDate{day month year} endDate{day month year}"
const mem=new Map<string,{at:number,value:any}>(),pending=new Map<string,Promise<any>>()
let anilistRetryAt=0
const waitFor=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms))
function retryAfterMs(r:Response){
 const raw=r.headers.get("Retry-After")
 const seconds=raw!==null&&raw.trim()!==""?Number(raw):NaN
 const date=raw?Date.parse(raw):NaN
 return Math.max(1000,Number.isFinite(seconds)?seconds*1000:Number.isFinite(date)?date-Date.now():60000)
}
function rateLimitError(){return new Error("AniList is rate limited. Retry in about "+Math.max(1,Math.ceil((anilistRetryAt-Date.now())/1000))+" seconds.")}
async function gql(query:string,variables:any={},scheduleRetry=false){
 const key=JSON.stringify([query,variables]),cached=mem.get(key);if(cached&&Date.now()-cached.at<240000)return cached.value
 if(pending.has(key))return pending.get(key)
 const p=(async()=>{
  const deadline=Date.now()+20000
  for(let attempt=0;attempt<=3;attempt++){
   const delay=anilistRetryAt-Date.now()
   if(delay>0){if(!scheduleRetry||Date.now()+delay>=deadline)throw rateLimitError();await waitFor(delay)}
   const r=await fetch("https://graphql.anilist.co",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json"},body:JSON.stringify({query,variables}),signal:AbortSignal.timeout(15000)})
   if(r.status===429){anilistRetryAt=Math.max(anilistRetryAt,Date.now()+retryAfterMs(r));if(!scheduleRetry||attempt===3||anilistRetryAt>=deadline)throw rateLimitError();continue}
   const j=await r.json();if(!r.ok||j.errors||!j.data)throw new Error(j.errors?.[0]?.message||"AniList metadata unavailable")
   mem.set(key,{at:Date.now(),value:j.data});return j.data
  }
  throw rateLimitError()
 })().finally(()=>pending.delete(key));pending.set(key,p);return p
}
function settings(){const s=read();return {id:1,library:{torrentProvider:"none",libraryPath:"",enableManga:s.preferences?.showMangaTab!==false,enableOnlinestream:false,disableAnimeCardTrailers:false},torrent:{defaultTorrentClient:"none"},anilist:{blurAdultContent:true},mediaPlayer:{},nakama:{enabled:false},autoDownloader:{enabled:false}}}
export function browserStatus(){return {os:"browser",clientDevice:"browser",clientPlatform:"web",clientUserAgent:navigator.userAgent,dataDir:"",version:webRelease.version,versionName:"AniDash Go",settings:settings(),themeSettings:{...THEME_DEFAULT_VALUES,id:1,...read().seanimeTheme},isOffline:false,anilistClientId:"",updating:false,isDesktopSidecar:false,disabledFeatures:["ManageExtensions","OpenInExplorer","TorrentStreaming","DebridStreaming","ManageDebrid","ManageAutoDownloader","ViewAutoDownloader","ManageNakama","PushRequests"],serverReady:true,serverHasPassword:false,showChangelogTour:"",user:w.AniDashAccount?.currentUser?.()?{viewer:w.AniDashAccount.currentUser(),token:"",isSimulated:false}:undefined}}
function listData(s:any,id:number){const entry=s.watchlist?.[id];if(!entry)return undefined;return {status:s.libraryStatuses?.[id]||"PLANNING",progress:Math.max(0,(s.history?.[id]?.episode||1)-1)}}
function localLists(){const s=read(),groups=new Map<string,any[]>();for(const m of Object.values(s.watchlist||{}) as any[]){if(!m?.id)continue;const d=listData(s,m.id)!;const rows=groups.get(d.status)||[];rows.push({id:m.id,media:m,mediaId:m.id,...d,listData:d});groups.set(d.status,rows)}return [...groups].map(([status,entries])=>({name:status,status,type:status,entries}))}
async function media(id:number){return (await gql("query($id:Int!){Media(id:$id,type:ANIME,isAdult:false){"+fields+" streamingEpisodes{title thumbnail url site} externalLinks{id site url type}}}",{id})).Media}
// Browsing preference: omit the explicitly excluded family-cartoon franchises.
// Editorial anime-only discovery: omit family-cartoon franchises and Kids-tagged titles.
export function showInAnimeDiscovery(media:any){
 if(!media||media.isAdult||media.type&&media.type!=="ANIME")return false
 const titles=[media.title?.english,media.title?.romaji,media.title?.native,media.title?.userPreferred,...(Array.isArray(media.synonyms)?media.synonyms:[])]
 const family=/(?:\bdoraemon\b|\bshin[\s-]*chan\b|\bcrayon\s+shin\b|\bsazae[\s-]*san\b|\bchibi\s+maruko\b|\banpanman\b|\boshiri\s+tantei\b|\bshimajiro\b|\bchiikawa\b|\bhanakappa\b|\bnintama\s+rantaro\b|\bbonobono\b|\bshimamura\s+shimajiro\b|ドラえもん|クレヨンしんちゃん|サザエさん|ちびまる子ちゃん|アンパンマン|しまじろう|おしりたんてい|はなかっぱ|ちいかわ|忍たま乱太郎|ぼのぼの)/i
 return !titles.some(t=>typeof t==="string"&&family.test(t.normalize("NFKC"))) && !media.tags?.some((t:any)=>t?.name==="Kids"||t?.name==="Kodomo")
}

export async function list(d:any={},type="ANIME"){const query="query($page:Int,$perPage:Int,$search:String,$sort:[MediaSort],$status:[MediaStatus],$genres:[String],$tags:[String],$score:Int,$season:MediaSeason,$year:Int,$format:MediaFormat,$country:CountryCode){Page(page:$page,perPage:$perPage){pageInfo{currentPage hasNextPage lastPage perPage total} media(type:"+type+",isAdult:false,search:$search,sort:$sort,status_in:$status,genre_in:$genres,tag_in:$tags,averageScore_greater:$score,season:$season,seasonYear:$year,format:$format,countryOfOrigin:$country){"+(type==="ANIME"?fields:mangaFields)+"}}}";const result=await gql(query,{page:d.page||1,perPage:Math.min(50,d.perPage||20),search:d.search||undefined,sort:d.sort,status:d.status,genres:d.genres,tags:d.tags,score:d.averageScore_greater,season:d.season,year:Number(d.seasonYear||d.year)||undefined,format:d.format,country:d.countryOfOrigin});if(type==="ANIME"&&result?.Page?.media)return {...result,Page:{...result.Page,media:result.Page.media.filter(showInAnimeDiscovery)}};return result}
async function airing(d:any={}){return gql("query($page:Int,$perPage:Int,$after:Int,$before:Int,$future:Boolean,$sort:[AiringSort]){Page(page:$page,perPage:$perPage){pageInfo{currentPage hasNextPage lastPage perPage total} airingSchedules(airingAt_greater:$after,airingAt_lesser:$before,notYetAired:$future,sort:$sort){id airingAt episode timeUntilAiring media{"+fields+"}}}}",{page:d.page||1,perPage:Math.min(50,d.perPage||20),after:d.airingAt_greater,before:d.airingAt_lesser,future:d.notYetAired,sort:d.sort})}
function episodeRows(m:any){const count=m.status==="NOT_YET_RELEASED"?0:m.format==="MOVIE"?1:m.status==="RELEASING"&&m.nextAiringEpisode?.episode?Math.max(0,m.nextAiringEpisode.episode-1):m.episodes||0;return Array.from({length:Math.min(3000,count)},(_,i)=>({type:"main",displayTitle:"Episode "+(i+1),episodeTitle:"",episodeNumber:i+1,absoluteEpisodeNumber:i+1,progressNumber:i+1,isDownloaded:false,isInvalid:false,_isNakamaEpisode:false,baseAnime:m}))}
const supported=(e:string)=>["/api/v1/status","/api/v1/settings","/api/v1/anilist/list-anime","/api/v1/anilist/list-recent-anime","/api/v1/anilist/collection","/api/v1/anilist/collection/raw","/api/v1/anilist/list-entry","/api/v1/library/collection","/api/v1/library/unknown-media","/api/v1/manga/anilist/collection","/api/v1/manga/anilist/collection/raw","/api/v1/manga/list-manga","/api/v1/manga/anilist/list","/api/v1/library/schedule","/api/v1/anilist/cache-layer/status","/api/v1/manga/collection"].includes(e)||/^\/api\/v1\/(anilist\/media-details|library\/anime-entry|anime\/episode-collection)\/\d+$/.test(e)||e.includes("/home-items")
export const browserSupports=supported
export async function browserRequest(endpoint:string,method:string,data:any,params:any):Promise<any>{
 const d={...params,...data},s=read(),id=Number(endpoint.split("/").pop());
 if(endpoint==="/api/v1/status")return browserStatus();
 if(endpoint==="/api/v1/settings"&&method==="GET")return settings();
 if(endpoint==="/api/v1/anilist/list-anime")return list(d);
 if(endpoint==="/api/v1/manga/list-manga"||endpoint==="/api/v1/manga/anilist/list")return list(d,"MANGA");
 if(endpoint==="/api/v1/anilist/cache-layer/status"){try{await gql("query { Media(id:1){id} }");return true}catch{return false}}
 if(endpoint==="/api/v1/library/schedule"){const entries=await browserSchedule(true);return entries.map((a:any)=>({mediaId:a.media.id,title:a.media.title?.userPreferred||a.media.title?.english||a.media.title?.romaji,image:a.media.coverImage?.large,dateTime:new Date(a.airingAt*1000).toISOString(),episodeNumber:a.episode,isMovie:a.media.format==="MOVIE",isSeasonFinale:a.episode===a.media.episodes}))}
 if(endpoint==="/api/v1/manga/collection")return {lists:await mangaLists()};
 if(endpoint==="/api/v1/anilist/list-recent-anime"){const a=await airing(d);a.Page.airingSchedules=a.Page.airingSchedules.filter((x:any)=>showInAnimeDiscovery(x.media));return a}
 if(endpoint==="/api/v1/anilist/collection"||endpoint==="/api/v1/anilist/collection/raw")return {MediaListCollection:{lists:await combinedLists()}};
 if(endpoint==="/api/v1/library/collection"){const lists=await combinedLists();return {lists,continueWatchingList:[],stats:{totalEntries:lists.reduce((n,l)=>n+l.entries.length,0),totalFiles:0,totalShows:0,totalMovies:0,totalSpecials:0,totalSize:"0 B"}}}
 if(endpoint==="/api/v1/manga/anilist/collection"||endpoint==="/api/v1/manga/anilist/collection/raw")return {MediaListCollection:{lists:await mangaLists()}};
 if(endpoint.includes("/home-items")){if(method==="POST"){if(!Array.isArray(d.items))throw Error("Invalid home layout");save({...s,homeItems:d.items});return null}return Array.isArray(s.homeItems)&&s.homeItems.length?s.homeItems:BROWSER_HOME_ITEMS;}
 if(/^\/api\/v1\/anilist\/media-details\/\d+$/.test(endpoint))return media(id);
 if(/^\/api\/v1\/library\/anime-entry\/\d+$/.test(endpoint)){const m=await media(id);if(!m)throw new Error("Anime not found");const episodes=episodeRows(m);return {mediaId:id,media:m,listData:(()=>{const remote=w.AniDashAccount?.getEntry?.(id);return remote?{status:remote.status,progress:remote.progress||0}:listData(s,id)})(),episodes,localFiles:[],currentEpisodeCount:episodes.length,anidbId:0,_isNakamaEntry:false}}
 if(/^\/api\/v1\/anime\/episode-collection\/\d+$/.test(endpoint)){const m=await media(id);return {hasMappingError:false,episodes:episodeRows(m)}}
 if(endpoint==="/api/v1/library/unknown-media"||endpoint==="/api/v1/anilist/list-entry"){const ids=endpoint.endsWith("unknown-media")?d.mediaIds:[d.mediaId||d.id];s.watchlist||={};s.libraryStatuses||={};for(const raw of ids||[]){const id=Number(raw);if(!Number.isInteger(id)||id<=0)throw new Error("Invalid anime ID");const m=await media(id);if(!m)throw new Error("Anime not found");s.watchlist[id]=m;s.libraryStatuses[id]=d.status||"PLANNING";}save(s);return true}
 throw new Error("This feature is not available in AniDash Go")
}

export function browserPreferences(){return read().preferences||{}}
export function setBrowserPreference(key:string,value:any){const s=read();save({...s,preferences:{...s.preferences,[key]:value}})}
function groupEntries(entries:any[]){const groups=new Map<string,any[]>();for(const e of entries){if(!e?.media?.id)continue;const status=e.status||"PLANNING";const rows=groups.get(status)||[];rows.push({...e,media:{...e.media,title:{...e.media.title,userPreferred:e.media.title?.userPreferred||e.media.title?.english||e.media.title?.romaji}},listData:{status,progress:e.progress||0}});groups.set(status,rows)}return [...groups].map(([status,entries])=>({name:status,status,type:status,entries}))}
export async function pairedMalEntries(){const mal=w.AniDashMal;if(!mal?.isPaired?.()||!mal.authenticated())return [];const rows=await mal.list();const ids=rows.map((e:any)=>Number(e.node?.id)).filter((id:number)=>Number.isSafeInteger(id)&&id>0);const result:any[]=[];const statusMap:Record<string,string>={watching:"CURRENT",completed:"COMPLETED",on_hold:"PAUSED",dropped:"DROPPED",plan_to_watch:"PLANNING"};for(let i=0;i<ids.length;i+=50){const page=await gql("query($ids:[Int]){Page(perPage:50){media(idMal_in:$ids,type:ANIME,isAdult:false){"+fields+"}}}",{ids:ids.slice(i,i+50)});for(const m of page.Page?.media||[]){const e=rows.find((x:any)=>Number(x.node?.id)===m.idMal);if(e)result.push({id:m.id,mediaId:m.id,media:m,status:statusMap[e.list_status?.status]||"PLANNING",progress:e.list_status?.num_episodes_watched||0,updatedAt:Math.floor(Date.parse(e.list_status?.updated_at||"")/1000)||0})}}return result}
async function combinedLists(){const rows=localLists().flatMap(g=>g.entries);if(w.AniDashAccount?.authenticated?.()){try{const remote=await w.AniDashAccount.list();const merged=new Map(rows.map((e:any)=>[e.media.id,e]));for(const e of remote)if(e.media?.id)merged.set(e.media.id,e);return groupEntries([...merged.values()])}catch{}}try{const remote=await pairedMalEntries();const merged=new Map(rows.map((e:any)=>[e.media.id,e]));for(const e of remote)if(e.media?.id)merged.set(e.media.id,e);return groupEntries([...merged.values()])}catch{return groupEntries(rows)}}
export async function mangaLists(){const rows=Object.values(read().mangaList||{}) as any[];if(w.AniDashAccount?.authenticated?.()){try{const remote=await w.AniDashAccount.listManga();const merged=new Map(rows.map(e=>[e.media.id,e]));for(const e of remote)if(e.media?.id)merged.set(e.media.id,e);return groupEntries([...merged.values()])}catch{}}return groupEntries(rows)}
export async function saveBrowserManga(m:any){const s=read();s.mangaList||={};s.mangaList[m.id]={id:m.id,mediaId:m.id,media:m,status:"PLANNING",progress:0};save(s);if(w.AniDashAccount?.authenticated?.())await w.AniDashAccount.saveManga(m.id,0)}
const SCHEDULE_CACHE="anidash.schedule.cache.v1"
function scheduleCacheRead(key:string):{at:number,rows:any[]}|null{try{const all=JSON.parse(localStorage.getItem(SCHEDULE_CACHE)||"{}");return all[key]||null}catch{return null}}
function scheduleCacheWrite(key:string,rows:any[]){try{const all=JSON.parse(localStorage.getItem(SCHEDULE_CACHE)||"{}");all[key]={at:Date.now(),rows};const keys=Object.keys(all).sort((x,y)=>all[y].at-all[x].at);for(const old of keys.slice(8))delete all[old];localStorage.setItem(SCHEDULE_CACHE,JSON.stringify(all))}catch{/* storage full or unavailable */}}
export async function browserScheduleRange(start:Date,end:Date,personal=false,compact=false){
 const ids=personal?(await combinedLists()).filter(g=>["CURRENT","PLANNING","REPEATING","PAUSED"].includes(g.status)).flatMap(g=>g.entries.map((e:any)=>e.media.id)):null
 if(ids&&!ids.length)return []
 // Fresh copy (20 min) is returned instantly; an older copy is the fallback when AniList is rate limited.
 const cacheKey=[personal?"mine:"+[...new Set(ids)].sort((a,b)=>a-b).join(","):"all",compact?"c":"f",start.getTime(),end.getTime()].join(":")
 const cached=compact?scheduleCacheRead(cacheKey):null
 if(cached&&Date.now()-cached.at<20*60*1000)return cached.rows
 try{
 const scheduleFields=compact?"id type isAdult format synonyms tags{name} title{english romaji native userPreferred} coverImage{large medium}":fields
 const query="query($page:Int,$after:Int,$before:Int,$ids:[Int]){Page(page:$page,perPage:50){pageInfo{hasNextPage lastPage} airingSchedules(airingAt_greater:$after,airingAt_lesser:$before,mediaId_in:$ids,sort:[TIME]){id airingAt episode media{"+scheduleFields+"}}}}"
 const variables={after:Math.floor(start.getTime()/1000)-1,before:Math.floor(end.getTime()/1000),ids:ids||undefined}
 const rows:any[]=[]
 // One page at a time: parallel bursts are what trigger AniList's rate limit.
 for(let page=1;page<=25;page++){
  const result=await gql(query,{page,...variables},true)
  rows.push(...(result.Page?.airingSchedules||[]).filter((x:any)=>showInAnimeDiscovery(x.media)))
  if(!result.Page?.pageInfo?.hasNextPage)break
  if(page===25)throw new Error("The schedule is too large to retrieve completely. Select a specific date.")
 }
 const unique=[...new Map(rows.map(row=>[row.id,row])).values()].sort((a,b)=>a.airingAt-b.airingAt)
 if(compact)scheduleCacheWrite(cacheKey,unique)
 return unique
 }catch(error){if(cached){const rows=cached.rows.slice();Object.defineProperty(rows,"stale",{value:true,enumerable:false});return rows}throw error}
}
export async function browserSchedule(personal=false,offset=0){const start=new Date();start.setHours(0,0,0,0);start.setDate(start.getDate()+offset*7);const end=new Date(start);end.setDate(end.getDate()+7);return browserScheduleRange(start,end,personal)}
export async function browserRecentReleases(){
 const end=new Date(),start=new Date(end);start.setHours(0,0,0,0);start.setDate(start.getDate()-6)
 const rows=await browserScheduleRange(start,end)
 const latest=new Map<number,any>()
 for(const row of rows){if(!showInAnimeDiscovery(row.media)||row.media.format==="TV_SHORT")continue;latest.set(row.media.id,row)}
 return [...latest.values()].sort((a,b)=>b.airingAt-a.airingAt)
}


export async function browserMangaDetails(id:number){if(!Number.isSafeInteger(id)||id<=0)throw Error("Invalid manga ID");const data=await gql("query($id:Int){Media(id:$id,type:MANGA,isAdult:false){"+mangaFields+"}}",{id});return data.Media}
