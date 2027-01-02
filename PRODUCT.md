# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

PC gamers who use Steam and want their downloads to go faster. They arrive with one question, usually while a big game is downloading slowly: which Steam download region should I pick? Most are not network experts. They want an answer they can act on in Steam's settings within a minute.

## Product Purpose

Download Region (downloadregion.com) runs a short test in the browser and tells the visitor which Steam download region gave them the best result on their own connection, right now. Success is one visit, one button, one answer: "Set Steam's download region to X", backed by real measured numbers.

## Positioning

It measures real Steam game data from every Steam download region, from the visitor's own connection. Generic speed tests measure their own servers; gaming ping sites measure game servers. As of 2026-12-17 no dedicated web tool for Steam download regions was found.

## Operating Context

The visitor runs the test, then opens Steam: Settings, Downloads, Download Region, and picks the named region. They may come back after moving, changing ISP or when downloads feel slow. Desktop first (Steam is a PC app), but links get shared to phones.

## Capabilities and Constraints

- Pings every Steam download region (24 as of 2026-12-18), downloads public Steam depot chunks from each (up to 10 MB or 2 seconds), then times a longer download from the 3 fastest. A quick test (up to 50 MB per region) by default, plus an opt-in heavier test (up to 150 MB per region).
- Speeds within 10% of the fastest count as a tie. Of the tied regions that respond within 5 ms of the quickest one, the fastest wins, so the top pick can show a lower Mbps than the second row. The app uses the same rule.
- Steam can still switch servers during a download. Never claim "guaranteed" or "the fastest".
- No login, no tracking, nothing stored about the visitor. Strict CSP: only self and *.steamcontent.com.
- Not affiliated with Valve or Steam. The site must not look like Steam or imply affiliation.
- Terminology: say "download region" and "response time"; keep CDN, cell id and latency jargon out of the first layer.

## Brand Commitments

- Name: Download Region. Domain: downloadregion.com.
- Voice: confident, exact, plain, second person. No em dashes or middots in UI text.
- Owner direction (Travis, 2026-12-17): professional, simple, easy UX, but richer than bare, and never "vibe-coded" or template-looking.
- Icons: Lucide only.

## Evidence on Hand

Real measurements from the owner's line (about 200 to 300 Mbps on US regions, 19 to 260 ms response across regions). No testimonials, user counts or press. Do not invent any.

## Product Principles

1. The answer first: one region name, big, that the visitor can type into Steam.
2. Show the work: real numbers for every region, so the answer is trusted.
3. Honest claims only: say what the test measured, never more.
4. Nothing to set up and nothing stored.

## Accessibility & Inclusion

WCAG 2.2 AA, keyboard-only use, 44px touch targets, works at 320px wide, respects reduced motion.
