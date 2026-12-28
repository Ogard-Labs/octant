# Install, start, update over, and uninstall the per-user Windows installer.
# The app is started through the owned-job launcher with a user-owned token
# (windows-installer/start-installed.ps1), because the hosted runner's own
# token is elevated with Administrators as default owner and the native
# profile refuses it.
#
# Runs on a fresh hosted runner and owns everything it checks: it refuses to
# start if Octant's install folder, Start menu entry, Apps list entry, link
# registration or data folders already exist, and it stops only processes
# whose program lives in the install folder it created. The installer is the
# unsigned CI build; signing is proven only by the release workflow.
param([Parameter(Mandatory=$true)][string]$Installer,
  # The owned-job launcher that starts the app with a user-owned token.
  [Parameter(Mandatory=$true)][string]$Launcher)
$ErrorActionPreference = 'Stop'

$octantProduct = 'Octant'
$octantLocal = [Environment]::GetFolderPath('LocalApplicationData')
$octantRoaming = [Environment]::GetFolderPath('ApplicationData')
$octantStartMenu = [Environment]::GetFolderPath('Programs')
$octantInstall = Join-Path $octantLocal "Programs\$octantProduct"
$octantExe = Join-Path $octantInstall "$octantProduct.exe"
$octantUninstaller = Join-Path $octantInstall "Uninstall $octantProduct.exe"
$octantShortcut = Join-Path $octantStartMenu "$octantProduct.lnk"
$octantUninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\app.octant.desktop'
$octantMachineKey = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\app.octant.desktop'
$octantProtocolKey = 'HKCU:\Software\Classes\octant'
$octantDataFolders = @((Join-Path $octantLocal $octantProduct), (Join-Path $octantRoaming $octantProduct))
$octantInstaller = (Resolve-Path -LiteralPath $Installer).ProviderPath

function Write-Evidence([hashtable]$Fact) { Write-Output ($Fact | ConvertTo-Json -Compress) }

foreach ($octantPath in @($octantInstall, $octantShortcut, $octantUninstallKey, $octantMachineKey, $octantProtocolKey) + $octantDataFolders) {
  if (Test-Path -LiteralPath $octantPath) { throw "Refusing a pre-existing $octantPath" }
}

# The installer asks for no elevation: its manifest says asInvoker.
$octantBytes = [IO.File]::ReadAllBytes($octantInstaller)
$octantText = [Text.Encoding]::ASCII.GetString($octantBytes)
if (-not $octantText.Contains('level="asInvoker"')) { throw 'The installer manifest does not run as the invoking user' }
if ($octantText.Contains('level="requireAdministrator"') -or $octantText.Contains('level="highestAvailable"')) { throw 'The installer asks for elevation' }
Write-Evidence @{ installerRunsAsInvoker = $true }

function Invoke-OctantInstaller([string[]]$Arguments, [int]$TimeoutSeconds, [string]$Program = $octantInstaller) {
  $process = Start-Process -FilePath $Program -ArgumentList $Arguments -PassThru
  if (-not $process.WaitForExit($TimeoutSeconds * 1000)) {
    $process.Kill()
    throw 'The installer exceeded its deadline'
  }
  return $process.ExitCode
}

function Get-OctantProcesses {
  $prefix = $octantInstall + [IO.Path]::DirectorySeparatorChar
  @(Get-CimInstance Win32_Process | Where-Object {
    $_.ExecutablePath -and $_.ExecutablePath.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)
  })
}

