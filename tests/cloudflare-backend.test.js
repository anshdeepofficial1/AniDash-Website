import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/backend.js";
const run=(path)=>worker.fetch(new Request("https://example.workers.dev"+path),{}, {waitUntil(){}});
test("Worker does not serve a second frontend",async()=>{const r=await run("/");assert.equal(r.status,302);assert.equal(r.headers.get("location"),"https://anidashgo.vercel.app/");assert.equal((await run("/settings")).status,404)});
test("API-only Worker has health and blocks video relay",async()=>{assert.equal((await run("/api/health")).status,200);assert.equal((await run("/api/media")).status,503)});
