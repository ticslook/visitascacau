// Guarda os arquivos do site para abrir mesmo sem sinal no campo.
// Os dados (propriedades e visitas) NÃO passam por aqui: o app.js guarda sua própria cópia.
// Mapas (imagens de fundo) só aparecem offline nas áreas já vistas com internet.
const CACHE = "visitas-cacau-v2";
const LIBS = [
  "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css",
  "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js",
  "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js",
];
const ARQUIVOS = ["./", "index.html", "style.css", "app.js", "icon.svg", "manifest.webmanifest", ...LIBS];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k !== CACHE + "-mapa").map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  const url = new URL(e.request.url);

  if (url.origin === location.origin) {
    // Site: tenta a rede (para pegar atualizações) e cai no cache se estiver offline.
    e.respondWith(fetch(e.request).then((r) => {
      const copia = r.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copia));
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true })));
    return;
  }

  const ehLib = LIBS.includes(url.href);
  const ehTile = /tile\.openstreetmap\.org|arcgisonline\.com/.test(url.host);
  if (!ehLib && !ehTile) return; // Supabase e demais: sempre direto da rede

  e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((r) => {
    if (r.ok || r.type === "opaque") {
      const copia = r.clone();
      caches.open(ehTile ? CACHE + "-mapa" : CACHE).then((c) => c.put(e.request, copia));
    }
    return r;
  })));
});
