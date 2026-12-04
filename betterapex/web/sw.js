/* Lumen Web's helper (https://lumen-web.oleg-6e9.workers.dev/sw.js). Browsers only run a service worker (Scramjet) or a
   shared worker (bare-mux) from the page's own site, so this one file plays both parts and pulls the real code from jsDelivr.
   Made from Pebble's sw.js, kept to what a simple browser needs. */
const CDN = "https://cdn.jsdelivr.net/npm/@mercuryworkshop/";
if (typeof SharedWorkerGlobalScope !== "undefined" && self instanceof SharedWorkerGlobalScope) {
  importScripts(CDN + "bare-mux@2.1.9/dist/worker.js");
} else {
  importScripts("sj.all.js"); /* Scramjet 1.1.0 with Pebble's srcset fix (~/pebble/patch-scramjet.js) */
  /* Ramjet (the "Fast engine" switch on the start page, 2026-11-23): a faster fork of Scramjet 2. Its helper part only hands each
     request under /~/sj/<page>/<tab>/ to the page, which fetches it (rj/SOURCE.txt says which release and where its source is).
     Both engines live here; the page picks one. */
  importScripts("../rj/controller/controller.sw.js");
  const { ScramjetServiceWorker } = $scramjetLoadWorker();
  const scramjet = new ScramjetServiceWorker();
  /* ads and trackers get no answer */
  const ADS = new Set("doubleclick.net googlesyndication.com googleadservices.com adservice.google.com googletagservices.com google-analytics.com googletagmanager.com adnxs.com amazon-adsystem.com taboola.com outbrain.com criteo.com criteo.net scorecardresearch.com moatads.com pubmatic.com rubiconproject.com openx.net casalemedia.com adsrvr.org quantserve.com popads.net propellerads.com exoclick.com adsterra.com hotjar.com teads.tv smartadserver.com 33across.com media.net sharethrough.com indexww.com bidswitch.net adform.net revcontent.com mgid.com 2mdn.net fuseplatform.net intentiq.com confiant-integrations.net id5-sync.com a-mx.com adfox.ru inmobi.com inmobi-choice.io".split(" "));
  /* Yandex's own ad system (the pop-up and "watch for a reward" ads in Yandex Games): its loader, ad code and ad frames.
     These fail outright instead of answering empty, so the game is told "no ad" and carries on rather than waiting for one. */
  const YADS = /^https:\/\/((www\.)?yandex\.[a-z.]+\/(ads|an)\/|an\.yandex\.[a-z.]+\/|yabs\.yandex\.[a-z.]+\/|yastatic\.net\/(partner-code-bundles|safeframe-bundles|pcode|pcode-native-bundles)\/)/;
  /* Yandex game files are slow through the relay (tens of MB), so after the first download they're saved in this browser
     ("lumen-games" cache) and the next start of the game loads them from there. Every game build sits in its own long
     random folder (app-<id>.games.s3.yandex.net/<id>/<build>/…), so a saved copy never goes stale; a new build is a new
     folder. The game's start page (index.html) is always fetched fresh. The guest Browser's wipe empties all caches. */
  const GAMES = "lumen-games-v1";
  /* also games that Yandex lists but that load from GamePush's file server (s3.eponesh.com), whose Build files are named by
     their fingerprint (Arena: Online Shooter) */
  const GAMEFILE = /^https:\/\/(app-\d+\.(?:games\.s3|cdn\.games)\.yandex\.net\/\d+\/[\w-]{16,}\/(?!index\.html)|s3\.eponesh\.com\/games\/\d+\/Build\/[0-9a-f]{16,}\.)/;
  const realOf = url => { try { const p = new URL(url).pathname; return decodeURIComponent(p.slice(p.indexOf("/sj/") + 4)); } catch (e) { return url; } };
  /* Ramjet's addresses: /~/sj/<page id>/<tab id>/<the site's address, URL-encoded> */
  const rjReal = url => { try { const p = new URL(url).pathname, i = p.indexOf("/~/sj/"); return i < 0 ? url : decodeURIComponent(p.slice(i + 6).split("/").slice(2).join("/")); } catch (e) { return url; } };
  const isAd = (url, real) => { let h; try { h = new URL(real || realOf(url)).hostname; } catch (e) { return false; } for (;;) { if (ADS.has(h)) return true; const d = h.indexOf("."); if (d < 0) return false; h = h.slice(d + 1); } };
  /* Scramjet loads its WebAssembly into a site's background scripts with importScripts(), which needs a script, but jsDelivr
     sends it as application/wasm, so it's repackaged here */
  const WASM = CDN + "scramjet@1.1.0/dist/scramjet.wasm.wasm";
  let wasmJs = null;
  const wasmScript = () => wasmJs = wasmJs || fetch(WASM).then(r => r.arrayBuffer()).then(b => {
    const u = new Uint8Array(b); let s = "";
    for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768));
    return "if ('document' in self && document.currentScript) { document.currentScript.remove(); }\nself.WASM = '" + btoa(s) + "';";
  }).catch(e => { wasmJs = null; throw e; });
  /* Lumen's guest wipe (index.html ?wipe=1): forget the cookies this helper holds in memory too. Re-registering after
     unregister() brings this same helper back, so emptying the database alone left the guest's cookies working. */
  self.addEventListener("message", e => { if (e.data && e.data.lumenWipe && scramjet.cookieStore) { scramjet.cookieStore.cookies = {}; if (e.ports[0]) e.ports[0].postMessage("ok"); } });
  /* Spotify sign-in: Lumen Web hands over the session cookie, which goes into Scramjet's cookie store like a cookie Spotify itself had set */
  self.addEventListener("message", e => {
    const c = e.data && e.data.lumenCookie; if (!c || !scramjet.cookieStore) return;
    try { if (c.url === "https://open.spotify.com/" && Array.isArray(c.cookies) && c.cookies.length === 1 && /^sp_dc=[\w%.\-]{20,700}; Domain=\.spotify\.com;/.test(c.cookies[0])) scramjet.cookieStore.setCookies(c.cookies, new URL(c.url)); } catch (err) {}
    if (e.ports[0]) e.ports[0].postMessage("ok");
  });
  self.addEventListener("install", () => self.skipWaiting());
  self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
  /* Ad links (2026-11-24, "if I accidentally click an ad it stays inside; if it redirects to Google make me agree"): a tab, or a
     pop-up a page opened (which Lumen Web/Lumen show as a Lumen tab or window), that heads to an ad's click address or a Google
     redirect first gets a Lumen page saying where it leads; nothing of it loads until Continue. Any other ad-server page
     (the ad slots inside a site) just stays empty, like the rest of the ad blocker. */
  const CLICKY = /^https?:\/\/([^/?#]+\.)?(google\.[a-z.]+\/(url|aclk|pagead\/aclk|imgres)\b|googleadservices\.com\/|(ad\.|adclick\.g\.|googleads\.g\.)?doubleclick\.net\/(.*\/)?(aclk|clk|click|trackclk)|(taboola|outbrain|criteo|adnxs|mgid|revcontent|propellerads|popads|exoclick|adsterra)\.(com|net)\/)/i;
  const okOnce = new Map(); /* addresses Continue was pressed for (for one minute) */
  const allowedOnce = u => { const t = okOnce.get(u); okOnce.delete(u); return !!t && t > Date.now(); };
  self.addEventListener("message", e => { if (e.data && typeof e.data.lumenAllow === "string") { okOnce.set(e.data.lumenAllow, Date.now() + 60000); if (e.ports[0]) e.ports[0].postMessage("ok"); } });
  const esc = s => String(s).replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";");
  function adStop(real) {
    let dest = ""; try { const p = new URL(real).searchParams; dest = p.get("adurl") || p.get("url") || p.get("q") || p.get("u") || p.get("dest") || ""; if (!/^https?:\/\//i.test(dest)) dest = ""; } catch (er) {}
    let host = ""; try { host = new URL(dest || real).hostname.replace(/^www\./, ""); } catch (er) {}
    const page = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Leaving through an ad link</title>
<style>:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:14px/1.45 Inter,"Segoe UI",system-ui,sans-serif;background:#f2f2f5;color:#1d1d1f}
@media (prefers-color-scheme:dark){body{background:#1c1c1e;color:#f2f2f7}.c{background:#2c2c2e!important}.u{color:#98989f!important}}
.c{max-width:430px;margin:20px;padding:26px 26px 20px;border-radius:16px;background:#fff;box-shadow:0 10px 40px rgba(0,0,0,.15)}h1{font-size:19px;margin:0 0 8px}
.u{color:#6e6e73;font-size:12px;word-break:break-all;margin:10px 0 18px}.b{display:flex;gap:8px;justify-content:flex-end}
button{font:inherit;border:0;border-radius:8px;padding:8px 16px;cursor:default;background:rgba(127,127,127,.18);color:inherit}button.p{background:#0a84ff;color:#fff}</style>
<div class="c"><h1>This link goes somewhere else</h1><div>You clicked an ad or a redirect link. It leads to <b>${esc(host || "another site")}</b>.</div>
<div class="u">${esc((dest || real).slice(0, 300))}</div><div class="b"><button id="no">Go back</button><button class="p" id="go">Continue</button></div></div>
<script>
const REAL = ${JSON.stringify(real).replace(/</g, "\\u003c")};
document.getElementById("no").onclick = () => { if (history.length > 1) history.back(); else document.querySelector(".c").innerHTML = "<h1>Stopped</h1><div>You can close this tab.</div>"; };
document.getElementById("go").onclick = () => { const ch = new MessageChannel(); ch.port1.onmessage = () => location.reload(); navigator.serviceWorker.controller.postMessage({ lumenAllow: REAL }, [ch.port2]); };
</script>`;
    return new Response(page, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
  }
  /* what a request to an ad address gets: null = load it normally */
  const adAnswer = (e, real, isAdHost) => {
    if (e.request.mode === "navigate") { if (CLICKY.test(real)) return allowedOnce(real) ? null : adStop(real); return isAdHost ? new Response(null, { status: 204 }) : null; }
    return isAdHost ? new Response(null, { status: 204 }) : null;
  };
  /* a Ramjet request: same ad blocking and saved game files as Scramjet's below (saved under the site's own address,
     because Ramjet's page and tab ids change every time Lumen Web opens) */
  async function rjFetch(e) {
    const real = rjReal(e.request.url);
    const ad = adAnswer(e, real, isAd(e.request.url, real)); if (ad) return ad;
    if (YADS.test(real)) return e.request.mode === "navigate" ? new Response(null, { status: 204 }) : Response.error();
    const keep = e.request.method === "GET" && !e.request.headers.has("range") && GAMEFILE.test(real);
    if (keep) { try { const hit = await (await caches.open(GAMES)).match(real); if (hit) return hit; } catch (er) {} }
    const r = await $ramjetController.route(e);
    if (keep && r && r.status === 200) { const copy = r.clone(); caches.open(GAMES).then(c => c.put(real, copy)).catch(() => {}); }
    return r;
  }
  self.addEventListener("fetch", e => $ramjetController.shouldRoute(e) ? e.respondWith(rjFetch(e)) : e.respondWith((async () => {
    if (e.request.url === WASM && e.request.destination === "script") return new Response(await wasmScript(), { headers: { "content-type": "text/javascript" } });
    /* Scramjet's settings only exist once its page part has started; with the Fast engine on in a browser that never ran
       Scramjet there are none, and loadConfig() failing here broke every plain file (Ramjet's wasm, sj.all.js for the fallback) */
    try { await scramjet.loadConfig(); } catch (er) { return fetch(e.request); }
    if (!scramjet.config) return fetch(e.request);
    if (!scramjet.route(e)) {
      /* Wavedash's pages load their own scripts with import("/_wvd/…"), which Scramjet leaves pointing at this site; send those
         on to wavedash.com through Scramjet (so its games can start) instead of answering 404 */
      const u = new URL(e.request.url);
      if (u.origin === location.origin && u.pathname.startsWith("/_wvd/") && (e.request.method === "GET" || e.request.method === "HEAD")) {
        const to = scramjet.config && scramjet.config.prefix ? scramjet.config.prefix : "/sj/";
        return Response.redirect(new URL(to + encodeURIComponent("https://wavedash.com" + u.pathname + u.search), location.origin).href, 307);
      }
      return fetch(e.request);
    }
    { const real = realOf(e.request.url), ad = adAnswer(e, real, isAd(e.request.url, real)); if (ad) return ad; }
    if (YADS.test(realOf(e.request.url))) return e.request.mode === "navigate" ? new Response(null, { status: 204 }) : Response.error();
    /* a Yandex game's files: from this browser's saved copy when there is one */
    const keep = e.request.method === "GET" && !e.request.headers.has("range") && GAMEFILE.test(realOf(e.request.url));
    if (keep) { try { const hit = await (await caches.open(GAMES)).match(e.request.url); if (hit) return hit; } catch (er) {} }
    let r = await scramjet.fetch(e);
    /* a dropped connection gives a 500; read-only requests get up to four more tries, waiting longer each time (the relay
       sometimes drops every open download at once for a few seconds, and game loaders don't try again themselves) */
    for (let k = 0; k < 4 && r && r.status === 500 && (!r.body || e.request.mode === "navigate") && (e.request.method === "GET" || e.request.method === "HEAD"); k++) {
      await new Promise(ok => setTimeout(ok, 400 * 2 ** k));
      r = await scramjet.fetch(e);
    }
    /* libcurl already unpacked the body, so the site's Content-Encoding/Length labels would cut big files short */
    if (r && r.headers && r.headers.get("content-encoding") && r.body) {
      const h = new Headers(r.headers); h.delete("content-encoding"); h.delete("content-length");
      r = new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
    }
    if (keep && r && r.status === 200) { const copy = r.clone(); caches.open(GAMES).then(c => c.put(e.request.url, copy)).catch(() => {}); }
    return r;
  })()));
}
