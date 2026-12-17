# Steam Download Speed: how we build it

Adapted 2026-12-17 from an earlier project's DESIGN.md, CLAUDE.md, AGENTS.md
and `docs/04-ui-and-design-system/`, `docs/13-development-and-ops/security-standard.md`.
This app is one page and one job, so most of that project's process stays behind.
Drop this file in the repo root as `AGENTS.md` and have `CLAUDE.md` include it
with `@AGENTS.md`, so Claude and Codex read the same rules.

Code wins over this file. When they disagree, fix the file. Keep it short:
prune a rule that never fires rather than adding another.

## Product north star

One visit, one button, one answer: "Your best Steam download server right now
is X." No login, no setup, nothing to read first. Every addition has to make
that answer faster, more accurate or easier to act on, or it does not ship.

## Code

- **Simplest code that works.** Small functions, plain data, no abstraction
  until the second real caller. Delete before you add.
- **Names do the explaining, not comments.** No docblocks restating the
  signature, no history in comments ("changed on", "incident"). A comment is
  allowed only for a _why_ the code cannot say: a browser quirk, a Steam
  behaviour, a non-obvious constraint. History goes in the commit message.
  (That project's own source is comment-heavy. That is the part not to copy.)
- **Strict types and zero warnings.** TypeScript `strict`, no `any`, no
  non-null `!` to silence the checker. Lint, typecheck and format (Prettier)
  run in CI and must be clean, not "mostly clean".
- **Rust in `desktop/` is held to the same bar**: rustfmt, clippy pedantic with
  `-D warnings`, `unsafe` forbidden, `Cargo.lock` committed.
- **Validate at the edges.** Anything from the network, the URL, the client or
  Steam is parsed with a schema (e.g. Zod) once, at the boundary. Inside, trust
  the types.
- **Reuse before create, change additively.** Look for an existing component,
  helper or token first. Never rename a variant other code depends on.
- **One owner per idea.** A constant, region list or Steam host list lives in
  one file and everything imports it.
- **Check current docs, not memory.** Our Vite, Tailwind, Vitest and Zod
  versions are newer than most training data. Look up APIs with Context7
  before writing against them.
- **Follow a published style guide** for anything this file does not cover:
  Google's TypeScript style guide, React's own docs for components and hooks.

## Security and privacy (non-negotiable)

- **Never trust the client.** Any server endpoint treats every input as
  hostile until checked against something the server owns.
- **Never fetch a URL the app did not build.** If the server measures or
  proxies Steam hosts, it only ever contacts hosts from our own allowlist,
  never a host the browser sent. Otherwise it is an open proxy.
- **Rate-limit every public endpoint**, keyed on something the server derives.
  A speed test moves real bytes; unlimited, it is a free bandwidth cannon.
- **Secrets never reach the client.** Nothing secret in client bundles or
  public env vars (`NEXT_PUBLIC_*` and the like are public).
- **Data defaults closed.** Store nothing about a visitor unless a feature
  needs it. Prefer approximate location (IP or the test results themselves)
  over the browser's precise geolocation; if precise location is ever asked
  for, ask at the moment it is needed, say why in one plain line, and work
  fine when refused.
- **Every outbound host is declared** on the privacy page, and a strict
  Content-Security-Policy lists exactly those hosts. Adding ads or analytics
  means adding their hosts there on purpose, never by accident.
- **Dependency advisories are fixed or triaged with a written reason**, never
  ignored. Fewer dependencies is a feature.
- **Every PR gets a Claude security pass on its diff** before merge (the
  Claude Security plugin's "Scan changes", or `/security-review`), as part of
  its independent review. CI's workflow audit and secret scan must pass.
- **Supply chain stays pinned.** Actions are pinned to full commit SHAs,
  `.npmrc` keeps `ignore-scripts=true`, and Dependabot waits 7 days before
  proposing a new release.

## Design

- **One primary action per view.** On the home page that is the test button.
  Everything else is quieter.
- **Meaning at the point of the number, restraint everywhere else.** The
  result is one big number that answers one question, then a short ranked
  list for anyone who wants detail. Speeds and latencies use a monospace,
  `tabular-nums` face so digits don't jitter while a test runs.
- **Semantic color tokens only.** Define the palette once as CSS variables
  (Tailwind v4 CSS-first, no config file) and use names like `primary`,
  `success`, `destructive`. No raw hex or `bg-blue-500` in components.
- **Shade-only interactions.** Hover and press change color depth, never
  size or position. `transition-colors`, ~150ms.
- **No layout shift.** Results, progress and errors appear in reserved space.
  A running test must not push the page around.
- **Motion is earned.** The more frequent the interaction, the less it
  animates. The one generous moment is the result reveal. Everything respects
  `prefers-reduced-motion`.
- **Not generic AI design.** Would this page look the same as any SaaS
  template? Then revise. No decorative sparkles, rockets or lightning icons;
  one icon family (Lucide), icons only for things the user recognises.
- **Look at it before calling it done.** Screenshot the running page at phone
  and desktop width, in light and dark, and actually check it.
- **Design skills.** For new or reshaped UI, follow the `frontend-design`
  skill. Before calling UI work done, run `web-design-guidelines` on the
  changed files. Where a skill and this file disagree, this file wins.

### Quality floor (every screen, every change)

- WCAG 2.2 AA: visible focus ring on everything interactive, text contrast
  at least 4.5:1, labels on icon-only buttons, works with keyboard alone.
- Touch targets at least 44px on mobile; works at 320px wide.
- Designed states for idle, running (progress, not a bare spinner), result,
  empty and error. Never a blank area.
- Fast on a slow phone: small bundle, no render-blocking third-party script.
  If ads ever ship, they load after the result and never move it.

## Copy

- Confident, exact, plain. Second person, active voice, short sentences.
- Say what the user controls: "Find my fastest server", not "Run CDN probe".
  Keep words like CDN, cell id or latency histogram out of the first layer.
- A button and its confirmation share the verb ("Copy server name" then
  "Server name copied").
- Errors say what happened and what to do next. No apologising.
- **No em dashes and no `·` middots in user-facing text.** Use a period, a
  comma or a colon. En dashes in ranges (`10–20 ms`) are fine.
- Never claim something the page cannot back up ("the fastest", "accurate to
  the millisecond") unless the test proves it.

## Proof and honesty

- **A green check has a reach.** Say which command produced which result,
  and name what you did not run in the same breath.
- **"Is it real?" and "is the fix right?" are two questions.** A second reader
  for any fix touching security or the measurement itself.
- When writing "all", "every", "only" or a count in code or docs, say how you
  know or state the property instead.
- Test behaviour, not lines: the speed-ranking logic and every input parser
  get unit tests; the main flow gets one end-to-end test (Playwright).
- A finding you write down is a debt: fix it now or file it as an issue.

## Git and working together

- `main` is always deployable. Work on short branches and merge through PRs;
  CI (lint, typecheck, tests, build) must pass first.
- Small focused commits with Conventional Commit subjects:
  `feat(test): ...`, `fix(results): ...`, `docs: ...`.
- Commit by pathspec (`git commit -m "..." -- path/a path/b`). Never
  `reset --hard`, `clean -f`, `checkout .`, `stash`, `add -A`, `commit -a` or
  force-push on a shared branch.
- Pull before starting and before every push; merge conflicts by intent,
  never by picking a side.
- Facts are dated and attributed: "as of <date>, Steam's host list had N
  regions", never "currently" or "now". Owner decisions are recorded with
  Travis's words and the date, only when he made them in a live session.
- Ask product, cost and scope questions early while Travis is around; keep
  doing work that doesn't depend on the answer. Silence is not approval.
- Production deploys, paid services and anything public need Travis's go.

### Worktrees and isolation

- **One task, one worktree, one branch, one PR.** Never edit in a checkout
  another task is using:
  `git fetch origin && git worktree add ../ssf-<topic> -b <type>/<topic> origin/main`.
  Remove it after merge: `git worktree remove ../ssf-<topic>`.
- Each worktree runs its own `npm ci`; nothing is shared but the git store.
- Run two dev servers side by side with different ports (`npm run dev -- --port 5174`).
- **Tests never touch the real Steam network.** Unit tests stub `fetch`; Playwright
  routes `/api/servers` and `*.steamcontent.com`. Desktop tests read fixtures, never
  a real Steam folder. Live checks against Steam are manual and on purpose, never in CI.
- **Every PR gets a Netlify deploy preview**: that is the place for a real run
  against Steam before merging. Production deploys only from `main`.
- Dependabot opens grouped weekly update PRs; they go through CI like any other.
