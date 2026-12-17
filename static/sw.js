/* EKOL Service Worker: app shell cache + "EKOL'desiniz" study notification */

const CACHE_NAME = "ekol-shell-v11";
const APP_SHELL = [
  "/",
  "/manifest.json",
  "/static/css/style.css?v=11",
  "/static/js/map_data.js?v=11",
  "/static/js/sprites.js?v=11",
  "/static/js/renderer.js?v=11",
  "/static/js/input.js?v=11",
  "/static/js/network.js?v=11",
  "/static/js/radio.js?v=11",
  "/static/js/app.js?v=11",
  "/static/icons/icon-192.png",
  "/static/icons/icon-512.png",
  "/static/icons/apple-touch-icon.png",
];

const STUDY_NOTIFICATION_TAG = "ekol-study";
const BREAK_WARNING_TAG = "ekol-break-warn";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/ws") ||
    url.pathname.startsWith("/api/") ||
    url.pathname === "/health"
  ) {
    return;
  }

  event.respondWith(
    fetch(request, { cache: "no-cache" })
      .then((response) => {
        if (response && response.status === 200) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return response;
      })
      .catch(() => caches.match(request))
  );
});

self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type === "SHOW_STUDY_NOTIFICATION") {
    event.waitUntil(
      self.registration.showNotification("EKOL'desiniz", {
        body: "Ders çalışmaya devam ediyorsunuz. Bitirmek için uygulamaya dönüp 'Kalk' butonuna basın.",
        tag: STUDY_NOTIFICATION_TAG,
        renotify: false,
        silent: true,
        icon: "/static/icons/icon-192.png",
        badge: "/static/icons/icon-192.png",
        data: { url: "/" },
      })
    );
  } else if (data.type === "SHOW_BREAK_TIME_NOTIFICATION") {
    event.waitUntil(
      self.registration.showNotification("Mola zamanı!", {
        body: "Çalışma süren doldu. 30 dakika içinde uygulamaya girip mola başlatmazsan EKOL'den çıkarılacaksın.",
        tag: STUDY_NOTIFICATION_TAG,
        renotify: true,
        silent: false,
        icon: "/static/icons/icon-192.png",
        badge: "/static/icons/icon-192.png",
        data: { url: "/" },
      })
    );
  } else if (data.type === "SHOW_BREAK_WARNING_NOTIFICATION") {
    event.waitUntil(
      self.registration.showNotification("Molan bitmek üzere!", {
        body: "Molan bitmek üzere! Masaya oturmayı unutma.",
        tag: BREAK_WARNING_TAG,
        renotify: true,
        silent: false,
        icon: "/static/icons/icon-192.png",
        badge: "/static/icons/icon-192.png",
        data: { url: "/" },
      })
    );
  } else if (data.type === "CLEAR_STUDY_NOTIFICATION") {
    event.waitUntil(
      self.registration
        .getNotifications({ tag: STUDY_NOTIFICATION_TAG })
        .then((notifications) => {
          notifications.forEach((n) => n.close());
        })
    );
  } else if (data.type === "CLEAR_BREAK_NOTIFICATION") {
    event.waitUntil(
      self.registration
        .getNotifications({ tag: BREAK_WARNING_TAG })
        .then((notifications) => {
          notifications.forEach((n) => n.close());
        })
    );
  }
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if ("focus" in client) {
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow("/");
        }
        return undefined;
      })
  );
});
