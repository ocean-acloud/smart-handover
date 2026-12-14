# Smart Handover by Ocean Nguyen <ocean.nguyen@acloud.asia>
$Version='4.3.59'
$Expected='__PAYLOAD_SHA256__'
$Self=$env:SMART_HANDOVER_SELF
$AppUrl='http://127.0.0.1:4317/'
$HealthUrl=$AppUrl+'api/health'
$StopUrl=$AppUrl+'api/stop'
$Base=Join-Path $env:LOCALAPPDATA 'SmartHandover'
$Target=Join-Path $Base ('app-'+$Version)
$Stamp=Join-Path $Target '.payload-sha256'
$PidFile=Join-Path $Base 'server.pid'
$Err=Join-Path $Base 'server-stderr.log'
$Diag=Join-Path $Base 'server-error.log'
$Out=Join-Path $Base 'server-output.log'
$script:InstallBackup=$null
$Mutex=New-Object -TypeName Threading.Mutex -ArgumentList $false,'Local\SmartHandoverLauncher'
$WaitedForLauncher=!$Mutex.WaitOne(0)
if($WaitedForLauncher -and !$Mutex.WaitOne(30000)){throw 'Another Smart Handover launcher is still running.'}

function Get-Health {
  try { return Invoke-RestMethod -UseBasicParsing -Uri $HealthUrl -TimeoutSec 1 } catch { return $null }
}
function Test-CurrentServer($health=$null) {
  if($null -eq $health){$health=Get-Health}
  return ($health -and $health.ok -eq $true -and [string]$health.version -eq $Version)
}
function Test-AppReady {
  try {
    $response=Invoke-WebRequest -UseBasicParsing -Uri $AppUrl -TimeoutSec 2
    $content=[string]$response.Content
    return ([int]$response.StatusCode -eq 200 -and $content -match '(?i)<div[^>]+id=["'']root["'']' -and $content -match '(?i)<script')
  } catch { return $false }
}
function Open-App { Start-Process $AppUrl }
function Write-ExactStartupFailure([string]$Message) {
  $safe=([string]$Message -replace "`r|`n",' ').Trim()
  if($safe.Length -gt 4000){$safe=$safe.Substring(0,4000)}
  try{[IO.File]::AppendAllText($Err,('['+[DateTime]::UtcNow.ToString('o')+'] '+$safe+[Environment]::NewLine),(New-Object Text.UTF8Encoding($false)))}catch{}
  Write-StartupDiagnostic $safe
}
function Assert-StartupFilesAndParser {
  $required=@('server\SmartHandover.ps1','server\TeamsCardPipeline.ps1','dist\index.html','dist\assets\app.js','dist\assets\app.css','verify-teams-card.ps1','tests\CardFixtures.ps1')
  foreach($relative in $required){$full=Join-Path $Target $relative;if(!(Test-Path -LiteralPath $full -PathType Leaf)){throw ('Startup prerequisite missing: '+$full)}}
  foreach($relative in @('server\SmartHandover.ps1','server\TeamsCardPipeline.ps1','verify-teams-card.ps1','tests\CardFixtures.ps1')){
    $full=Join-Path $Target $relative;$tokens=$null;$parseErrors=$null
    [void][Management.Automation.Language.Parser]::ParseFile($full,[ref]$tokens,[ref]$parseErrors)
    if($parseErrors -and $parseErrors.Count -gt 0){
      $first=$parseErrors[0];$line=[int]$first.Extent.StartLineNumber;$column=[int]$first.Extent.StartColumnNumber;$source=([string]$first.Extent.Text -replace "`r|`n",' ').Trim()
      $detail=('PowerShell parser check failed: {0}:{1}:{2}: {3}; source: {4}' -f $full,$line,$column,[string]$first.Message,$source)
      Write-ExactStartupFailure $detail
      throw $detail
    }
  }
}
function Test-SmartHandoverProcess([int]$ProcessId) {
  try {
    $process=Get-CimInstance Win32_Process -Filter ('ProcessId = '+$ProcessId) -ErrorAction Stop
    if(!$process){return $false}
    $command=[string]$process.CommandLine
    return ($command -match '(?i)SmartHandover\.ps1' -and $command -match '(?i)SmartHandover')
  } catch { return $false }
}
function Stop-KnownProcess {
  if(!(Test-Path $PidFile)){return}
  try{$saved=[int]([IO.File]::ReadAllText($PidFile).Trim())}catch{Remove-Item $PidFile -Force -ErrorAction SilentlyContinue;return}
  if($saved -le 0){Remove-Item $PidFile -Force -ErrorAction SilentlyContinue;return}
  $process=Get-Process -Id $saved -ErrorAction SilentlyContinue
  if(!$process){Remove-Item $PidFile -Force -ErrorAction SilentlyContinue;return}
  if(Test-SmartHandoverProcess $saved){Stop-Process -Id $saved -Force -ErrorAction SilentlyContinue;try{$process.WaitForExit(3000)|Out-Null}catch{}}
  Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
}
function Stop-PreviousServer($health=$null) {
  if($null -eq $health){$health=Get-Health}
  if($health -and $health.ok -eq $true){
    try{Invoke-RestMethod -UseBasicParsing -Uri $StopUrl -Method Post -ContentType 'application/json' -Body '{}' -TimeoutSec 2|Out-Null}catch{}
    for($i=0;$i -lt 50;$i++){Start-Sleep -Milliseconds 100;if(!(Get-Health)){return}}
  }
  Stop-KnownProcess
}
function Test-InstalledPayload {
  if(!(Test-Path $Stamp) -or !(Test-Path (Join-Path $Target 'server\SmartHandover.ps1')) -or !(Test-Path (Join-Path $Target 'server\TeamsCardPipeline.ps1')) -or !(Test-Path (Join-Path $Target 'dist\index.html')) -or !(Test-Path (Join-Path $Target 'verify-teams-card.ps1'))){return $false}
  try{return ([IO.File]::ReadAllText($Stamp).Trim() -eq $Expected)}catch{return $false}
}
function Install-Payload {
  $Lines=[IO.File]::ReadAllLines($Self)
  $Marker='__SMART_'+'HANDOVER_PAYLOAD__'
  $Index=[Array]::IndexOf($Lines,$Marker)
  if($Index -lt 0){throw 'Embedded payload marker was not found.'}
  $B64=($Lines[($Index+1)..($Lines.Length-1)] -join '') -replace '\s',''
  $Zip=Join-Path $env:TEMP ('SmartHandover-'+[guid]::NewGuid().ToString('N')+'.zip')
  [IO.File]::WriteAllBytes($Zip,[Convert]::FromBase64String($B64))
  $Actual=(Get-FileHash -Algorithm SHA256 -LiteralPath $Zip).Hash.ToLowerInvariant()
  if($Actual -ne $Expected){Remove-Item $Zip -Force;throw 'Embedded payload checksum failed.'}
  $Extract=Join-Path $env:TEMP ('SmartHandover-'+[guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $Extract|Out-Null
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [IO.Compression.ZipFile]::ExtractToDirectory($Zip,$Extract)
  Remove-Item $Zip -Force
  $Manifest=Join-Path $Extract 'MANIFEST-SHA256.txt'
  foreach($Line in [IO.File]::ReadAllLines($Manifest)){
    if($Line -notmatch '^([0-9a-f]{64})  (.+)$'){throw 'Internal manifest is invalid.'}
    $P=Join-Path $Extract ($Matches[2] -replace '/','\')
    if(!(Test-Path $P)){throw ('Missing payload file: '+$Matches[2])}
    $H=(Get-FileHash -Algorithm SHA256 -LiteralPath $P).Hash.ToLowerInvariant()
    if($H -ne $Matches[1]){throw ('Payload verification failed: '+$Matches[2])}
  }
  $replaceBackup=$null
  if(Test-Path $Target){$replaceBackup=Join-Path $Base ('.rollback-'+$Version+'-'+[DateTime]::UtcNow.ToString('yyyyMMddHHmmss'));Move-Item -LiteralPath $Target -Destination $replaceBackup}
  try { Move-Item -LiteralPath $Extract -Destination $Target }
  catch { if($replaceBackup -and (Test-Path $replaceBackup) -and !(Test-Path $Target)){Move-Item -LiteralPath $replaceBackup -Destination $Target};throw }
  [IO.File]::WriteAllText($Stamp,$Expected)
  $script:InstallBackup=$replaceBackup
}
function Get-LogTail([string]$Path) {
  try {
    if(!(Test-Path $Path)){return ''}
    $lines=@(Get-Content -LiteralPath $Path -Tail 12 -ErrorAction Stop)
    $text=($lines -join ' ') -replace '(?i)(access_token|refresh_token|authorization|code_verifier|client_secret)\s*[:=]\s*[^\s,;]+','$1=[redacted]'
    if($text.Length -gt 1800){$text=$text.Substring($text.Length-1800)}
    return $text
  } catch { return '' }
}
function Write-StartupDiagnostic([string]$Message) {
  try {
    $safe=([string]$Message -replace "`r|`n",' ').Trim()
    if($safe.Length -gt 2000){$safe=$safe.Substring(0,2000)}
    $line='['+[DateTime]::UtcNow.ToString('o')+'] startup message='+$safe
    [IO.File]::AppendAllText($Diag,$line+[Environment]::NewLine,[Text.Encoding]::UTF8)
  } catch {}
}
function Start-Server {
  Assert-StartupFilesAndParser
  $Server=Join-Path $Target 'server\SmartHandover.ps1'
  foreach($Log in @($Err,$Out,$Diag)){if((Test-Path $Log) -and (Get-Item $Log).Length -gt 2097152){Move-Item $Log ($Log+'.previous') -Force}}
  $arguments='-NoProfile -ExecutionPolicy Bypass -File "'+$Server+'" -Port 4317'
  $Proc=Start-Process -FilePath 'powershell.exe' -ArgumentList $arguments -WindowStyle Hidden -PassThru -RedirectStandardError $Err -RedirectStandardOutput $Out
  [IO.File]::WriteAllText($PidFile,[string]$Proc.Id)
  for($i=0;$i -lt 200;$i++){
    Start-Sleep -Milliseconds 100
    if((Test-CurrentServer) -and (Test-AppReady)){return}
    if($Proc.HasExited){break}
  }
  $tail=Get-LogTail $Err
  if(!$tail){$tail=Get-LogTail $Out}
  if(!$Proc.HasExited -and (Test-SmartHandoverProcess $Proc.Id)){Stop-Process -Id $Proc.Id -Force -ErrorAction SilentlyContinue}
  Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
  $detail=if($tail){' Startup detail: '+$tail}else{' No startup detail was written; port 4317 may be held by another local process.'}
  Write-ExactStartupFailure $detail
  throw ('Smart Handover could not start.'+$detail+' Review '+$Err+' and '+$Diag)
}

try {
  $initialHealth=Get-Health
  if((Test-CurrentServer $initialHealth) -and (Test-AppReady)){if(!$WaitedForLauncher){Open-App};return}
  New-Item -ItemType Directory -Force -Path $Base|Out-Null
  Stop-PreviousServer $initialHealth
  if(!(Test-InstalledPayload)){Install-Payload}
  Start-Server
  if(!(Test-AppReady)){throw 'Startup self-test failed: the local server health check passed but the application page was not ready.'}
  Open-App
  if($script:InstallBackup -and (Test-Path $script:InstallBackup)){Remove-Item -LiteralPath $script:InstallBackup -Recurse -Force -ErrorAction SilentlyContinue;$script:InstallBackup=$null}
  Write-Host ('Smart Handover '+$Version+' is ready at '+$AppUrl) -ForegroundColor Green
} catch {
  $failure=$_
  if($script:InstallBackup -and (Test-Path $script:InstallBackup)){
    try { if(Test-Path $Target){Remove-Item -LiteralPath $Target -Recurse -Force};Move-Item -LiteralPath $script:InstallBackup -Destination $Target;$script:InstallBackup=$null } catch {}
  }
  Write-ExactStartupFailure ([string]$failure.Exception.Message)
  throw
} finally {
  try{$Mutex.ReleaseMutex()}catch{}
  $Mutex.Dispose()
}
