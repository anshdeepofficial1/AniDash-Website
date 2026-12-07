// Official MyAnimeList OAuth 2.0 + PKCE. No provider passwords are collected.
(() => {
  "use strict";
  const STORAGE = "anidash.watch.mal.tokens.v1";
  const PENDING = "anidash.watch.mal.oauth.v1";
  const origin = () => location.origin || (location.protocol + "//" + location.host);
  let session = null, paired = false;
  let viewer = null;
  let config = null;
  let entries = [];
  let notify = () => {};
  function clone(x) { return x == null ? null : JSON.parse(JSON.stringify(x)); }
  function setHandler(handler) { notify = typeof handler === "function" ? handler : () => {}; }
  function emit() { try { notify(clone(viewer)); } catch (_) {} }
  function clear() {
    session = null; viewer = null; entries = [];
    try { localStorage.removeItem(STORAGE); } catch (_) {}
    emit();
  }
  function readSession() {
    if (session) return session;
    try { session = JSON.parse(localStorage.getItem(STORAGE) || "null"); } catch (_) {}
    return session;
  }
  function saveSession(next) {
    session = { ...next, expires_at: Date.now() + Math.max(60, Number(next.expires_in || 3600) - 90) * 1000 };
    localStorage.setItem(STORAGE, JSON.stringify(session));
  }
  async function configuration() {
    if (config) return config;
    try {
      const response = await fetch("/api/mal-config", { cache: "no-store" });
      const data = await response.json();
      config = response.ok && data.enabled && data.clientId
        ? { enabled: true, clientId: data.clientId }
        : { enabled: false, clientId: "" };
    } catch (_) { config = { enabled: false, clientId: "" }; }
    return config;
  }
  function randomString(bytes = 32) {
    const buffer = new Uint8Array(bytes);
    crypto.getRandomValues(buffer);
    return Array.from(buffer, byte => byte.toString(16).padStart(2, "0")).join("");
  }
  async function beginLogin() {
    if(paired) throw Error("Sign out of the paired device before using direct MAL login.");
    const config = await configuration();
    if (!config.enabled) throw new Error("MyAnimeList web login needs its own OAuth client ID in Vercel.");
    const state = randomString(20);
    const verifier = randomString(48);
    sessionStorage.setItem(PENDING, JSON.stringify({ state, verifier, createdAt: Date.now() }));
    const redirect = origin() + "/";
    const params = new URLSearchParams({
      response_type: "code", client_id: config.clientId, redirect_uri: redirect,
      code_challenge: verifier, code_challenge_method: "plain", state
    });
    location.assign("https://myanimelist.net/v1/oauth2/authorize?" + params.toString());
  }
  async function exchange(input) {
    const response = await fetch("/api/mal-token", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input)
    });
    const data = await response.json();
    if (!response.ok || !data.access_token) throw new Error(data.error || "MyAnimeList login failed");
    saveSession(data);
  }
  async function captureRedirect() {
    const params = new URLSearchParams(location.search || "");
    if (location.pathname === "/connect" || (!params.has("code") && !params.has("error"))) return false;
    let pending = null;
    try {
      pending = JSON.parse(sessionStorage.getItem(PENDING) || "null");
      sessionStorage.removeItem(PENDING);
    } catch (_) {}
    const valid = params.get("code") && pending && pending.state === params.get("state") &&
      Date.now() - pending.createdAt < 10 * 60 * 1000;
    try { history.replaceState(null, "", "/account"); }
    catch (_) { location.assign("/account"); }
    if (!valid) return "invalid";
    await exchange({
      grant_type: "authorization_code", code: params.get("code"),
      code_verifier: pending.verifier, redirect_uri: origin() + "/"
    });
    return "success";
  }
  async function token() {
    const current = readSession();
    if (!current?.access_token) throw new Error("Sign in with MyAnimeList first");
    if (current.expires_at > Date.now()) return current.access_token;
    if (!current.refresh_token) { clear(); throw new Error("MyAnimeList session expired"); }
    const response = await fetch("/api/mal-token", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ grant_type: "refresh_token", refresh_token: current.refresh_token })
    });
    const data = await response.json();
    if (!response.ok || !data.access_token) {
      clear(); throw new Error("MyAnimeList session expired. Please sign in again.");
    }
    saveSession({ ...data, refresh_token: data.refresh_token || current.refresh_token });
    return session.access_token;
  }
  async function data(action, args = {}, method = "GET", payload) {
    const params = new URLSearchParams({ action, ...args });
    const response = await fetch("/api/mal-data?" + params, {
      method, headers: { ...(paired ? {} : { Authorization: "Bearer " + await token() }),
        ...(payload ? { "Content-Type": "application/json" } : {}) },
      ...(payload ? { body: JSON.stringify(payload) } : {})
    });
    const output = await response.json();
    if (paired && response.status === 401 && response.headers?.get?.("X-AniDash-Paired-Session") === "ended") { paired=false;clear();if(typeof location.replace==="function")location.replace("/settings?tab=profile"); }
    if (!response.ok) throw new Error(output.error || "MyAnimeList API unavailable");
    return output;
  }
  async function init() {
    try {
      try { const r=await fetch("/api/device-pair/account",{cache:"no-store"}); if(r.ok){const a=await r.json();if(a.success){paired=!!a.accounts?.myanimelist?.id;session=null;try{localStorage.removeItem(STORAGE)}catch(_){}viewer=a.accounts?.myanimelist||null;emit();return clone(viewer)}} }catch(_){}
      if (!readSession()) { emit(); return null; }
      viewer = await data("profile");
    } catch (_) { viewer = null; }
    emit();
    return clone(viewer);
  }
  async function list() {
    if (!viewer) return [];
    const all = [];
    for (let offset = 0; offset < 10000; offset += 100) {
      const page = await data("list", { limit: 100, offset });
      const nodes = Array.isArray(page.data) ? page.data : [];
      all.push(...nodes);
      if (!page.paging?.next || nodes.length < 100) break;
    }
    entries = all;
    return clone(all);
  }
  async function updateProgress(malId, progress, status = "watching") {
    if (!viewer) return null;
    return data("progress", { id: malId }, "PUT", { progress, status });
  }
  const NOTE = /shx:ep=(\d+)&sec=(\d+)(?:&dur=(\d+))?/;
  function parseNotes(text) {
    const m = NOTE.exec(String(text || ""));
    if (!m) return null;
    const episode = Number(m[1]), seconds = Number(m[2]), duration = Number(m[3] || 1440);
    return Number.isSafeInteger(episode) && episode > 0 && Number.isFinite(seconds) && seconds >= 0 ? { episode, seconds, duration } : null;
  }
  function formatNotes(existing, episode, seconds, duration) {
    const tag = "shx:ep=" + episode + "&sec=" + Math.max(0, Math.floor(seconds)) + (duration > 0 ? "&dur=" + Math.floor(duration) : "");
    const current = String(existing || "");
    return NOTE.test(current) ? current.replace(NOTE, tag) : current.trim() ? tag + "\n" + current : tag;
  }
  async function entry(malId) {
    if (!viewer) return null;
    const out = await data("entry", { id: malId });
    return out?.my_list_status || null;
  }
  // Saves the episode counter and the exact second together (same channel the Android app reads).
  async function syncPosition(malId, episode, seconds, duration, ended = false, status) {
    if (!viewer) return null;
    const current = await entry(malId);
    const comments = formatNotes(current?.comments, ended ? episode + 1 : episode, ended ? 0 : seconds, duration);
    const watched = Math.max(Number(current?.num_episodes_watched) || 0, ended ? episode : episode - 1);
    return data("progress", { id: malId }, "PUT", { progress: watched, status: status || current?.status || "watching", comments: comments.slice(0, 900) });
  }
  async function resumeFor(malId) {
    const current = await entry(malId);
    const notes = parseNotes(current?.comments);
    if (!notes) return null;
    return { ...notes, completedEpisodes: Number(current?.num_episodes_watched) || 0, updatedAt: Date.parse(current?.updated_at || "") || 0 };
  }
  const getEntry = id => clone(entries.find(e=>Number(e.node?.id)===Number(id))||null);
  async function setStatus(id,status){return data("status",{id},"PUT",{status})}
  async function deleteEntry(id){return data("delete",{id},"DELETE")}
  const currentUser = () => clone(viewer);
  const authenticated = () => Boolean(viewer && (paired || readSession()?.access_token));
  const configured = () => Boolean(config?.enabled);
  const logout = async () => {if(paired){const r=await fetch("/api/device-pair/logout",{method:"POST"});if(!r.ok)throw Error("Sign-out failed");paired=false;window.AniDashAccount?.stopPairedHeartbeat?.()}clear()};
  window.AniDashMal = {
    configuration, captureRedirect, beginLogin, init, currentUser, authenticated, configured,
    setHandler, list, updateProgress, syncPosition, resumeFor, getEntry, setStatus, deleteEntry, isPaired:()=>paired, logout
  };
})();