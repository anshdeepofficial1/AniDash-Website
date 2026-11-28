# AniDash Go — Cloudflare Pages migration
Use Git integration on Workers & Pages → Create → Pages → Connect to Git.
Repository: anshdeepofficial1/AniDash-Website. Production branch: migration/cloudflare-free.
Project name: anidashgo (or available alternative). Framework preset: None. Root directory: repository root.
Build command: cd seanime-web && npm ci && npx rsbuild build && cd .. && node scripts/package-cloudflare.mjs
Output directory: seanime-web/out. Set NODE_VERSION=22 as a build variable if necessary.
Keep the account on Free; no paid product is required for this stage.

API routes: catalogue, episode metadata, news, AniList configuration, MAL configuration/token/data, device pairing.
In Pages Settings → Variables and Secrets add existing production values securely, not to Git:
ANILIST_WEB_CLIENT_ID, MAL_WEB_CLIENT_ID, MAL_WEB_CLIENT_SECRET (if configured),
UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN, DEVICE_PAIR_ENCRYPTION_KEY.
Alternatively use existing KV_REST_API_URL and KV_REST_API_TOKEN if those were used.
Do not rotate the encryption key without a session migration plan.

Set ANIDASH_WEB_ORIGIN to the actual HTTPS Pages production origin (no trailing slash), in both the build environment and Functions runtime. For example, https://anidashgo.pages.dev if that name is available.
Update tracker OAuth callback registrations to the actual new Pages URL. Browser cookies/localStorage cannot automatically move between origins. Existing Android releases may have the old Vercel pairing hostname hardcoded; validate and update Android separately before claiming pairing parity.

This migration intentionally does not relay third-party video or HLS playlists/segments through Cloudflare. Existing provider code stays intact on GitHub. Authorized playback delivery must be configured and tested separately under the applicable service and content terms.

Smoke checks after deploy: /, /settings, /manga, /version.json, /api/health, /api/catalog?view=home, /api/episode-metadata?anilist=21&id=21&page=1. /api/device-pair/account should return 401 for unauthenticated requests when properly configured.
Do not remove the Vercel deployment or modify AniDash Media.
