# Hybrid cutover — phase 1
Public website: https://anidashgo.vercel.app
Backend: https://anidashgo-api.mirrornetflix506-f44.workers.dev
Cloudflare Worker branch: migration/cloudflare-backend-only.
Public episode metadata is requested directly from the Worker, without credentials. The production Vercel account, pairing, tracker and media routes remain unchanged. The original encryption key is not available for migration, so pairing must stay on Vercel.
Before merging, verify real episode metadata responses and CORS from the original website, build checks, original-domain session behavior, and the ability to roll back.
The Worker does not relay video. High-bandwidth Vercel media delivery is not solved by this phase. Validate authorized direct delivery or an appropriate licensed video hosting service before claiming the bandwidth issue is resolved.
No secret values belong in source control. Retire the old Pages deployment only after checking that no production dependency uses it.
Do not modify AniDash Media or change the public hostname.
