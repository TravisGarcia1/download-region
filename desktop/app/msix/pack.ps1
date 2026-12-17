# Builds the Store package from a release build. Run from the repo root on Windows with the
# Windows SDK installed, after `npm run desktop:ui` and
# `cargo build --release -p downloadregion-app` in desktop/.
$ErrorActionPreference = "Stop"
$PSNativeCommandUseErrorActionPreference = $true

$sdk = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\10.*\x64\makeappx.exe" |
  Sort-Object { [version]$_.Directory.Parent.Name } -Descending |
  Select-Object -First 1 -ExpandProperty DirectoryName
# The Store keeps the fourth part of a package version for itself, so it is always 0.
$version = (Get-Content desktop/app/tauri.conf.json -Raw | ConvertFrom-Json).version + ".0"
$out = "desktop/target/msix"
$layout = "$out/layout"

Remove-Item $out -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory "$layout/images" | Out-Null
Copy-Item desktop/target/release/download-region-app.exe $layout
Copy-Item desktop/app/msix/images/*.png "$layout/images"
(Get-Content desktop/app/msix/AppxManifest.xml -Raw).Replace('Version="0.0.0.0"', "Version=`"$version`"") |
  Set-Content "$layout/AppxManifest.xml" -NoNewline -Encoding utf8

& "$sdk/makepri.exe" createconfig /cf "$out/priconfig.xml" /dq en-US /o
& "$sdk/makepri.exe" new /pr $layout /cf "$out/priconfig.xml" /mn "$layout/AppxManifest.xml" /of "$layout/resources.pri" /o
& "$sdk/makeappx.exe" pack /d $layout /p "$out/DownloadRegion.msix" /o
