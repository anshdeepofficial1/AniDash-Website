import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker, { handleMedia, verifyToken, signToken, safeTarget, rewritePlaylist } from "../worker/media.js";
import { signedMediaUrl, mediaRelayConfig } from "../server/media-sign.js";

const KEY = "test-signing-key-test-signing-key";
const WEB = "https://anidashgo.vercel.app";
const WORKER = "https://media.example.workers.dev";
const env = { MEDIA_SIGNING_KEY: KEY, ANIDASH_WEB_ORIGIN: WEB };
const cfg = { MEDIA_ORIGIN: WORKER, MEDIA_SIGNING_KEY: KEY };

function req(url, init = {}) {
  return new Request(url, { headers: { origin: WEB, "cf-connecting-ip": "1.1.1." + Math.floor(Math.random() * 250), ...(init.headers || {}) }, method: init.method || "GET" });
}
async function withFetch(impl, fn) {
  const old = globalThis.fetch; const calls = [];
  globalThis.fetch = async (u, o) => { calls.push({ url: String(u), headers: o?.headers }); return impl(String(u), o); };
  try { return await fn(calls); } finally { globalThis.fetch = old; }
}
const m3u8 = body => new Response(body, { status: 200, headers: { "content-type": "application/vnd.apple.mpegurl" } });

test("server-minted token verifies in the Worker; tampering and expiry are rejected", async () => {
  const url = signedMediaUrl("https://nexabloom.top/a/master.m3u8", true, { referer: "https://megaplay.buzz/" }, { env: cfg });
  assert.ok(url.startsWith(WORKER + "/m?t="));
  const token = new URL(url).searchParams.get("t");
  const payload = await verifyToken(KEY, token);
  assert.equal(payload.u, "https://nexabloom.top/a/master.m3u8");
  assert.equal(payload.l, 1);
  assert.equal(await verifyToken("wrong-key", token), null);
  const [body, sig] = token.split(".");
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url")), u: "https://evil.example/x" })).toString("base64url");
  assert.equal(await verifyToken(KEY, forged + "." + sig), null);
  const old = signedMediaUrl("https://nexabloom.top/x.ts", false, {}, { env: cfg, now: Date.now() - 7 * 3600 * 1000 });
  assert.equal(await verifyToken(KEY, new URL(old).searchParams.get("t")), null);
});

test("rollback: signing is disabled unless MEDIA_ORIGIN and key are both set", () => {
  assert.equal(signedMediaUrl("https://nexabloom.top/x", true, {}, { env: {} }), null);
  assert.equal(signedMediaUrl("https://nexabloom.top/x", true, {}, { env: { MEDIA_ORIGIN: WORKER } }), null);
  assert.equal(mediaRelayConfig({ MEDIA_ORIGIN: "http://insecure.example", MEDIA_SIGNING_KEY: KEY }), null);
});

