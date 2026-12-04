/* Pebble's helper. Browsers only run a service worker (Scramjet) or a shared worker (bare-mux) from the page's own site, so this one file plays both parts and pulls the real code from jsDelivr. */
const CDN = "https://cdn.jsdelivr.net/npm/@mercuryworkshop/";
if (typeof SharedWorkerGlobalScope !== "undefined" && self instanceof SharedWorkerGlobalScope) {
  importScripts(CDN + "bare-mux@2.1.9/dist/worker.js");
} else if (typeof DedicatedWorkerGlobalScope !== "undefined" && self instanceof DedicatedWorkerGlobalScope) {
  // Pebble's stand-in for SharedWorker (where there is none, like the Android app): each connection arrives as a message with a port
  importScripts(CDN + "bare-mux@2.1.9/dist/worker.js");
  self.addEventListener("message", e => { if (e.data && e.data.pebbleConnect && e.ports[0]) self.onconnect({ ports: [e.ports[0]] }); });
} else {
  importScripts("sj.all.js"); /* Scramjet 1.1.0 with Pebble's srcset fix (patch-scramjet.js) */
  const { ScramjetServiceWorker } = $scramjetLoadWorker();
  const scramjet = new ScramjetServiceWorker();
  // the ad blocker: requests to these servers (and their subdomains) get no answer; the page's switch arrives by message or from Cache Storage
  const ADS = new Set("doubleclick.net googlesyndication.com googleadservices.com adservice.google.com googletagservices.com google-analytics.com googletagmanager.com pagead2.googlesyndication.com adnxs.com amazon-adsystem.com taboola.com outbrain.com criteo.com criteo.net scorecardresearch.com moatads.com pubmatic.com rubiconproject.com openx.net casalemedia.com adsrvr.org advertising.com quantserve.com quantcount.com popads.net propellerads.com exoclick.com adsterra.com hotjar.com yieldmo.com teads.tv smartadserver.com 33across.com media.net sharethrough.com indexww.com bidswitch.net adform.net zemanta.com revcontent.com mgid.com adcolony.com applovin.com unityads.unity3d.com ads.yahoo.com adtechus.com serving-sys.com 2mdn.net imasdk.googleapis.com".split(" "));
  let adblock = null;
  self.addEventListener("message", e => { if (e.data && typeof e.data.adblock === "boolean") adblock = e.data.adblock; });
  const adsOn = async () => { if (adblock === null) { try { const r = await (await caches.open("pebble")).match("adblock"); adblock = r ? (await r.text()) !== "0" : true; } catch (e) { adblock = true; } } return adblock; };
  // the ad counter on the new tab page: totals live in Cache Storage ("adcount"), open Pebble windows hear about new ones
  let adCount = null, adSaveT = null, adPostT = 0;
  const tellTop = async m => { for (const w of await self.clients.matchAll({ type: "window", includeUncontrolled: true })) if (w.frameType === "top-level") w.postMessage(m); };
  const countAd = async () => {
    if (!adCount) { try { const r = await (await caches.open("pebble")).match("adcount"); adCount = r ? await r.json() : null; } catch (e) {} adCount = adCount || { total: 0 }; }
    adCount.total++;
    clearTimeout(adSaveT); adSaveT = setTimeout(() => { caches.open("pebble").then(c => c.put("adcount", new Response(JSON.stringify(adCount)))).catch(() => {}); tellTop({ pbAds: adCount.total }); }, 2000);
    if (Date.now() - adPostT > 1500) { adPostT = Date.now(); tellTop({ pbAds: adCount.total }); }
  };
  // files a site sends to download: tell Pebble so it can list them on its downloads page
  const realOf = url => { try { const p = new URL(url).pathname; return decodeURIComponent(p.slice(p.indexOf("/sj/") + 4)); } catch (e) { return url; } };
  const tellDownload = (url, r) => {
    const cd = r.headers.get("content-disposition") || "", ct = (r.headers.get("content-type") || "").toLowerCase();
    if (!/attachment/i.test(cd) && !/^application\/(octet-stream|zip|x-zip|x-zip-compressed|x-msdownload|x-rar|vnd\.rar|x-7z-compressed|vnd\.android\.package-archive|x-iso9660-image)/.test(ct)) return;
    const u = realOf(url); let name = "";
    const m = /filename\*=(?:UTF-8'')?([^;]+)/i.exec(cd) || /filename="?([^";]+)"?/i.exec(cd);
    if (m) { try { name = decodeURIComponent(m[1].trim()); } catch (e) { name = m[1].trim(); } }
    if (!name) { try { name = decodeURIComponent(new URL(u).pathname.split("/").pop()); } catch (e) {} }
    tellTop({ pbDownload: { name: name || "download", u, type: ct.split(";")[0], size: +r.headers.get("content-length") || 0 } });
  };
  const isAd = url => { let h; try { const p = new URL(url).pathname, i = p.indexOf("/sj/"); h = new URL(decodeURIComponent(p.slice(i + 4))).hostname; } catch (e) { return false; } for (;;) { if (ADS.has(h)) return true; const d = h.indexOf("."); if (d < 0) return false; h = h.slice(d + 1); } };
  // Where Pebble stands in for SharedWorker (the page saves "shim" in Cache Storage), sites opened in Scramjet's frames get the
  // page's stand-in too, before Scramjet's own scripts in the frame keep a copy of SharedWorker.
  let shim = false;
  const shimOn = async () => { if (!shim) { try { shim = !!(await (await caches.open("pebble")).match("shim")); } catch (e) {} } return shim; };
  const SHIM_TAG = '<script>if(typeof SharedWorker==="undefined")try{self.SharedWorker=parent.SharedWorker}catch(e){}</script>';
  const withShim = async r => {
    if (!/text\/html/i.test(r.headers.get("content-type") || "")) return r;
    const html = await r.text(), m = html.match(/^\s*<!doctype[^>]*>/i), at = m ? m[0].length : 0;
    const h = new Headers(r.headers); h.delete("content-length");
    return new Response(html.slice(0, at) + SHIM_TAG + html.slice(at), { status: r.status, statusText: r.statusText, headers: h });
  };
  // Scramjet loads its WebAssembly into a site's background scripts with importScripts(), which needs a script, but jsDelivr
  // sends the file as application/wasm. Scramjet's own helper only repackages it when the file is on this site, so do it here.
  const WASM = CDN + "scramjet@1.1.0/dist/scramjet.wasm.wasm";
  let wasmJs = null;
  const wasmScript = () => wasmJs = wasmJs || fetch(WASM).then(r => r.arrayBuffer()).then(b => {
    const u = new Uint8Array(b); let s = "";
    for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768));
    return "if ('document' in self && document.currentScript) { document.currentScript.remove(); }\nself.WASM = '" + btoa(s) + "';";
  }).catch(e => { wasmJs = null; throw e; });
  /* offline: Pebble's own pages are kept (and refreshed whenever the network answers); the big versioned files from the
     CDNs and the nature recordings are kept after their first download, which also makes starting up faster */
  const SHELL = "pebble-shell-v1", CDNS = "pebble-cdn-v1";
  const SHELL_FILES = ["./", "sj.all.js", "games.html", "emulator.html", "ripple.html", "manifest.json", "icon-192.png", "icon-512.png"];
  const KEEP = /^(cdn\.jsdelivr\.net|cdn\.emulatorjs\.org|upload\.wikimedia\.org)$/;
  const cacheFirst = async req => {
    const c = await caches.open(CDNS), hit = await c.match(req);
    if (hit) return hit;
    const r = await fetch(req);
    if (r.ok || r.type === "opaque") c.put(req, r.clone()).catch(() => {});
    return r;
  };
  const netFirst = async req => {
    const c = await caches.open(SHELL);
    try { const r = await fetch(req); if (r.ok) c.put(req, r.clone()).catch(() => {}); return r; }
    catch (e) { const hit = await c.match(req, { ignoreSearch: true }) || (req.mode === "navigate" ? await c.match("./") : null); if (hit) return hit; throw e; }
  };
  self.addEventListener("install", e => e.waitUntil(caches.open(SHELL).then(c => Promise.allSettled(SHELL_FILES.map(f => c.add(new Request(f, { cache: "reload" }))))).then(() => self.skipWaiting())));
  self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
  self.addEventListener("fetch", e => e.respondWith((async () => {
    if (e.request.url === WASM && e.request.destination === "script") return new Response(await wasmScript(), { headers: { "content-type": "text/javascript" } });
    await scramjet.loadConfig();
    if (scramjet.route(e)) {
      if (e.request.mode !== "navigate" && isAd(e.request.url) && await adsOn()) { countAd(); return new Response(null, { status: 204 }); }
      /* A page opened inside another page (Poki's games, embedded players) arrives with no client of its own, so Scramjet
         sends it with no Referer and sites like games.poki.com answer "this game has moved". Hand Scramjet the parent frame. */
      let ev = e;
      const ref = e.request.referrer || "";
      if (e.request.mode === "navigate" && !e.clientId && e.request.destination === "iframe" && ref.startsWith(location.origin)) {
        try {
          const wins = await self.clients.matchAll({ type: "window" });
          const p = ref.includes("/sj/") && wins.find(c => c.url === ref);
          if (p) ev = { request: e.request, clientId: p.id };
          else if (!ref.includes("/sj/")) {
            /* the frame's referrer policy cut it down to our own address ("strict-origin"), so like a normal browser send only
               the site, taken from the site page that was used last (matchAll lists the most recently focused first) */
            const site = wins.find(c => c.url.includes("/sj/") && c.url !== e.request.url);
            const real = site && new URL(realOf(site.url));
            if (real && /^https?:$/.test(real.protocol)) {
              const h = new Headers(e.request.headers); h.set("Referer", real.origin + "/");
              const req = e.request;
              ev = { request: new Proxy(req, { get: (t, k) => k === "headers" ? h : typeof t[k] === "function" ? t[k].bind(t) : t[k] }), clientId: "" };
            }
          }
        } catch (err) {}
      }
      let r = await scramjet.fetch(ev);
      /* When libcurl itself fails (e.g. error 55 "Failed sending data to the peer" on a reused HTTP/1.1 connection the
         server already dropped), Scramjet answers with a bodiless 500. A burst of requests hits this often (Minecraft
         Classic's sounds: 5 of 19 failed and the level never finished). Read-only requests get up to two more tries. */
      /* Pages inside pages (e.g. a game's frame) also get Scramjet's "Uh oh!" page (a 500 WITH a body) when a one-off
         connection error hits, like "Failed to fetch public suffix list ... error code 35"; a plain page load is safe
         to retry too. */
      for (let k = 0; k < 2 && r && r.status === 500 && (!r.body || e.request.mode === "navigate") && (e.request.method === "GET" || e.request.method === "HEAD"); k++) {
        await new Promise(ok => setTimeout(ok, 150 * (k + 1)));
        r = await scramjet.fetch(ev);
      }
      /* libcurl asks for gzip/br and always unpacks the answer, but the site's Content-Encoding and the PACKED
         Content-Length came along. The browser then cut big files short (Smash Karts' 53 MB engine file arrived as
         13.8 MB: "WebAssembly ... extends past end of the module"). Drop both labels when the body is already unpacked. */
      if (r && r.headers && r.headers.get("content-encoding") && r.body) {
        const h = new Headers(r.headers); h.delete("content-encoding"); h.delete("content-length");
        r = new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
      }
      if (e.request.mode === "navigate") tellDownload(e.request.url, r);
      return e.request.mode === "navigate" && await shimOn() ? withShim(r) : r;
    }
    const u = new URL(e.request.url);
    if (e.request.method === "GET" && KEEP.test(u.hostname)) return cacheFirst(e.request);
    if (e.request.method === "GET" && u.origin === location.origin && !u.pathname.includes("/api/")) return netFirst(e.request);
    return fetch(e.request);
  })()));
}
