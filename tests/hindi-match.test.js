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
