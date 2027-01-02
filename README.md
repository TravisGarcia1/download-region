# Download Region

[downloadregion.com](https://downloadregion.com) finds the best Steam download region for your
own connection right now. Press one button. No account, nothing to install, no ads.

![Download Region: find your fastest Steam download region](public/og.png)

Steam picks a download region by where you are, and the closest one is often fine. Sometimes it
isn't the best: a busy region or a slow route through your internet provider can hold a download
back. Steam's
[support page on slow downloads](https://help.steampowered.com/en/faqs/view/5AC5-8056-E88F-F3FF)
suggests trying nearby regions. This page does that for you, from your browser: it times every
region, downloads a little real game data from each, then measures the speed of the fastest.

Run it on the PC that runs Steam. It can't see your drive or your Steam settings, and a result is
a snapshot of that moment. After you change the region in Steam (Settings, Downloads), restart
Steam: it switches when it starts. Odd result?
[Open an issue](https://github.com/TravisGarcia1/download-region/issues).

## How it works

1. `/api/servers` (a Netlify Function) asks Steam's public content server directory for each real
   download region and returns a few least-loaded servers per region. Netlify's CDN caches the
   answer for 5 minutes, then may serve it for up to 6 more hours while it fetches a new one. The
   function takes no input, so it can't be used as a proxy.
2. The browser times a few tiny requests to one server in each region, from the visitor's own
   connection, and ranks regions by median response time.
3. Every region that answered gets a short download of real public game-content chunks (known
   sizes, listed in `shared/steam.json`): up to 10 MB or 2 seconds. A download starts with 6
   requests in flight and adds more, up to 48, while chunks still finish quickly. The quickest
   region to answer goes first and alone. Its speed then decides how many regions download at
   once: up to 4, as long as the line has about 25 Mbps for each. Regions that share the line get
   up to 6 MB. Their speeds depend on which regions they shared with, so the fastest 10 of them
   get the short download again, alone. On a line too slow for two at once, the regions after the
   first use one server each and start with 2 requests.
4. The 3 regions with the fastest short download, measured alone, get the full test, one at a time. Short speeds within 15% of
   the fastest count as a tie and go to the quickest to answer. The full test stops once the speed
   holds steady, or at 50 MB or 6 seconds per region (the heavier test: 150 MB or 10 seconds).
   Speeds within 10% of the top count as a tie. Of the tied regions that answer within 5 ms of the
   quickest one, the fastest is recommended. The rest are listed by speed, and the regions without
   a full test by their short download.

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

`main` is the working branch: each merge builds a Netlify branch deploy, which costs no credits
and leaves the live site alone. downloadregion.com is published from the `release` branch, which
only ever fast-forwards to a commit already on `main`. Each publish needs Travis's go. To publish,
once the checks on `main` pass:

```sh
git fetch origin
git log --oneline origin/release..origin/main   # what is about to go live
git push origin origin/main:refs/heads/release
```

The push needs no checkout and sends only what is on `main`. If it is refused, fetch and try once
more. If it is still refused, stop and ask Travis. Never force it.

Publish in batches, at most about 10 times a month. As of 2026-12-22 a production deploy costs 15
credits and Netlify's Free plan has 300 a month, shared with traffic, the function and every other
site on the same Netlify team. At zero all of them pause until the next month. To undo a bad
publish, publish the previous production deploy from Netlify's Deploys page, then revert the
change on `main` and publish again.

The Windows app doesn't use this branch: its Release workflow runs on `main`
([desktop/README.md](desktop/README.md)).

Netlify builds from `netlify.toml`. Security headers, including a strict Content-Security-Policy
that only allows this site and `*.steamcontent.com`, live in `public/_headers`. `vite preview`
serves the same headers, so the end-to-end tests fail if the page breaks its own policy.

Opening a raw file such as `/robots.txt` or `/api/servers` in a browser leads to a page instead
(`netlify/edge-functions/pages-for-people.ts`). Crawlers, the page's own requests and the Windows
app get the real file. Wrong addresses get `404.html` with a 404 status.

## Fonts

Archivo (Latin, weights 400 to 800, widths 100 to 125%) from Fontsource 5.3.1 is self-hosted in
`src/fonts/` under the SIL Open Font License 1.1 (`src/fonts/OFL.txt`), so the page loads nothing
from other hosts. Icons are inline SVG from Lucide (ISC license). `public/world.svg` is drawn from
Natural Earth land data (public domain) via the world-atlas package, in an Equal Earth projection.
The two `public/steam-download-region-map-*.svg` files use the same data, with their labels drawn as
outlines. Redraw both when a region in `shared/steam.json` changes. The distances behind
`best-steam-download-region/places.json` use city locations and populations from
[GeoNames](https://www.geonames.org/) (CC BY 4.0), via the all-the-cities package.

See `AGENTS.md` for how we write code here.

## License

The code is free software under the [GNU General Public License v3.0](LICENSE) (`GPL-3.0-only`):
you may use, study, change and share it, and any copy you distribute, changed or not, must offer
its source under the same license. The license covers the code only. It grants no right to
the names Download Region and Plainworks, the logo or the downloadregion.com domain, so a changed
copy you distribute needs its own name. The fonts, icons and map data above keep their own
licenses.

Security problems: see [SECURITY.md](SECURITY.md).
