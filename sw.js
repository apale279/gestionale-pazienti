// Service worker: tiene in cache solo i file dell'app (mai i dati dei pazienti).
const CACHE = "gp-shell-v63";
const CACHE_F = "gp-farmaci"; // elenco AIFA dei farmaci: resta in cache anche quando l'app si aggiorna
const SHELL = ["./", "index.html", "styles.css", "app.js", "auth.js", "drive.js", "indexer.js", "docgen.js", "bmcdoc.js", "pdfgen.js", "config.js", "perf.js", "cf.js", "genere.js", "firma.js", "consensi.js", "richieste-ui.js", "rcrypto.js", "richieste-cfg.js",
  "vendor/msal-browser.min.js", "vendor/docx.umd.js", "vendor/qrcode.mjs", "manifest.webmanifest"];

// GitHub Pages fa tenere i file al browser per 10 minuti: all'installazione si scaricano SEMPRE freschi (cache: "reload"),
// altrimenti una versione nuova poteva portarsi dietro file vecchi.
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE)
    .then((c) => Promise.all(SHELL.map((u) => c.add(new Request(u, { cache: "reload" })))))
    .then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k !== CACHE_F).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Stale-while-revalidate, solo per richieste della stessa origine; l'aggiornamento in background controlla sempre il server.
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  if (/\/firma\/(index\.html)?$/.test(u.pathname)) return; // pagina pubblica di firma: sempre dalla rete, mai da una copia vecchia
  e.respondWith(caches.open(/\/farmaci\.json$/.test(u.pathname) ? CACHE_F : CACHE).then(async (c) => {
    const hit = await c.match(e.request);
    const net = fetch(e.request.url, { cache: "no-cache" }).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => hit);
    return hit || net;
  }));
});
