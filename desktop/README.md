# Download Region for Windows

A tray app that keeps Steam's Download Region on the region that measures fastest from your own
connection. `engine/` measures and changes the setting, `app/` is the tray app (Tauri 2) and its
window, and `download-region.exe` is a command-line test tool built on the same engine.

## What the tray app does

- Starts with Windows (a setting) and sits in the tray. Closing the window keeps it running;
  Quit in the tray menu stops it.
- Checks a few minutes after it starts, then every 12 hours by default (6 hours, daily or only
  when asked are the other choices). A scheduled check waits 15 minutes while Steam downloads, a
  game runs, Steam's log cannot be read, or Windows marks the connection as metered. It also tries
  again after 15 minutes when no region answers, as right after the PC wakes up.
- When a region tests at least 20% faster, the setting "When a region tests at least 20% faster"
  decides what happens:
  - Switch if Steam is closed, otherwise ask me (the default): while Steam is closed it switches
    silently. While Steam is open it shows a notification once and offers "Switch to <region>" in
    its window, which restarts Steam. "Not now" stops the reminders for that region for a day, and
    the switch then happens the next time Steam is closed, if the reading is under 12 hours old.
  - Switch the next time Steam is closed: no notification, no prompt. The switch happens the next
    time Steam is closed, under the same 12-hour rule.
  - Show it here, but don't switch: the window shows the faster region and a switch button, and
    nothing changes on its own.
- When another region comes out on top by less than that, the window recommends staying on the
  current one and says why. A button switches anyway. Nothing switches by itself.
- The window draws every region's last reading as a lane, or on a world map, with an arrow on the
  region it recommends. Hover a lane or a dot for its speed and response time.
- It never restarts Steam without a click, and never during a game.
- After its first change, the window shows the region Steam used before and a button that restores
  it (or lets Steam pick again, when Steam had picked the region itself).
- Every setting stays adjustable in the window: the schedule, what to do when a region is faster,
  the heavier test, starting with Windows and automatic updates.
- It remembers its settings and the last check in `%LOCALAPPDATA%\com.downloadregion.app` (inside
  the Store package, Windows keeps that folder in the package's own data and removes it on
  uninstall). It sends nothing about you anywhere. A check talks only to Steam's own servers, and
  the direct download also asks downloadregion.com once a day whether a new version exists (see
  Updates).
- It opens and closes Steam through Steam's own `steam://open/main` and `steam://exit` links,
  passed to Explorer, so Steam never runs as this app's child. Inside the Store package a child
  would share the app's container, and a Store update of the app would close Steam with it.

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
2. It pings every region and gives each one that answers a short download of real public game
   chunks: up to 10 MB or 2 seconds. On a fast line that reads low, but it ranks regions in the
   same order as a longer test.
3. The 3 regions with the fastest short download, and the one Steam uses now, get the full test.
   Short speeds within 15% of the fastest count as a tie and go to the closer region. The full
   test takes up to 50 MB or 6 seconds (150 MB or 10 seconds with `--heavy`), over 4 to 32
   connections, with the first second of ramp-up left out.
4. The fastest region wins. Speeds within 10% of it count as a tie, and a tie goes to the fastest of
   the regions that answer within 5 ms of the quickest one in it.
5. It recommends a switch only when another region is at least 20% faster than the current one in
   the same run. While Steam is closed the app may switch on its own. While Steam is open it asks
   first, because switching restarts Steam. It never interrupts a running game.
   A speed marked "+" hit the data limit and counts the ramp-up, which costs a farther region more.
   So it leaves a current region with one only for another "+" region that doesn't answer sooner.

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

- Only the full test decides a switch. A region outside the fastest 3 short downloads gets no
  full test in that run.
- A test while Steam is downloading may read lower than each region's full speed.
- Steam spreads one download over many servers at once. The test measures the servers Steam tries
  first for each region, not Steam's exact mix.
- Back-to-back runs on one line differ by up to about 25%, which is why a switch needs a clear
  gain. 20% is a trade-off: on modelled networks, 25% more often kept a region that really was
  slower, and 15% more often switched for nothing.
- Each run downloads up to about 440 MB (840 MB with `--heavy` or the heavier-test setting): 24
  regions at up to 10 MB, plus 4 full tests.
- Windows only.

## Try it

Every pull request that touches `desktop/` builds both programs on GitHub Actions: the
`download-region-windows` artifact holds the test tool and `download-region-app-windows` holds
the tray app, its installer (`Download Region_<version>_x64-setup.exe`) and the Store package (on
the Desktop workflow run). They are unsigned, so Windows may warn before running them. The tray app needs WebView2, which Windows 10 and 11 include.

