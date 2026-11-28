// Mints signed Cloudflare media-relay URLs (see worker/media.js).
// When MEDIA_ORIGIN and MEDIA_SIGNING_KEY are not both set this returns null
// and callers keep using the legacy /api/media route (instant rollback).
import { createHmac } from "node:crypto";

const DEFAULT_TTL_SECONDS = 6 * 3600;

function b64url(buffer) {
  return Buffer.from(buffer).toString("base64url");
}

export function mediaRelayConfig(env = process.env) {
  const origin = String(env.MEDIA_ORIGIN || "").trim().replace(/\/$/, "");
  const key = String(env.MEDIA_SIGNING_KEY || "");
  if (!origin || !key || !/^https:\/\//.test(origin)) return null;
  return { origin, key };
}

export function signedMediaUrl(target, isHls, headers = {}, { env = process.env, now = Date.now(), ttl = DEFAULT_TTL_SECONDS } = {}) {
  const config = mediaRelayConfig(env);
  if (!config) return null;
  const payload = { u: String(target), l: isHls ? 1 : 0, e: Math.floor(now / 1000) + ttl };
  if (headers && Object.keys(headers).length) payload.h = headers;
  const body = b64url(JSON.stringify(payload));
  const sig = b64url(createHmac("sha256", config.key).update(body).digest());
  return config.origin + "/m?t=" + body + "." + sig;
}
