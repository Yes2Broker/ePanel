/** One version per build, shared by the page (NEXT_PUBLIC_BUILD_VERSION) and the service worker (/sw.js),
 *  so a tab knows whether a waiting worker is really newer than what it runs. */
const BUILD_VERSION = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) || `local-${Date.now()}`;

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  env: { NEXT_PUBLIC_BUILD_VERSION: BUILD_VERSION },
  async headers() {
    return [
      // The panel is private: keep every page, file and API route out of search engines.
      { source: "/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" }] },
      // Pages (HTML) are never cached by the browser: after a deploy the next load must get the new HTML,
      // which names the new JS chunks. Versioned files under /_next/static stay cacheable.
      {
        source: "/((?!_next/static|_next/image|brand/|favicon\\.ico|icon-|apple-touch-icon|manifest\\.webmanifest).*)",
        headers: [{ key: "Cache-Control", value: "no-store, no-cache, must-revalidate, max-age=0" }],
      },
      // Browsers must always check for a new service worker, or an update could take days to arrive.
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }] },
    ];
  },
};

export default nextConfig;
