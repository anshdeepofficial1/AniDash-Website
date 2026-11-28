// Cloudflare Pages adapter for the existing metadata and account handlers.
// Do not relay video segments, playlists or arbitrary URLs on the free hosting tier.
import catalogue from "../../api/catalog.js";
import episodes from "../../api/episode-metadata.js";
import auth from "../../api/auth-config.js";
import malConfig from "../../api/mal-config.js";
import malToken from "../../api/mal-token.js";
import malData from "../../api/mal-data.js";
import news from "../../api/news.js";
import episodeMap from "../../api/episode-map.js";

const routes = new Map([
 ["catalog", catalogue], ["episode-metadata", episodes], ["auth-config", auth],
 ["mal-config", malConfig], ["mal-token", malToken], ["mal-data", malData], ["news", news], ["episode-map", episodeMap]
]);
const pairActions = new Set(["create","session","approve","status","account","anilist","logout","devices","management"]);
const json=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
const publicPaths=new Set(["health","catalog","episode-metadata","episode-map","news"]);
const frontend="https://anidashgo.vercel.app";
export async function onRequest(context){
 const {request}=context;
 const url=new URL(request.url),name=url.pathname.replace(/^\/api\//,"").replace(/\/$/,""),origin=request.headers.get("origin");
 const allowed=publicPaths.has(name)&&origin===frontend;
 if(request.method==="OPTIONS"){
  if(!allowed)return json({error:"Origin not allowed"},403);
  return new Response(null,{status:204,headers:{"Access-Control-Allow-Origin":frontend,"Access-Control-Allow-Methods":"GET, OPTIONS","Access-Control-Allow-Headers":"Accept","Access-Control-Max-Age":"86400","Vary":"Origin"}});
 }
 if(origin&&origin!==url.origin&&origin!==frontend)return json({error:"Origin not allowed"},403);
 if(publicPaths.has(name)&&!["GET","HEAD"].includes(request.method))return json({error:"GET only"},405);
 const response=await dispatch(context);
 if(allowed){const headers=new Headers(response.headers);headers.set("Access-Control-Allow-Origin",frontend);headers.append("Vary","Origin");return new Response(response.body,{status:response.status,headers});}
 return response;
}
async function dispatch({request}) {
 const url=new URL(request.url);
 const name=url.pathname.replace(/^\/api\//,"").replace(/\/$/,"");
 if(name==="health")return json({ok:true,platform:"cloudflare-pages",mediaRelay:false});
 if(["media","justanime","hianime","anikoto"].includes(name))return json({error:"Built-in streaming relay is unavailable on this hosting configuration. Use an authorized direct playback source."},503);
 let handler=routes.get(name);
 const query=Object.fromEntries(url.searchParams);
 if(name.startsWith("device-pair/")){
  const action=name.slice("device-pair/".length);
  if(pairActions.has(action)){query.pair=action;handler=auth;}
  else if(/^devices\/[a-zA-Z0-9-]{1,128}$/.test(action)){query.pair="device-revoke";query.deviceId=action.slice(8);handler=auth;}
 }
 if(!handler)return json({error:"Unknown API route"},404);
 const headers=Object.fromEntries(request.headers);
 // Only trust the platform-generated connecting IP, never client forwarding headers.
 delete headers["x-vercel-forwarded-for"];
 delete headers["x-forwarded-for"];
 // Vercel account-only rewrites preserve the exact original browser Origin.\n headers.host=request.headers.get("origin")===frontend?new URL(frontend).host:url.host;
 headers["x-forwarded-for"]=request.headers.get("cf-connecting-ip")||"unknown";
 let body;
 if(!["GET","HEAD"].includes(request.method)){
  const limit=32768;
  if(Number(request.headers.get("content-length")||0)>limit)return json({error:"Request too large"},413);
  const reader=request.body?.getReader();
  if(reader){const parts=[];let size=0;while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){await reader.cancel();return json({error:"Request too large"},413)}parts.push(value)}const bytes=new Uint8Array(size);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.byteLength}const raw=new TextDecoder().decode(bytes);try{body=raw?JSON.parse(raw):undefined}catch{return json({error:"Invalid JSON"},400)}}
 }
 let status=200, response;
 const out=new Headers();
 const res={
  status(code){status=code;return this;},
  setHeader(key,value){out.delete(key);for(const v of Array.isArray(value)?value:[value])out.append(key,String(v));return this;},
  getHeader(key){return out.get(key);},
  json(data){if(!out.has("Content-Type"))out.set("Content-Type","application/json; charset=utf-8");response=new Response(JSON.stringify(data),{status,headers:out});return this;},
  end(data){response=new Response(data??null,{status,headers:out});return this;}
 };
 try{await handler({method:request.method,headers,query,body,url:url.pathname+url.search},res);return response||json({error:"Empty API response"},502)}catch{return json({error:"API temporarily unavailable"},503)}
}
