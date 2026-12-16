# Smart Handover one-click launcher with strict fail-fast checks (uses rvben/teams-cli)
$ErrorActionPreference = 'Stop'

$WorkspaceApp = Join-Path $PSScriptRoot 'Smart-Handover-v4.3.59'
$DataDir = Join-Path $env:LOCALAPPDATA 'SmartHandover'
$TargetApp = Join-Path $DataDir 'app-4.3.59'
$AppUrl = 'http://127.0.0.1:4317/'
$PidFile = Join-Path $DataDir 'server.pid'
$StdOutLog = Join-Path $DataDir 'server-output.log'
$StdErrLog = Join-Path $DataDir 'server-stderr.log'
$TeamsCliVersion = 'v0.2.11'
$TeamsCliUrl = "https://github.com/rvben/teams-cli/releases/download/$TeamsCliVersion/teams-cli-$TeamsCliVersion-x86_64-pc-windows-msvc.tar.gz"

function Fail-Startup([string]$Message) {
  Write-Host ''
  Write-Host ('[ERROR] ' + $Message) -ForegroundColor Red
  exit 1
}

function Install-TeamsCli([string]$BinDir) {
  New-Item -ItemType Directory -Force -Path $BinDir | Out-Null
  $tarCmd = Get-Command tar.exe -ErrorAction SilentlyContinue
  if ($null -eq $tarCmd) {
    Fail-Startup ("tar.exe was not found on this Windows system. Please manually download teams.exe ($TeamsCliVersion) from $TeamsCliUrl into $BinDir.")
  }

  $archivePath = Join-Path $env:TEMP ("teams-cli-$TeamsCliVersion-" + [guid]::NewGuid().ToString('N') + '.tar.gz')
  $prevProgress = $ProgressPreference
  $ProgressPreference = 'SilentlyContinue'
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -UseBasicParsing -Uri $TeamsCliUrl -OutFile $archivePath -TimeoutSec 120
  } catch {
    Fail-Startup ("Failed to download rvben/teams-cli $TeamsCliVersion from $TeamsCliUrl`: $($_.Exception.Message)")
  } finally {
    $ProgressPreference = $prevProgress
  }

  $tarExit = 1
  $prevEap = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    & $tarCmd.Source -xzf $archivePath -C $BinDir
    $tarExit = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $prevEap
    if (Test-Path -LiteralPath $archivePath) {
      Remove-Item -LiteralPath $archivePath -Force -ErrorAction SilentlyContinue
    }
  }

  $installedExe = Join-Path $BinDir 'teams.exe'
  if ($tarExit -ne 0 -or -not (Test-Path -LiteralPath $installedExe -PathType Leaf)) {
    Fail-Startup ("Failed to extract teams.exe from $TeamsCliVersion archive (tar exit $tarExit). Manual download: $TeamsCliUrl")
  }
  return $installedExe
}

function Test-TeamsCliReady([string]$ExePath) {
  $prevEap = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  $docOut = & $ExePath doctor -o json 2>$null | Out-String
  $docExit = $LASTEXITCODE
  $ErrorActionPreference = $prevEap

  $docObj = $null
  if ($docOut) {
    try { $docObj = $docOut | ConvertFrom-Json } catch {}
  }

  $backendName = if ($docObj -and $docObj.backend) { [string]$docObj.backend } else { '' }
  $configOk = $false
  if ($docObj -and $docObj.checks) {
    $cfgChk = @($docObj.checks | Where-Object { $_.name -eq 'configuration' }) | Select-Object -First 1
    if ($cfgChk -and ($cfgChk.status -eq 'pass' -or $cfgChk.status -eq 'ok')) { $configOk = $true }
  }

  $writable = $true
  $ErrorActionPreference = 'Continue'
  $cfgOut = & $ExePath config show -o json 2>$null | Out-String
  $cfgExit = $LASTEXITCODE
  $ErrorActionPreference = $prevEap
  if ($cfgExit -eq 0 -and $cfgOut) {
    try {
      $cfgObj = $cfgOut | ConvertFrom-Json
      if ($cfgObj.read_only -eq $true -or ($null -ne $cfgObj.allow_send -and $cfgObj.allow_send -eq $false)) {
        $writable = $false
      }
    } catch {}
  }

  $configuredDesktop = ($backendName -eq 'desktop') -and $configOk -and $writable
  $healthy = ($docExit -eq 0) -and ($null -ne $docObj) -and ($docObj.healthy -eq $true)
  if ($configuredDesktop -and $healthy) {
    return [pscustomobject]@{ Ready = $true; ConfiguredDesktop = $true; Reason = '' }
  }

  $reason = if ($backendName -and $backendName -ne 'desktop') {
    "Teams CLI backend is '$backendName'; desktop-only mode (no OAuth/Graph) is required."
  } elseif (-not $writable) {
    'Teams CLI profile is read-only; writable desktop profile is required.'
  } elseif ($docObj -and $docObj.checks) {
    $failedChecks = @($docObj.checks | Where-Object { $_.status -eq 'fail' } | ForEach-Object { "$($_.name) ($($_.detail))" })
    if ($failedChecks.Count -gt 0) { 'Teams CLI checks failed: ' + ($failedChecks -join '; ') } else { 'Teams CLI desktop endpoint is not ready.' }
  } else {
    'Teams CLI is not configured for Teams Desktop yet.'
  }
  return [pscustomobject]@{ Ready = $false; ConfiguredDesktop = $configuredDesktop; Reason = $reason }
}

