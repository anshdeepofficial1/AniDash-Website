import {onRequest} from "../functions/api/[[path]].js";
export default {
 async fetch(request,env,ctx){
  const url=new URL(request.url);
  if(url.pathname==="/")return new Response(null,{status:302,headers:{Location:"https://anidashgo.vercel.app/","Cache-Control":"no-store"}});
  if(!url.pathname.startsWith("/api/"))return Response.json({error:"Not found"},{status:404,headers:{"Cache-Control":"no-store"}});
  return onRequest({request,env,waitUntil:ctx.waitUntil.bind(ctx)});
 }
};
