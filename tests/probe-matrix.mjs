// Diagnostic only (never merged): query every provider handler for SUB and DUB and print status, source count, timing and error.
import justAnime from "../api/justanime.js";
import hianime from "../api/hianime.js";
import anikoto from "../api/anikoto.js";
const mk = q => ({ method: "GET", query: q, headers: { host: "anidash-test.vercel.app", "x-forwarded-host": "anidash-test.vercel.app", "x-forwarded-proto": "https" } });
const run = async (name, fn, q) => {
  const res = { statusCode: 200, headers: {}, body: null, setHeader() {}, status(c) { this.statusCode = c; return this; }, json(v) { this.body = v; return this; } };
  const t = Date.now();
  try { await Promise.race([fn(mk(q), res), new Promise((_, r) => setTimeout(() => r(new Error("probe timeout 40s")), 40000))]); } catch (e) { res.statusCode = 0; res.body = { error: String(e.message) }; }
  const b = res.body || {};
  console.log(JSON.stringify({ name, cat: q.category, ep: q.episode, status: res.statusCode, ms: Date.now() - t, sources: Array.isArray(b.sources) ? b.sources.length : null, servers: Array.isArray(b.servers) ? b.servers.length : null, err: String(b.error || "").slice(0, 160) || undefined }));
};
for (const [id, ep, title] of [["21", "525", "One Piece"], ["154587", "1", "Sousou no Frieren"]]) {
  for (const category of ["sub", "dub"]) {
    await run("justanime/streams", justAnime, { action: "streams", id, episode: ep, category, server: "auto" });
    await run("justanime/animetsu", justAnime, { action: "animetsu", id, episode: ep, category, title });
    await run("hianime/streams", hianime, { action: "streams", id, anilistId: id, episode: ep, category });
    await run("anikoto/auto", anikoto, { action: "auto", anilistId: id, episode: ep, category, title });
  }
}
