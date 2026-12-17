# Signs the Store package with a throwaway certificate, installs it, starts the app inside its
# package, then removes the app and the certificate again. Run from the repo root in an elevated
# Windows PowerShell on a throwaway Windows machine, such as CI, after pack.ps1. The Store signs
# the real package, so this certificate never leaves the machine.
$ErrorActionPreference = "Stop"

$manifest = [xml](Get-Content desktop/app/msix/AppxManifest.xml -Raw)
$identity = $manifest.Package.Identity
$appId = $manifest.Package.Applications.Application.Id
$identifier = (Get-Content desktop/app/tauri.conf.json -Raw | ConvertFrom-Json).identifier
$sdk = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\10.*\x64\signtool.exe" |
  Sort-Object { [version]$_.Directory.Parent.Name } -Descending |
  Select-Object -First 1 -ExpandProperty DirectoryName

$cert = New-SelfSignedCertificate -Type Custom -KeyUsage DigitalSignature `
  -CertStoreLocation Cert:\CurrentUser\My -Subject $identity.Publisher `
  -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.3", "2.5.29.19={text}")
$publicCert = Join-Path $env:TEMP "check-package.cer"
$package = Join-Path $env:TEMP "DownloadRegion-signed.msix"
try {
  Export-Certificate -Cert $cert -FilePath $publicCert | Out-Null
  Import-Certificate -FilePath $publicCert -CertStoreLocation Cert:\LocalMachine\TrustedPeople | Out-Null

  Copy-Item desktop/target/msix/DownloadRegion.msix $package
  & "$sdk\signtool.exe" sign /fd SHA256 /sha1 $cert.Thumbprint /s My $package
  if ($LASTEXITCODE -ne 0) { throw "signtool exited with code $LASTEXITCODE." }

  Add-AppxPackage -Path $package
  $installed = Get-AppxPackage -Name $identity.Name
  if ($null -eq $installed) { throw "Windows does not list $($identity.Name) after installing it." }
  $family = $installed.PackageFamilyName
  $notices = Join-Path $installed.InstallLocation "THIRD-PARTY-NOTICES.txt"
  if (-not (Test-Path $notices)) { throw "The package has no $notices." }

  Start-Process "shell:AppsFolder\$family!$appId"
  Start-Sleep -Seconds 15
  $app = Get-Process download-region-app -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -like "$($installed.InstallLocation)\*" }
  if ($null -eq $app) { throw "The app was not running from its package 15 seconds after it started." }
  # Inside a package, Windows keeps the app's AppData writes in the package's own folder.
  $settings = Join-Path $env:LOCALAPPDATA "Packages\$family\LocalCache\Local\$identifier\settings.json"
  if (-not (Test-Path $settings)) { throw "The packaged app did not save its settings to $settings." }
  $app | Stop-Process

  Remove-AppxPackage -Package $installed.PackageFullName
  if ($null -ne (Get-AppxPackage -Name $identity.Name)) { throw "Windows still lists $($identity.Name)." }
  Write-Host "Installed $($installed.PackageFullName), started it from its package, and removed it."
} finally {
  # Runs on failure too, so the throwaway certificate is never left trusted.
  Get-AppxPackage -Name $identity.Name | Remove-AppxPackage -ErrorAction Continue
  Remove-Item "Cert:\LocalMachine\TrustedPeople\$($cert.Thumbprint)", "Cert:\CurrentUser\My\$($cert.Thumbprint)" -ErrorAction Continue
  Remove-Item $publicCert, $package -ErrorAction SilentlyContinue
}