test("all three provider builders emit signed Worker URLs before the legacy /api/media route", () => {
  for (const file of ["api/justanime.js", "api/hianime.js", "api/anikoto.js"]) {
    const src = readFileSync(new URL("../" + file, import.meta.url), "utf8");
    assert.match(src, /signedMediaUrl\(/, file);
    assert.ok(src.indexOf("signedMediaUrl(") < src.indexOf('"/api/media?url='), file + ": signed route must win");
  }
});

test("SSRF guard: only https allow-listed hostnames are accepted", () => {
  for (const bad of ["http://nexabloom.top/a", "https://127.0.0.1/a", "https://169.254.169.254/latest", "https://[::1]/a",
    "https://nexabloom.top:8443/a", "https://user:pw@nexabloom.top/a", "https://evil.example/a", "https://nexabloom.top.evil.example/a",
    "https://notnexabloom.top/a"]) {
    assert.throws(() => safeTarget(bad), undefined, bad);
  }
  assert.doesNotThrow(() => safeTarget("https://cdn.nexabloom.top/a.ts"));
});

test("a validly signed token for a non-allow-listed host is still refused", async () => {
  const t = await signToken(KEY, { u: "https://evil.example/x", l: 0, e: Math.floor(Date.now() / 1000) + 60 });
  await withFetch(async () => new Response("x"), async calls => {
    const res = await handleMedia(req(WORKER + "/m?t=" + t), env);
    assert.equal(res.status, 403);
    assert.equal(calls.length, 0, "no upstream request may be made");
  });
});

test("unsigned/forged requests and foreign origins are refused before any upstream call", async () => {
  await withFetch(async () => new Response("x"), async calls => {
    assert.equal((await handleMedia(req(WORKER + "/m"), env)).status, 403);
    assert.equal((await handleMedia(req(WORKER + "/m?t=abc.def"), env)).status, 403);
    const good = signedMediaUrl("https://nexabloom.top/x.ts", false, {}, { env: cfg });
    const foreign = await handleMedia(req(good, { headers: { origin: "https://evil.example" } }), env);
    assert.equal(foreign.status, 403);
    assert.equal((await handleMedia(req(good), { ...env, MEDIA_SIGNING_KEY: "" })).status, 503);
    assert.equal(calls.length, 0);
  });
});

test("HLS master + nested playlists + key/subtitle URIs are all rewritten to the Worker, never Vercel or raw hosts", async () => {
  const master = [
    "#EXTM3U",
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="English",URI="subs/en.m3u8"',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="Hindi",URI="audio/hi.m3u8"',
    "#EXT-X-STREAM-INF:BANDWIDTH=800000",
    "720/index.m3u8",
    '#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=100000,URI="iframe.m3u8"',
    ""
  ].join("\n");
  const media = ['#EXTM3U', '#EXT-X-KEY:METHOD=AES-128,URI="key.bin"', "#EXTINF:4,", "seg1.ts", "#EXTINF:4,", "https://evil.example/seg2.ts", "#EXT-X-ENDLIST"].join("\n");
  await withFetch(async u => m3u8(u.includes("master") ? master : media), async () => {
    const url = signedMediaUrl("https://nexabloom.top/hls/master.m3u8", true, { referer: "https://megaplay.buzz/" }, { env: cfg });
    const res = await handleMedia(req(url), env);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("access-control-allow-origin"), WEB);
    const body = await res.text();
    const uris = [...body.matchAll(/URI="([^"]+)"/g)].map(m => m[1]).concat(body.split("\n").filter(l => l && !l.startsWith("#")));
    assert.equal(uris.length, 4);
    for (const u of uris) assert.ok(u.startsWith(WORKER + "/m?t="), u);
    assert.ok(!body.includes("/api/media") && !body.includes("vercel.app") && !body.includes("nexabloom.top"));
    // nested playlist is flagged HLS, child tokens carry headers and expire later
    const nested = uris.find(u => u.includes("t="));
    const p = await verifyToken(KEY, new URL(nested).searchParams.get("t"));
    assert.ok(p.e * 1000 > Date.now());
    assert.equal(p.h.referer, "https://megaplay.buzz/");
    // follow the nested media playlist
    const mediaToken = uris.map(u => new URL(u).searchParams.get("t"));
    const decoded = await Promise.all(mediaToken.map(t => verifyToken(KEY, t)));
    const nestedPl = decoded.find(d => d.u.endsWith("720/index.m3u8"));
    assert.equal(nestedPl.l, 1);
    const res2 = await handleMedia(req(WORKER + "/m?t=" + await signToken(KEY, nestedPl)), env);
    const body2 = await res2.text();
    assert.ok(!body2.includes("evil.example"), "non-allow-listed segment URLs are dropped, not leaked");
    assert.ok(!body2.includes("key.bin") || body2.includes(WORKER));
  });
});

