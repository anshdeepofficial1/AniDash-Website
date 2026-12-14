// Diagnostic only (never merged): can the built-in provider layer resolve a diverse set of anime?
import justAnime from "../api/justanime.js";
const mk = q => ({ method: "GET", query: q, headers: { host: "anidash-test.vercel.app", "x-forwarded-host": "anidash-test.vercel.app", "x-forwarded-proto": "https" } });
const SET = [
  ["One Piece (long-running)", 21, 1000], ["Naruto (old, long)", 20, 100], ["Attack on Titan (popular)", 16498, 1], ["Jujutsu Kaisen (popular)", 113415, 1],
  ["Frieren (new, popular)", 154587, 1], ["Chainsaw Man (new)", 127230, 1], ["Solo Leveling (new)", 151807, 1], ["Hunter x Hunter 2011", 11061, 50],
  ["Your Name (movie)", 21519, 1], ["Mugen Train (movie)", 112151, 1], ["Hyouka (older, niche)", 12189, 1], ["Cowboy Bebop (classic)", 1, 1],
  ["Dr. Stone: New World (season 3)", 131518, 2], ["Bocchi the Rock (recent)", 130003, 1],
];
const run = async ([name, id, ep], category) => {
  const res = { statusCode: 200, headers: {}, body: null, setHeader() {}, status(c) { this.statusCode = c; return this; }, json(v) { this.body = v; return this; } };
  const t = Date.now();
  try { await Promise.race([justAnime(mk({ action: "streams", id: String(id), episode: String(ep), category, server: "auto" }), res), new Promise((_, r) => setTimeout(() => r(new Error("probe timeout 45s")), 45000))]); } catch (e) { res.statusCode = 0; res.body = { error: String(e.message) }; }
  const b = res.body || {};
  const kinds = Array.isArray(b.sources) ? [...new Set(b.sources.map(s => s.type || "?"))].join("+") : "";
  console.log("PROBE " + JSON.stringify({ name, cat: category, ep, status: res.statusCode, ms: Date.now() - t, sources: Array.isArray(b.sources) ? b.sources.length : null, kinds, err: String(b.error || "").slice(0, 140) || undefined }));
};
const jobs = SET.flatMap(a => [[a, "sub"], [a, "dub"]]);
const workers = Array.from({ length: 4 }, async () => { while (jobs.length) { const [a, c] = jobs.shift(); await run(a, c); } });
await Promise.all(workers);