function Clear-StaleTeamsDesktopState([string]$ExePath) {
  $stateFile = Join-Path $env:LOCALAPPDATA 'teams-cli\desktop-connection.json'
  $prevEap = $ErrorActionPreference
  try {
    $userFlags = [Environment]::GetEnvironmentVariable('WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS', 'User')
    if ($userFlags -and $userFlags -match '(?<!\S)--remote-debugging-(port|address)(=|\s|$)') {
      $ErrorActionPreference = 'Continue'
      & $ExePath desktop clear-flags --yes 2>&1 | Out-Null
      $ErrorActionPreference = $prevEap
    }

    if (-not (Test-Path -LiteralPath $stateFile -PathType Leaf)) { return }

    $activeCli = @(Get-Process -Name 'teams', 'teams-cli' -ErrorAction SilentlyContinue | Where-Object { $_.Id -ne $PID })
    if ($activeCli.Count -gt 0) { return }

    $ErrorActionPreference = 'Continue'
    $statusOut = & $ExePath desktop status -o json 2>$null | Out-String
    $statusExit = $LASTEXITCODE
    $ErrorActionPreference = $prevEap
    $statusObj = $null
    if ($statusExit -eq 0 -and $statusOut) {
      try { $statusObj = $statusOut | ConvertFrom-Json } catch {}
    }

    if ($statusObj -and $statusObj.endpoint_available -eq $true) { return }
    if ($statusObj -and $statusObj.management -and ($statusObj.management.needs_recovery -eq $true -or $statusObj.management.settings_pending -eq $true)) {
      $ErrorActionPreference = 'Continue'
      & $ExePath desktop recover --yes 2>&1 | Out-Null
      $ErrorActionPreference = $prevEap
    }

    $stateObj = $null
    try { $stateObj = ([IO.File]::ReadAllText($stateFile)) | ConvertFrom-Json } catch {}

    $currentSessionId = [Diagnostics.Process]::GetCurrentProcess().SessionId
    $liveTeams = @{}
    foreach ($p in @(Get-Process ms-teams -ErrorAction SilentlyContinue)) {
      if ($p.SessionId -eq $currentSessionId) {
        try {
          $liveTeams[[string]$p.Id] = $p.StartTime.ToUniversalTime().Ticks.ToString()
        } catch {}
      }
    }

    $hasLiveOwner = $false
    if ($stateObj -and $stateObj.owners) {
      foreach ($owner in @($stateObj.owners)) {
        $oid = [string]$owner.id
        $ostart = [string]$owner.started
        if ($oid -and $liveTeams.ContainsKey($oid) -and $liveTeams[$oid] -ceq $ostart) {
          $hasLiveOwner = $true
          break
        }
      }
    }

    if (-not $hasLiveOwner) {
      $ErrorActionPreference = 'Continue'
      & $ExePath desktop disconnect --yes 2>&1 | Out-Null
      $ErrorActionPreference = $prevEap
      if (Test-Path -LiteralPath $stateFile -PathType Leaf) {
        Remove-Item -LiteralPath $stateFile -Force -ErrorAction SilentlyContinue
        Write-Host '[INFO] Cleared stale Teams CLI desktop session record from a previous Teams restart.' -ForegroundColor Yellow
      }
    }
  } finally {
    $ErrorActionPreference = $prevEap
  }
}

Write-Host 'Smart Handover 4.3.59 - Starting pre-flight checks...' -ForegroundColor Cyan

# 1. Locate rvben/teams-cli (teams.exe)
$teamsExe = ''
foreach ($candidate in @(
  (Join-Path $DataDir 'bin\teams.exe'),
  (Join-Path $DataDir 'bin\teams-cli.exe')
)) {
  if (Test-Path -LiteralPath $candidate -PathType Leaf) { $teamsExe = $candidate; break }
}
if (-not $teamsExe) {
  foreach ($cmdName in @('teams.exe', 'teams-cli.exe', 'teams', 'teams-cli')) {
    $cmd = Get-Command $cmdName -ErrorAction SilentlyContinue
    if ($null -ne $cmd -and $cmd.Source -and ($cmd.Source -match '\.exe$' -or $cmd.CommandType -eq 'Application')) {
      $teamsExe = $cmd.Source
      break
    }
  }
}
if (-not $teamsExe) {
  Write-Host ("[INFO] teams.exe (rvben/teams-cli $TeamsCliVersion) not found. Downloading automatically...") -ForegroundColor Cyan
  $teamsExe = Install-TeamsCli -BinDir (Join-Path $DataDir 'bin')
}
Write-Host ('[OK] teams-cli found: ' + $teamsExe) -ForegroundColor Green

