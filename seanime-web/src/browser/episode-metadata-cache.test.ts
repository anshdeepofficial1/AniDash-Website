import { afterEach, describe, expect, it, vi } from "vitest"
import { loadEpisodePage } from "./episode-metadata-cache"

const response = (episodes: unknown[]) => ({ ok: true, json: async () => ({ episodes }) })

afterEach(() => vi.unstubAllGlobals())

describe("watch episode metadata", () => {
  it("keeps same-origin Preview authentication on both metadata endpoints", async () => {
    const fetch = vi.fn(async (url: string, options?: RequestInit) => {
      if (options?.credentials !== "same-origin") return { ok: false, status: 401 }
      if (url.startsWith("/api/episode-metadata")) return { ok: false, status: 503 }
      return response([{ number: 13, title: "Stand Up", thumbnail: "https://example.org/13.jpg" }])
    })
    vi.stubGlobal("fetch", fetch)
    const rows = await loadEpisodePage(189049, 0, 1, true, false, 13)
    expect(rows[0].title).toBe("Stand Up")
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch.mock.calls.every(([, options]) => options?.credentials === "same-origin")).toBe(true)
  })

  it("refreshes a partial cached page when the selected episode is missing", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(response([{ number: 1, title: "First" }]))
      .mockResolvedValueOnce(response([{ number: 13, title: "Stand Up", image: "https://example.org/13.jpg" }]))
    vi.stubGlobal("fetch", fetch)
    await loadEpisodePage(189046, 0, 1)
    const rows = await loadEpisodePage(189046, 0, 1, true, false, 13)
    expect(rows.map(x => x.number)).toEqual([1, 13])
    expect(rows[1].title).toBe("Stand Up")
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it("uses the independent public map if the primary metadata lacks the requested title", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(response([{ number: 13, title: "", filler: true }]))
      .mockResolvedValueOnce(response([{ number: 13, title: "Correct title", thumbnail: "https://example.org/13.jpg" }, {number: 101, title: "Other page"}]))
    vi.stubGlobal("fetch", fetch)
    const rows = await loadEpisodePage(189047, 0, 1, true, false, 13)
    expect(rows).toEqual([{ number: 13, title: "Correct title", image: "https://example.org/13.jpg", filler: true, aired: undefined }])
    expect(fetch.mock.calls[1][0]).toBe("/api/episode-map?anilistId=189047")
  })

  it("recovers from primary request failure but never invents a title", async () => {
    const fetch = vi.fn()
      .mockRejectedValueOnce(new Error("Network failure"))
      .mockResolvedValueOnce(response([{ number: 13, title: "Episode 13" }, { number: 12, title: "Previous" }]))
    vi.stubGlobal("fetch", fetch)
    const rows = await loadEpisodePage(189048, 0, 1, true, false, 13)
    expect(rows.find(x => x.number === 13)?.title).toBe("")
    expect(rows.find(x => x.number === 12)?.title).toBe("Previous")
  })
})
