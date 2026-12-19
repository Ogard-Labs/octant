<#
.SYNOPSIS
  Octant Headless verified installer for Windows 11 (x64).
  Canonical source: scripts/install-headless.ps1 (served at https://octant.sh/install.ps1).

.DESCRIPTION
  Installs Octant Headless for the current ordinary user without opening the
  desktop app or requiring elevation. Enforces TLS 1.2+, verifies the signed
  release listing's Ed25519 signature against pinned public keys BEFORE
  downloading or unpacking anything, verifies the archive's SHA-256 and member
  paths before extraction, and delegates installation to the verified binary's
  `octant.cmd server install`.

  Usage:
    irm https://octant.sh/install.ps1 | iex
    & ([scriptblock]::Create((irm https://octant.sh/install.ps1))) -Channel preview
    & ([scriptblock]::Create((irm https://octant.sh/install.ps1))) -Version 0.2.0
#>
[CmdletBinding()]
param(
  [ValidateSet('stable', 'preview', 'nightly')]
  [string]$Channel = 'stable',
  [string]$Version = '',
  [string]$InstallRoot = '',
  [switch]$Yes,
  [switch]$NoPath,
  [switch]$Json,
  [switch]$Help
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
# Suppress Windows PowerShell 5.1 Invoke-WebRequest progress-bar overhead on large archives.
$ProgressPreference = 'SilentlyContinue'

# Pinned Ed25519 SPKI DER (base64) public keys. Must stay identical to
# packages/host-runtime/src/updateReleaseKeys.ts (verified by automated test).
$OCTANT_STABLE_PUBLIC_KEY = 'MCowBQYDK2VwAyEA5n78HQaS4Z3kQbVzFG3NCUaW3Gkx4ZogaxpTYPt4B/8='
$OCTANT_PREVIEW_PUBLIC_KEY = 'MCowBQYDK2VwAyEAAySanIDCejRkQ3oaFsVukg6T7YS+0MaEfYcsdlrSSHc='

$DEFAULT_FEED_BASE = 'https://octant.sh/updates'
$MAX_FEED_BYTES = 65536
$MIN_FREE_BYTES = 134217728
$WORK_DIR = $null

function Write-Result {
  param([hashtable]$Payload, [string]$Text, [int]$ExitCode = 0)
  if ($Json) {
    [Console]::Out.WriteLine(($Payload | ConvertTo-Json -Compress -Depth 6))
  } elseif ($ExitCode -ne 0) {
    [Console]::Error.WriteLine("octant install: $Text")
  } else {
    [Console]::Out.WriteLine($Text)
  }
  exit $ExitCode
}

function Fail-Install {
  param([string]$Code, [string]$Message)
  if ($WORK_DIR -and (Test-Path -LiteralPath $WORK_DIR)) {
    Remove-Item -LiteralPath $WORK_DIR -Recurse -Force -ErrorAction SilentlyContinue
  }
  Write-Result -Payload @{ ok = $false; code = $Code; message = $Message } -Text $Message -ExitCode 1
}

if ($Help) {
  Write-Result -Payload @{ ok = $true; help = $true } -Text @"
Install Octant Headless for the current Windows user (Windows 11 x64).

Options:
  -Channel <stable|preview|nightly>  Release channel (default: stable)
  -Version <version>                 Install an exact signed version
  -InstallRoot <dir>                 Install root (default: %LOCALAPPDATA%\Octant\headless\install)
  -Yes                               Non-interactive (default behavior)
  -NoPath                            Do not add <InstallRoot>\current\bin to user PATH
  -Json                              Emit a single JSON object

Environment:
  OCTANT_UPDATE_FEED_BASE_URL        HTTPS base URL of a signed update feed mirror
"@ -ExitCode 0
}

# Pure RFC 8032 Ed25519 signature verifier compatible with Windows PowerShell 5.1 (.NET 4.8)
# and PowerShell 7+, with zero native DLLs or external openssl dependency.
$ED25519_CS = @'
using System;
using System.Numerics;
using System.Security.Cryptography;

public static class OctantEd25519 {
  private static readonly byte[] SpkiPrefix = new byte[] {
    0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00
  };
  private static readonly BigInteger P = (BigInteger.One << 255) - 19;
  private static readonly BigInteger L = (BigInteger.One << 252) + BigInteger.Parse("27742317777372353535851937790883648493");
  private static readonly BigInteger D = Mod(-121665 * ModInv(121666, P), P);
  private static readonly BigInteger K = Mod(2 * D, P);
  private static readonly BigInteger I = BigInteger.ModPow(2, (P - 1) >> 2, P);
  private static readonly Point B;

  private struct Point {
    public BigInteger X, Y, Z, T;
    public Point(BigInteger x, BigInteger y, BigInteger z, BigInteger t) { X = x; Y = y; Z = z; T = t; }
  }

  static OctantEd25519() {
    BigInteger by = Mod(4 * ModInv(5, P), P);
    BigInteger bx;
    if (!XRecover(by, 0, out bx)) throw new InvalidOperationException("Failed to initialize base point.");
    B = new Point(bx, by, BigInteger.One, Mod(bx * by, P));
  }

  private static BigInteger Mod(BigInteger a, BigInteger m) {
    BigInteger r = a % m;
    return r.Sign < 0 ? r + m : r;
  }

  private static BigInteger ModInv(BigInteger a, BigInteger m) {
    return BigInteger.ModPow(Mod(a, m), m - 2, m);
  }

  private static BigInteger FromLittleEndianUnsigned(byte[] bytes, int offset, int count) {
    byte[] padded = new byte[count + 1];
    Buffer.BlockCopy(bytes, offset, padded, 0, count);
    return new BigInteger(padded);
  }

  private static bool XRecover(BigInteger y, int sign, out BigInteger x) {
    x = BigInteger.Zero;
    BigInteger y2 = Mod(y * y, P);
    BigInteger num = Mod(y2 - 1, P);
    BigInteger den = Mod(D * y2 + 1, P);
    BigInteger x2 = Mod(num * ModInv(den, P), P);
    if (x2.IsZero) {
      if (sign != 0) return false;
      x = BigInteger.Zero;
      return true;
    }
    BigInteger cand = BigInteger.ModPow(x2, (P + 3) >> 3, P);
    if (Mod(cand * cand - x2, P) != 0) {
      cand = Mod(cand * I, P);
    }
    if (Mod(cand * cand - x2, P) != 0) return false;
    if ((int)(cand & 1) != sign) cand = P - cand;
    x = cand;
    return true;
  }

  private static bool DecodePoint(byte[] enc, int offset, out Point pt) {
    pt = default(Point);
    byte[] copy = new byte[32];
    Buffer.BlockCopy(enc, offset, copy, 0, 32);
    int sign = (copy[31] & 0x80) != 0 ? 1 : 0;
    copy[31] &= 0x7f;
    BigInteger y = FromLittleEndianUnsigned(copy, 0, 32);
    if (y >= P) return false;
    BigInteger x;
    if (!XRecover(y, sign, out x)) return false;
    pt = new Point(x, y, BigInteger.One, Mod(x * y, P));
    return true;
  }

  private static Point Add(Point p1, Point p2) {
    BigInteger a = Mod((p1.Y - p1.X) * (p2.Y - p2.X), P);
    BigInteger b = Mod((p1.Y + p1.X) * (p2.Y + p2.X), P);
    BigInteger c = Mod(p1.T * K * p2.T, P);
    BigInteger d = Mod(2 * p1.Z * p2.Z, P);
    BigInteger e = Mod(b - a, P);
    BigInteger f = Mod(d - c, P);
    BigInteger g = Mod(d + c, P);
    BigInteger h = Mod(b + a, P);
    return new Point(Mod(e * f, P), Mod(g * h, P), Mod(f * g, P), Mod(e * h, P));
  }

  private static Point ScalarMul(Point p, BigInteger e) {
    Point q = new Point(BigInteger.Zero, BigInteger.One, BigInteger.One, BigInteger.Zero);
    Point cur = p;
    BigInteger k = e;
    while (k.Sign > 0) {
      if ((k & 1) == 1) q = Add(q, cur);
      cur = Add(cur, cur);
      k >>= 1;
    }
    return q;
  }

  public static bool VerifySpki(string spkiBase64, byte[] message, byte[] signature) {
    if (string.IsNullOrEmpty(spkiBase64) || message == null || signature == null || signature.Length != 64) {
      return false;
    }
    byte[] spki;
    try { spki = Convert.FromBase64String(spkiBase64); } catch { return false; }
    if (spki.Length != 44) return false;
    for (int i = 0; i < SpkiPrefix.Length; i++) {
      if (spki[i] != SpkiPrefix[i]) return false;
    }
    BigInteger s = FromLittleEndianUnsigned(signature, 32, 32);
    if (s.Sign < 0 || s >= L) return false;
    Point aPt, rPt;
    if (!DecodePoint(spki, 12, out aPt)) return false;
    if (!DecodePoint(signature, 0, out rPt)) return false;

    byte[] hInput = new byte[64 + message.Length];
    Buffer.BlockCopy(signature, 0, hInput, 0, 32);
    Buffer.BlockCopy(spki, 12, hInput, 32, 32);
    Buffer.BlockCopy(message, 0, hInput, 64, message.Length);
    byte[] digest;
    using (SHA512 sha = SHA512.Create()) { digest = sha.ComputeHash(hInput); }
    BigInteger h = Mod(FromLittleEndianUnsigned(digest, 0, 64), L);

    Point lhs = ScalarMul(B, s);
    Point rhs = Add(rPt, ScalarMul(aPt, h));
    return Mod(lhs.X * rhs.Z - rhs.X * lhs.Z, P).IsZero &&
           Mod(lhs.Y * rhs.Z - rhs.Y * lhs.Z, P).IsZero;
  }
}
'@

if (-not ('OctantEd25519' -as [type])) {
  Add-Type -TypeDefinition $ED25519_CS -ReferencedAssemblies 'System.Numerics'
}

function ConvertTo-CanonicalJsonString {
  param([string]$Value)
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append('"')
  foreach ($ch in $Value.ToCharArray()) {
    $code = [int]$ch
    if ($ch -eq '"') { [void]$sb.Append('\"') }
    elseif ($ch -eq '\') { [void]$sb.Append('\\') }
    elseif ($ch -eq "`b") { [void]$sb.Append('\b') }
    elseif ($ch -eq "`f") { [void]$sb.Append('\f') }
    elseif ($ch -eq "`n") { [void]$sb.Append('\n') }
    elseif ($ch -eq "`r") { [void]$sb.Append('\r') }
    elseif ($ch -eq "`t") { [void]$sb.Append('\t') }
    elseif ($code -lt 0x20) { [void]$sb.Append(('\u{0:x4}' -f $code)) }
    else { [void]$sb.Append($ch) }
  }
  [void]$sb.Append('"')
  return $sb.ToString()
}

function Assert-SafeHttpsUrl {
  param([string]$RawUrl, [string]$Label)
  $uri = $null
  if (-not [Uri]::TryCreate($RawUrl, [UriKind]::Absolute, [ref]$uri)) {
    Fail-Install 'invalid-url' "$Label is not a valid URL."
  }
  if ($uri.Scheme -ne 'https' -or -not [string]::IsNullOrEmpty($uri.UserInfo) -or [string]::IsNullOrEmpty($uri.Host)) {
    Fail-Install 'invalid-url' "$Label must be an HTTPS URL without embedded credentials."
  }
  return $uri
}

try {
  # 1. Refuse elevated/Administrator prompts (ordinary-user install only).
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($identity)
  if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Fail-Install 'elevated-refused' 'Refusing to install Octant Headless from an elevated (Administrator) prompt. Re-run from an ordinary user shell.'
  }

  # 2. Enforce Windows x64 and required built-in tools.
  if (-not [Environment]::Is64BitOperatingSystem -or $env:PROCESSOR_ARCHITECTURE -eq 'ARM64') {
    Fail-Install 'unsupported-arch' 'Octant Headless on Windows currently supports Windows 11 x64 only.'
  }
  $tarExe = Join-Path $env:SystemRoot 'System32\tar.exe'
  if (-not (Test-Path -LiteralPath $tarExe)) {
    Fail-Install 'missing-tools' 'Windows built-in tar.exe was not found under System32.'
  }

  if ($Version -ne '' -and $Version -notmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:-(?:preview|candidate)\.[0-9]{8}\.[0-9]+)?$') {
    Fail-Install 'invalid-version' "Invalid version string '$Version'."
  }

  $ring = switch ($Channel) {
    'stable' { 'stable' }
    'preview' { 'candidate' }
    'nightly' { 'preview' }
  }
  $target = 'win32-x64'

  if ([string]::IsNullOrEmpty($InstallRoot)) {
    if ([string]::IsNullOrEmpty($env:LOCALAPPDATA)) {
      Fail-Install 'missing-localappdata' 'LOCALAPPDATA is not set.'
    }
    $InstallRoot = Join-Path $env:LOCALAPPDATA 'Octant\headless\install'
  }

  # 3. Refuse overwriting externally managed or desktop installations before downloading.
  $recordPath = Join-Path $InstallRoot 'installation.json'
  if (Test-Path -LiteralPath $recordPath) {
    try {
      $rec = Get-Content -LiteralPath $recordPath -Raw | ConvertFrom-Json
      if ($rec.owner -in @('desktop', 'package-manager', 'container')) {
        Fail-Install 'externally-managed' "Existing installation at $InstallRoot is owned by '$($rec.owner)'. Refusing to overwrite it."
      }
    } catch {
      Fail-Install 'corrupt-ownership' "Existing $recordPath is unreadable. Inspect $InstallRoot before retrying."
    }
  }

  $feedBase = if ([string]::IsNullOrEmpty($env:OCTANT_UPDATE_FEED_BASE_URL)) { $DEFAULT_FEED_BASE } else { $env:OCTANT_UPDATE_FEED_BASE_URL }
  $feedBase = $feedBase.TrimEnd('/')
  [void](Assert-SafeHttpsUrl -RawUrl $feedBase -Label 'Feed base URL')

  $feedUrl = if ($Version -eq '') {
    "$feedBase/$ring/$target.octant-headless.json"
  } else {
    "$feedBase/versions/$Version/$target.octant-headless.json"
  }

  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor 3072
  $WORK_DIR = Join-Path ([IO.Path]::GetTempPath()) ("octant-install-" + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $WORK_DIR -Force | Out-Null

  # Check free disk space.
  $drive = Get-PSDrive -Name ([IO.Path]::GetPathRoot($WORK_DIR).TrimEnd('\', ':')) -ErrorAction SilentlyContinue
  if ($drive -and $drive.Free -lt $MIN_FREE_BYTES) {
    Fail-Install 'low-disk-space' 'At least 128 MB of free disk space is required in TEMP.'
  }

  $feedFile = Join-Path $WORK_DIR 'feed.json'
  try {
    Invoke-WebRequest -Uri $feedUrl -OutFile $feedFile -MaximumRedirection 5 -TimeoutSec 60 -Headers @{ Accept = 'application/json'; 'User-Agent' = 'Octant' } -UseBasicParsing
  } catch {
    Fail-Install 'release-not-found' "Could not fetch signed listing from $feedUrl."
  }

  $feedInfo = Get-Item -LiteralPath $feedFile
  if ($feedInfo.Length -eq 0 -or $feedInfo.Length -gt $MAX_FEED_BYTES) {
    Fail-Install 'malformed-feed' 'Signed listing size is invalid.'
  }

  $rawFeed = Get-Content -LiteralPath $feedFile -Raw -Encoding UTF8
  $schemaVersion = $null
  $sigText = $null
  $rel = @{}
  # Prefer System.Text.Json on PowerShell 7+ so ISO-8601 releasedAt stays a raw
  # string instead of being coerced to DateTime before signature verification.
  $jdocType = 'System.Text.Json.JsonDocument' -as [type]
  if ($null -ne $jdocType) {
    try {
      $jdoc = $jdocType::Parse($rawFeed)
      try {
        $root = $jdoc.RootElement
        if ($root.ValueKind.ToString() -ne 'Object') { throw 'not-object' }
        $topNames = @()
        foreach ($p in $root.EnumerateObject()) { $topNames += $p.Name }
        if ((@($topNames | Sort-Object) -join ',') -ne 'release,schemaVersion,signature') { throw 'top-keys' }
        $sv = $root.GetProperty('schemaVersion')
        if ($sv.ValueKind.ToString() -ne 'Number') { throw 'schema' }
        $schemaVersion = $sv.GetInt32()
        $sg = $root.GetProperty('signature')
        if ($sg.ValueKind.ToString() -ne 'String') { throw 'sig' }
        $sigText = $sg.GetString()
        $re = $root.GetProperty('release')
        if ($re.ValueKind.ToString() -ne 'Object') { throw 'rel' }
        foreach ($p in $re.EnumerateObject()) {
          if ($p.Value.ValueKind.ToString() -ne 'String') { throw 'rel-field' }
          $rel[$p.Name] = $p.Value.GetString()
        }
      } finally { $jdoc.Dispose() }
    } catch {
      Fail-Install 'malformed-feed' 'Signed listing structure is invalid.'
    }
  } else {
    $doc = $null
    try { $doc = $rawFeed | ConvertFrom-Json } catch {
      Fail-Install 'malformed-feed' 'Signed listing is not valid JSON.'
    }
    $topKeys = @($doc.PSObject.Properties.Name | Sort-Object) -join ','
    if ($topKeys -ne 'release,schemaVersion,signature') {
      Fail-Install 'malformed-feed' 'Signed listing structure is invalid.'
    }
    $schemaVersion = $doc.schemaVersion
    $sigText = $doc.signature
    if ($null -eq $doc.release) { Fail-Install 'malformed-feed' 'Signed listing release fields are invalid.' }
    foreach ($p in $doc.release.PSObject.Properties) { $rel[$p.Name] = $p.Value }
  }
  if ($schemaVersion -ne 1 -or [string]::IsNullOrEmpty($sigText)) {
    Fail-Install 'malformed-feed' 'Signed listing structure is invalid.'
  }
  $expectedKeys = @('product', 'releasedAt', 'ring', 'sha256', 'target', 'url', 'version')
  $actualKeys = @($rel.Keys | Sort-Object) -join ','
  if ($actualKeys -ne ($expectedKeys -join ',')) {
    Fail-Install 'malformed-feed' 'Signed listing release fields are invalid.'
  }
  $pairs = @()
  foreach ($k in $expectedKeys) {
    $v = $rel[$k]
    if ($v -isnot [string] -or $v.Contains("`0") -or $v.Contains("`r") -or $v.Contains("`n")) {
      Fail-Install 'malformed-feed' "Signed listing field '$k' is invalid."
    }
    $pairs += ('"' + $k + '":' + (ConvertTo-CanonicalJsonString -Value $v))
  }
  $canonical = '{' + ($pairs -join ',') + '}'
  $canonicalBytes = [Text.Encoding]::UTF8.GetBytes($canonical)
  try { $sigBytes = [Convert]::FromBase64String([string]$sigText) } catch {
    Fail-Install 'malformed-signature' 'Could not decode listing signature.'
  }

  $keysToTry = if ($ring -eq 'stable') { @($OCTANT_STABLE_PUBLIC_KEY) } else { @($OCTANT_PREVIEW_PUBLIC_KEY, $OCTANT_STABLE_PUBLIC_KEY) }
  $verified = $false
  foreach ($pub in $keysToTry) {
    if ([OctantEd25519]::VerifySpki($pub, $canonicalBytes, $sigBytes)) {
      $verified = $true
      break
    }
  }
  if (-not $verified) {
    Fail-Install 'untrusted-signature' "The listing signature did not verify against Octant's pinned $Channel release keys. Nothing was downloaded or executed."
  }

  if ($rel.product -ne 'octant') { Fail-Install 'wrong-product' "Signed listing is for '$($rel.product)', not 'octant'." }
  if ($rel.ring -ne $ring) { Fail-Install 'wrong-ring' "Signed listing ring '$($rel.ring)' does not match '$ring'." }
  if ($rel.target -ne $target) { Fail-Install 'wrong-target' "Signed listing target '$($rel.target)' does not match '$target'." }
  if ($Version -ne '' -and $rel.version -ne $Version) { Fail-Install 'wrong-version' "Signed listing version '$($rel.version)' does not match '$Version'." }
  if ($rel.sha256 -notmatch '^[0-9a-f]{64}$') { Fail-Install 'malformed-feed' 'Signed listing SHA-256 is malformed.' }
  [void](Assert-SafeHttpsUrl -RawUrl $rel.url -Label 'Artifact URL')

  # Idempotent repeat when the exact signed version is already installed.
  $currentManifest = Join-Path $InstallRoot 'current\octant-artifact.json'
  $existingCmd = Join-Path $InstallRoot 'current\bin\octant.cmd'
  if ((Test-Path -LiteralPath $currentManifest) -and (Test-Path -LiteralPath $existingCmd)) {
    $curMatch = [regex]::Match((Get-Content -LiteralPath $currentManifest -Raw -Encoding UTF8), '"artifactVersion"\s*:\s*"([^"]*)"')
    if ($curMatch.Success -and $curMatch.Groups[1].Value -eq $rel['version']) {
      $binDir = Join-Path $InstallRoot 'current\bin'
      Write-Result -Payload @{
        ok = $true
        outcome = 'already-installed'
        version = $rel['version']
        channel = $Channel
        ring = $ring
        target = $target
        installRoot = $InstallRoot
        binDir = $binDir
        pathUpdated = $false
      } -Text "Octant $($rel['version']) ($Channel) is already installed at $InstallRoot." -ExitCode 0
    }
  }

  $archiveFile = Join-Path $WORK_DIR 'archive.tar.gz'
  try {
    Invoke-WebRequest -Uri $rel.url -OutFile $archiveFile -MaximumRedirection 5 -TimeoutSec 600 -Headers @{ 'User-Agent' = 'Octant' } -UseBasicParsing
  } catch {
    Fail-Install 'download-failed' "Could not download Octant $($rel.version)."
  }

  $actualHash = (Get-FileHash -LiteralPath $archiveFile -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actualHash -ne $rel.sha256) {
    Fail-Install 'digest-mismatch' 'Downloaded archive SHA-256 did not match the signed listing.'
  }

  # Inspect tar entries before extraction: refuse traversal, absolute paths, drive letters, and symlinks.
  $expectedPrefix = "octant-$($rel.version)-$target/"
  $verboseList = & $tarExe -tvzf $archiveFile 2>&1
  if ($LASTEXITCODE -ne 0) { Fail-Install 'corrupt-archive' 'Could not list downloaded archive.' }
  foreach ($line in $verboseList) {
    $s = [string]$line
    if ($s.Length -gt 0 -and $s[0] -ne '-' -and $s[0] -ne 'd') {
      Fail-Install 'unsafe-archive' 'Archive contains a symlink, hardlink, or special file; refusing to extract.'
    }
  }
  $entries = & $tarExe -tzf $archiveFile 2>&1
  if ($LASTEXITCODE -ne 0 -or @($entries).Count -eq 0) { Fail-Install 'corrupt-archive' 'Archive is empty or unreadable.' }
  foreach ($entry in $entries) {
    $e = ([string]$entry).Replace('\', '/')
    if ($e.StartsWith('/') -or $e -match '^[A-Za-z]:' -or $e -match '(^|/)\.\.(/|$)' -or ($e -ne $expectedPrefix.TrimEnd('/') -and -not $e.StartsWith($expectedPrefix))) {
      Fail-Install 'unsafe-archive' "Archive entry '$e' failed path validation."
    }
  }

  $unpackDir = Join-Path $WORK_DIR 'unpacked'
  New-Item -ItemType Directory -Path $unpackDir -Force | Out-Null
  & $tarExe -xzf $archiveFile -C $unpackDir 2>&1 | Out-Null
  if ($LASTEXITCODE -ne 0) { Fail-Install 'corrupt-archive' 'Failed to extract archive.' }

  $artifactRoot = Join-Path $unpackDir ("octant-$($rel.version)-$target")
  $octantCmd = Join-Path $artifactRoot 'bin\octant.cmd'
  $artifactSig = Join-Path $artifactRoot 'octant-artifact.sig'
  if (-not (Test-Path -LiteralPath $octantCmd) -or -not (Test-Path -LiteralPath $artifactSig)) {
    Fail-Install 'corrupt-archive' 'Extracted archive is missing required signed build files.'
  }

  # Do NOT pre-create $InstallRoot here: on a fresh machine $InstallRoot defaults
  # to %LOCALAPPDATA%\Octant\headless\install, and pre-creating %LOCALAPPDATA%\Octant
  # with default inherited ACLs causes the native Windows profile check
  # (openProfile, which requires a protected User+SYSTEM DACL on %LOCALAPPDATA%\Octant)
  # to refuse. `octant.cmd server install` opens the native profile first and then
  # creates $InstallRoot inside it.
  $currentCmd = Join-Path $InstallRoot 'current\bin\octant.cmd'
  $outcome = 'installed'
  if (Test-Path -LiteralPath $currentCmd) {
    $outcome = 'upgraded'
    & $currentCmd server upgrade --artifact $artifactRoot --install-root $InstallRoot
  } else {
    & $octantCmd server install --artifact $artifactRoot --install-root $InstallRoot --origin installer-script
  }
  if ($LASTEXITCODE -ne 0) {
    $action = if ($outcome -eq 'upgraded') { 'upgrade' } else { 'install' }
    Fail-Install 'install-failed' "Octant $action failed with exit code $LASTEXITCODE."
  }

  $binDir = Join-Path $InstallRoot 'current\bin'
  $pathUpdated = $false
  if (-not $NoPath) {
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    if ([string]::IsNullOrEmpty($userPath)) { $userPath = '' }
    $parts = @($userPath.Split(';') | Where-Object { $_ -ne '' })
    if (-not ($parts -contains $binDir)) {
      $newPath = if ($parts.Count -eq 0) { $binDir } else { "$userPath;$binDir" }
      [Environment]::SetEnvironmentVariable('Path', $newPath, 'User')
      $pathUpdated = $true
    }
  }

  Write-Result -Payload @{
    ok = $true
    outcome = $outcome
    version = $rel.version
    channel = $Channel
    ring = $ring
    target = $target
    installRoot = $InstallRoot
    binDir = $binDir
    pathUpdated = $pathUpdated
  } -Text "Octant $($rel.version) ($Channel) $outcome at $InstallRoot. Next: open a new terminal and run 'octant up' (starts at sign-in via Task Scheduler)." -ExitCode 0
} finally {
  if ($WORK_DIR -and (Test-Path -LiteralPath $WORK_DIR)) {
    Remove-Item -LiteralPath $WORK_DIR -Recurse -Force -ErrorAction SilentlyContinue
  }
}
