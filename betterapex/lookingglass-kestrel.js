/* Kestrel bridge for LookingGlass (2026-11-25). lookingglass.html is the user's "lookingglass 2.html", unchanged;
   build.js adds this script before </body> in the copy that goes online. It only does anything when Kestrel frames the
   page as ORIGIN/lookingglass?kestrel=1#<address>:
     - opens the address after Firefox starts (the engine's own "start" option), launching straight away
     - presses the engine's Launch button, so nobody has to click twice
     - signs Spotify in (the owner's sp_dc from /api/spotify-session) before a Spotify page opens
     - Kestrel's top bar drives it ({kestrel:1, go|back|fwd|reload}) and hears back {kestrelTab:1, fx:1, url, title, loading}
     - 2026-11-26: uses the owner's own relay (OWN_WISP) first, both for browsing (the engine's "WISP server" option: a relay
       that isn't in its list is tried first, and if it doesn't connect the engine races its usual relays) and for the
       engine download (the launcher's starred relay). build.js puts this script at the top of <head>, so those settings
       are saved before the launcher reads them; the rest waits for the page. */
(() => {
  "use strict";
  if (!/[?&]kestrel=1/.test(location.search) || parent === window) return;
  const OPTS = "firefox-html-opts-v2", OWN_WISP = "wss://curl-wisp.wasmer.app/";
  const lsGet = (k, fb) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? fb : v; } catch (e) { return fb; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  /* own relay: engine browsing ... */
  lsSet(OPTS, Object.assign(lsGet(OPTS, {}), { wisp: OWN_WISP }));
  /* ... and the launcher's engine download (added to its own relay list and starred) */
  const custom = lsGet("lg-custom", []); if (!custom.includes(OWN_WISP)) lsSet("lg-custom", [OWN_WISP, ...custom]);
  lsSet("lg-opts", Object.assign(lsGet("lg-opts", {}), { preferred: OWN_WISP }));
  const tell = m => { try { parent.postMessage(Object.assign({ kestrelTab: 1, fx: 1 }, m), "*"); } catch (e) {} };
  const startUrl = () => { try { const h = decodeURIComponent(location.hash.slice(1)); return /^(https?|about):/i.test(h) ? h : ""; } catch (e) { return ""; } };
  const setStart = u => { try { const o = JSON.parse(localStorage.getItem(OPTS) || "{}"); o.start = u || ""; localStorage.setItem(OPTS, JSON.stringify(o)); } catch (e) {} };
  let win = null, booted = false, pressed = false, launched = false, queue = [], last = "";
  const first = startUrl();
  if (/^https?:\/\/([^/]+\.)?spotify\.com([/:?#]|$)/i.test(first)) { setStart(""); queue.push({ url: first, tab: false }); } else setStart(first);
  tell({ loading: true, title: "LookingGlass" });
  if (typeof WebAssembly.Suspending !== "function" || typeof WebAssembly.promising !== "function") tell({ loading: false, error: "LookingGlass needs Chrome, Edge or Brave 137 or newer" });

  const chrome = js => win && typeof win.geckoEvalChrome === "function" ? Promise.resolve(win.geckoEvalChrome(js)).catch(e => String(e)) : Promise.resolve("");
  async function spotify() {
    let c = "";
    try { const r = await Promise.race([fetch("api/spotify-session", { cache: "no-store" }), new Promise((_, no) => setTimeout(no, 6000))]); if (r.ok) c = (await r.json()).cookie || ""; } catch (e) {}
    if (!/^[\w%.\-]{20,700}$/.test(c)) return;
    await chrome(`(() => { const v = ${JSON.stringify(c)}, exp = Date.now() + 365 * 864e5, N = Ci.nsICookie;
      const a = [".spotify.com", "/", "sp_dc", v, true, true, false, exp, {}, N.SAMESITE_NONE, N.SCHEME_HTTPS];
      try { Services.cookies.add(...a, false); } catch (e) { Services.cookies.add(...a); }
      return 'ok'; })()`);
  }
  function open(url, tab) {
    if (!booted) { queue.push({ url, tab }); return; }
    chrome(`(() => { const u = ${JSON.stringify(url)}, sys = Services.scriptSecurityManager.getSystemPrincipal();
      if (${!!tab}) gBrowser.selectedTab = gBrowser.addTab(u, { triggeringPrincipal: sys });
      else gBrowser.selectedBrowser.loadURI(Services.io.newURI(u), { triggeringPrincipal: sys });
      return 'ok'; })()`).then(r => { if (r !== "ok" && !tab && win.geckoLoad) win.geckoLoad(url); });
    document.body.dataset.mode = "engine";
    try { document.getElementById("pf-frame").focus(); } catch (e) {}
  }
  async function report() {
    const r = await chrome("JSON.stringify({ u: gBrowser.currentURI.spec, t: gBrowser.selectedTab.label, l: !!(gBrowser.selectedBrowser.webProgress && gBrowser.selectedBrowser.webProgress.isLoadingDocument) })");
    let s; try { s = JSON.parse(r); } catch (e) { return; }
    const key = s.u + "\n" + s.t + "\n" + s.l; if (key === last) return; last = key;
    tell({ url: /^about:(newtab|home|blank)$/.test(s.u) ? "" : s.u, title: s.t || "LookingGlass", loading: s.l });
  }
  addEventListener("message", e => {
    if (e.source !== parent || !e.data || !e.data.kestrel) return;
    const m = e.data;
    if (m.go) open(m.go, m.tab);
    else if (booted && m.back) chrome("gBrowser.goBack(); 'ok'");
    else if (booted && m.fwd) chrome("gBrowser.goForward(); 'ok'");
    else if (booted && m.reload) chrome("gBrowser.reload(); 'ok'");
    else if (booted && m.find) chrome("(async () => { const f = await gBrowser.getFindBar(); f.onFindCommand(); return 'ok'; })()");
  });
  /* the rest needs the launcher's page: launch at once (its own button), then press the engine's Launch button and wait for Firefox */
  const ready = () => {
  const go = document.getElementById("go");
  const t0 = Date.now();
  let lastP = "";
  const prog = (phase, f) => { const k = phase + "|" + f; if (k !== lastP) { lastP = k; tell({ phase, f }); } };   /* tells Kestrel how far the start is, for its progress screen */
  const tick = setInterval(() => {
    if (!booted) { const ph = document.getElementById("phase"), bar = document.getElementById("bar"); prog(document.getElementById("pf-frame") ? "Starting Firefox…" : ph && ph.textContent && !/^Ready when/.test(ph.textContent) ? ph.textContent : "Getting LookingGlass ready…", !document.getElementById("pf-frame") && bar && bar.style.width ? (parseFloat(bar.style.width) || 0) / 100 : null); }
    if (!booted && go && !go.disabled && !document.getElementById("pf-frame") && !launched) { launched = true; go.click(); }
    const f = document.getElementById("pf-frame");
    if (!f) { if (Date.now() - t0 > 30 * 60e3) clearInterval(tick); return; }
    let d; try { win = f.contentWindow; d = f.contentDocument; } catch (e) { return; }
    if (!d) return;
    if (d.body && d.body.dataset.blocked === "1") { clearInterval(tick); tell({ loading: false, error: "This browser can't run LookingGlass" }); return; }
    const b = d.getElementById("launch");
    if (b && !b.disabled && !pressed) { pressed = true; b.click(); }
    if (win.__firefoxHtml && win.__firefoxHtml.booted) {
      clearInterval(tick); booted = true; tell({ booted: true, phase: "" });
      spotify().finally(() => { for (const q of queue.splice(0)) open(q.url, q.tab); });
      report(); setInterval(report, 1500);
    }
  }, 300);
  /* a failed launch (shown on the launcher) lets Kestrel stop its spinner */
  const ph = document.getElementById("phase");
  if (ph) new MutationObserver(() => { if (document.getElementById("hero").dataset.state === "bad") { tell({ loading: false, error: ph.textContent }); } }).observe(ph, { childList: true, characterData: true, subtree: true });
  };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", ready); else ready();
})();
