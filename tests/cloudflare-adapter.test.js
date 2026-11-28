import test from "node:test";
import assert from "node:assert/strict";
import {onRequest} from "../functions/api/[[path]].js";
const call=(path,init)=>onRequest({request:new Request("https://anidashgo.pages.dev"+path,init)});
test("health and blocked media route",async()=>{const r=await call("/api/health");assert.equal(r.status,200);assert.deepEqual(await r.json(),{ok:true,platform:"cloudflare-pages",mediaRelay:false});assert.equal((await call("/api/media?url=https://example.com")).status,503);});
test("unknown API path stays JSON 404",async()=>{const r=await call("/api/does-not-exist");assert.equal(r.status,404);assert.match(r.headers.get("content-type"),/json/);});
test("public auth config never returns secret",async()=>{const r=await call("/api/auth-config");assert.equal(r.status,200);const body=await r.json();assert.deepEqual(Object.keys(body).sort(),["clientId","enabled"]);assert.equal(r.headers.get("cache-control"),"no-store");});
test("invalid metadata ID and malformed body are rejected",async()=>{assert.equal((await call("/api/episode-metadata?id=0")).status,400);assert.equal((await call("/api/mal-token",{method:"POST",body:"not-json"})).status,400);});
