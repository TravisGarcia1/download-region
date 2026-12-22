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
- Small focused commits and PRs, written as in "Commits and pull requests"
  below.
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

### Commits and pull requests

The repo is public: every commit, branch, PR and review comment is read by
strangers. Write for someone who knows the code but none of our chats.

- **The PR title becomes the commit on `main`.** We squash-merge only, so
  `main` gets one commit per PR, `<PR title> (#N)`. Titles follow
  [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/),
  `type(scope): summary`, and CI checks the format. Types: `feat`, `fix`,
  `perf`, `refactor`, `test`, `docs`, `build`, `ci`, `chore`, `revert`. A
  change that breaks saved settings, an API or the update path gets `!`
  (`feat(desktop)!: ...`) and a `BREAKING CHANGE:` line in the body. Rename
  a revert PR from GitHub's `Revert "..."` to `revert: <subject>`.
- **The summary is imperative, lowercase, no full stop, and the whole title
  stays under 72 characters.** It finishes the sentence "If merged, this
  will...": `fix(results): keep the ranking stable while a test runs`, not
  "Fixed", "Updates" or a list of nouns.
- **Commit bodies say why.** Wrap at 72. The diff shows what changed; the body
  gives the problem, why this approach, and what the code can't say. This is
  where history goes instead of comments. One logical change per commit.
  Trailers go last, one per line (`Co-Authored-By: ...`).
- **Push only after** format, lint, typecheck and the affected tests pass
  locally. Rewrite your own branch only before review starts; after that,
  add commits so the reviewer sees exactly what changed. Never force-push
  `main`.
- **One purpose per PR.** Aim for under about 400 changed lines, not counting
  lockfiles and generated files; split anything bigger into PRs that each
  merge on their own. Open it as a draft until checks pass and you have read
  your own diff.
- **The body follows `.github/pull_request_template.md`**: why, what changes,
  where to start reviewing and what feedback you want, how it was checked,
  what wasn't. Link issues with `Closes #N`. For a visible change, say what to
  look at on the deploy preview.
- **Say how AI was used.** A PR written with an AI agent says so in its body,
  and the agent's commits carry a `Co-Authored-By:` trailer naming it. A
  person stays accountable: every PR gets an independent review, and Travis
  owns what merges.
- **Nothing private in public text.** No secrets, personal email addresses,
  real IP addresses, home folder paths (`C:\Users\<name>`), speed results
  that show where someone lives, or screenshots of an account. Commits use a
  GitHub `noreply` address. Link an issue or quote a dated owner decision
  instead of "as discussed".
- **Merge** by squash once the review approves and CI is green; design
  changes also wait for Travis's OK. Merging through the API, pass
  `commit_title` as `<PR title> (#N)` and a `commit_message` with the PR's
  why in a few lines plus the trailers, not the branch's commit list, so the
  rule holds whatever the repo's squash default is. Delete the branch
  afterwards.
- **Answer every review comment** with the commit that addresses it or the
  reason it won't change.

### Worktrees and isolation

- **One task, one worktree, one branch, one PR.** Never edit in a checkout
  another task is using:
  `git fetch origin && git worktree add ../ssf-<topic> -b <type>/<topic> origin/main`.
  Remove it after merge: `git worktree remove ../ssf-<topic>`. Claude
  sessions use the `claude/` branch they are given.
- Each worktree runs its own `npm ci`; nothing is shared but the git store.
- Run two dev servers side by side with different ports (`npm run dev -- --port 5174`).
- **Tests never touch the real Steam network.** Unit tests stub `fetch`; Playwright
  routes `/api/servers` and `*.steamcontent.com`. Desktop tests read fixtures, never
  a real Steam folder. Live checks against Steam are manual and on purpose, never in CI.
- **Every PR gets a Netlify deploy preview**: that is the place for a real run
  against Steam before merging. Merging to `main` builds a branch deploy, not the
  live site.
- **The live site publishes from `release`, not `main`.** Commit nothing to `release`
  directly: fast-forward it to `main` with the commands under Deploy in the README,
  and never force that push. Each publish needs Travis's go. Batch merged changes and
  publish at most about 10 times a month. Each publish costs 15 Netlify credits of
  300 a month, shared by every site on the Netlify team, and all of them pause when
  the credits run out.
- Dependabot opens grouped weekly update PRs; they go through CI like any other.
