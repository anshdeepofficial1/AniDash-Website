import React from "react"
import { useQuery } from "@tanstack/react-query"
import { LuCalendarDays, LuChevronLeft, LuChevronRight, LuRefreshCw } from "react-icons/lu"
import { browserScheduleRange } from "@/browser/transport"
import { PageWrapper } from "@/components/shared/page-wrapper"
import { SeaLink } from "@/components/shared/sea-link"

type Release = { id: number; airingAt: number; episode: number; media: any }

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const pad = (n: number) => String(n).padStart(2, "0")
const dateKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const firstDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1)
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
const timeLabel = (seconds: number) => new Date(seconds * 1000).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
const titleOf = (m: any) => m?.title?.english || m?.title?.userPreferred || m?.title?.romaji || "Anime"

function status(airingAt: number, now: number) {
    const diff = airingAt - Math.floor(now / 1000)
    if (diff <= 0) return { label: "Aired", tone: "text-[--muted] border-white/10" }
    const hours = Math.floor(diff / 3600), minutes = Math.floor((diff % 3600) / 60)
    return { label: "In " + (hours ? hours + "h " : "") + minutes + "m", tone: "text-emerald-300 border-emerald-400/30 bg-emerald-400/10" }
}

function Skeleton() {
    return <div className="space-y-3" aria-hidden="true">{[0, 1, 2, 3].map(i => <div key={i} className="flex animate-pulse items-center gap-3">
        <div className="h-20 w-14 rounded-md bg-white/10" /><div className="flex-1 space-y-2"><div className="h-4 w-2/3 rounded bg-white/10" /><div className="h-3 w-1/3 rounded bg-white/10" /></div></div>)}</div>
}

