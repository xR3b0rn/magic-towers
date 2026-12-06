const CACHE_NAME = "magic-towers-v25";
// Every card image is precached up front — without this, the first time a
// given rank/suit shows up in a session, the waste-fan/board img has to
// wait on a network fetch before it has anything to display, which looked
// like the active card going blank for a few seconds on a slow connection.
const ASSETS_TO_CACHE = [
  "./",
  "index.html",
  "style.css",
  "engine.js",
  "app.js",
  "manifest.webmanifest",
  "icons/icon-180.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "cards/card_back.png",
  "cards/card_clubs_02.png",
  "cards/card_clubs_03.png",
  "cards/card_clubs_04.png",
  "cards/card_clubs_05.png",
  "cards/card_clubs_06.png",
  "cards/card_clubs_07.png",
  "cards/card_clubs_08.png",
  "cards/card_clubs_09.png",
  "cards/card_clubs_10.png",
  "cards/card_clubs_A.png",
  "cards/card_clubs_J.png",
  "cards/card_clubs_K.png",
  "cards/card_clubs_Q.png",
  "cards/card_diamonds_02.png",
  "cards/card_diamonds_03.png",
  "cards/card_diamonds_04.png",
  "cards/card_diamonds_05.png",
  "cards/card_diamonds_06.png",
  "cards/card_diamonds_07.png",
  "cards/card_diamonds_08.png",
  "cards/card_diamonds_09.png",
  "cards/card_diamonds_10.png",
  "cards/card_diamonds_A.png",
  "cards/card_diamonds_J.png",
  "cards/card_diamonds_K.png",
  "cards/card_diamonds_Q.png",
  "cards/card_hearts_02.png",
  "cards/card_hearts_03.png",
  "cards/card_hearts_04.png",
  "cards/card_hearts_05.png",
  "cards/card_hearts_06.png",
  "cards/card_hearts_07.png",
  "cards/card_hearts_08.png",
  "cards/card_hearts_09.png",
  "cards/card_hearts_10.png",
  "cards/card_hearts_A.png",
  "cards/card_hearts_J.png",
  "cards/card_hearts_K.png",
  "cards/card_hearts_Q.png",
  "cards/card_spades_02.png",
  "cards/card_spades_03.png",
  "cards/card_spades_04.png",
  "cards/card_spades_05.png",
  "cards/card_spades_06.png",
  "cards/card_spades_07.png",
  "cards/card_spades_08.png",
  "cards/card_spades_09.png",
  "cards/card_spades_10.png",
  "cards/card_spades_A.png",
  "cards/card_spades_J.png",
  "cards/card_spades_K.png",
  "cards/card_spades_Q.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS_TO_CACHE))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const network = fetch(event.request)
        .then((response) => {
          if (response && response.status === 200) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return response;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
