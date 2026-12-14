// Diagnostic only (never merged): for each server, is the HLS playlist valid and is its first segment fetchable?
import justAnime from "../api/justanime.js";
const mk = q => ({ method: "GET", query: q, headers: { host: "anidash-test.vercel.app", "x-forwarded-host": "anidash-test.vercel.app", "x-forwarded-proto": "https" } });
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const SET = [["One Piece", 21, 1000], ["Attack on Titan", 16498, 1], ["Frieren", 154587, 1], ["Naruto", 20, 100], ["Your Name", 21519, 1], ["Hyouka", 12189, 1]];
const real = u => { try { const x = new URL(u, "https://x.test"); const inner = x.searchParams.get("url"); return inner ? decodeURIComponent(inner) : x.href.startsWith("https://x.test") ? null : x.href; } catch { return null; } };
const get = async (url, headers, ms = 12000) => { const t = Date.now(); try { const r = await fetch(url, { headers: { "user-agent": UA, ...headers }, redirect: "follow", signal: AbortSignal.timeout(ms) }); return { r, ms: Date.now() - t }; } catch (e) { return { e: e.name === "TimeoutError" ? "timeout" : String(e.message).slice(0, 60), ms: Date.now() - t }; } };
for (const [name, id, ep] of SET) {
  for (const category of ["sub", "dub"]) {
    const res = { statusCode: 200, headers: {}, body: null, setHeader() {}, status(c) { this.statusCode = c; return this; }, json(v) { this.body = v; return this; } };
    await justAnime(mk({ action: "streams", id: String(id), episode: String(ep), category, server: "auto" }), res);
    for (const s of (res.body?.sources || [])) {
      const out = { name, cat: category, server: s.server, type: s.type, hls: !!s.isM3U8 };
      const target = real(s.url);
      out.shape = target ? new URL(target).host : "relative-unparsed";
      if (target && /m3u8/i.test(target + (s.type || "")) || s.isM3U8) {
        const { r, e, ms } = await get(target || s.url, s.headers || {});
        out.playlist = r ? { status: r.status, ms } : { err: e, ms };
        if (r && r.ok) {
          const text = (await r.text()).slice(0, 200000);
          const lines = text.split(/\r?\n/);
          const segs = lines.filter(l => l && !l.startsWith("#"));
          out.playlist.hls = text.startsWith("#EXTM3U"); out.playlist.entries = segs.length; out.playlist.master = /EXT-X-STREAM-INF/.test(text);
          if (segs[0]) { const seg = new URL(segs[0], r.url).href; const g = await get(seg, s.headers || {}, 10000); out.firstEntry = g.r ? { status: g.r.status, ms: g.ms, host: new URL(seg).host } : { err: g.e, ms: g.ms }; }
        }
      }
      console.log("PROBE " + JSON.stringify(out));
    }
  }
}
