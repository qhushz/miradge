/* MIRADGE persistent notifications. Served same-origin so it can receive Push when no tab is open. */
self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { title: "MIRADGE reminder", body: event.data ? event.data.text() : "You have a scheduled update." };
  }

  const title = String(payload.title || "MIRADGE reminder").slice(0, 160);
  const body = String(payload.body || "You have a scheduled update.").slice(0, 2000);
  const kind = String(payload.kind || "info");
  const href = typeof payload.href === "string" && payload.href.startsWith("/") ? payload.href : "/";

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: "/miradge.svg",
      badge: "/miradge.svg",
      tag: String(payload.id || "miradge-" + Date.now()),
      renotify: true,
      requireInteraction: kind === "reminder" || kind === "failure",
      data: { href },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const href = event.notification.data && typeof event.notification.data.href === "string"
    ? event.notification.data.href
    : "/";
  const target = new URL(href, self.location.origin);
  if (target.origin !== self.location.origin) return;

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (clients) => {
      for (const client of clients) {
        if ("focus" in client) {
          if ("navigate" in client && new URL(client.url).pathname !== target.pathname + target.search) {
            await client.navigate(target.href);
          }
          return client.focus();
        }
      }
      return self.clients.openWindow(target.href);
    }),
  );
});

self.addEventListener("notificationclose", () => {
  // Persisted notifications remain in MIRADGE's inbox until dismissed there.
});
