import test from "node:test";
import assert from "node:assert/strict";

import justAnime from "../api/justanime.js";
import hiAnime from "../api/hianime.js";
import aniKoto from "../api/anikoto.js";

function makeFetchResponse(payload, status = 200) {
  const body = typeof payload === "string" ? payload : JSON.stringify(payload);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
    json: async () => JSON.parse(body)
  };
}

function makeRequest(query) {
  return {
    method: "GET",
    query,
    headers: {
      host: "anidash-test.vercel.app",
      "x-forwarded-host": "anidash-test.vercel.app",
      "x-forwarded-proto": "https"
    }
  };
}

function makeResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(value) {
      this.body = value;
      return this;
    }
  };
}

async function invoke(handler, query) {
  const response = makeResponse();
  await handler(makeRequest(query), response);
  return response;
}

test("built-in provider routes retain episode and playback fallbacks", async () => {
  const originalFetch = globalThis.fetch;
  const requestedUrls = [];

  try {
    globalThis.fetch = async (input) => {
      const url = String(input);
      requestedUrls.push(url);

      if (url.includes("/anime/21/episodes?page=1")) {
        return makeFetchResponse({
          episodes: [{ number: 1, title: "Episode One" }],
          totalEpisodes: 1
        });
      }

      if (url.includes("/watch/21/episode/1/megaplay")) {
        return makeFetchResponse({
          dub: {
            sources: [{
              url: "https://megaplay.buzz/hls/master.m3u8",
              quality: "1080p"
            }]
          }
        });
      }

      if (url.includes("/anime/one-piece/episodes")) {
        return makeFetchResponse({ error: "legacy API down" }, 503);
      }

      if (url.startsWith("https://api.ani.zip/mappings?anilist_id=21")) {
        return makeFetchResponse({
          episodes: {
            "1": { title: { en: "Episode One" } }
          }
        });
      }

      if (url.startsWith("https://anikototvapi.vercel.app/api/stream/embeds")) {
        return makeFetchResponse({ error: "shared API paused" }, 503);
      }

      throw new Error("Unexpected test URL: " + url);
    };

    const justAnimeEpisodes = await invoke(justAnime, {
      action: "episodes",
      id: "21"
    });
    assert.equal(justAnimeEpisodes.statusCode, 200);
    assert.equal(justAnimeEpisodes.body.episodes[0].number, 1);

    const justAnimeStreams = await invoke(justAnime, {
      action: "streams",
      id: "21",
      episode: "1",
      episodeId: "1",
      server: "megaplay",
      category: "dub"
    });
    assert.equal(justAnimeStreams.statusCode, 200);
    assert.equal(justAnimeStreams.body.sources.length, 1);
    assert.equal(justAnimeStreams.body.sources[0].isM3U8, true);
    assert.equal(justAnimeStreams.body.sources[0].isDub, true);
    assert.match(justAnimeStreams.body.sources[0].url, /\/api\/media\?/);

    const hiAnimeEpisodes = await invoke(hiAnime, {
      action: "episodes",
      id: "one-piece",
      anilistId: "21"
    });
    assert.equal(hiAnimeEpisodes.statusCode, 200);
    assert.equal(hiAnimeEpisodes.body.episodes[0].number, 1);
    assert.ok(requestedUrls.some(url => url.startsWith("https://api.ani.zip/mappings?anilist_id=21")));

    const aniKotoEmbeds = await invoke(aniKoto, {
      action: "streams",
      id: "21",
      episode: "1",
      episodeId: "1",
      anilistId: "21",
      malId: "21",
      category: "dub"
    });
    assert.equal(aniKotoEmbeds.statusCode, 200);
    assert.equal(aniKotoEmbeds.body.mode, "direct-embed-api");
    assert.ok(aniKotoEmbeds.body.embeds.every(item => item.isDub === true));
    assert.equal(aniKotoEmbeds.body.embeds.length, 3);
    assert.ok(aniKotoEmbeds.body.embeds.some(item => item.url.includes("megaplay.buzz")));
    assert.ok(aniKotoEmbeds.body.embeds.some(item => item.url.includes("anixo.buzz")));
    assert.ok(aniKotoEmbeds.body.embeds.some(item => item.url.includes("megavid.buzz")));
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("automatic server discovery lists only real DUB responses with source identity", async () => {
  const oldFetch = globalThis.fetch;
  const requested = [];
  try {
    globalThis.fetch = async input => {
      const url = String(input);
      requested.push(url);
      if (url.includes("/watch/21/episode/394/megaplay")) {
        return makeFetchResponse({ dub: {
          sources: [{ url: "https://megaplay.buzz/one-piece-394.m3u8", quality: "1080p" }]
        } });
      }
      if (url.includes("/watch/21/episode/394/animegg")) {
        return makeFetchResponse({ dub: {
          sources: [{ url: "https://animegg.org/one-piece-394.mp4", quality: "720p" }]
        } });
      }
      if (url.includes("/watch/21/episode/394/anineko/dub")) {
        return makeFetchResponse({
          sources: [{ url: "https://neko.justanime.to/one-piece-394.m3u8", isM3U8: true, quality: "Auto" }]
        });
      }
      if (url.includes("/watch/21/episode/394/")) {
        return makeFetchResponse({ sub: {
          sources: [{ url: "https://zokoanime.video/sub-only-394.m3u8" }]
        } });
      }
      if (url.includes("/watch/21/episode/394")) {
        return makeFetchResponse({ sub: {
          sources: [{ url: "https://zokoanime.video/sub-only-394.m3u8" }]
        } });
      }
      throw new Error("Unexpected resolver call: " + url);
    };

    const result = await invoke(justAnime, {
      action: "streams", id: "21", episode: "394", category: "dub", server: "auto"
    });
    assert.equal(result.statusCode, 200);
    assert.deepEqual(result.body.servers.map(item => item.name), ["Momo", "Gigi", "Neko"]);
    assert.deepEqual(result.body.sources.map(item => item.server), ["Momo", "Gigi", "Neko"]);
    assert.deepEqual(result.body.sources.map(item => item.isDub), [true, true, true]);
    assert.equal(result.body.sources.length, 3, "duplicate Neko HD paths must not duplicate the same URL");
    assert.ok(result.body.sources.every(item => item.url.includes("/api/media?")));
    assert.ok(requested.some(url => url.includes("animegg")), "auto must actually try Gigi");
    assert.ok(requested.some(url => url.includes("anineko/dub")), "auto must actually try Neko");
    assert.ok(!result.body.sources.some(item => item.originalUrl.includes("sub-only")));
  } finally {
    globalThis.fetch = oldFetch;
  }
});

test("server listings require an episode and are verified, not hard-coded promises", async () => {
  const result = await invoke(justAnime, { action: "servers", category: "dub" });
  assert.equal(result.statusCode, 400);
  assert.match(result.body.error, /episode/i);
});

test("HiAnime accepts the website's episode parameter and never substitutes episode 1", async () => {
  const original = globalThis.fetch;
  const urls = [];
  try {
    globalThis.fetch = async input => {
      urls.push(String(input));
      return makeFetchResponse({ error: "unavailable" }, 523);
    };
    const response = await invoke(hiAnime, {action:"streams", id:"189046", episode:"13", category:"dub"});
    assert.equal(response.statusCode, 502);
    const legacy = new URL(urls[0]);
    assert.equal(legacy.searchParams.get("animeEpisodeId"), "189046?ep=13");
    const fallback = urls.filter(url => url.includes("vidnest.fun"));
    assert.ok(fallback.length);
    assert.ok(fallback.every(url => url.includes("/189046/13/dub")));
    urls.length = 0;
    assert.equal((await invoke(hiAnime, {action:"streams", id:"189046", category:"dub"})).statusCode, 400);
    assert.equal(urls.length, 0);
    const opaque = await invoke(hiAnime, {action:"streams",id:"189046",episodeId:"show?ep=123456",category:"dub"});
    assert.equal(opaque.statusCode,502);
    assert.match(opaque.body.error,/explicit episode number/);
    assert.ok(!urls.some(url=>url.includes("vidnest.fun")));
  } finally { globalThis.fetch = original; }
});

test("JustAnime rejects unlabelled SUB sources requested as DUB and ignores invalid URLs", async () => {
  const original = globalThis.fetch;
  const urls = [];
  try {
    globalThis.fetch = async input => {
      urls.push(String(input));
      return makeFetchResponse({ sources: [{url:"https://example.com/sample.mp4"}] });
    };
    const dub = await invoke(justAnime, {action:"streams",id:"21",episode:"13",server:"momo",category:"dub"});
    assert.equal(dub.statusCode,502);
    assert.match(dub.body.error,/No DUB streams/);
    assert.equal(urls.length,1);
    globalThis.fetch = async () => makeFetchResponse({dub:{sources:[{url:"javascript:alert(1)"},{url:""}]}});
    const invalid = await invoke(justAnime, {action:"streams",id:"21",episode:"13",server:"momo",category:"dub"});
    assert.equal(invalid.statusCode,502);
  } finally { globalThis.fetch = original; }
});

test("gateway matrix reports actual transport and metadata without exposing source URLs or secrets", async () => {
  const original = globalThis.fetch;
  const keys = ["GATEWAY_URL","GATEWAY_KEY"];
  const old = keys.map(key => process.env[key]);
  try {
    process.env.GATEWAY_URL = "https://gateway.example";
    process.env.GATEWAY_KEY = "test-secret";
    globalThis.fetch = async (url, init) => {
      assert.equal(init.headers["x-anidash-key"],"test-secret");
      assert.equal(new URL(String(url)).searchParams.get("url"),"https://core.justanime.to/api/watch/189046/episode/13/servers");
      return Response.json({servers:{momo:{sub:true,dub:true}},token:"private-token"}, {headers:{"x-gw-upstream":"200"}});
    };
    const response = await invoke(justAnime,{action:"matrix",id:"189046",episode:"13"});
    assert.equal(response.statusCode,200);
    assert.equal(response.body.gatewayConfigured,true);
    assert.equal(response.body.gateway,true);
    assert.equal(response.body.report[0].playbackVerified,false);
    assert.deepEqual(response.body.report[0].availability,[{server:"momo",sub:true,dub:true}]);
    assert.doesNotMatch(JSON.stringify(response.body),/test-secret|private-token|https:\/\//);
    assert.equal((await invoke(justAnime,{action:"matrix",id:"21",episode:"0"})).statusCode,400);
    globalThis.fetch = async () => Response.json({servers:{momo:{sub:true,dub:false}}});
    const direct = await invoke(justAnime,{action:"matrix",id:"21",episode:"440"});
    assert.equal(direct.body.gateway,false);
  } finally {
    globalThis.fetch = original;
    keys.forEach((key,i)=>old[i] === undefined ? delete process.env[key] : process.env[key]=old[i]);
  }
});

test("AniKoto does not default an invalid episode selection to the first episode", async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = () => { throw new Error("invalid selection must not fetch"); };
    assert.equal((await invoke(aniKoto,{action:"auto",anilistId:"189046",title:"test",episode:"0"})).statusCode,400);
    assert.equal((await invoke(aniKoto,{action:"auto",anilistId:"189046",title:"test"})).statusCode,400);
  } finally { globalThis.fetch = original; }
});

test("DUB discovery retains a slower configured server after the early response window", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async input => {
      const url = String(input);
      if (url.includes("/watch/189046/episode/13/megaplay")) {
        return makeFetchResponse({ dub: { sources: [{ url: "https://megaplay.buzz/fixture-fast.m3u8" }] } });
      }
      if (url.includes("/watch/189046/episode/13/animegg")) {
        await new Promise(resolve => setTimeout(resolve, 950));
        return makeFetchResponse({ dub: { sources: [{ url: "https://animegg.org/fixture-slow.m3u8" }] } });
      }
      return makeFetchResponse({ sub: { sources: [{ url: "https://animex.one/fixture-sub.m3u8" }] } });
    };
    const result = await invoke(justAnime, { action: "streams", id: "189046", episode: "13", category: "dub", server: "auto" });
    assert.equal(result.statusCode, 200);
    assert.deepEqual(result.body.sources.map(s => s.server), ["Momo", "Gigi"]);
    assert.ok(result.body.sources.every(s => s.isDub === true));
  } finally { globalThis.fetch = originalFetch; }
});
