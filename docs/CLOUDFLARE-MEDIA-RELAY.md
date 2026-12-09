# AniDash Go — Cloudflare media relay (removes video bytes from Vercel)

## What changed
Before: provider video → Vercel `/api/media` → browser (every playlist + segment counted as Vercel Fast Origin Transfer, ~5 GB/day).
After: provider video → **Cloudflare Worker `anidashgo-media`** → browser. Vercel only returns small JSON containing *signed* Worker URLs.

* `worker/media.js` – single-file Worker. HMAC-signed, expiring URLs only (not an open proxy); fixed HTTPS host allow-list; no IP literals/ports/userinfo; redirects re-validated; playlists capped at 2 MB, bodies at 300 MB; per-IP soft rate limit; CORS limited to `ANIDASH_WEB_ORIGIN`; Range/HEAD/MP4 supported; master, nested, audio, subtitle and key `URI=` entries are all rewritten to the Worker (anything that cannot be signed is dropped, never emitted raw or pointed at Vercel).
* `server/media-sign.js` – mints the tokens on Vercel. `api/justanime.js` (also feeds Animetsu), `api/hianime.js`, `api/anikoto.js` use it when configured.
* Embedded-player sources (MegaPlay/Megavid/AniXo iframes) never used `/api/media`; they load directly from the provider and are unchanged. Device pairing, sessions, Redis and the encryption key are untouched.
* Bandwidth hygiene: next-episode pre-warm is skipped for any relayed stream (Vercel `/api/media` or Worker `/m?t=`), so unwatched episodes are not downloaded (builds on PR #31).

## Manual steps (about 5 minutes)
1. Generate a long random value (e.g. `openssl rand -base64 48`). This is `MEDIA_SIGNING_KEY`.
2. Cloudflare → Workers & Pages → Create → Worker → name **anidashgo-media** → Deploy, then *Edit code* → paste the contents of `worker/media.js` → Deploy. (Or `npx wrangler deploy -c wrangler.media.toml`.)
3. That Worker → Settings → Variables and Secrets:
   * Secret `MEDIA_SIGNING_KEY` = the value from step 1
   * Text `ANIDASH_WEB_ORIGIN` = `https://anidashgo.vercel.app` (comma-separate a Preview URL if you test on previews)
4. Open `https://anidashgo-media.<your-subdomain>.workers.dev/health` → expect `{"ok":true,"media":true}`.
5. Vercel → AniDash project → Environment Variables (Preview first, then Production):
   * `MEDIA_ORIGIN` = `https://anidashgo-media.<your-subdomain>.workers.dev`
   * `MEDIA_SIGNING_KEY` = same value as step 1
   Redeploy.
6. Play an episode with DevTools → Network: HLS/segment requests must go to `…workers.dev/m?t=…` and **none** to `anidashgo.vercel.app/api/media`.
7. Only after several days of verified playback, optionally set `ANIDASH_DISABLE_MEDIA_RELAY=1` on Vercel (PR #31) so the old open relay returns 503 and can never be used again.

## Rollback (instant)
Delete `MEDIA_ORIGIN` (or `MEDIA_SIGNING_KEY`) on Vercel and redeploy → providers emit the legacy `/api/media` URLs again. Never set `ANIDASH_DISABLE_MEDIA_RELAY=1` while rolled back.

## Capacity and limits (verified against Cloudflare's docs; no live test was possible)
* Workers **Free: 100,000 requests/day**, 10 ms CPU/request, 50 subrequests, no stated bandwidth cap. Every HLS segment is one request: a 24-minute episode ≈ 250–400 requests → roughly **250–400 episodes/day** total across all viewers. Beyond that Cloudflare returns errors until the daily reset. Cloudflare dashboard → add a free Rate Limiting rule on `/m` for extra protection.
* **Policy risk:** Cloudflare's Terms restrict serving video *hosted outside Cloudflare* through its CDN. Workers are not named in that restriction and nothing is cached by this Worker, but the policy is ambiguous for proxying third-party video; the account could be warned or limited. The only fully clean architectures are provider-direct playback (blocked by CORS/Referer checks for most providers) or paid hosting.
* Providers may block Cloudflare IP ranges or require IP-bound tokens; this can only be learned by playing real episodes. Failing sources fall through the existing automatic server fallback.
* Streaming third-party content may violate providers' terms or copyright law; that responsibility sits with the site owner.
* Seek-bar hover thumbnails are not affected by this change; the hidden next-episode warm-up is now off for relayed streams.

## Verified here vs not
Verified: signing/verification compatibility, expiry/tamper rejection, SSRF/allow-list, playlist rewriting (never Vercel/raw hosts), Range/HEAD, CORS, rollback gating, Neko fallback — `tests/media-worker.test.js`; all 54 repo tests pass.
**Not verified (sandbox cannot reach Cloudflare/providers):** live playback, 60-second continuity, seeking, subtitles, quality switching, fullscreen, mobile, next-episode and the Network-tab confirmation in step 6.

## Segment hosts (trusted by chain)

The first URL of a stream must be on the Worker's `ALLOWED_HOSTS`. Segments and variant playlists listed *inside* such a playlist
may use any public HTTPS host (providers rotate CDN hosts), and are signed with `c:1`. IP addresses, ports, userinfo, local names,
`workers.dev`/`pages.dev`/`vercel.app` and plain HTTP are always refused. A playlist with no signable entries returns a 502
("The playlist had no playable entries") so the player fails over quickly instead of showing `levelEmptyError`.
After changing `worker/media.js`, redeploy the media Worker (`wrangler deploy -c wrangler.media.toml`).