function Stop-OctantProcesses {
  $deadline = [DateTime]::UtcNow.AddSeconds(30)
  while ($true) {
    $running = Get-OctantProcesses
    if ($running.Count -eq 0) { return }
    if ([DateTime]::UtcNow -gt $deadline) { throw 'Installed Octant processes did not stop' }
    foreach ($process in $running) {
      # Only processes running a program from the install folder this script
      # created; never by name.
      Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Milliseconds 500
  }
}

function Assert-Installed {
  foreach ($path in @($octantExe, $octantUninstaller, $octantShortcut, (Join-Path $octantInstall 'resources\app\package.json'))) {
    if (-not (Test-Path -LiteralPath $path)) { throw "The install is missing $path" }
  }
  $key = Get-ItemProperty -LiteralPath $octantUninstallKey
  if ($key.DisplayName -cne $octantProduct) { throw 'The Apps list entry has the wrong name' }
  if ($key.Publisher -cne 'Ogard Labs AS') { throw 'The Apps list entry has the wrong publisher' }
  foreach ($path in @($octantInstaller, $octantExe)) {
    if ([System.Diagnostics.FileVersionInfo]::GetVersionInfo($path).CompanyName -cne 'Ogard Labs AS') {
      throw "Wrong company in the file properties of $path"
    }
  }
  if ($key.UninstallString -cne ('"' + $octantUninstaller + '"')) { throw 'The Apps list entry runs another uninstaller' }
  if ($key.QuietUninstallString -cne ('"' + $octantUninstaller + '" /S')) { throw 'The quiet uninstall entry is wrong' }
  if ($key.InstallLocation -cne $octantInstall) { throw 'The Apps list entry names another folder' }
  if (Test-Path -LiteralPath $octantMachineKey) { throw 'The per-user installer wrote a machine-wide entry' }
  $link = (New-Object -ComObject WScript.Shell).CreateShortcut($octantShortcut)
  if ($link.TargetPath -ine $octantExe) { throw 'The Start menu entry starts another program' }
}

try {
  # First install, silently, for this user only.
  $code = Invoke-OctantInstaller @('/S') 300
  if ($code -ne 0) { throw "The silent install exited $code" }
  Assert-Installed
  Write-Evidence @{ installedPerUser = $octantInstall }

  # Start it with a user-owned token and wait for its window and host profile.
  & $Launcher --profile-user-owner (Join-Path $PSHOME 'pwsh.exe') -NoProfile -File (Join-Path $PSScriptRoot 'windows-installer\start-installed.ps1') $octantExe
  if ($LASTEXITCODE -ne 0) { throw 'The installed app did not start under a user-owned token' }
  Stop-OctantProcesses

  # An update while the program runs waits for it, then refuses and leaves
  # the installed copy untouched. A running program file is what the
  # installer waits on (a window or a host both hold it), so the installed
  # program runs here as Node with an idle script: it holds the file without
  # starting the app or touching its profile.
  $env:ELECTRON_RUN_AS_NODE = '1'
  try {
    $holder = Start-Process -FilePath $octantExe -ArgumentList @('-e', '"setTimeout(() => {}, 150000)"') -PassThru -WindowStyle Hidden
  } finally {
    Remove-Item Env:\ELECTRON_RUN_AS_NODE
  }
  Start-Sleep -Seconds 2
  if ($holder.HasExited) { throw 'The installed program did not stay running to hold its file' }
  $before = (Get-FileHash -LiteralPath $octantExe -Algorithm SHA256).Hash
  $code = Invoke-OctantInstaller @('/S') 180
  if ($code -ne 3) { throw "An install over the running app exited $code, not the busy refusal" }
  if ($holder.HasExited) { throw 'The refused install stopped the running program' }
  if ((Get-FileHash -LiteralPath $octantExe -Algorithm SHA256).Hash -cne $before) { throw 'The refused install changed the app' }
  Write-Evidence @{ installOverRunningAppRefused = $true }
  Stop-OctantProcesses

  # Installing again once it has stopped replaces it through its own uninstaller.
  $code = Invoke-OctantInstaller @('/S') 300
  if ($code -ne 0) { throw "Installing over the stopped app exited $code" }
  Assert-Installed
  Write-Evidence @{ reinstalledOverPreviousVersion = $true }

  # A file the person put in the install folder is not the installer's to remove.
  $octantNote = Join-Path $octantInstall 'kept-by-person.txt'
  Set-Content -LiteralPath $octantNote -Value 'not installed by Octant'
  # Nor is anything in the data folders. Stable keeps its window storage in
  # its host data folder, so only the local one exists after a run; the
  # roaming one is created here so the uninstaller meets both.
  $octantProfile = Join-Path $octantLocal "$octantProduct\hosts\octant"
  if (-not (Test-Path -LiteralPath $octantProfile)) { throw 'The host profile is missing before uninstalling' }
  $octantProfileFiles = @(Get-ChildItem -LiteralPath $octantProfile -Recurse -Force -File).Count
  $octantSentinels = @()
  foreach ($folder in $octantDataFolders) {
    if (-not (Test-Path -LiteralPath $folder)) { [void](New-Item -ItemType Directory -Path $folder) }
    $sentinel = Join-Path $folder 'kept-by-person.txt'
    Set-Content -LiteralPath $sentinel -Value 'data the uninstaller must keep'
    $octantSentinels += $sentinel
  }

  # Hold the shortcut without delete sharing. Run in place, as an update
  # does, so the exit code comes from the actual uninstaller, not its stub.
  $shortcutReader = [IO.File]::Open($octantShortcut, 'Open', 'Read', 'Read')
  try {
    $elapsed = [Diagnostics.Stopwatch]::StartNew()
    $code = Invoke-OctantInstaller @('/S', "_?=$octantInstall") 90 $octantUninstaller
    if ($code -ne 3) { throw "Uninstall with the shortcut in use exited $code, expected busy" }
    if ($elapsed.Elapsed.TotalSeconds -lt 8) { throw 'The uninstaller did not wait for the shortcut' }
  } finally {
    $shortcutReader.Dispose()
  }
  Assert-Installed
  Write-Evidence @{ uninstallWithBusyShortcutRefused = $true }

  Start-Process -FilePath $octantUninstaller -ArgumentList @('/S') -Wait
  # The uninstaller copies itself out of the folder and runs from there.
  $deadline = [DateTime]::UtcNow.AddSeconds(120)
  while ((Test-Path -LiteralPath $octantExe) -or (Test-Path -LiteralPath $octantUninstallKey)) {
    if ([DateTime]::UtcNow -gt $deadline) { throw 'The uninstall did not finish within 120 seconds' }
    Start-Sleep -Milliseconds 500
  }
  foreach ($path in @($octantUninstaller, $octantShortcut, $octantUninstallKey, $octantProtocolKey)) {
    if (Test-Path -LiteralPath $path) { throw "The uninstall left $path" }
  }
  $runKey = Get-ItemProperty -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -ErrorAction SilentlyContinue
  if ($runKey) {
    foreach ($property in $runKey.PSObject.Properties) {
      if ([string]$property.Value -like "*$octantExe*") { throw 'The uninstall left a login item for the removed app' }
    }
  }
  $left = @(Get-ChildItem -LiteralPath $octantInstall -Recurse -Force)
  if ($left.Count -ne 1 -or $left[0].FullName -ne $octantNote) {
    throw ('The uninstall left installed files: ' + (($left | ForEach-Object FullName) -join ', '))
  }
  foreach ($sentinel in $octantSentinels) {
    if (-not (Test-Path -LiteralPath $sentinel)) { throw "The uninstall removed the person's data at $sentinel" }
  }
  if (-not (Test-Path -LiteralPath $octantProfile) -or @(Get-ChildItem -LiteralPath $octantProfile -Recurse -Force -File).Count -ne $octantProfileFiles) {
    throw 'The uninstall changed the host profile'
  }
  Write-Evidence @{ uninstalledCleanly = $true; personFileKept = $true; dataKept = $true }
} finally {
  Stop-OctantProcesses
  if (Test-Path -LiteralPath $octantUninstallKey) {
    Start-Process -FilePath $octantUninstaller -ArgumentList @('/S') -Wait -ErrorAction SilentlyContinue
  }
  # Everything below was created by this run on a runner that had none of it.
  foreach ($path in @($octantInstall) + $octantDataFolders) {
    if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Recurse -Force }
  }
  foreach ($key in @($octantUninstallKey, $octantProtocolKey)) {
    if (Test-Path -LiteralPath $key) { Remove-Item -LiteralPath $key -Recurse -Force }
  }
  if (Test-Path -LiteralPath $octantShortcut) { Remove-Item -LiteralPath $octantShortcut -Force }
}
Write-Evidence @{ ownedInstallerStateAbsent = $true }