# 2. Enforce zero-auth desktop-only Teams CLI setup (no OAuth / no Graph login)
$readyCheck = Test-TeamsCliReady -ExePath $teamsExe
if (-not $readyCheck.Ready) {
  Write-Host ('[WARN] ' + $readyCheck.Reason) -ForegroundColor Yellow
  $prevEap = $ErrorActionPreference
  if (-not $readyCheck.ConfiguredDesktop) {
    Write-Host 'Configuring local Teams Desktop profile (no OAuth, no login)...' -ForegroundColor Cyan
    $ErrorActionPreference = 'Continue'
    & $teamsExe init --backend desktop --desktop-client native --desktop-account work-school --allow-send --no-login
    $initExit = $LASTEXITCODE
    $ErrorActionPreference = $prevEap
    if ($initExit -ne 0) {
      Fail-Startup ('teams init --backend desktop exited with code ' + $initExit + '. Cannot start Smart Handover.')
    }
    $readyCheck = Test-TeamsCliReady -ExePath $teamsExe
  }
  if (-not $readyCheck.Ready) {
    Clear-StaleTeamsDesktopState -ExePath $teamsExe
    Write-Host 'Connecting to existing Teams Desktop session (desktop connect --desktop-client native)...' -ForegroundColor Cyan
    $ErrorActionPreference = 'Continue'
    & $teamsExe desktop connect --desktop-client native
    $connectExit = $LASTEXITCODE
    $ErrorActionPreference = $prevEap
    if ($connectExit -ne 0) {
      Fail-Startup ('teams desktop connect exited with code ' + $connectExit + '. Cannot connect to Teams Desktop.')
    }
    $readyCheck = Test-TeamsCliReady -ExePath $teamsExe
  }
  if (-not $readyCheck.Ready) {
    Fail-Startup ('Teams CLI desktop backend is still not ready: ' + $readyCheck.Reason)
  }
}
Write-Host '[OK] Teams CLI desktop session is connected and writable (zero OAuth/Graph).' -ForegroundColor Green

# 3. Stop any running Smart Handover instance
try {
  Invoke-RestMethod -UseBasicParsing -Uri ($AppUrl + 'api/stop') -Method Post -ContentType 'application/json' -Body '{}' -TimeoutSec 2 | Out-Null
  Start-Sleep -Milliseconds 500
} catch {}
if (Test-Path -LiteralPath $PidFile) {
  try {
    $oldPid = [int]([IO.File]::ReadAllText($PidFile).Trim())
    if ($oldPid -gt 0) {
      $oldProc = Get-Process -Id $oldPid -ErrorAction SilentlyContinue
      if ($oldProc) { Stop-Process -Id $oldPid -Force -ErrorAction SilentlyContinue; Start-Sleep -Milliseconds 300 }
    }
  } catch {}
}

# 4. Sync latest workspace server/dist/extension/tests into %LOCALAPPDATA%\SmartHandover\app-4.3.59 (preserving settings.bin)
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
if (Test-Path -LiteralPath (Join-Path $WorkspaceApp 'server\SmartHandover.ps1')) {
  New-Item -ItemType Directory -Force -Path $TargetApp | Out-Null
  Copy-Item -Path (Join-Path $WorkspaceApp 'server') -Destination $TargetApp -Recurse -Force
  Copy-Item -Path (Join-Path $WorkspaceApp 'dist') -Destination $TargetApp -Recurse -Force
  if (Test-Path -LiteralPath (Join-Path $WorkspaceApp 'browser-extension') -PathType Container) {
    Copy-Item -Path (Join-Path $WorkspaceApp 'browser-extension') -Destination $TargetApp -Recurse -Force
  }
  if (Test-Path -LiteralPath (Join-Path $WorkspaceApp 'tests\CardFixtures.ps1') -PathType Leaf) {
    $targetTestsDir = Join-Path $TargetApp 'tests'
    New-Item -ItemType Directory -Force -Path $targetTestsDir | Out-Null
    Copy-Item -Path (Join-Path $WorkspaceApp 'tests\CardFixtures.ps1') -Destination (Join-Path $targetTestsDir 'CardFixtures.ps1') -Force
  }
  Copy-Item -Path (Join-Path $WorkspaceApp 'verify-teams-card.ps1') -Destination $TargetApp -Force
}

