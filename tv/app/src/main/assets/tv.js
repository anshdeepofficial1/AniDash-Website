(function () {
  "use strict";
  if (window.__anidashTv || location.origin !== "https://anidashgo.vercel.app") return;
  window.__anidashTv = true;
  document.documentElement.classList.add("anidash-tv");
  var style = document.createElement("style");
  style.textContent = [
    "html.anidash-tv {scroll-behavior:auto!important;}",
    "html.anidash-tv body .mobile-dock,html.anidash-tv body .mobile-brand,html.anidash-tv body .install-button,html.anidash-tv body .desktop-footer {display:none!important;}",
    "html.anidash-tv body .app-shell {display:grid!important;grid-template-columns:180px minmax(0,1fr)!important;min-height:100vh!important;padding-bottom:0!important;}",
    "html.anidash-tv body #sidebar {display:flex!important;position:sticky!important;top:0!important;height:100vh!important;flex-direction:column!important;width:180px!important;padding:20px 12px!important;transform:none!important;visibility:visible!important;overflow-y:auto!important;}",
    "html.anidash-tv body #sidebar .brand {display:flex!important;justify-content:flex-start!important;margin:0 0 28px!important;gap:9px!important;}",
    "html.anidash-tv body #sidebar .brand-word,html.anidash-tv body #sidebar .side-label,html.anidash-tv body #sidebar .side-nav a > span:not(.nav-icon) {display:inline!important;}",
    "html.anidash-tv body #sidebar .side-nav a,html.anidash-tv body #sidebar .settings-link {display:flex!important;width:auto!important;height:auto!important;min-height:48px!important;justify-content:flex-start!important;gap:10px!important;margin:2px 0!important;padding:10px!important;font-size:14px!important;}",
    "html.anidash-tv body .main-panel {min-width:0!important;padding:0 24px!important;width:auto!important;}",
    "html.anidash-tv body .topbar {display:flex!important;min-height:64px!important;}",
    "html.anidash-tv body .view-content {padding-bottom:28px!important;}",
    "html.anidash-tv body .ambient {display:none!important;}",
    "html.anidash-tv body :focus {outline:3px solid var(--premium-focus,var(--accent,#91dfae))!important;outline-offset:3px!important;}",
    "html.anidash-tv body .anime-card:focus {position:relative;z-index:5;}",
    "html.anidash-tv body .player-layout {display:grid!important;grid-template-columns:minmax(0,1fr) minmax(220px,30%)!important;gap:12px!important;}",
    "html.anidash-tv body .video-frame video,html.anidash-tv body .video-frame iframe {width:100%;height:100%;object-fit:contain;}",
    "@media(max-width:760px){html.anidash-tv body .app-shell{grid-template-columns:130px minmax(0,1fr)!important;}html.anidash-tv body #sidebar{width:130px!important;}html.anidash-tv body #sidebar .brand-word{font-size:16px!important;}html.anidash-tv body .main-panel{padding:0 14px!important;}html.anidash-tv body .player-layout{grid-template-columns:minmax(0,1fr)!important;}}"
  ].join("\n");
  document.head.appendChild(style);
  var selector = "a[href],button,input,select,textarea,[role=button],[tabindex],[data-route],video[controls],iframe";
  function visible(el) {
    if (el.disabled || el.closest("[hidden],[inert],[aria-hidden=true]")) return false;
    var r = el.getBoundingClientRect(), s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
  }
  function candidates() {
    var modal = document.querySelector("#modal-root");
    var base = modal && modal.children.length && Array.from(modal.querySelectorAll(selector)).some(visible) ? modal : document;
    return Array.from(base.querySelectorAll(selector)).filter(function(el) {
      return visible(el) && (!el.hasAttribute("tabindex") || el.tabIndex >= 0);
    });
  }
  function focus(el) {
    if (!el) return;
    try { el.focus({preventScroll:true}); } catch (_) {el.focus();}
    try { el.scrollIntoView({block:"nearest",inline:"nearest",behavior:"instant"}); } catch (_) {el.scrollIntoView(false);}
  }
  function refresh() {
    Array.from(document.querySelectorAll("[data-route],[role=button],video[controls],iframe")).forEach(function(el) {
      if (!el.matches("a,button,input,select,textarea,[tabindex]")) el.tabIndex=0;
    });
    if (!document.activeElement || document.activeElement === document.body || !visible(document.activeElement)) {
      var list = candidates();
      focus(list.find(function(el){return el.matches("#sidebar .active");}) || list[0]);
    }
  }
  var pending = false;
  new MutationObserver(function() {
    if (!pending) {pending=true; requestAnimationFrame(function(){pending=false;refresh();});}
  }).observe(document.body,{childList:true,subtree:true});
  document.addEventListener("keydown",function(e) {
    var k=e.key, active=document.activeElement;
    if (!active) return;
    if (active.matches("input:not([type=button]):not([type=submit]),textarea,select,[contenteditable=true],iframe,video")) return;
    if (k==="Enter" && active.matches("[data-route],[role=button]") && !active.matches("a,button,input")) {
      e.preventDefault(); active.click(); return;
    }
    var dirs={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
    if (!dirs[k]) return;
    var list=candidates();
    if (!list.includes(active)) {e.preventDefault();focus(list[0]);return;}
    var r=active.getBoundingClientRect(), cx=r.left+r.width/2, cy=r.top+r.height/2;
    var dir=dirs[k], best=null, score=Infinity;
    list.forEach(function(el) {
      if (el===active || el.contains(active) || active.contains(el)) return;
      var b=el.getBoundingClientRect(), dx=b.left+b.width/2-cx, dy=b.top+b.height/2-cy;
      var forward=dx*dir[0]+dy*dir[1], cross=Math.abs(dx*dir[1]+dy*dir[0]);
      if (forward<=4) return;
      var cost=forward+cross*3;
      if(cost<score){score=cost;best=el;}
    });
    if(best){e.preventDefault();e.stopPropagation();focus(best);}
  },true);
  refresh();
})();
