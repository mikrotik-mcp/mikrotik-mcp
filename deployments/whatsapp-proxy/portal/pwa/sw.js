// Only the sign-in entry point has an offline view. Always request a fresh form
// from the portal, and let the browser handle credential submissions directly.
globalThis.addEventListener("activate", (event) => {
  event.waitUntil(globalThis.clients.claim());
});

globalThis.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || request.mode !== "navigate") return;
  if (request.url !== new URL("/", globalThis.location.origin).href) return;

  event.respondWith(fetch(request, { cache: "no-store" }).catch(offlinePage));
});

function offlinePage() {
  return new Response(
    `<!doctype html>
<html lang="en" dir="ltr">
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow, noarchive, nosnippet">
<title>Can’t reach the sign-in portal</title>
<style>
  :root{color-scheme:light dark;font:1rem/1.6 system-ui,sans-serif}
  main{max-width:29rem;margin:10vh auto;padding:1.75rem;border:1px solid #71807a;border-radius:1rem}
  h1{font-size:1.6rem;line-height:1.3}a{display:inline-block;background:#087550;color:white;border-radius:.5rem;padding:.5rem 1rem}
</style>
<main><h1>Can’t reach the sign-in portal</h1><p>Check your internet connection, then try again to sign in or renew your WhatsApp proxy access.</p><a href="/">Try again</a></main>
</html>`,
    {
      status: 503,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Language": "en",
        "Cache-Control": "no-store",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
        "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
      },
    },
  );
}
