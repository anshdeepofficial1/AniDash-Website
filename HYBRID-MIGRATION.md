# Hybrid cutover plan
The public frontend stays at https://anidashgo.vercel.app; the existing Pages project at https://anidashgo.pages.dev deploys the migration/cloudflare-free branch.
Only public read-only metadata requests use the Cloudflare origin directly, without credentials. Account and pairing requests use narrow Vercel external rewrites so existing browser cookies and Android endpoint paths remain same-origin. These small responses can still count towards Vercel bandwidth. Never use a wildcard rewrite for video.
Before merging:
1. Ensure Cloudflare production runtime has DEVICE_PAIR_ENCRYPTION_KEY, KV_REST_API_URL, KV_REST_API_TOKEN, ANILIST_WEB_CLIENT_ID, and ANIDASH_WEB_ORIGIN=https://anidashgo.pages.dev. Copy the existing secret values securely; never commit or log them.
2. Verify /api/health and /api/episode-metadata from the original frontend Origin; verify 401 for an unauthenticated /api/device-pair/account. Verify tracker authentication, pairing, device management and session expiry through the original origin after restoration. Keep the existing OAuth registration for the original origin. Test any optional backup-origin OAuth registration separately.
3. Restore the Vercel free team via Vercel's official usage/support process. Confirm production domain is live before cutover. No paid upgrade is authorized.
4. Video provider and relay routes are unchanged on the hybrid branch. They are not moved to Cloudflare and can still consume Vercel bandwidth. Do not promote this branch as a complete bandwidth fix until authorized direct playback is validated and high-bandwidth Vercel relaying is eliminated or separately budgeted.
5. Verify real browser playback and account sessions before release.
Do not delete the Vercel project, change the public hostname, or modify AniDash Media.
