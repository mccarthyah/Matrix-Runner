#Requires -Version 5.1
<#
.SYNOPSIS
    Create the Neonfinity Android upload keystore (if needed) and store the
    release-signing secrets in GitHub.

.DESCRIPTION
    The Android workflow (.github/workflows/android.yml) builds a signed
    Play AAB only when these repository secrets exist:
      ANDROID_KEYSTORE_BASE64     base64 of the .keystore file
      ANDROID_KEYSTORE_PASSWORD   keystore (store) password
      ANDROID_KEY_ALIAS           key alias inside the keystore
      ANDROID_KEY_PASSWORD        only when the key password differs

    This script:
      1. checks that the GitHub CLI (gh) is installed and signed in,
      2. finds keytool and, if the keystore does not exist yet, generates
         it with alias "neonfinity" (the DN/certificate fields are just
         descriptive text - press Enter through the defaults if you like),
      3. verifies the password actually opens the keystore,
      4. base64-encodes the keystore and uploads the secrets with gh.

    Nothing is printed or logged except secret NAMES. The keystore file
    and passwords never leave this machine other than as GitHub Actions
    secrets. BACK UP the .keystore file and its password somewhere safe:
    Google Play will not accept a different upload key for the app later.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\set_android_signing_secrets.ps1

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\set_android_signing_secrets.ps1 -KeystorePath D:\Keys\neonfinity.keystore
#>
[CmdletBinding()]
param(
    [string]$Repo = "mccarthyah/Matrix-Runner",
    [string]$KeystorePath = (Join-Path (Get-Location) "neonfinity.keystore"),
    [string]$Alias = "neonfinity"
)

$ErrorActionPreference = "Stop"

function Read-SecretText([string]$Prompt) {
    $secure = Read-Host $Prompt -AsSecureString
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}

function Find-Keytool {
    $candidates = @()
    if ($env:JAVA_HOME) { $candidates += (Join-Path $env:JAVA_HOME "bin\keytool.exe") }
    $candidates += "C:\Program Files\Android\Android Studio\jbr\bin\keytool.exe"
    $candidates += "C:\Program Files\Java\jdk-17\bin\keytool.exe"
    # A user-local JDK install, as used by some build setups.
    $candidates += (Join-Path $env:LOCALAPPDATA "AstralBoomBuild\jdk-17.0.21.1+2\bin\keytool.exe")
    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path $candidate)) { return $candidate }
    }
    $onPath = Get-Command keytool.exe -ErrorAction SilentlyContinue
    if ($onPath) { return $onPath.Source }
    return $null
}

function Invoke-GhSecret([string]$Name, [string]$Value) {
    gh secret set $Name --repo $Repo --body $Value
    if ($LASTEXITCODE -ne 0) { throw "gh failed to set secret $Name" }
    Write-Host "  set $Name"
}

# ---------------------------------------------------------------- 1. gh CLI
if (-not (Get-Command gh -ErrorAction SilentlyContinue)) {
    throw "GitHub CLI (gh) not found. Install it from https://cli.github.com, then run: gh auth login"
}
gh auth status *> $null
if ($LASTEXITCODE -ne 0) { throw "gh is not signed in. Run: gh auth login" }
Write-Host "GitHub CLI signed in; target repo: $Repo"

# ------------------------------------------------------- 2. keystore (make)
$password = $null
if (Test-Path $KeystorePath) {
    Write-Host "Using existing keystore: $KeystorePath"
    $password = [SECURITY_DATA] "Keystore password"
} else {
    $keytool = Find-Keytool
    if (-not $keytool) {
        throw "keytool not found. Install a JDK 17 (or Android Studio) and re-run, or create the keystore first and pass -KeystorePath."
    }
    Write-Host "No keystore at $KeystorePath - generating one with keytool:"
    Write-Host "  $keytool"
    $password = [SECURITY_DATA] "Choose a keystore password"
    $confirm  = Read-SecretText "Re-enter the password"
    if ($password -ne $confirm) { throw "Passwords do not match." }
    if ($password.Length -lt 6) { throw "keytool requires a password of at least 6 characters." }

    Write-Host "Certificate fields (descriptive only - Enter accepts the default):"
    $cn      = Read-Host "  Your name        [Neonfinity]"
    $org     = Read-Host "  Organization     [Veloce Digital Canada]"
    $city    = Read-Host "  City             [London]"
    $state   = Read-Host "  State/Province   [Ontario]"
    $country = Read-Host "  Country code     [CA]"
    if (-not $cn)      { $cn = "Neonfinity" }
    if (-not $org)     { $org = "Veloce Digital Canada" }
    if (-not $city)    { $city = "London" }
    if (-not $state)   { $state = "Ontario" }
    if (-not $country) { $country = "CA" }
    $dname = "CN=$cn, O=$org, L=$city, ST=$state, C=$country"

    & $keytool -genkeypair -v -keystore $KeystorePath -alias $Alias `
        -keyalg RSA -keysize 2048 -validity 10000 `
        -storepass $password -keypass $password -dname $dname
    if ($LASTEXITCODE -ne 0) { throw "keytool failed to create the keystore." }
    Write-Host "Created $KeystorePath (alias: $Alias)"
    Write-Host "BACK THIS FILE AND ITS PASSWORD UP NOW (password manager / encrypted backup)."
}

# ------------------------------------------------- 3. verify the password
$keytool = Find-Keytool
if ($keytool) {
    & $keytool -list -keystore $KeystorePath -alias $Alias -storepass $password *> $null
    if ($LASTEXITCODE -ne 0) {
        throw "That password does not open alias '$Alias' in $KeystorePath - no secrets were changed."
    }
    Write-Host "Password verified against the keystore."
} else {
    Write-Warning "keytool not found; skipping password verification."
}

# ------------------------------------------------------------ 4. set secrets
Write-Host "Uploading secrets to $Repo ..."
$base64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes($KeystorePath))
Invoke-GhSecret "ANDROID_KEYSTORE_BASE64" $base64
Invoke-GhSecret "ANDROID_KEYSTORE_PASSWORD" $password
Invoke-GhSecret "ANDROID_KEY_ALIAS" $Alias

$answer = Read-Host "Is the KEY password different from the keystore password? [y/N]"
if ($answer -match '^(y|yes)$') {
    $keyPassword = [SECURITY_DATA] "Key password"
    Invoke-GhSecret "ANDROID_KEY_PASSWORD" $keyPassword
}

Write-Host ""
Write-Host "Secrets now on $Repo`:"
gh secret list --repo $Repo
Write-Host ""
Write-Host "Next: GitHub > Actions > Android > Run workflow - it will now also"
Write-Host "produce the signed release AAB for Google Play."