test("segments stream through with Range, content headers and restricted CORS; HEAD has no body", async () => {
  await withFetch(async (u, o) => new Response("abc", { status: 206, headers: { "content-type": "video/mp2t", "content-range": "bytes 0-2/10", "accept-ranges": "bytes", "content-length": "3" } }), async calls => {
    const url = signedMediaUrl("https://cdn.nexabloom.top/seg.ts", false, {}, { env: cfg });
    const res = await handleMedia(req(url, { headers: { range: "bytes=0-2" } }), env);
    assert.equal(res.status, 206);
    assert.equal(res.headers.get("content-range"), "bytes 0-2/10");
    assert.equal(res.headers.get("access-control-allow-origin"), WEB);
    assert.equal(calls[0].headers.Range, "bytes=0-2");
    assert.equal(await res.text(), "abc");
    const head = await handleMedia(req(url, { method: "HEAD" }), env);
    assert.equal(head.status, 206);
    assert.equal(await head.text(), "");
    const bad = await handleMedia(req(url, { headers: { range: "bytes=0-2,5-9" } }), env);
    assert.equal(calls.at(-1).headers.Range, undefined, "multi-range is not forwarded");
    assert.ok(bad.status === 206);
  });
});

test("redirects out of the allow-list are blocked; oversized bodies are refused", async () => {
  await withFetch(async () => new Response(null, { status: 302, headers: { location: "https://evil.example/x" } }), async () => {
    const res = await handleMedia(req(signedMediaUrl("https://nexabloom.top/a.ts", false, {}, { env: cfg })), env);
    assert.equal(res.status, 403);
  });
  await withFetch(async () => new Response("x", { status: 200, headers: { "content-length": String(400 * 1024 * 1024) } }), async () => {
    const res = await handleMedia(req(signedMediaUrl("https://nexabloom.top/big.mp4", false, {}, { env: cfg })), env);
    assert.equal(res.status, 413);
  });
});

test("Neko front-door failure falls back to the vetted original host", async () => {
  const original = "https://fetch.nexabloom.top/hls/master.m3u8";
  const relay = "https://neko.justanime.to/m3u8-proxy?url=" + encodeURIComponent(original) + "&headers=" + encodeURIComponent(JSON.stringify({ Referer: "https://megaplay.buzz/" }));
  await withFetch(async u => { if (u.startsWith("https://neko.")) throw new TypeError("fetch failed"); return m3u8("#EXTM3U\n#EXTINF:5,\nseg1.ts\n"); }, async calls => {
    const res = await handleMedia(req(signedMediaUrl(relay, true, {}, { env: cfg })), env);
    assert.equal(res.status, 200);
    const body = await res.text();
    const child = body.split("\n").find(l => l.startsWith(WORKER));
    const p = await verifyToken(KEY, new URL(child).searchParams.get("t"));
    assert.equal(p.u, "https://fetch.nexabloom.top/hls/seg1.ts");
    assert.equal(calls.length, 2);
  });
});

test("non-HLS body from a playlist request is a 502, and routes other than /m are 404", async () => {
  await withFetch(async () => new Response("<html>challenge</html>", { status: 200 }), async () => {
    const res = await handleMedia(req(signedMediaUrl("https://nexabloom.top/a.m3u8", true, {}, { env: cfg })), env);
    assert.equal(res.status, 502);
  });
  assert.equal((await worker.fetch(new Request(WORKER + "/api/media"), env)).status, 404);
  assert.equal((await worker.fetch(new Request(WORKER + "/health"), env)).status, 200);
});

test("OPTIONS preflight allows only the AniDash origin", async () => {
  const ok = await handleMedia(req(WORKER + "/m", { method: "OPTIONS" }), env);
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get("access-control-allow-origin"), WEB);
});

test("segments on rotating CDN hosts outside the allow-list are signed, not dropped", async () => {
  const base = new URL("https://nexabloom.top/a/index.m3u8");
  const out = await rewritePlaylist("#EXTM3U\n#EXTINF:4,\nhttps://cdn-77.some-new-cdn.net/seg1.ts\nseg2.ts\n#EXT-X-ENDLIST", base, env, WORKER, {}, 3600);
  const lines = out.split("\n").filter(l => l.startsWith(WORKER + "/m?t="));
  assert.equal(lines.length, 2);
  const first = await verifyToken(KEY, new URL(lines[0]).searchParams.get("t"));
  assert.equal(first.u, "https://cdn-77.some-new-cdn.net/seg1.ts");
  assert.equal(first.c, 1);
  const second = await verifyToken(KEY, new URL(lines[1]).searchParams.get("t"));
  assert.equal(second.c, undefined); // allow-listed host keeps the strict token
});

