param(
  [Parameter(Mandatory=$true)][string]$JdkPath,
  [Parameter(Mandatory=$true)][string]$AndroidSdk,
  [Parameter(Mandatory=$true)][string]$Keystore,
  [Parameter(Mandatory=$true)][string]$PasswordFile,
  [string]$OutputApk = 'liusheng-android-v1.1.0.apk',
  [string]$BuildCache
)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
$env:JAVA_HOME = (Resolve-Path -LiteralPath $JdkPath).Path
$env:ANDROID_HOME = (Resolve-Path -LiteralPath $AndroidSdk).Path
$env:Path = $env:JAVA_HOME + '\bin;' + $env:Path
if ($BuildCache) {
  $cacheRoot = [IO.Path]::GetFullPath($BuildCache)
  $env:GRADLE_USER_HOME = Join-Path $cacheRoot 'gradle-cache'
  $env:ANDROID_USER_HOME = Join-Path $cacheRoot 'user'
}
$keyFile = (Resolve-Path -LiteralPath $Keystore).Path
$secretFile = (Resolve-Path -LiteralPath $PasswordFile).Path
$apkPath = [IO.Path]::GetFullPath($OutputApk)
$androidRoot = Join-Path $projectRoot 'apps/web/android'
[IO.File]::WriteAllText((Join-Path $androidRoot 'local.properties'), ('sdk.dir=' + $env:ANDROID_HOME.Replace('\','/').Replace(':','\:') + "`n"))
Push-Location $projectRoot
try {
  & npm.cmd run build:android
  if ($LASTEXITCODE -ne 0) { throw 'Web build or Capacitor sync failed' }
  & (Join-Path $androidRoot 'gradlew.bat') -p $androidRoot assembleRelease lint --console=plain
  if ($LASTEXITCODE -ne 0) { throw 'Android build or lint failed' }
  $buildTools = Join-Path $env:ANDROID_HOME 'build-tools/36.0.0'
  $unsigned = Join-Path $androidRoot 'app/build/outputs/apk/release/app-release-unsigned.apk'
  $aligned = Join-Path $androidRoot 'app/build/outputs/apk/release/app-release-aligned.apk'
  & (Join-Path $buildTools 'zipalign.exe') -P 16 -f 4 $unsigned $aligned
  if ($LASTEXITCODE -ne 0) { throw 'APK alignment failed' }
  & (Join-Path $buildTools 'apksigner.bat') sign --ks $keyFile --ks-key-alias journal --ks-pass "file:$secretFile" --v4-signing-enabled false --out $apkPath $aligned
  if ($LASTEXITCODE -ne 0) { throw 'APK signing failed' }
  & (Join-Path $buildTools 'apksigner.bat') verify --verbose --print-certs $apkPath
  if ($LASTEXITCODE -ne 0) { throw 'APK signature verification failed' }
  Get-FileHash -LiteralPath $apkPath -Algorithm SHA256
} finally { Pop-Location }
