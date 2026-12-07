#Requires -Version 5.1
<#
.SYNOPSIS
Creates the exportable code-signing cert CI uses to sign Refract releases (spec 146, #1808).

.DESCRIPTION
Run it yourself in Windows PowerShell 5.1: no agent may run it with a real password or read the PFX.
It prompts for the PFX password (hidden, twice), exports the PFX, the public .cer, a base64 copy of the
PFX and a thumbprint summary next to -PfxPath, removes the cert from Cert:\CurrentUser\My, and prints
the commands you still run by hand. Secret values are written to files, never to the console.

.EXAMPLE
powershell -NoProfile -File scripts\new-signing-cert.ps1 -PfxPath "$env:TEMP\scratch\signing-cert\refract-ci-codesign.pfx"
#>
param(
    [string]$PfxPath = (Join-Path $env:TEMP 'scratch\signing-cert\refract-ci-codesign.pfx'),
    [ValidatePattern('^[\w.-]+/[\w.-]+$')]
    [string]$Repository = 'stuarthopwood/refract'
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3.0

$Subject = 'CN=Stuart Hopwood (Refract CI Code Signing)'
$CodeSigningEku = '1.3.6.1.5.5.7.3.3'
$MinPasswordLength = 16
$Marshal = [System.Runtime.InteropServices.Marshal]

# A PFX or its base64 inside a git checkout could be committed by accident.
function Assert-OutsideGitCheckout([string]$Directory) {
    for ($dir = $Directory; $dir; $dir = Split-Path -Path $dir -Parent) {
        if (Test-Path -LiteralPath (Join-Path $dir '.git')) {
            throw "Refusing to write key material inside a git checkout ($dir). Pass a -PfxPath under `$env:TEMP\scratch."
        }
    }
}

# Compares code unit by code unit in unmanaged memory so neither password becomes a managed string.
function Test-SameSecret([securestring]$First, [securestring]$Second) {
    if ($First.Length -ne $Second.Length) { return $false }
    $a = $Marshal::SecureStringToBSTR($First)
    $b = $Marshal::SecureStringToBSTR($Second)
    try {
        for ($i = 0; $i -lt $First.Length; $i++) {
            if ($Marshal::ReadInt16($a, $i * 2) -ne $Marshal::ReadInt16($b, $i * 2)) { return $false }
        }
        return $true
    } finally {
        $Marshal::ZeroFreeBSTR($a)
        $Marshal::ZeroFreeBSTR($b)
    }
}

function Read-ConfirmedPassword {
    while ($true) {
        $first = Read-Host -Prompt "PFX password (at least $MinPasswordLength characters)" -AsSecureString
        if ($first.Length -lt $MinPasswordLength) {
            Write-Host "Too short: use at least $MinPasswordLength characters." -ForegroundColor Yellow
            continue
        }
        $second = Read-Host -Prompt 'Repeat the PFX password' -AsSecureString
        if (Test-SameSecret $first $second) {
            $second.Dispose()
            return $first
        }
        $first.Dispose()
        $second.Dispose()
        Write-Host 'The passwords differ; try again.' -ForegroundColor Yellow
    }
}

# New-SelfSignedCertificate takes its own EKU from -Type, so the result is checked rather than assumed.
function Assert-CodeSigningOnly($Cert) {
    $ekuExt = @($Cert.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.37' })
    $bcExt = @($Cert.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.19' })
    if ($ekuExt.Count -ne 1 -or $bcExt.Count -ne 1) { throw 'The cert lacks the expected EKU or basic-constraints extension.' }
    $x509 = 'System.Security.Cryptography.X509Certificates'
    $eku = New-Object "$x509.X509EnhancedKeyUsageExtension" -ArgumentList $ekuExt[0], $ekuExt[0].Critical
    $usages = @($eku.EnhancedKeyUsages | ForEach-Object { $_.Value })
    if ($usages.Count -ne 1 -or $usages[0] -ne $CodeSigningEku) { throw "The cert's EKU is not code signing only: $($usages -join ', ')" }
    $bc = New-Object "$x509.X509BasicConstraintsExtension" -ArgumentList $bcExt[0], $bcExt[0].Critical
    if ($bc.CertificateAuthority) { throw 'The cert is a CA; expected CA:false.' }
    $rsa = [System.Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPublicKey($Cert)
    if ($rsa.KeySize -ne 3072) { throw "The RSA key is $($rsa.KeySize) bits; expected 3072." }
}

function Get-Sha256Hex([byte[]]$Bytes) {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try { return ([BitConverter]::ToString($sha.ComputeHash($Bytes)) -replace '-', '').ToLowerInvariant() }
    finally { $sha.Dispose() }
}

function Format-Quoted([string]$Text) { "'" + $Text.Replace("'", "''") + "'" }

if (-not (Get-Command New-SelfSignedCertificate -ErrorAction SilentlyContinue)) {
    throw 'New-SelfSignedCertificate is missing. Run this in Windows PowerShell 5.1 (powershell.exe), not pwsh.'
}

$pfx = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($PfxPath)
if ([IO.Path]::GetExtension($pfx) -ne '.pfx') { throw "-PfxPath must end in .pfx: $pfx" }
$folder = Split-Path -Path $pfx -Parent
$stem = Join-Path $folder ([IO.Path]::GetFileNameWithoutExtension($pfx))
$cerPath = "$stem.cer"
$base64Path = "$pfx.base64.txt"
$summaryPath = "$stem.thumbprints.txt"

Assert-OutsideGitCheckout $folder
foreach ($path in @($pfx, $cerPath, $base64Path, $summaryPath)) {
    if (Test-Path -LiteralPath $path) { throw "Refusing to overwrite $path. Delete the old files or pass another -PfxPath." }
}
New-Item -ItemType Directory -Path $folder -Force | Out-Null

$password = Read-ConfirmedPassword

# Only files this run created are tracked, so a failure never deletes a pre-existing file.
$created = New-Object System.Collections.Generic.List[string]

# The key files must not be readable by other local users.
function Protect-KeyFile([string]$Path) {
    $acl = Get-Acl -LiteralPath $Path
    $acl.SetAccessRuleProtection($true, $false)
    foreach ($rule in @($acl.Access)) { [void]$acl.RemoveAccessRule($rule) }
    $me = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule -ArgumentList $me, 'FullControl', 'Allow'))
    Set-Acl -LiteralPath $Path -AclObject $acl
}

try {
    $cert = $null
    try {
        $cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject $Subject `
            -CertStoreLocation 'Cert:\CurrentUser\My' -KeyExportPolicy Exportable `
            -KeyAlgorithm RSA -KeyLength 3072 -HashAlgorithm SHA256 `
            -NotAfter (Get-Date).AddYears(5) -TextExtension @('2.5.29.19={critical}{text}ca=false')
        Assert-CodeSigningOnly $cert

        $created.Add($pfx)
        Export-PfxCertificate -Cert $cert -FilePath $pfx -Password $password `
            -ChainOption EndEntityCertOnly -CryptoAlgorithmOption AES256_SHA256 | Out-Null
        Protect-KeyFile $pfx
        $created.Add($cerPath)
        Export-Certificate -Cert $cert -FilePath $cerPath -Type CERT | Out-Null

        $reopened = @((Get-PfxData -FilePath $pfx -Password $password).EndEntityCertificates)
        if ($reopened.Count -ne 1 -or $reopened[0].Thumbprint -ne $cert.Thumbprint) { throw 'The exported PFX did not reopen with the password.' }
    } finally {
        $password.Dispose()
        if ($cert) {
            # A failed removal must not mask the original error, so it only warns.
            try {
                Remove-Item -LiteralPath "Cert:\CurrentUser\My\$($cert.Thumbprint)" -DeleteKey
            } catch {
                Write-Warning "Could not remove the cert $($cert.Thumbprint) from the store. Remove it by hand: Remove-Item Cert:\CurrentUser\My\$($cert.Thumbprint) -DeleteKey"
            }
        }
    }
    if (Test-Path -LiteralPath "Cert:\CurrentUser\My\$($cert.Thumbprint)") { throw "The cert $($cert.Thumbprint) is still in Cert:\CurrentUser\My." }

    $exported = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2 -ArgumentList $cerPath
    $sha256 = Get-Sha256Hex $exported.RawData
    $sha1 = $exported.Thumbprint.ToLowerInvariant()
    $notAfter = $exported.NotAfter.ToString('yyyy-MM-dd')

    $utf8NoBom = New-Object System.Text.UTF8Encoding -ArgumentList $false
    $created.Add($base64Path)
    [IO.File]::WriteAllBytes($base64Path, [byte[]]@())
    Protect-KeyFile $base64Path
    [IO.File]::WriteAllText($base64Path, [Convert]::ToBase64String([IO.File]::ReadAllBytes($pfx)), $utf8NoBom)
    $created.Add($summaryPath)
    [IO.File]::WriteAllText($summaryPath, ((
        "subject:   $Subject",
        "expires:   $notAfter",
        "sha256:    $sha256",
        "sha1:      $sha1"
    ) -join [Environment]::NewLine) + [Environment]::NewLine, $utf8NoBom)
} catch {
    foreach ($file in $created) {
        if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue }
    }
    throw
}

$repoArgs = "--env release --repo $Repository"
Write-Host ''
Write-Host 'Done. The cert is no longer in Cert:\CurrentUser\My.' -ForegroundColor Green
Write-Host "  SHA-256 (pin format): $sha256"
Write-Host "  SHA-1 thumbprint:     $sha1"
Write-Host "  Expires:              $notAfter (renew before then; see spec 146 FR-012)"
Write-Host "  PFX:                  $pfx"
Write-Host "  Public cert:          $cerPath"
Write-Host "  PFX as base64:        $base64Path   (secret: only for step 2)"
Write-Host "  Thumbprint summary:   $summaryPath"
Write-Host ''
Write-Host 'Next, by hand (gh needs admin on the repo):'
Write-Host ''
Write-Host '1. Create the release environment, deployable from v* tags only:'
Write-Host "   gh api --method PUT repos/$Repository/environments/release -F 'deployment_branch_policy[protected_branches]=false' -F 'deployment_branch_policy[custom_branch_policies]=true'"
Write-Host "   gh api --method POST repos/$Repository/environments/release/deployment-branch-policies -f name='v*' -f type=tag"
Write-Host ''
Write-Host '2. Set the two secrets (the second command prompts for the password, hidden):'
Write-Host "   Get-Content -LiteralPath $(Format-Quoted $base64Path) -Raw | gh secret set REFRACT_SIGNING_PFX_BASE64 $repoArgs"
Write-Host "   gh secret set REFRACT_SIGNING_PFX_PASSWORD $repoArgs"
Write-Host ''
Write-Host '3. Trust the cert on this PC (the Root command opens a Windows Security Warning; click Yes):'
Write-Host "   Import-Certificate -FilePath $(Format-Quoted $cerPath) -CertStoreLocation Cert:\CurrentUser\TrustedPublisher"
Write-Host "   certutil -user -addstore Root $(Format-Quoted $cerPath)"
Write-Host '   (On rotation the old Root entry can be removed: certutil -user -delstore Root <old thumbprint>.)'
Write-Host ''
Write-Host '4. Give the public .cer and the SHA-256 above to the agent that adds the second pin (T004); it is committed as src-tauri/certs/refract-codesign-ci.cer. Never the PFX or password.'
Write-Host ''
Write-Host '5. Delete the key files once the secrets are set:'
Write-Host "   Remove-Item -LiteralPath $(Format-Quoted $pfx), $(Format-Quoted $base64Path)"