test("unsafe segment targets are still dropped", async () => {
  const base = new URL("https://nexabloom.top/a/index.m3u8");
  const bad = ["http://cdn.example.net/a.ts", "https://127.0.0.1/a.ts", "https://10.0.0.5/a.ts", "https://localhost/a.ts",
    "https://user:pw@cdn.example.net/a.ts", "https://cdn.example.net:8443/a.ts", "https://x.workers.dev/a.ts", "https://intranet/a.ts"];
  const out = await rewritePlaylist("#EXTM3U\n" + bad.join("\n"), base, env, WORKER, {}, 3600);
  assert.ok(!out.includes("/m?t="), out);
});

test("a chained token fetches an unlisted public host; a plain token for the same host is refused", async () => {
  const exp = Math.floor(Date.now() / 1000) + 600;
  const chained = await signToken(KEY, { u: "https://cdn-77.some-new-cdn.net/seg1.ts", l: 0, e: exp, c: 1 });
  const plain = await signToken(KEY, { u: "https://cdn-77.some-new-cdn.net/seg1.ts", l: 0, e: exp });
  await withFetch(() => new Response("bytes", { status: 200, headers: { "content-type": "video/mp2t" } }), async () => {
    const ok = await handleMedia(req(WORKER + "/m?t=" + chained), env);
    assert.equal(ok.status, 200);
    const refused = await handleMedia(req(WORKER + "/m?t=" + plain), env);
    assert.equal(refused.status, 403);
  });
});

test("a playlist whose entries cannot be signed returns a clear 502 instead of an empty playlist", async () => {
  const token = await signToken(KEY, { u: "https://nexabloom.top/a/index.m3u8", l: 1, e: Math.floor(Date.now() / 1000) + 600 });
  await withFetch(() => m3u8("#EXTM3U\n#EXTINF:4,\nhttp://insecure.example.net/a.ts\n#EXT-X-ENDLIST"), async () => {
    const res = await handleMedia(req(WORKER + "/m?t=" + token), env);
    assert.equal(res.status, 502);
  });
});

test("an empty playlist from the Neko front door falls back to the original host", async () => {
  const original = "https://nexabloom.top/a/index.m3u8";
  const front = "https://neko.justanime.to/m3u8-proxy?url=" + encodeURIComponent(original);
  const token = await signToken(KEY, { u: front, l: 1, e: Math.floor(Date.now() / 1000) + 600 });
  await withFetch(u => u.startsWith("https://neko.justanime.to/")
    ? m3u8("#EXTM3U\n#EXT-X-ENDLIST")
    : m3u8("#EXTM3U\n#EXTINF:4,\nseg1.ts\n#EXT-X-ENDLIST"), async calls => {
    const res = await handleMedia(req(WORKER + "/m?t=" + token), env);
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.ok(text.includes(WORKER + "/m?t="), text);
    assert.ok(calls.some(c => c.url === original));
  });
});

test("hasPlaylistEntries", async () => {
  const { hasPlaylistEntries } = await import("../worker/media.js");
  assert.equal(hasPlaylistEntries("#EXTM3U\n#EXT-X-ENDLIST"), false);
  assert.equal(hasPlaylistEntries(""), false);
  assert.equal(hasPlaylistEntries("<html>"), false);
  assert.equal(hasPlaylistEntries("#EXTM3U\n#EXTINF:4,\nseg.ts"), true);
  assert.equal(hasPlaylistEntries('#EXTM3U\n#EXT-X-MEDIA:URI="a.m3u8"'), true);
});

test("/health reports the deployed Worker version", async () => {
  const res = await worker.fetch(new Request(WORKER + "/health"), env);
  const body = await res.json();
  assert.match(body.version, /chain-segments/);
});
