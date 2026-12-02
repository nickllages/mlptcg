# Creates the private "upload key" that signs Harmony Deck Lab for Google Play.
# You choose the password; keytool asks for it below. Keep the .jks file and password safe:
# losing them means asking Google to reset your upload key. Neither file goes to GitHub.
$ErrorActionPreference = "Stop"
$mobile = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$keyDir = Join-Path $env:USERPROFILE "HarmonyDeckLab-signing"
New-Item -ItemType Directory -Force $keyDir | Out-Null
$jks = Join-Path $keyDir "upload-key.jks"
if (Test-Path $jks) { Write-Host "An upload key already exists at $jks"; exit 0 }
$jdk = Get-ChildItem "C:\Program Files\Microsoft" -Directory -Filter "jdk-21*" | Select-Object -First 1 -ExpandProperty FullName
$keytool = Join-Path $jdk "bin\keytool.exe"
Write-Host "Creating $jks. You'll be asked for a password (at least 6 characters) and your name/organisation."
& $keytool -genkeypair -v -keystore $jks -alias upload -keyalg RSA -keysize 2048 -validity 10000
if ($LASTEXITCODE -ne 0) { throw "keytool failed" }
$pw = Read-Host "Type the same keystore password again so Gradle can sign builds" -AsSecureString
$plain = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($pw))
@"
storeFile=$($jks -replace '\\','/')
storePassword=$plain
keyAlias=upload
keyPassword=$plain
"@ | Set-Content (Join-Path $mobile "android\keystore.properties") -Encoding ascii
Write-Host "Done. Release builds (npm run android:bundle) will now be signed. Back up $keyDir somewhere safe."
