import test from "node:test";
import assert from "node:assert/strict";
import { candidateUrls, compactSlug, indexEntries, bestIndexMatch } from "../server/hindi.js";

test("punctuation is dropped like the site does (Re:ZERO -> rezero)", () => {
  assert.equal(compactSlug("Re:ZERO -Starting Life in Another World-"), "rezero-starting-life-in-another-world");
  const urls = candidateUrls(["Re:ZERO -Starting Life in Another World-"], false);
  assert.equal(urls[0], "https://animehindi.fun/series/rezero-starting-life-in-another-world");
});

test("a movie never falls back to the parent TV series", () => {
  const urls = candidateUrls(["Dr. STONE: Ryusui"], true);
  assert.ok(urls.some(u => u.includes("/movies/")));
  assert.ok(!urls.some(u => u === "https://animehindi.fun/series/dr-stone"), "must not map a movie to episode 1 of the series");
  const tv = candidateUrls(["Dr. STONE: Stone Wars"], false);
  assert.ok(tv.includes("https://animehindi.fun/series/dr-stone"), "TV seasons still reach the base series page");
});

const html = '<a href="/series/rezero-starting-life-in-another-world">x</a><a href="/movies/rezero-starting-life-in-another-world-memory-snow">y</a><a href="/series/dr-stone">z</a><a href="/movies/detective-conan-zero-the-enforcer">c</a>';
test("A-Z index lookup finds exact titles and rejects near misses", () => {
  const e = indexEntries(html);
  assert.equal(e.length, 4);
  assert.equal(bestIndexMatch(e, ["Re:ZERO -Starting Life in Another World- Memory Snow"], true).slug, "rezero-starting-life-in-another-world-memory-snow");
  assert.equal(bestIndexMatch(e, ["Re:ZERO -Starting Life in Another World-"], false).slug, "rezero-starting-life-in-another-world");
  assert.equal(bestIndexMatch(e, ["Dr. STONE"], false).slug, "dr-stone");
  assert.equal(bestIndexMatch(e, ["Dr. STONE: Ryusui"], true), null, "a different title must not match the series");
  assert.equal(bestIndexMatch(e, ["Zero"], false), null);
});

test("English synonym reaches the site slug when AniList only has the romaji title", () => {
  const urls = candidateUrls(["Re:Zero kara Hajimeru Isekai Seikatsu 4th Season", "Re:ZERO -Starting Life in Another World- Season 4"], false);
  assert.ok(urls.includes("https://animehindi.fun/series/rezero-starting-life-in-another-world"));
});

import { episodeLinks, pickEpisode } from "../server/hindi.js";
test("the page's Play button (last episode first) does not shift episode numbering", () => {
  const html = '<a href="/episodes/rezero-starting-life-in-another-world-4x19">Play S:4-E:19</a>' +
    Array.from({ length: 19 }, (_, i) => `<a href="/episodes/rezero-starting-life-in-another-world-4x${i + 1}">e</a>`).join("");
  const list = episodeLinks(html);
  assert.equal(list.length, 19);
  assert.ok(list[12].endsWith("-4x13"));
  assert.ok(pickEpisode(new Map([[4, list]]), { explicit: 4, episode: 13 }).endsWith("-4x13"));
  assert.ok(pickEpisode(new Map([[4, list]]), { episode: 1 }).endsWith("-4x1"));
});

import { seasonFromSubtitle, isSecondPart, pickEpisode as pick2 } from "../server/hindi.js";
test("Dr. Stone New World maps to site season 3, Part 2 is offset", () => {
  assert.equal(seasonFromSubtitle(["Dr. STONE: NEW WORLD"]), 3);
  assert.equal(seasonFromSubtitle(["Dr.STONE: Stone Wars"]), 2);
  assert.equal(isSecondPart(["Dr. STONE: NEW WORLD Part 2"]), true);
  const mk = (s, n) => Array.from({ length: n }, (_, i) => `https://animehindi.fun/episodes/dr-stone-${s}x${i + 1}`);
  const lists = new Map([[1, mk(1, 24)], [2, mk(2, 11)], [3, mk(3, 23)], [4, mk(4, 37)]]);
  assert.equal(pick2(lists, { explicit: 3, total: 11, episode: 2, baseTitleHasSubtitle: true }), "https://animehindi.fun/episodes/dr-stone-3x2");
  assert.equal(pick2(lists, { explicit: 3, total: 12, episode: 1, baseTitleHasSubtitle: true, secondPart: true }), "https://animehindi.fun/episodes/dr-stone-3x12");
});

import { partOffset } from "../server/hindi.js";
test("Part 3 of a split season maps past the earlier parts, never back to Part 1", async () => {
  const lists = new Map([[4, Array.from({ length: 24 }, (_, i) => `https://animehindi.fun/episodes/dr-stone-4x${i + 1}`)]]);
  // 11 + 11 episodes came before Part 3; only 2 of Part 3 are uploaded
  assert.equal(pick2(lists, { explicit: 4, total: 0, episode: 2, offset: 22 }), "https://animehindi.fun/episodes/dr-stone-4x24");
  assert.equal(pick2(lists, { explicit: 4, total: 0, episode: 3, offset: 22 }), null);
  assert.equal(pick2(lists, { explicit: 4, total: 11, episode: 2, offset: 11 }), "https://animehindi.fun/episodes/dr-stone-4x13");
  const two = new Map([[3, lists.get(4).slice(0, 11)], [4, lists.get(4)]]);
  assert.equal(pick2(two, { explicit: 4, total: 11, episode: 1, offset: 11 }), "https://animehindi.fun/episodes/dr-stone-4x12");
  // per-part lists (shorter than the offset) keep plain numbering
  assert.equal(pick2(new Map([[4, lists.get(4).slice(0, 11)]]), { explicit: 4, total: 11, episode: 3, offset: 22 }), "https://animehindi.fun/episodes/dr-stone-4x3");
});
test("partOffset sums same-season prequels only", async () => {
  const db = {
    3: { id: 3, title: { romaji: "Dr. Stone: Science Future Part 3" }, relations: { edges: [{ relationType: "PREQUEL", node: { id: 2, format: "TV", episodes: 11, title: { romaji: "Dr. Stone: Science Future Part 2" } } }] } },
    2: { id: 2, title: { romaji: "Dr. Stone: Science Future Part 2" }, relations: { edges: [{ relationType: "PREQUEL", node: { id: 1, format: "TV", episodes: 11, title: { romaji: "Dr. Stone: Science Future" } } }] } },
    1: { id: 1, title: { romaji: "Dr. Stone: Science Future" }, relations: { edges: [{ relationType: "PREQUEL", node: { id: 0, format: "TV", episodes: 11, title: { romaji: "Dr. Stone: New World" } } }] } },
  };
  const get = async id => db[id];
  assert.equal(await partOffset(3, get), 22);
  assert.equal(await partOffset(2, get), 11);
  assert.equal(await partOffset(1, get), 0);
  assert.equal(await partOffset(99, async () => { throw new Error("down"); }), null);
});
