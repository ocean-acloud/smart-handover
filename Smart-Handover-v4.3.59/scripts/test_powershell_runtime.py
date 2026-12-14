#!/usr/bin/env python3
"""Run optional PowerShell parser and loopback posting integration checks."""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPORT = ROOT / "build" / "powershell-runtime-check.json"

HARNESS = r'''param([string]$Root)
$runtimeErrorAction = 'Stop'
$files = @(Get-ChildItem -LiteralPath $Root -Recurse -File -Filter '*.ps1')
$parseFailures = @()
foreach($scriptFile in $files){
  $parseTokens = $null
  $parseIssues = $null
  [void][System.Management.Automation.Language.Parser]::ParseFile($scriptFile.FullName,[ref]$parseTokens,[ref]$parseIssues)
  foreach($parseIssue in @($parseIssues)){$parseFailures += ($scriptFile.FullName+':'+$parseIssue.Extent.StartLineNumber+': '+$parseIssue.Message)}
}
if($parseFailures.Count){throw ('PowerShell parser failures: '+($parseFailures -join ' | '))}
. (Join-Path $Root 'server/SmartHandover.ps1') -PostingTransportOnly
$legacySingletonJson=@(@{a=1}) | ConvertTo-Json -Compress
if($legacySingletonJson -ne '{"a":1}'){throw ('The runtime did not reproduce the one-item pipeline collapse expected from Windows PowerShell 5.1. Actual: '+$legacySingletonJson)}
$selfCheck = Invoke-PostingSelfCheck
if([string]$selfCheck.status -ne 'ok'){throw ([string]$selfCheck.message+' '+[string]$selfCheck.scriptName+':'+[string]$selfCheck.lineNumber+' '+[string]$selfCheck.scriptLine)}
$integrityUrl='http://127.0.0.1:43170/posting-self-check?sp=%2Ftriggers%2Fmanual%2Frun'
$integritySettings=[pscustomobject]@{flowUrl=$integrityUrl;flowUrlLength=$integrityUrl.Length;flowUrlSha256=(Get-TextSha256 $integrityUrl)}
$integrity=Get-PostingUrlIntegrity $integritySettings
if([string]$integrity.status -ne 'ok' -or !$integrity.escapedSpPresent){throw 'URL-integrity runtime check failed.'}
$envelope=New-TestWebhookEnvelope
$validated=Test-AdaptiveCardEnvelope $envelope 'stacked' 1 1 'none'
$singletonTokens=@('"attachments":[{','"body":[{','"items":[{','"columns":[{','"rows":[{','"cells":[{','"actions":[{')
foreach($singletonToken in $singletonTokens){if($validated.payload.IndexOf($singletonToken,[StringComparison]::Ordinal) -lt 0){throw ('Array-safe serializer did not emit the required singleton list token: '+$singletonToken)}}
$shapeCheck=Test-StrictAdaptiveCardJsonShape $validated.payload
foreach($requiredPath in @('attachments:array','attachments[].content.body:array','attachments[].content.body[].items:array')){if(@($shapeCheck.cardShape) -notcontains $requiredPath){throw ('cardShape omitted required safe outline path: '+$requiredPath)}}
$probe=New-Object SmartHandover.LoopbackPostingProbe
try{$sendResult=Invoke-TeamsCardSet @($envelope) ([string]$probe.Url) 'stacked' 'none' $null;if(!$probe.Wait(10000)){throw 'Loopback mock timed out.'};if([string]$probe.Error){throw ([string]$probe.Error)};if([int]$sendResult.statusCode -ne 202){throw 'Send/test-message runtime check did not return HTTP 202.'};if([int]$sendResult.postingDiagnostics.httpStatus -ne 202){throw 'Posting diagnostics did not capture HTTP 202.'}}finally{$probe.Dispose()}
[pscustomobject]@{parserFiles=$files.Count;selfCheckStatus=$selfCheck.status;selfCheckHttpStatus=$selfCheck.httpStatus;urlIntegrityStatus=$integrity.status;sendStatus=$sendResult.statusCode;diagnosticsStatus=$sendResult.postingDiagnostics.httpStatus;legacySingletonPipelineCollapsed=$true;powerShellVersion=$PSVersionTable.PSVersion.ToString()}|ConvertTo-Json -Compress
'''


def write_report(data: dict) -> None:
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    REPORT.write_text(json.dumps(data, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def main() -> int:
    executable = shutil.which("pwsh") or shutil.which("powershell") or shutil.which("powershell.exe")
    checked_at = datetime.now(timezone.utc).isoformat()
    if not executable:
        report = {
            "status": "skipped",
            "checkedAt": checked_at,
            "reason": "Neither pwsh nor Windows PowerShell is installed in the build environment.",
            "staticCheckRequired": True,
        }
        write_report(report)
        print("POWERSHELL_RUNTIME_CHECK=SKIPPED reason=Neither pwsh nor Windows PowerShell is installed in the build environment.")
        return 0
    with tempfile.TemporaryDirectory(prefix="smart-handover-pwsh-") as temporary:
        harness = Path(temporary) / "runtime-check.ps1"
        harness.write_text(HARNESS, encoding="utf-8")
        command = [executable, "-NoLogo", "-NoProfile", "-File", str(harness), "-Root", str(ROOT)]
        completed = subprocess.run(command, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if completed.returncode:
        report = {
            "status": "failed",
            "checkedAt": checked_at,
            "executable": executable,
            "stdout": completed.stdout[-4000:],
            "stderr": completed.stderr[-4000:],
        }
        write_report(report)
        print("POWERSHELL_RUNTIME_CHECK=FAILED", file=sys.stderr)
        print(completed.stderr[-4000:], file=sys.stderr)
        return completed.returncode or 1
    last_line = next((line for line in reversed(completed.stdout.splitlines()) if line.strip().startswith("{")), "{}")
    details = json.loads(last_line)
    report = {"status": "passed", "checkedAt": checked_at, "executable": executable, **details}
    write_report(report)
    print(f"POWERSHELL_RUNTIME_CHECK=PASSED parserFiles={details.get('parserFiles', 0)} sendStatus={details.get('sendStatus', 0)}")
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
