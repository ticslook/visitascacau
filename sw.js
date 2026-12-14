// Guarda os arquivos do site para abrir mesmo sem sinal no campo.
// Mapas (imagens de fundo) só aparecem offline nas áreas já vistas com internet.
const CACHE = "visitas-cacau-v1";
const ARQUIVOS = [
  "./", "index.html", "style.css", "app.js", "dados.enc.json", "icon.svg", "manifest.webmanifest",
  "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css",
  "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  const ehTile = /tile|arcgisonline/.test(url.href);
  if (url.origin === location.origin) {
    // Site: tenta a rede (para pegar atualizações) e cai no cache se estiver offline.
    e.respondWith(fetch(e.request).then((r) => {
      const copia = r.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copia));
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true })));
  } else {
    // Leaflet e pedaços do mapa: usa o cache primeiro.
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((r) => {
      if (ehTile || url.host === "unpkg.com") {
        const copia = r.clone();
        caches.open(CACHE + "-mapa").then((c) => c.put(e.request, copia));
      }
      return r;
    })));
  }
});
