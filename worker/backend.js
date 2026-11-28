import {onRequest} from "../functions/api/[[path]].js";
export default {
 async fetch(request,env,ctx){
  const url=new URL(request.url);
  if(url.pathname==="/")return new Response(null,{status:302,headers:{Location:"https://anidashgo.vercel.app/","Cache-Control":"no-store"}});
  if(!url.pathname.startsWith("/api/"))return Response.json({error:"Not found"},{status:404,headers:{"Cache-Control":"no-store"}});
  const response=await onRequest({request,env,waitUntil:ctx.waitUntil.bind(ctx)});
  // Identify the backend-only deployment without changing API payloads.
  const headers=new Headers(response.headers);
  headers.set("X-AniDash-Backend","cloudflare-worker");
  return new Response(response.body,{status:response.status,headers});
 }
};
