# Download Region (downloadregion.com)

One click finds your fastest Steam download region. No login, nothing stored.

## How it works

1. `/api/servers` (a Netlify Function) asks Steam's public content server directory for each real
   download region and returns a few least-loaded servers per region. Netlify's CDN caches the
   answer for 5 minutes, and the function takes no input, so it can't be used as a proxy.
2. The browser times a few tiny requests to one server in each region, from the visitor's own
   connection, and ranks regions by median response time.
3. For the 3 fastest-answering regions, it downloads real public game-content chunks (known
   sizes, listed in `shared/steam.json`) with 6 parallel requests for up to 3 seconds or 25 MB, and
   reports the measured Mbps. The region with the highest measured speed is recommended.

Steam's servers send no CORS headers, so responses are opaque. The page can't read the bytes,
but Resource Timing reports when each download finished, and chunk sizes are known in advance.

## Desktop app

`desktop/` holds the Windows app that keeps Steam's Download Region on the fastest region. See
[desktop/README.md](desktop/README.md). The region and chunk lists both apps use live in
`shared/steam.json`.

## Develop

Requires Node 24+.

```sh
npm install
npx netlify dev     # site + function at http://localhost:8888
npm test            # unit tests
npm run e2e         # Playwright, with Steam mocked
npm run lint && npm run typecheck && npm run format:check
```

## Deploy

Netlify builds from `netlify.toml`. Security headers, including a strict Content-Security-Policy
that only allows this site and `*.steamcontent.com`, live in `public/_headers`. `vite preview`
serves the same headers, so the end-to-end tests fail if the page breaks its own policy.

## Fonts

Archivo (Latin, weights 400 to 800, widths 100 to 125%) from Fontsource 5.3.1 is self-hosted in
`src/fonts/` under the SIL Open Font License 1.1 (`src/fonts/OFL.txt`), so the page loads nothing
from other hosts. Icons are inline SVG from Lucide (ISC license). `public/world.svg` is drawn from
Natural Earth land data (public domain) via the world-atlas package, in an Equal Earth projection.

See `AGENTS.md` for how we write code here.