```text
download-region status          Steam's region setting, what Steam is doing, speeds it logged
download-region test [--heavy]  Measure every region and the one Steam uses now
download-region set <cell>      Switch region; asks before restarting Steam
download-region restore         Restore the region you had before the first switch
download-region regions         List regions and their cell numbers
```

## Store package

`app/msix/` holds the package manifest, its images and `pack.ps1`, which CI runs on every build to
make `DownloadRegion.msix` and its unpacked layout. The Store signs MSIX packages for free, so
nothing here is signed.

Inside the package, starting with Windows uses the manifest's startup task (Windows' own Startup
apps list, where the user can turn it off), and notifications come from the package. Outside the
package the app uses the current user's Run key (never the all-users key, even when run as
administrator) and Tauri's notifications. If someone turns the startup entry off in Task Manager or
Windows Settings, the app leaves it off and unticks its own setting; ticking it again turns it back
on. The uninstaller removes the Run key value.

To try the package before the Store: turn on Developer Mode in Windows Settings, unzip the CI
artifact, and in PowerShell run `Add-AppxPackage -Register .\msix\layout\AppxManifest.xml`.
`Get-AppxPackage Plainworks.DownloadRegion | Remove-AppxPackage` removes it.

The manifest's `Identity` and `PublisherDisplayName` are the values Partner Center shows under
Product identity for the reserved name Download Region (publisher Plainworks, Store ID
9NLQ8JFHDS8L, as of 2026-12-17).

## Third-party notices

`app/write-notices.ts` writes `THIRD-PARTY-NOTICES.txt`: our own license, then every license file
(`LICENSE*`, `COPYING*`, `NOTICE*`) of each Rust crate that `cargo tree` compiles for Windows,
copied as the crate ships it, then those of the npm packages and the font the window bundles. CI
runs it before each build, and the Store package and the installer put the file next to the app.

- A crate published without a license file stops the script. Copy its license from the crate's
  repository at the published commit (`.cargo_vcs_info.json` names it) into
  `app/notices/<crate>.txt`.
- When the window starts bundling another npm package, add it to `windowPackages` in the script.

## Updates

- Store builds: the Microsoft Store installs updates, and the window says so.
- The direct download (the installer): once a day it fetches
  `https://downloadregion.com/app/latest.json`, which `public/_redirects` sends on to the
  `latest.json` attached to the newest GitHub release. Installed copies keep that address, so the
  files can move later without an app update. The address is fixed, so the request carries nothing
  about you or your PC beyond what any web request does: your IP address and a user agent naming
  the updater library. When a newer version is listed, it downloads the installer from that GitHub
  release and checks its minisign signature against the public key in `app/tauri.conf.json`,
  including the version the signature was made for, so an old release cannot be passed off as new.
- With "Install updates automatically" on (the default), the update installs quietly once the
  window is closed and no check or Steam restart is running. The installer restarts the app in the
  background. With it off, the window shows the new version and an install button.
- Debug builds never look for updates, and neither does a build whose `pubkey` in
  `tauri.conf.json` is empty.

### Releasing the direct download

The signing key protects every installed copy: whoever holds it and can publish a release can ship
code to every user, and if it is lost no update reaches them again. Setting it up, once:

1. On a trusted PC, run `npx @tauri-apps/cli@2.13.0 signer generate -w <path to downloadregion.key>`
   with a password. Keep the key file and password in a password manager plus an offline backup,
   never in Netlify or the repo. Put the public key it prints in `plugins.updater.pubkey` in
   `app/tauri.conf.json`.
2. In the repo's settings, create the environment `release`: deployment branches limited to
   `main`, Travis as required reviewer. Add `TAURI_SIGNING_PRIVATE_KEY` (the key file's contents)
   and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` as environment secrets, not repository secrets.

Each release:

1. Raise `version` in `app/tauri.conf.json` and merge to `main`.
2. Run the Release workflow on `main` from the Actions tab. It builds the installer in a job with no
   secrets and checks that it installs, starts and uninstalls.
3. Approve the Sign job. Only that job gets the key, and it runs nothing but the Tauri CLI from the
   lockfile, signing with `--app-version` so the app refuses the signature for any other version.
4. The Publish job checks the signature against the public key on `main` with minisign, writes
   `latest.json`, then tags the commit `v<version>` and publishes the installer, its `.sig` and
   `latest.json` as a GitHub release. Installed copies find it at their next daily check.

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
