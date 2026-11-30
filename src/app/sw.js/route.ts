// The service worker, served at /sw.js. It's built once per deploy with that
// deploy's version in it, so phones notice the change and offer "Refresh".
export const dynamic = "force-static";

// The same version the pages are built with (next.config.mjs), so a tab can tell old from new.
const VERSION = process.env.NEXT_PUBLIC_BUILD_VERSION || process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) || String(Date.now());

const script = `
const VERSION = ${JSON.stringify(VERSION)};
const CACHE = "y2b-shell-" + VERSION;
const OFFLINE = "/offline";
// Only the app shell and static files. Never API or database responses:
// those go straight to the network (Supabase is another site, so this worker
// never even sees them) and nothing personal is ever stored here.
const SHELL = [OFFLINE, "/manifest.webmanifest", "/favicon.ico", "/icon-192.png", "/icon-512.png",
  "/icon-maskable-512.png", "/apple-touch-icon.png", "/brand/y2b-icon.png", "/brand/yes2broker-logo.webp"];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL);
    // Also keep the CSS/JS the offline page needs.
    const html = await (await cache.match(OFFLINE)).text();
    const assets = [...new Set((html.match(/\\/_next\\/(?:static|image)[^"'\\s)]+/g) || []).map((u) => u.replace(/&amp;/g, "&")))];
    await cache.addAll(assets).catch(() => {});
  })());
  // No skipWaiting here: an update waits until the person taps "Refresh".
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") self.skipWaiting();
  // A tab asks which version this worker is (reply on the given port).
  if (event.data === "GET_VERSION" && event.ports && event.ports[0]) event.ports[0].postMessage(VERSION);
});

const isStatic = (url) =>
  url.pathname.startsWith("/_next/static/") || url.pathname === "/_next/image" || url.pathname.startsWith("/brand/") ||
  /\\.(?:png|ico|webp|svg|woff2?|webmanifest)$/.test(url.pathname);

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;   // Supabase and other sites: untouched
  if (url.pathname.startsWith("/api/")) return;      // server routes: untouched

  // Pages: always from the network, never from any cache (so a new deploy's HTML, with its new JS, always
  // arrives); the cached offline page only when there's no connection.
  if (req.mode === "navigate") {
    event.respondWith(fetch(new Request(req, { cache: "no-store" })).catch(async () => (await caches.match(OFFLINE)) || Response.error()));
    return;
  }

  // Versioned JS/CSS and icons: from the cache, filled in the first time they're used.
  if (isStatic(url)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok && res.type === "basic") cache.put(req, res.clone());
      return res;
    })());
  }
  // Everything else (page data for in-app navigation, etc.): network only.
});

// Notifications (Web Push). The payload is { id, title, body, link }.
self.addEventListener("push", (event) => {
  let n = {};
  try { n = event.data ? event.data.json() : {}; } catch (e) { n = { title: event.data && event.data.text() }; }
  event.waitUntil((async () => {
    await self.registration.showNotification(n.title || "ePanel", {
      body: n.body || "", icon: "/icon-192.png", badge: "/icon-192.png",
      tag: n.id ? "n" + n.id : undefined, data: { link: n.link || "/" },
    });
    // Open tabs refresh their bell.
    for (const c of await self.clients.matchAll({ type: "window" })) c.postMessage("notifications-changed");
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.link) || "/", self.location.origin).href;
  event.waitUntil((async () => {
    const tabs = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const tab = tabs.find((c) => new URL(c.url).origin === self.location.origin);
    if (tab) {
      await tab.focus();
      return tab.navigate ? tab.navigate(url) : undefined;
    }
    return self.clients.openWindow(url);
  })());
});
`;

export function GET() {
  return new Response(script, {
    headers: { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-cache, no-store, must-revalidate" },
  });
}
