// Only public, read-only metadata requests can bypass the original frontend host.
const publicPaths=new Set(["/api/catalog","/api/episode-metadata","/api/episode-map","/api/news"]);
export function publicApiUrl(path:string):string{
 if(typeof window==="undefined"||window.location.origin!=="https://anidashgo.vercel.app")return path;
 if(!path.startsWith("/")||path.startsWith("//"))return path;
 const url=new URL(path,window.location.origin);
 if(url.origin!==window.location.origin||!publicPaths.has(url.pathname))return path;
 return "https://anidashgo-api.mirrornetflix506-f44.workers.dev"+url.pathname+url.search;
}
