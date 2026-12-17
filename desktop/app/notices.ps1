# Writes desktop/target/THIRD-PARTY-NOTICES.txt: the licenses of the Rust crates built into the
# app, then of the npm packages and the font its window bundles. pack.ps1 and the installer
# (tauri.notices.conf.json) put it next to the app. Run from the repo root after `npm ci`, with
# cargo-about installed.
$ErrorActionPreference = "Stop"
$PSNativeCommandUseErrorActionPreference = $true

$out = "desktop/target/THIRD-PARTY-NOTICES.txt"
New-Item -ItemType Directory -Force desktop/target | Out-Null
cargo about generate --fail --workspace --manifest-path desktop/Cargo.toml `
  --config desktop/about.toml --output-file $out desktop/about.hbs

$window = foreach ($name in "zod", "tailwindcss") {
  $package = Get-Content "node_modules/$name/package.json" -Raw | ConvertFrom-Json
  @{
    Title = "$name $($package.version), $($package.license), https://www.npmjs.com/package/$name"
    License = "node_modules/$name/LICENSE"
  }
}
$window += @{ Title = "Archivo font, SIL Open Font License 1.1"; License = "src/fonts/OFL.txt" }
foreach ($item in $window) {
  Add-Content $out "`n$("-" * 80)`n$($item.Title), in the app's window:`n"
  Add-Content $out (Get-Content $item.License -Raw)
}
