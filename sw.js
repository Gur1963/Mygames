// "ציר היום" on an iPhone home screen: shows the 12:00 / 16:00 push reminders (sent by .github/workflows/daily-push.yml).
// No fetch handler on purpose: nothing is cached, so the game always loads fresh from the site.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

// iPhone cancels the subscription if a push comes without a notification, so every push shows one
self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { body: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(d.title || "ציר היום", {
    body: d.body || "", icon: "icons/daily-192.png", tag: "daily", lang: "he", dir: "rtl",
    data: { url: d.url || "daily.html" },
  }));
});

self.addEventListener("notificationclick", e => {
  e.notification.close();
  const url = new URL(e.notification.data && e.notification.data.url || "daily.html", self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
    for (const c of list) if (c.url.includes("daily.html") && "focus" in c) return c.focus();
    return self.clients.openWindow(url);
  }));
});
