const SECURITY_POLICY = "https://github.com/TravisGarcia1/download-region/security/policy";

export default function sendToPage(request: Request): Response {
  const { pathname } = new URL(request.url);
  const page = pathname === "/.well-known/security.txt" ? SECURITY_POLICY : "/";
  return new Response(null, {
    status: 302,
    headers: { Location: page, "Cache-Control": "no-store" },
  });
}

// Netlify runs this only when every header matches: a browser opening the address as a page.
// Declared crawlers, the speed test's fetch and the Windows app don't match and get the real file.
export const config = {
  path: [
    "/robots.txt",
    "/sitemap.xml",
    "/llms.txt",
    "/.well-known/security.txt",
    "/prefs.js",
    "/assets/*",
    "/api/*",
    "/app/latest.json",
  ],
  header: { "netlify-agent-category": "^browser", "sec-fetch-dest": "^document$" },
};
