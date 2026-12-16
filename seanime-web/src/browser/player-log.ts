// Small persistent event log (survives page reloads) so an unexplained restart or reload can be explained afterwards.
const KEY = "anidash:playerLog"
const MAX = 80
type Row = [number, string, string?]

function read(): Row[] {
  try { const v = JSON.parse(localStorage.getItem(KEY) || "[]"); return Array.isArray(v) ? v : [] } catch { return [] }
}
export function plog(event: string, detail?: string) {
  try {
    const rows = read()
    rows.push([Date.now(), event, detail ? String(detail).slice(0, 160) : undefined])
    localStorage.setItem(KEY, JSON.stringify(rows.slice(-MAX)))
  } catch {}
}
export function playerLogText(): string {
  const rows = read()
  const fmt = (t: number) => new Date(t).toLocaleTimeString("en-GB", { hour12: false })
  return "AniDash playback log\n" + (typeof navigator !== "undefined" ? navigator.userAgent + "\n" : "") + rows.map(([t, e, d]) => fmt(t) + "  " + e + (d ? "  " + d : "")).join("\n")
}
let installed = false
/** Records page loads (and why), unloads and uncaught errors. Safe to call repeatedly. */
export function installGlobalPlayerLog() {
  if (installed || typeof window === "undefined") return
  installed = true
  try {
    const nav = (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type || "unknown"
    plog("page-load", nav + (location.search.includes("__ad_refresh") ? " chunk-recovery" : "") + " " + location.pathname + location.search.slice(0, 60))
  } catch {}
  window.addEventListener("pagehide", () => plog("page-hide"))
  window.addEventListener("error", e => plog("js-error", String(e.message || e.error?.message || "")))
  window.addEventListener("unhandledrejection", e => plog("promise-error", String((e.reason && (e.reason.message || e.reason)) || "")))
  window.addEventListener("offline", () => plog("offline"))
  window.addEventListener("online", () => plog("online"))
}