$serverScript = Join-Path $TargetApp 'server\SmartHandover.ps1'
$pipelineScript = Join-Path $TargetApp 'server\TeamsCardPipeline.ps1'
$verifierScript = Join-Path $TargetApp 'verify-teams-card.ps1'
foreach ($reqFile in @($serverScript, $pipelineScript, $verifierScript, (Join-Path $TargetApp 'dist\index.html'), (Join-Path $TargetApp 'tests\CardFixtures.ps1'), (Join-Path $TargetApp 'browser-extension\manifest.json'))) {
  if (!(Test-Path -LiteralPath $reqFile -PathType Leaf)) {
    Fail-Startup ('Required app file missing: ' + $reqFile)
  }
}

# 5. PowerShell syntax check
foreach ($psFile in @($serverScript, $pipelineScript)) {
  $tokens = $null; $parseErrors = $null
  [void][System.Management.Automation.Language.Parser]::ParseFile($psFile, [ref]$tokens, [ref]$parseErrors)
  if ($parseErrors -and $parseErrors.Count -gt 0) {
    Fail-Startup ('PowerShell syntax error in ' + $psFile + ': ' + $parseErrors[0].Message)
  }
}

# 6. Offline Teams card verification
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $verifierScript | Out-Null
if ($LASTEXITCODE -ne 0) {
  Fail-Startup ('Teams card verification failed (' + $verifierScript + ').')
}
Write-Host '[OK] Teams card pipeline verified.' -ForegroundColor Green

# 7. Start SmartHandover.ps1 and verify health + self-check + Teams CLI Jira chat
$proc = Start-Process powershell.exe -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $serverScript) -WindowStyle Hidden -RedirectStandardOutput $StdOutLog -RedirectStandardError $StdErrLog -PassThru

$healthy = $false
for ($i = 0; $i -lt 30; $i++) {
  if ($proc.HasExited) {
    $errText = if (Test-Path $StdErrLog) { ([IO.File]::ReadAllText($StdErrLog)).Trim() } else { '' }
    Fail-Startup ('SmartHandover server exited unexpectedly. ' + $errText)
  }
  try {
    $h = Invoke-RestMethod -UseBasicParsing -Uri ($AppUrl + 'api/health') -TimeoutSec 2
    if ($h -and $h.ok -eq $true) { $healthy = $true; break }
  } catch {}
  Start-Sleep -Milliseconds 500
}
if (-not $healthy) {
  try { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue } catch {}
  Fail-Startup 'SmartHandover server did not become healthy on http://127.0.0.1:4317/ within 15 seconds.'
}

try {
  $state = Invoke-RestMethod -UseBasicParsing -Uri ($AppUrl + 'api/state') -TimeoutSec 5
  if ($state.postingSelfCheck.status -ne 'ok') {
    throw ('Posting self-check failed: ' + $state.postingSelfCheck.message)
  }
  $cliStatus = Invoke-RestMethod -UseBasicParsing -Uri ($AppUrl + 'api/teams-cli/status') -TimeoutSec 25
  if (-not $cliStatus.installed -or -not $cliStatus.authenticated) {
    throw ('teams-cli is not ready: ' + $cliStatus.detail)
  }
  while (-not $cliStatus.jiraChatFound) {
    Write-Host ''
    Write-Host '[SETUP REQUIRED] No Jira Cloud 1:1 chat was found in your Teams account yet.' -ForegroundColor Yellow
    Write-Host 'To accept and initialize it (one-time per user):' -ForegroundColor Cyan
    Write-Host '  1. Open Microsoft Teams -> Apps -> Jira Cloud -> Chat'
    Write-Host '  2. Click Accept / Allow if prompted (and connect to your Jira site if asked)'
    Write-Host '  3. Send "hi" once in that Jira chat so the 1:1 thread is created'
    $reply = Read-Host 'Press Enter to re-check now (or type Q to quit)'
    if ($reply -match '^[qQ]$') {
      throw 'Setup cancelled because no Jira Cloud 1:1 chat was initialized in Teams.'
    }
    $cliStatus = Invoke-RestMethod -UseBasicParsing -Uri ($AppUrl + 'api/teams-cli/status') -TimeoutSec 25
  }
} catch {
  try { Invoke-RestMethod -UseBasicParsing -Uri ($AppUrl + 'api/stop') -Method Post -TimeoutSec 2 | Out-Null } catch {}
  try { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue } catch {}
  Fail-Startup ([string]$_.Exception.Message)
}

Write-Host '[OK] Smart Handover server is healthy and Teams CLI Jira chat is ready. Opening browser...' -ForegroundColor Green
Start-Process $AppUrl
exit 0
