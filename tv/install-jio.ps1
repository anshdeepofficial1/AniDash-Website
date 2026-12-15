param(
  [Parameter(Mandatory=$true)][string]$Device,
  [Parameter(Mandatory=$true)][string]$Apk
)
$ErrorActionPreference = "Stop"
if (-not (Get-Command adb -ErrorAction SilentlyContinue)) {
  throw "Install official Android SDK Platform Tools and add adb to PATH: https://developer.android.com/tools/releases/platform-tools"
}
$Apk = (Resolve-Path -LiteralPath $Apk).Path
if ([IO.Path]::GetExtension($Apk) -ne ".apk") { throw "Supply the extracted APK, not the artifact ZIP." }
if ($Device -notmatch '^[0-9a-zA-Z.\-]+:[0-9]+$') { throw "Supply an authorized ADB network endpoint, e.g. 192.168.1.20:5555." }
& adb connect $Device
$state = (& adb -s $Device get-state 2>$null | Out-String).Trim()
if ($state -ne "device") { throw "ADB is unavailable or unauthorized. Stop here and use Jio's supported developer access. This script does not unlock firmware." }
Write-Host "Target device:"
& adb -s $Device shell getprop ro.product.model
& adb -s $Device shell getprop ro.build.version.release
& adb -s $Device shell getprop ro.product.cpu.abilist
& adb -s $Device shell getprop ro.build.display.id
& adb -s $Device shell dumpsys webviewupdate
if ((Read-Host "Install AniDash Go TV on this device? Type YES") -cne "YES") { return }
& adb -s $Device install -r $Apk
if ($LASTEXITCODE -ne 0) { throw "Android rejected the APK. Read the installer error; do not disable device protections." }
& adb -s $Device shell am start -n com.anidash.go.tv/.MainActivity
if ($LASTEXITCODE -ne 0) { throw "APK installation succeeded but activity launch failed." }
