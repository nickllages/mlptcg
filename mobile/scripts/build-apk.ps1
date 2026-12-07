# Builds the Android app from the current website files: the installable APK offered on the Download page and the
# Play Store bundle, both into mobile/dist. Raise versionCode/versionName in android/app/build.gradle first.
# Then run python scripts/publish_update.py: the website gets the new MLPTCG.apk, and installed apps older than it
# show "A new version of the MLPTCG app is available" with a Download button.
# The APK is signed with this PC's debug key, so updates install over earlier downloads only when built on this PC.
$ErrorActionPreference = "Stop"
$mobile = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$repo = Split-Path -Parent $mobile
Set-Location $repo; python scripts\build_site.py | Out-Null
Set-Location $mobile; node scripts\copy-web.js | Out-Null; npx cap sync android 2>&1 | Select-Object -Last 1
Set-Location (Join-Path $mobile "android")
# Start from fresh files: Gradle otherwise updates the old APK in place and keeps removed files' space inside it.
Remove-Item app\build\outputs\apk, app\build\outputs\bundle -Recurse -Force -ErrorAction SilentlyContinue
.\gradlew.bat assembleDebug bundleRelease --console=plain -q
if ($LASTEXITCODE -ne 0) { throw "Gradle build failed" }
$meta = (Get-Content app\build\outputs\apk\debug\output-metadata.json -Raw | ConvertFrom-Json).elements[0]
$dist = Join-Path $mobile "dist"; New-Item -ItemType Directory -Force $dist | Out-Null
$name = "MLPTCG-$($meta.versionName)"
Copy-Item app\build\outputs\apk\debug\app-debug.apk (Join-Path $dist "$name-test.apk") -Force
Copy-Item app\build\outputs\bundle\release\app-release.aab (Join-Path $dist "$name-unsigned.aab") -Force
# Read by scripts/build_site.py for update.json, so installed apps know a newer APK is out.
@{code = $meta.versionCode; name = $meta.versionName} | ConvertTo-Json -Compress | Set-Content (Join-Path $dist "$name-test.json") -Encoding ascii
"Built $name-test.apk (versionCode $($meta.versionCode)) in $dist"
