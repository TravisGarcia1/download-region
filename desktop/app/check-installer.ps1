# Installs the direct-download installer for this Windows account, starts the app once, then
# uninstalls it, and fails if any step leaves Windows in the wrong state. Run from the repo root on
# a throwaway Windows machine, such as CI, after `npx tauri build --bundles nsis` in desktop/app.
$ErrorActionPreference = "Stop"

$config = Get-Content desktop/app/tauri.conf.json -Raw | ConvertFrom-Json
$name = $config.productName
$uninstallKey = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$name"
$runKey = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run"
$settings = Join-Path $env:LOCALAPPDATA "$($config.identifier)\settings.json"

$setup = Get-ChildItem desktop/target/release/bundle/nsis/*-setup.exe | Select-Object -First 1
$install = Start-Process $setup.FullName -ArgumentList "/S" -Wait -PassThru
if ($install.ExitCode -ne 0) { throw "The installer exited with code $($install.ExitCode)." }

$installed = Get-ItemProperty $uninstallKey
if ($installed.DisplayVersion -ne $config.version) {
  throw "Windows lists version $($installed.DisplayVersion), not $($config.version)."
}
$dir = $installed.InstallLocation.Trim('"')
$exe = Join-Path $dir $installed.MainBinaryName
if (-not (Test-Path $exe)) { throw "The installer did not put the app at $exe." }
if (-not (Test-Path (Join-Path $dir "THIRD-PARTY-NOTICES.txt"))) { throw "The installer did not put THIRD-PARTY-NOTICES.txt in $dir." }

$app = Start-Process $exe -ArgumentList "--background" -PassThru
Start-Sleep -Seconds 15
if ($app.HasExited) { throw "The app exited with code $($app.ExitCode) within 15 seconds." }
if (-not (Test-Path $settings)) { throw "The app did not save its settings to $settings." }
$command = (Get-ItemProperty $runKey).$name
if ($command -ne "`"$exe`" --background") {
  throw "Start with Windows holds '$command', not '`"$exe`" --background'."
}
Stop-Process -Id $app.Id
$app.WaitForExit()

# The uninstaller copies itself to a temp folder and returns at once unless _?= keeps it in place.
# NSIS wants that path last and unquoted, even with spaces.
$uninstall = Start-Process (Join-Path $dir "uninstall.exe") -ArgumentList "/S", "_?=$dir" -Wait -PassThru
if ($uninstall.ExitCode -ne 0) { throw "The uninstaller exited with code $($uninstall.ExitCode)." }
if (Test-Path $uninstallKey) { throw "Windows still lists $name as installed." }
if (Test-Path $exe) { throw "The uninstaller left $exe." }
if (Test-Path (Join-Path $dir "THIRD-PARTY-NOTICES.txt")) { throw "The uninstaller left THIRD-PARTY-NOTICES.txt." }
if ($null -ne (Get-ItemProperty $runKey).$name) { throw "The uninstaller left the Start with Windows entry." }

Write-Host "Installed $name $($config.version) to $dir, started it, and uninstalled it cleanly."
