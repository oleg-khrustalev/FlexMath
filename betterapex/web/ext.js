/* Lumen extensions (2026-11-21): one small engine shared by Lumen Web, Pebble and Curl. It never touches the network: it runs inside
   the page the browser is showing (same origin as the browser's own page, so it can reach the frame's document) and adds styles,
   buttons or scripts. Built-in extensions + "Add your own" (CSS and/or JavaScript, with optional // ==UserScript== @match lines).
   Host browser: LumenExt.init({ targets: () => [{doc, url}], current: () => ({doc, url}) | null, key: "storage key", dark: bool }) -> ext
   ext.panel() = the Extensions list to put in a popover; ext.tick() = call about once a second; ext.count() = number switched on. */
(function () {
  "use strict";
  const BUILTIN = [
    { id: "adblock", name: "Ad Blocker", desc: "Hides ads and sponsored boxes on the pages you open.", c1: "#ff6a55", c2: "#c4162a", site: true, def: { on: true, got: true } },
    { id: "dark", name: "Dark Mode", desc: "Turns bright websites dark. Pages that are already dark are left alone.", c1: "#46465a", c2: "#14141c", site: true, def: { on: false, got: true } },
    { id: "video", name: "Video Tools", desc: "Speed buttons and picture-in-picture on any page with a video.", c1: "#8e6cff", c2: "#4a2bd6", site: true, def: { on: true, got: true } },
    { id: "reader", name: "Reader View", desc: "Strips a page down to clean, easy-to-read text. Press Read now in this list.", c1: "#f0a63a", c2: "#c4701a", def: { on: true, got: true } },
    { id: "zoom", name: "Page Zoom", desc: "Make a site bigger or smaller. Remembered for each website.", c1: "#3fb68b", c2: "#12805c", def: { on: true, got: true } },
    { id: "cookies", name: "Cookie Notice Closer", desc: "Presses Accept on cookie pop-ups so they stop getting in the way.", c1: "#e8b04a", c2: "#a56b12", site: true, def: { on: false, got: false } }
  ];
  const AD_CSS = 'ins.adsbygoogle,[id^="google_ads_"],[id^="div-gpt-ad"],[id*="ad-slot" i],[class*="ad-slot" i],[class*="adsbygoogle"],iframe[src*="doubleclick.net"],iframe[src*="googlesyndication"],iframe[src*="adservice"],iframe[id^="google_ads"],iframe[src*="/ads/"],.ad-banner,.ad-container,.ad-wrapper,.ad-unit,.ads-container,.adsbox,.advert,.advertisement,.banner-ad,.top-ad,.sidebar-ad,[data-ad-slot],[data-ad-unit],[aria-label="Advertisement" i],.sponsored-ad,.promoted-ad,.ytp-ad-module,.video-ads,ytd-ad-slot-renderer,ytd-promoted-sparkles-web-renderer,#player-ads,#masthead-ad,.taboola,.outbrain,[id^="taboola"],[id^="outbrain"]{display:none!important}';
  const DARK_CSS = 'html{filter:invert(1) hue-rotate(180deg)!important;background:#fff!important}img,picture,video,canvas,iframe,embed,object,svg image,[style*="background-image"]{filter:invert(1) hue-rotate(180deg)!important}';
  const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
  const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (e) { return ""; } };
  const el = (tag, attrs, ...kids) => { const e = document.createElement(tag); for (const k in attrs || {}) { const v = attrs[k]; if (v == null || v === false) continue; if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else if (k === "html") e.innerHTML = v; else if (k === "class") e.className = v; else e.setAttribute(k, v === true ? "" : v); } for (const c of kids.flat(9)) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c))); return e; };

  function init(opt) {
    const LIST = BUILTIN.filter(b => !(opt.skip || []).includes(b.id)); /* opt.skip: ids this browser already has built in (Pebble and Curl have their own page zoom) */
    const KEY = opt.key || "lumenExt:v1";
    let S; try { S = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { S = {}; }
    S.st = S.st || {}; S.sites = S.sites || {}; S.custom = Array.isArray(S.custom) ? S.custom : []; S.zoom = S.zoom || {};
    const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} };
    const st = id => { const b = LIST.find(x => x.id === id); return Object.assign({ on: b ? b.def.on : true, got: b ? b.def.got : true }, S.st[id] || {}); };
    const setSt = (id, patch) => { S.st[id] = Object.assign(st(id), patch); save(); redraw(); tick(); };
    const siteOn = (id, host) => !(S.sites[id] && S.sites[id][host] === false);
    const active = (id, host) => st(id).got && st(id).on && siteOn(id, host);
    let box = null, redraw = () => {};

    /* ---------- running inside a page ---------- */
    const css = (doc, id, text) => {
      let s = doc.getElementById("lx-" + id);
      if (!text) { if (s) s.remove(); return; }
      if (!s) { if (!doc.head && !doc.documentElement) return; s = doc.createElement("style"); s.id = "lx-" + id; (doc.head || doc.documentElement).append(s); }
      if (s.textContent !== text) s.textContent = text;
    };
    const isDarkPage = doc => { try { const w = doc.defaultView; for (const e of [doc.body, doc.documentElement]) { if (!e) continue; const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/.exec(w.getComputedStyle(e).backgroundColor); if (m && (m[4] === undefined || +m[4] > 0.5)) return (0.2126 * m[1] + 0.7152 * m[2] + 0.0722 * m[3]) < 110; } } catch (e) {} return false; };
    const globRe = p => { p = p.trim(); if (!p || p === "*" || p === "<all_urls>") return /./; try { return new RegExp("^" + p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$", "i"); } catch (e) { return null; } };
    const parseCustom = c => {
      const m = /\/\/ ==UserScript==([\s\S]*?)\/\/ ==\/UserScript==/.exec(c.js || ""); let matches = (c.match || "").split(/[\s,]+/).filter(Boolean);
      if (m) for (const l of m[1].split("\n")) { const x = /@(match|include)\s+(\S+)/.exec(l); if (x) matches.push(x[2]); }
      return matches.length ? matches : ["*"];
    };
    const customApplies = (c, url, host) => { const pats = parseCustom(c); return pats.some(p => { const r = globRe(/^[\w*]+:\/\//.test(p) || p === "*" ? p : "*://" + p.replace(/^\*\./, "*.") + (p.includes("/") ? "" : "/*")); return r && (r.test(url) || r.test(url.replace(/^https?:\/\/www\./, "https://"))); }); };

    function videoBar(doc) {
      const vids = [...doc.querySelectorAll("video")].filter(v => { const b = v.getBoundingClientRect(); return b.width >= 160 && b.height >= 90; });
      let bar = doc.getElementById("lx-video");
      if (!vids.length) { if (bar) bar.remove(); return; }
      if (bar) return;
      const v = () => [...doc.querySelectorAll("video")].sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0];
      bar = doc.createElement("div"); bar.id = "lx-video";
      bar.style.cssText = "position:fixed;top:12px;right:12px;z-index:2147483640;display:flex;gap:6px;padding:6px 8px;border-radius:12px;background:rgba(20,20,26,.82);backdrop-filter:blur(8px);font:600 12px system-ui,sans-serif;color:#fff;opacity:.0;transition:opacity .25s;box-shadow:0 4px 18px rgba(0,0,0,.4)";
      const btn = (t, f) => { const b = doc.createElement("button"); b.textContent = t; b.style.cssText = "all:unset;cursor:pointer;padding:4px 9px;border-radius:8px;background:rgba(255,255,255,.14)"; b.onclick = e => { e.stopPropagation(); f(b); }; return b; };
      const sp = btn("1x", b => { const x = v(); if (!x) return; const i = SPEEDS.indexOf(x.playbackRate); x.playbackRate = SPEEDS[(i + 1) % SPEEDS.length]; b.textContent = x.playbackRate + "x"; });
      bar.append(sp, btn("−10s", () => { const x = v(); if (x) x.currentTime -= 10; }), btn("+10s", () => { const x = v(); if (x) x.currentTime += 10; }),
        btn("Picture-in-picture", () => { const x = v(); if (!x) return; if (doc.pictureInPictureElement) doc.exitPictureInPicture(); else if (x.requestPictureInPicture) x.requestPictureInPicture().catch(() => {}); }));
      let t; const show = () => { bar.style.opacity = "1"; clearTimeout(t); t = setTimeout(() => bar.style.opacity = "0", 2500); };
      doc.addEventListener("mousemove", show, true); doc.body.append(bar); setTimeout(show, 300);
      const x = v(); if (x) sp.textContent = x.playbackRate + "x";
    }
    function closeCookies(doc) {
      if (doc.lxCookieAt && Date.now() - doc.lxCookieAt < 2000) return; doc.lxCookieAt = Date.now();
      const a = doc.querySelector("#onetrust-accept-btn-handler, .cc-allow, .cc-dismiss, #accept-cookies, .cookie-accept, [data-cookiebanner=accept_button]");
      if (a && a.getBoundingClientRect().width) { try { a.click(); } catch (e) {} return; }
      for (const box of doc.querySelectorAll('[id*="cookie" i],[class*="cookie" i],[id*="consent" i],[class*="consent" i],[id*="gdpr" i],[class*="gdpr" i],[id*="cmp" i]')) {
        const b = [...box.querySelectorAll("button, a[role=button], a.btn")].find(x => /^(accept( all)?( cookies)?|i agree|agree|got it|allow all|ok|okay)$/i.test((x.textContent || "").trim()) && x.getBoundingClientRect().width);
        if (b) { try { b.click(); } catch (e) {} return; }
      }
    }
    function readerOpen(doc) {
      if (doc.getElementById("lx-reader")) { doc.getElementById("lx-reader").remove(); doc.documentElement.style.overflow = ""; return; }
      let main = doc.querySelector("article") || doc.querySelector("main") || doc.querySelector('[role="main"]');
      if (!main || main.textContent.length < 400) { let best = null, score = 0; for (const d of doc.querySelectorAll("div, section")) { const n = [...d.children].filter(c => c.tagName === "P").length; const s = n * 100 + Math.min(d.textContent.length, 3000) / 30; if (n >= 2 && s > score) { best = d; score = s; } } main = best || doc.body; }
      const wrap = doc.createElement("div"); wrap.id = "lx-reader";
      wrap.style.cssText = "position:fixed;inset:0;z-index:2147483645;overflow:auto;background:#faf7f0;color:#222;font:20px/1.7 Georgia,'Times New Roman',serif;padding:48px 20px";
      const col = doc.createElement("div"); col.style.cssText = "max-width:720px;margin:0 auto"; wrap.append(col);
      const close = doc.createElement("button"); close.textContent = "Close reader"; close.style.cssText = "position:fixed;top:14px;right:18px;font:600 13px system-ui,sans-serif;padding:7px 14px;border:0;border-radius:9px;background:#222;color:#fff;cursor:pointer"; close.onclick = () => { wrap.remove(); doc.documentElement.style.overflow = ""; };
      const h1 = doc.createElement("h1"); h1.textContent = (doc.title || "").split(/\s[-|–—]\s/)[0]; h1.style.cssText = "font:700 34px/1.25 Georgia,serif;margin:0 0 24px"; col.append(h1);
      for (const n of main.querySelectorAll("h1,h2,h3,h4,p,ul,ol,blockquote,pre,img,figure img")) {
        if (n.closest("nav,header,footer,aside,form,[class*=comment i],[class*=share i],[class*=related i]")) continue;
        if (n.tagName === "IMG") { const i = doc.createElement("img"); i.src = n.currentSrc || n.src; i.style.cssText = "max-width:100%;height:auto;border-radius:6px;margin:14px 0;display:block"; if (i.src && (n.naturalWidth || 0) > 200) col.append(i); continue; }
        if (n.parentElement && n.parentElement.closest("ul,ol,blockquote") && n.tagName !== "UL" && n.tagName !== "OL") continue;
        if (!/^(UL|OL|PRE)$/.test(n.tagName) && (n.textContent || "").trim().length < 2) continue;
        const c = n.cloneNode(true); c.removeAttribute("style"); c.removeAttribute("class"); c.querySelectorAll("*").forEach(x => { x.removeAttribute("style"); x.removeAttribute("class"); }); col.append(c);
      }
      doc.documentElement.style.overflow = "hidden"; (doc.body || doc.documentElement).append(wrap, close); wrap.append(close);
    }

    function runOn(doc, url) {
      if (!doc || !doc.documentElement || !url || !/^https?:/i.test(url)) return;
      const host = hostOf(url);
      css(doc, "adblock", active("adblock", host) ? AD_CSS : "");
      if (active("dark", host)) { if (doc.lxDarkChecked === undefined && doc.readyState === "complete") doc.lxDarkChecked = isDarkPage(doc); css(doc, "dark", doc.lxDarkChecked ? "" : DARK_CSS); } else { css(doc, "dark", ""); doc.lxDarkChecked = undefined; }
      if (doc.body) {
        if (active("video", host)) videoBar(doc); else { const b = doc.getElementById("lx-video"); if (b) b.remove(); }
        if (active("cookies", host)) closeCookies(doc);
      }
      if (LIST.some(x => x.id === "zoom") && st("zoom").got && st("zoom").on) { const z = S.zoom[host] || 1; if (doc.lxZoom !== z) { doc.lxZoom = z; doc.documentElement.style.zoom = z === 1 ? "" : String(z); } }
      for (const c of S.custom) {
        const on = c.on !== false && customApplies(c, url, host), id = "c" + c.id;
        css(doc, id, on ? (c.css || "") : "");
        if (on && c.js && !doc["lx_" + id + "_" + c.v]) { doc["lx_" + id + "_" + c.v] = true; try { const s = doc.createElement("script"); s.textContent = "(function(){try{" + c.js + "\n}catch(e){console.warn('Extension " + String(c.name).replace(/['\\\n]/g, " ") + ":',e)}})()"; (doc.head || doc.documentElement).append(s); s.remove(); } catch (e) {} }
      }
    }
    /* styles of extensions that were removed */
    function sweep(doc) { const live = new Set(S.custom.map(c => "lx-c" + c.id)); for (const x of doc.querySelectorAll('style[id^="lx-c"]')) if (!live.has(x.id)) x.remove(); }
    function tick() { try { for (const t of opt.targets()) { runOn(t.doc, t.url); sweep(t.doc); } } catch (e) {} }
    setInterval(tick, 1000);

    /* ---------- the Extensions list ---------- */
    const UI_CSS = ".lx{font:13px/1.35 system-ui,Segoe UI,sans-serif;color:var(--lx-ink,#1d1d1f);width:360px;max-width:92vw;max-height:min(560px,80vh);overflow:auto;padding:6px 4px 10px}.lx h4{margin:12px 12px 4px;font-size:11px;letter-spacing:.07em;text-transform:uppercase;color:var(--lx-mute,#6e6e73)}.lx-row{display:flex;gap:11px;align-items:center;padding:8px 12px;border-radius:10px}.lx-row:hover{background:var(--lx-hover,rgba(127,127,127,.12))}.lx-ico{width:38px;height:38px;border-radius:10px;flex:none;display:flex;align-items:center;justify-content:center;color:#fff;font:700 17px system-ui}.lx-t{flex:1;min-width:0}.lx-t b{display:block;font-weight:600}.lx-t small{display:block;color:var(--lx-mute,#6e6e73);font-size:11.5px;line-height:1.3}.lx-sw{width:38px;height:22px;border-radius:11px;background:rgba(127,127,127,.4);position:relative;flex:none;cursor:pointer;transition:background .2s}.lx-sw::after{content:'';position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.35);transition:transform .2s}.lx-sw.on{background:#30d158}.lx-sw.on::after{transform:translateX(16px)}.lx-b{appearance:none;border:0;border-radius:8px;padding:5px 11px;background:var(--lx-field,rgba(127,127,127,.18));color:inherit;font:600 12px system-ui;cursor:pointer}.lx-b.pri{background:#0a84ff;color:#fff}.lx-b.red{color:#ff453a}.lx-site{display:flex;align-items:center;gap:8px;padding:2px 12px 8px 61px;color:var(--lx-mute,#6e6e73);font-size:11.5px}.lx-form{display:flex;flex-direction:column;gap:7px;padding:8px 12px}.lx-form input,.lx-form textarea{border:0;border-radius:8px;padding:7px 9px;background:var(--lx-field,rgba(127,127,127,.18));color:inherit;font:12px ui-monospace,Consolas,monospace;outline:none;width:100%;box-sizing:border-box}.lx-form textarea{min-height:70px;resize:vertical}.lx-zoom{display:flex;align-items:center;gap:6px}";
    if (!document.getElementById("lx-ui-style")) document.head.append(el("style", { id: "lx-ui-style" }, UI_CSS));
    const tile = (x, letter) => el("div", { class: "lx-ico", style: "background:linear-gradient(160deg," + x.c1 + "," + x.c2 + ")" }, letter || x.name[0]);
    const cur = () => (opt.current && opt.current()) || null;
    function panel() {
      box = el("div", { class: "lx" });
      redraw = () => { const keep = box.scrollTop; fill(); box.scrollTop = keep; };
      fill(); return box;
    }
    function fill() {
      box.innerHTML = ""; const c = cur(), host = c ? hostOf(c.url) : "";
      const sw = (on, f) => el("div", { class: "lx-sw" + (on ? " on" : ""), role: "switch", onclick: f });
      const have = LIST.filter(b => st(b.id).got);
      box.append(el("h4", {}, "Installed"));
      for (const b of have) {
        box.append(el("div", { class: "lx-row" }, tile(b), el("div", { class: "lx-t" }, el("b", {}, b.name), el("small", {}, b.desc)),
          b.id === "reader" ? el("button", { class: "lx-b pri", onclick: () => { const t = cur(); if (t && t.doc) readerOpen(t.doc); opt.close && opt.close(); } }, "Read now") : sw(st(b.id).on, () => setSt(b.id, { on: !st(b.id).on })),
          el("button", { class: "lx-b red", title: "Uninstall " + b.name, onclick: () => setSt(b.id, { got: false }) }, "×")));
        if (b.id === "zoom" && st("zoom").on && host) { const z = S.zoom[host] || 1, set = v => { S.zoom[host] = Math.max(0.5, Math.min(3, Math.round(v * 100) / 100)); if (S.zoom[host] === 1) delete S.zoom[host]; save(); redraw(); tick(); };
          box.append(el("div", { class: "lx-site" }, el("span", {}, host), el("span", { class: "lx-zoom" }, el("button", { class: "lx-b", onclick: () => set(z - 0.1) }, "−"), el("b", {}, Math.round(z * 100) + "%"), el("button", { class: "lx-b", onclick: () => set(z + 0.1) }, "+"), el("button", { class: "lx-b", onclick: () => set(1) }, "Reset")))); }
        if (b.site && st(b.id).on && host) box.append(el("div", { class: "lx-site" }, sw(siteOn(b.id, host), () => { S.sites[b.id] = S.sites[b.id] || {}; S.sites[b.id][host] = !siteOn(b.id, host); save(); redraw(); tick(); }), el("span", {}, "On for " + host)));
      }
      for (const c2 of S.custom) {
        box.append(el("div", { class: "lx-row" }, tile({ c1: "#5ac8fa", c2: "#0a6ff0", name: c2.name }, "</>"), el("div", { class: "lx-t" }, el("b", {}, c2.name), el("small", {}, "Your extension · " + parseCustom(c2).join(", ").slice(0, 60))),
          sw(c2.on !== false, () => { c2.on = c2.on === false; c2.v = (c2.v || 0) + 1; save(); redraw(); tick(); }), el("button", { class: "lx-b red", title: "Remove", onclick: () => { S.custom = S.custom.filter(x => x !== c2); save(); redraw(); tick(); } }, "×")));
      }
      const more = LIST.filter(b => !st(b.id).got);
      if (more.length) { box.append(el("h4", {}, "Get more")); for (const b of more) box.append(el("div", { class: "lx-row" }, tile(b), el("div", { class: "lx-t" }, el("b", {}, b.name), el("small", {}, b.desc)), el("button", { class: "lx-b pri", onclick: () => setSt(b.id, { got: true, on: true }) }, "Get"))); }
      box.append(el("h4", {}, "Add your own"));
      const name = el("input", { placeholder: "Name, for example Hide sidebar" }), match = el("input", { placeholder: "Websites (empty = all), for example *.youtube.com" });
      const cssT = el("textarea", { placeholder: "CSS (optional), for example  .sidebar{display:none}" }), jsT = el("textarea", { placeholder: "JavaScript (optional). You can paste a userscript with // ==UserScript== @match lines." });
      box.append(el("div", { class: "lx-form" }, name, match, cssT, jsT, el("button", { class: "lx-b pri", onclick: () => {
        const nm = name.value.trim() || "My extension"; if (!cssT.value.trim() && !jsT.value.trim()) { cssT.placeholder = "Add some CSS or JavaScript first"; return; }
        const um = /@name\s+(.+)/.exec(jsT.value); S.custom.push({ id: Date.now().toString(36), name: (name.value.trim() || (um && um[1].trim()) || nm).slice(0, 40), match: match.value.trim(), css: cssT.value, js: jsT.value, on: true, v: 1 }); save(); redraw(); tick(); } }, "Add extension")));
    }
    const api = { panel, tick, count: () => LIST.filter(b => st(b.id).got && st(b.id).on).length + S.custom.filter(c => c.on !== false).length, reader: () => { const t = cur(); if (t && t.doc) readerOpen(t.doc); } };
    return api;
  }
  window.LumenExt = { init };
})();