export default function Page() {
    const [personal, setPersonal] = React.useState(false)
    const [month, setMonth] = React.useState(() => firstDay(new Date()))
    const [selected, setSelected] = React.useState(() => new Date())
    const [now, setNow] = React.useState(() => Date.now())
    React.useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 60000); return () => window.clearInterval(t) }, [])

    // 1) The selected day loads first (one or two small requests) so the page is useful immediately.
    const dayStart = startOfDay(selected), dayEnd = new Date(dayStart.getFullYear(), dayStart.getMonth(), dayStart.getDate() + 1)
    const day = useQuery({
        queryKey: ["anidash-calendar-day-v3", personal, dateKey(selected)],
        queryFn: () => browserScheduleRange(dayStart, dayEnd, personal, true), retry: false, staleTime: 240000,
    })
    // 2) The month (for the per-day counts) loads afterwards, one page at a time, so AniList is not hit with a burst.
    const monthEnd = new Date(month.getFullYear(), month.getMonth() + 1, 1)
    const monthQuery = useQuery({
        queryKey: ["anidash-calendar-month-v3", personal, dateKey(month)],
        queryFn: () => browserScheduleRange(month, monthEnd, personal, true),
        enabled: day.isSuccess, retry: false, staleTime: 240000,
    })

    const byDay = React.useMemo(() => {
        const grouped = new Map<string, Release[]>()
        for (const row of (monthQuery.data || []) as Release[]) {
            const key = dateKey(new Date(row.airingAt * 1000))
            grouped.set(key, [...(grouped.get(key) || []), row])
        }
        return grouped
    }, [monthQuery.data])
    const maxCount = Math.max(1, ...[...byDay.values()].map(rows => rows.length))

    const chosen = dateKey(selected), today = dateKey(new Date())
    const rows: Release[] = day.isSuccess ? (day.data || []) : (byDay.get(chosen) || [])
    const showingSaved = !!(day.isSuccess ? (day.data as any)?.stale : (monthQuery.data as any)?.stale)
    const monthSaved = !!(monthQuery.data as any)?.stale
    const loadingDay = day.isPending && !monthQuery.isSuccess
    const groups = React.useMemo(() => {
        const out: { hour: string; items: Release[] }[] = []
        for (const row of rows) {
            const hour = new Date(row.airingAt * 1000).toLocaleTimeString(undefined, { hour: "numeric" })
            const last = out[out.length - 1]
            if (last && last.hour === hour) last.items.push(row); else out.push({ hour, items: [row] })
        }
        return out
    }, [rows])

    const cells = Array.from({ length: Math.ceil((month.getDay() + new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()) / 7) * 7 },
        (_, i) => new Date(month.getFullYear(), month.getMonth(), 1 - month.getDay() + i))

    function move(offset: number) {
        const next = new Date(month.getFullYear(), month.getMonth() + offset, 1)
        const current = new Date()
        setMonth(next)
        setSelected(next.getFullYear() === current.getFullYear() && next.getMonth() === current.getMonth() ? current : next)
    }
    function select(d: Date) { setSelected(d); if (d.getMonth() !== month.getMonth() || d.getFullYear() !== month.getFullYear()) setMonth(firstDay(d)) }
    function goToday() { const d = new Date(); setMonth(firstDay(d)); setSelected(d) }
    const retry = () => { void day.refetch().then(result=>{if(result.isSuccess)void monthQuery.refetch()}) }

    return <PageWrapper className="mx-auto max-w-6xl space-y-5 p-4 sm:p-8">
        <header className="flex flex-wrap items-end justify-between gap-3">
            <div>
                <h1 className="flex items-center gap-3 text-2xl font-bold sm:text-3xl"><LuCalendarDays />Anime Release Schedule</h1>
                <p className="mt-1 text-sm text-[--muted]">Pick a date to see episode release times in your local time zone.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <div className="flex rounded-full border p-1" role="group" aria-label="Schedule filter">
                    {([["All releases", false], ["My List", true]] as const).map(([label, value]) =>
                        <button key={label} type="button" aria-pressed={personal === value} onClick={() => setPersonal(value)}
                            className={"rounded-full px-4 py-1.5 text-sm transition " + (personal === value ? "bg-white font-semibold text-black" : "text-[--muted] hover:text-white")}>{label}</button>)}
                </div>
                <button type="button" onClick={goToday} className="rounded-full border px-4 py-2 text-sm hover:bg-[--subtle]">Today</button>
            </div>
        </header>

        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
            <section className="h-fit rounded-2xl border bg-[--paper] p-3 sm:p-5" aria-label="Calendar">
                <div className="mb-4 flex items-center justify-between gap-2">
                    <button type="button" aria-label="Previous month" onClick={() => move(-1)} className="grid size-9 place-items-center rounded-full border hover:bg-[--subtle]"><LuChevronLeft /></button>
                    <h2 className="text-lg font-semibold">{month.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</h2>
                    <button type="button" aria-label="Next month" onClick={() => move(1)} className="grid size-9 place-items-center rounded-full border hover:bg-[--subtle]"><LuChevronRight /></button>
                </div>
                <div className="grid grid-cols-7 gap-1 text-center text-xs text-[--muted]">
                    {WEEKDAYS.map(d => <span key={d} className="py-2 font-medium">{d}</span>)}
                    {cells.map(d => {
                        const key = dateKey(d), count = key===chosen&&day.isSuccess?rows.length:byDay.get(key)?.length || 0, inMonth = d.getMonth() === month.getMonth(), active = key === chosen
                        const heat = count ? 0.08 + 0.22 * (count / maxCount) : 0
                        return <button type="button" key={key} onClick={() => select(d)} aria-pressed={active} aria-current={key === today ? "date" : undefined}
                            aria-label={d.toLocaleDateString(undefined, { dateStyle: "full" }) + (count ? ", " + count + " releases" : "")}
                            style={!active && heat ? { backgroundColor: `rgba(129,140,248,${heat})` } : undefined}
                            className={"relative flex min-h-12 flex-col items-center justify-center rounded-lg border text-sm transition sm:min-h-16 " +
                                (active ? "border-white bg-white font-bold text-black" : key === today ? "border-brand-500 text-brand-400" : inMonth ? "border-transparent text-white hover:bg-[--subtle]" : "border-transparent opacity-40 hover:bg-[--subtle]")}>
                            <span>{d.getDate()}</span>
                            <span className="h-4 text-[10px] leading-4">{count > 0 ? count + " ep" : ""}</span>
                        </button>
                    })}
                </div>
                <div className="mt-4 min-h-5 text-xs text-[--muted]" aria-live="polite">
                    {monthQuery.isFetching ? <span role="status">Loading monthly counts…</span>
                        : monthQuery.isError ? <span role="alert">Monthly counts unavailable (AniList is busy). <button type="button" onClick={() => monthQuery.refetch()} className="underline">Retry</button></span>
                            : monthQuery.isSuccess ? <span>{monthQuery.data.length} releases this month{monthSaved?" · saved data":""}</span> : null}
                </div>
            </section>

            <section className="min-w-0 rounded-2xl border bg-[--paper] p-3 sm:p-5" aria-label="Releases for the selected date">
                <div className="mb-4 flex items-start justify-between gap-3">
                    <div>
                        <h2 className="text-lg font-semibold">{selected.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}</h2>
                        <p className="mt-1 text-sm text-[--muted]">{loadingDay ? "Loading release times…" : day.isError && !monthQuery.isSuccess ? "Release data unavailable" : rows.length + (rows.length === 1 ? " release" : " releases")}</p>
                    </div>
                    {(day.isFetching || false) && <LuRefreshCw className="mt-1 size-4 animate-spin text-[--muted]" aria-hidden="true" />}
                </div>
                {showingSaved&&<p role="status" className="mb-3 text-xs text-amber-300">Showing saved releases. Live updates are temporarily unavailable.</p>}
                {loadingDay ? <Skeleton />
                    : day.isError && !monthQuery.isSuccess ? <div role="alert" className="space-y-3 text-sm"><p>{(day.error as Error)?.message || "Unable to load the schedule."}</p><button type="button" onClick={retry} className="rounded-lg border px-4 py-2 hover:bg-[--subtle]">Try again</button></div>
                        : rows.length === 0 ? <p className="py-6 text-sm text-[--muted]">No confirmed releases for this date.</p>
                            : <div className="space-y-5">{groups.map(group => <div key={group.hour + group.items[0].id}>
                                <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-[--muted]">{group.hour}</h3>
                                <div className="divide-y divide-white/5">{group.items.map(a => { const st = status(a.airingAt, now); return <SeaLink key={a.id} href={"/entry?id=" + a.media.id} className="flex items-center gap-3 py-3 hover:bg-[--subtle]">
                                    <img src={a.media.coverImage?.large || a.media.coverImage?.medium} alt="" className="h-20 w-14 shrink-0 rounded-md object-cover" loading="lazy" />
                                    <div className="min-w-0 flex-1"><p className="line-clamp-2 font-semibold">{titleOf(a.media)}</p><p className="text-xs text-[--muted]">Episode {a.episode} · {timeLabel(a.airingAt)}</p></div>
                                    <span className={"shrink-0 rounded-full border px-2 py-0.5 text-[11px] " + st.tone}>{st.label}</span>
                                </SeaLink> })}</div>
                            </div>)}</div>}
            </section>
        </div>
        <p className="text-xs text-[--muted]">Release dates are provided by AniList and may change. All times are shown in your local time zone.</p>
    </PageWrapper>
}
