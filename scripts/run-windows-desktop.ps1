param([Parameter(Mandatory=$true)][string]$Launcher,
  [Parameter(Mandatory=$true)][string]$PackageDirectory,
  [Parameter(Mandatory=$true)][string]$OutputDirectory,
  [string]$NightlyPackageDirectory = '',
  [switch]$HostOnlyControl)
$ErrorActionPreference = 'Stop'
if ($HostOnlyControl -and $NightlyPackageDirectory) { throw 'The host-only diagnostic control does not run Nightly' }
$octantProfile = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Octant/hosts/octant'
$octantProtocols = @{ 'octant' = [IO.Path]::GetFullPath((Join-Path $PackageDirectory 'Octant.exe')) }
$octantAdditionalRoots = @()
if ($NightlyPackageDirectory) {
  $octantProtocols['octant-nightly'] = [IO.Path]::GetFullPath((Join-Path $NightlyPackageDirectory 'Octant Nightly.exe'))
  $octantAdditionalRoots += Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'Octant Nightly'
}
foreach ($octantScheme in $octantProtocols.Keys) {
  if (Test-Path -LiteralPath "HKCU:\Software\Classes\$octantScheme") { throw 'Refusing a pre-existing desktop protocol registration' }
}
foreach ($octantRoot in $octantAdditionalRoots) {
  if (Test-Path -LiteralPath $octantRoot) { throw 'Refusing a pre-existing client window store' }
}
if (Test-Path -LiteralPath $octantProfile) { throw 'Refusing a pre-existing Windows desktop profile' }
if (Test-Path -LiteralPath $OutputDirectory) { throw 'The owned desktop output directory already exists' }
[void](New-Item -ItemType Directory -Path $OutputDirectory)
$octantBun = (Get-Command bun).Source
$octantJoined = $true
$octantFailure = $null
$octantColdFailure = $false
$octantCleanupConfirmed = $false
try {
  $octantPhases = if ($HostOnlyControl) { @('host-only-control') } elseif ($NightlyPackageDirectory) { @('nightly', 'nightly-cold') } else { @('owned', 'attached', 'background') }
  foreach ($octantPhase in $octantPhases) {
    $octantArguments = @('--profile-user-owner', $octantBun, 'scripts/smoke-windows-desktop.ts', $PackageDirectory, $octantPhase, $OutputDirectory)
    if ($NightlyPackageDirectory) { $octantArguments += $NightlyPackageDirectory }
    $octantJoined = $false
    $octantResult = @(& $Launcher @octantArguments)
    $octantCode = $LASTEXITCODE
    $octantResult | Write-Output
    $octantJoined = ($octantResult -join "`n") -match '"ownedJobJoined":true'
    if ($octantCode -ne 0 -or -not $octantJoined) {
      $octantColdFailure = $octantPhase -eq 'nightly-cold'
      throw 'The owned native desktop phase failed or did not join its job'
    }
  }
} catch {
  $octantFailure = $_
} finally {
  if (-not $octantJoined) { throw 'Refusing profile removal before owned processes joined' }
  foreach ($octantScheme in $octantProtocols.Keys) {
    $octantProtocol = "HKCU:\Software\Classes\$octantScheme"
    if (-not (Test-Path -LiteralPath $octantProtocol)) { continue }
    $octantExecutable = $octantProtocols[$octantScheme]
    $octantCommand = [string](Get-Item -LiteralPath "$octantProtocol\shell\open\command").GetValue('')
    $octantPathSpellings = @($octantExecutable)
    if ($octantExecutable -match '^[A-Za-z]:\\') { $octantPathSpellings += '\\?\' + $octantExecutable }
    # Electron's registered command repeated this scheme's own staged image in
    # several layouts across runs (quoted, unquoted, adjacent without a
    # delimiter, twice), and Nightly's image contains a space, which defeated
    # token-based matching. Remove only exact spellings of this scheme's staged
    # image, longest first, then require the remainder to be nothing but those
    # images, an optional Electron separator and the quoted URL placeholder.
    $octantImages = @()
    foreach ($octantPath in $octantPathSpellings) { $octantImages += '"' + $octantPath + '"'; $octantImages += $octantPath }
    $octantImages = @($octantImages | Sort-Object -Property Length -Descending)
    $octantTrimmedCommand = $octantCommand.Trim()
    $octantRegexOptions = [System.Text.RegularExpressions.RegexOptions]::IgnoreCase -bor [System.Text.RegularExpressions.RegexOptions]::CultureInvariant
    $octantImageAtStart = $false
    foreach ($octantImage in $octantImages) {
      if ($octantTrimmedCommand.StartsWith($octantImage, [StringComparison]::OrdinalIgnoreCase)) { $octantImageAtStart = $true; break }
    }
    $octantResidual = $octantTrimmedCommand
    foreach ($octantImage in $octantImages) {
      $octantResidual = [regex]::Replace($octantResidual, [regex]::Escape($octantImage), ' <staged> ', $octantRegexOptions)
    }
    $octantOwnedCommand =
      $octantImageAtStart -and
      -not $octantCommand.Contains('<staged>') -and
      [regex]::IsMatch($octantResidual, '\A(?:\s*<staged>(?:\s+<staged>)?(?:\s+--)?\s+"%1"){1,2}\s*\z')
    if (-not $octantOwnedCommand) {
      # Only staged images are replaced; the remaining text is this runner's
      # registry value with the profile prefix hidden, bounded for the log.
      $octantProfilePrefix = [Environment]::GetFolderPath('UserProfile')
      $octantSanitized = $octantResidual
      if ($octantProfilePrefix) { $octantSanitized = $octantSanitized.Replace($octantProfilePrefix, '<profile>', [StringComparison]::OrdinalIgnoreCase) }
      if ($octantSanitized.Length -gt 512) { $octantSanitized = $octantSanitized.Substring(0, 512) }
      Write-Output (@{
        protocolCleanup = 'refused'
        scheme = $octantScheme
        executableAtStart = $octantImageAtStart
        sanitizedCommand = $octantSanitized
      } | ConvertTo-Json -Compress)
      throw 'Refusing removal of another protocol command'
    }
    Remove-Item -LiteralPath $octantProtocol -Recurse -Force
    if (Test-Path -LiteralPath $octantProtocol) { throw 'Owned protocol cleanup was not confirmed' }
  }
  $octantScopeFile = Join-Path $OutputDirectory 'scope.json'
  if (Test-Path -LiteralPath $octantScopeFile) {
    $octantScope = (Get-Content -LiteralPath $octantScopeFile -Raw | ConvertFrom-Json).scope
    if ($octantScope -cnotmatch '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$') { throw 'Invalid owned desktop scope' }
    foreach ($octantOperation in @('remove', 'absent')) {
      $octantRequest = @{operation=$octantOperation; family='octant'; scope=$octantScope} | ConvertTo-Json -Compress
      $octantIdentity = $octantRequest | & pwsh -NoProfile -NonInteractive -File scripts/windows-host-identity-fixture.ps1
      if ($LASTEXITCODE -ne 0 -or ($octantIdentity -join '').Trim() -ne 'true') { throw 'Owned desktop identity cleanup failed' }
    }
    $octantRuntime = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) "Octant/runtime/$octantScope"
    foreach ($octantPath in (@($octantProfile, $octantRuntime) + $octantAdditionalRoots)) {
      if (Test-Path -LiteralPath $octantPath) {
        $octantRoot = Get-Item -LiteralPath $octantPath -Force
        if (-not $octantRoot.PSIsContainer -or ($octantRoot.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unsafe owned cleanup root' }
        $octantOwner = (Get-Acl -LiteralPath $octantPath).GetOwner([Security.Principal.SecurityIdentifier]).Value
        if ($octantOwner -ne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value) { throw 'Owned cleanup root has another owner' }
        foreach ($octantEntry in @(Get-ChildItem -LiteralPath $octantPath -Recurse -Force)) {
          if ($octantEntry.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Refusing cleanup through an alias' }
        }
        Remove-Item -LiteralPath $octantPath -Recurse -Force
      }
      if (Test-Path -LiteralPath $octantPath) { throw 'Owned desktop path cleanup was not confirmed' }
    }
    Write-Output '{"ownedDesktopJobsJoined":true,"ownedProfileAndRuntimeAbsent":true,"ownedIdentityAbsent":true,"ownedProtocolRegistrationAbsent":true}'
    $octantCleanupConfirmed = $true
  } elseif (Test-Path -LiteralPath $octantProfile) {
    throw 'Owned profile cleanup could not be authenticated without its scope receipt'
  }
}
if ($null -ne $octantFailure) {
  # A separate fresh-profile comparison can retain early stderr that the
  # production no-inherited-handle launch cannot. It never clears the failure.
  if ($octantColdFailure -and $octantJoined -and $octantCleanupConfirmed -and -not $HostOnlyControl) {
    try {
      & $PSCommandPath -Launcher $Launcher -PackageDirectory $PackageDirectory -OutputDirectory (Join-Path $OutputDirectory 'host-only-control') -HostOnlyControl
    } catch {
      Write-Output '{"hostOnlyDiagnosticControl":"failed"}'
    }
  }
  throw $octantFailure
}
