/* Atrium mobile — service worker : garde l'interface (le code, jamais les données) pour qu'elle s'ouvre hors connexion.
   Réseau d'abord (toujours la dernière version), copie en cache si pas de réseau. L'API (/api/) n'est jamais mise en cache.
   Nouvelle vue dans js/views/ → l'ajouter à SHELL.
   Version : le serveur Atrium remplace CACHE, au moment de servir ce fichier, par l'empreinte du contenu de public/
   (lib/maj.js). Inutile de l'augmenter à la main ; la valeur ci-dessous n'est qu'un repli. */
const CACHE = 'atrium-v28';
const SHELL = ['/', '/index.html', '/app.css', '/manifest.webmanifest', '/icons/icon-180.png', '/icons/icon-192.png',
  '/js/app.js', '/js/api.js', '/js/depots.mjs', '/js/cx.js', '/js/ui.js', '/js/lib.js', '/js/quick.js', '/js/charts.js', '/js/editeur.js', '/js/graphe.js', '/js/config.js',
  ...['accueil', 'argent', 'analyse', 'todo', 'achats', 'dettes', 'voiture', 'projets', 'agenda', 'reglages', 'notifs', 'claude', 'fichiers'].map(v => `/js/views/${v}.js`)];

self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL))); });
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  e.respondWith((async () => {
    try {
      const res = await fetch(e.request);
      if (res.ok) (await caches.open(CACHE)).put(e.request, res.clone());
      return res;
    } catch {
      return (await caches.match(e.request, { ignoreSearch: true })) || (await caches.match('/index.html')) || Response.error();
    }
  })());
});
