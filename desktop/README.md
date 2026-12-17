# Download Region for Windows

A tray app that keeps Steam's Download Region on the region that measures fastest from your own
connection. `engine/` measures and changes the setting, `app/` is the tray app (Tauri 2) and its
window, and `download-region.exe` is a command-line test tool built on the same engine.

## What the tray app does

- Starts with Windows (a setting) and sits in the tray. Closing the window keeps it running;
  Quit in the tray menu stops it.
- Checks a few minutes after it starts, then every 12 hours by default (6 hours, daily or only
  when asked are the other choices). A scheduled check waits 15 minutes while Steam downloads, a
  game runs, or Steam's log cannot be read.
- When another region is clearly faster and Steam is closed, it switches silently. When Steam is
  open, it shows a notification once and offers "Restart Steam on <region>" in its window. "Not
  now" stops the reminders for that region for a day, and the switch then happens the next time
  Steam is closed, if the reading is under 12 hours old.
- It remembers its settings and the last check in `%LOCALAPPDATA%\com.downloadregion.app`. Nothing is
  sent anywhere except the requests to Steam's own servers that a check makes.

## What Steam does with the region

Checked on 2026-12-17 by reading `config.vdf` and `logs\content_log.txt` on a real Windows
install, whose log covers Steam clients from April to December 2026:

- Your choice lives in `Steam\config\config.vdf` as `CellIDServerOverride`, inside
  `InstallConfigStore > Software > Valve > Steam`. Steam's own location guess sits next to it as
  `CurrentCellID`. Steam used the chosen region, not its guess.
- Steam reads the setting only when it starts. In the content log, the region Steam asks for
  (`CellID N`) changed only right after a restart.
- The setting really changes the servers: with Hong Kong chosen, Steam downloaded from Hong Kong
  caches.
- While running, Steam rewrites `config.vdf` many times a minute, so the file can only be changed
  while Steam is closed.
- A download in progress picked up where it left off after Steam restarted (the log's byte
  counter carried over).

None of this is documented by Valve, so a Steam update could change it.

## How the engine decides

1. It asks Steam's public server directory, from your connection, which servers each region would
   use. Steam's client starts with the highest-priority servers in that list, and so does the
   test, up to 4 per region. That includes in-ISP caches that only your connection is offered.
2. It pings every region, then downloads real public game chunks from the 3 closest regions and
   from the one Steam uses now. Each region gets up to 50 MB or 6 seconds (150 MB or 10 seconds
   with `--heavy`), over 4 to 32 connections, and the first second of ramp-up is left out.
3. Speeds within 15% of the top count as a tie and go to the closer region.
4. It recommends a switch only when another region is at least 25% faster than the current one in
   the same run. While Steam is closed the app may switch on its own. While Steam is open it asks
   first, because switching restarts Steam. It never interrupts a running game.

How it changes the setting:

- Before the first change it keeps a copy of your original file as
  `config.vdf.downloadregion-backup`. `download-region restore` puts back the region you had then,
  and leaves every other setting as Steam has it now.
- It edits only a plain-number region value, refuses a `config.vdf` it cannot parse, writes to a
  temporary file and swaps it in, then reads the value back.
- It never restarts Steam while a game runs, or when Steam's log cannot be read to tell. When
  Steam is slow to close (it may be asking you something), it waits, and it always reopens Steam.
- It refuses to change anything from a window run as administrator, because Steam and every game
  it starts would then run with admin rights too. With UAC turned off, Windows runs every program
  as administrator, so the tool refuses there until UAC is back on.

## Limits

- Far regions are only pinged in a normal run. Their download speed is not measured.
- A test while Steam is downloading measures spare capacity, not each region's full speed.
- Steam spreads one download over many servers at once. The test measures the servers Steam tries
  first for each region, not Steam's exact mix.
- Back-to-back runs on one line differ by up to about 25%, which is why a switch needs a 25% gain.
- Each run downloads up to about 200 MB (600 MB with `--heavy`).
- Windows only.

## Try it

Every pull request that touches `desktop/` builds both programs on GitHub Actions: the
`download-region-windows` artifact holds the test tool and `download-region-app-windows` holds
the tray app (on the Desktop workflow run). They are unsigned and unpackaged, so Windows may warn
before running them. The tray app needs WebView2, which Windows 10 and 11 include.

```text
download-region status          Steam's region setting, what Steam is doing, speeds it logged
download-region test [--heavy]  Measure the closest regions and the one Steam uses now
download-region set <cell>      Switch region; asks before restarting Steam
download-region restore         Put back the region you had before the first switch
download-region regions         List regions and their cell numbers
```

## Develop

Needs Rust (`rust-toolchain.toml` pins the version) and the repo's Node setup for the window.

```sh
npm ci
npm run desktop:ui        # builds the window into desktop/app/dist, which the app embeds
cd desktop
cargo test
cargo clippy --all-targets -- -D warnings
cargo fmt --check
cargo run -p downloadregion-app
```

Every build, debug or release, embeds `dist`, so run `npm run desktop:ui` again after changing the
window. Debug builds never register themselves to start with Windows.

Tests never touch a real Steam folder or Steam's servers. They read the fixtures in
`engine/tests/fixtures`. The region and chunk lists come from `shared/steam.json`, which the
website uses too.
