# Smart Handover 4.3.59 offline Teams card verification.
# No network access and no webhook URL are used.
[CmdletBinding()]
param()
Set-StrictMode -Version 2.0
. (Join-Path $PSScriptRoot 'server\TeamsCardPipeline.ps1')
. (Join-Path $PSScriptRoot 'tests\CardFixtures.ps1')

$script:Failures = 0
function Write-CaseResult {
    param(
        [Parameter(Mandatory=$true)][string]$Name,
        [Parameter(Mandatory=$true)][bool]$Passed,
        [AllowNull()][AllowEmptyCollection()][string[]]$Lines = @()
    )
    $safeLines = @($Lines | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
    $detail = if ($safeLines.Count -gt 0) { ' - ' + ($safeLines -join '; ') } else { '' }
    if ($Passed) { Write-Host ('[PASS] ' + $Name + $detail) -ForegroundColor Green }
    else { $script:Failures++; Write-Host ('[FAIL] ' + $Name + $detail) -ForegroundColor Red }
}
function Invoke-PositiveCase([string]$Name,[object]$Card) {
    try {
        $json = New-TeamsMessageJson -Card $Card
        Write-Host (' JSON bytes: ' + [Text.Encoding]::UTF8.GetByteCount($json))
        Write-Host (' JSON first 300 characters: ' + $json.Substring(0,[Math]::Min(300,$json.Length)))
        $result = Test-TeamsMessageJson -Json $json
        $parsedAttachments = if ($result.Parsed) { Get-SafeProperty $result.Parsed 'attachments' $null } else { $null }
        $strict = $result.Success -and ($json.StartsWith('{"type":"message","attachments":[{"contentType":')) -and
                  (Test-ActualJsonArray $parsedAttachments) -and (@($parsedAttachments).Count -eq 1) -and
                  ($json -notmatch '"(?:Capacity|Count|IsFixedSize)"\s*:')
        Write-CaseResult -Name $Name -Passed $strict -Lines $result.Lines
    } catch { Write-CaseResult -Name $Name -Passed $false -Lines @($_.Exception.Message) }
}
function Invoke-NegativeCase([string]$Name,[string]$Json,[string]$ExpectedText) {
    try {
        $result = Test-TeamsMessageJson -Json $Json
        $combined = @($result.Lines) -join ' '
        $passed = (-not $result.Success) -and ($combined -match [regex]::Escape($ExpectedText))
        Write-CaseResult -Name $Name -Passed $passed -Lines $result.Lines
    } catch { Write-CaseResult -Name $Name -Passed $false -Lines @('Verifier crashed: ' + $_.Exception.Message) }
}
function Invoke-PropertyCase([string]$Name,[object]$Container) {
    try {
        $value = Get-SafeProperty -InputObject $Container -Name 'items' -Default $null
        $passed = (Test-ActualJsonArray $value) -and (@($value).Count -eq 1)
        Write-CaseResult -Name $Name -Passed $passed -Lines $(if ($passed) { @('Get-SafeProperty preserved array(1).') } else { @('Get-SafeProperty did not preserve array(1).') })
    } catch { Write-CaseResult -Name $Name -Passed $false -Lines @($_.Exception.Message) }
}

Write-Host 'Smart Handover 4.3.59 offline Teams card verification'
Write-Host ('PowerShell ' + $PSVersionTable.PSVersion + '; no network and no webhook URL')

try {
    $literal = New-TeamsMessageJson -Card ([ordered]@{type='AdaptiveCard';version='1.5';body=@([ordered]@{type='TextBlock';text='literal';wrap=$true})})
    $literalPass = $literal.StartsWith('{"type":"message","attachments":[{"contentType":') -and
                   $literal.Contains('"body":[{') -and
                   ($literal -notmatch '"(?:Capacity|Count|IsFixedSize)"\s*:')
    Write-CaseResult -Name 'Literal wire prefix and collection-property guard' -Passed $literalPass -Lines $(if($literalPass){@('attachments begins with literal [{ and body begins with literal [{.') }else{@('The direct wire contract or collection-property guard failed.')})
} catch { Write-CaseResult -Name 'Literal wire prefix and collection-property guard' -Passed $false -Lines @($_.Exception.Message) }

Invoke-PropertyCase 'Get-Property / Hashtable' @{items=@(@{type='TextBlock'})}
Invoke-PropertyCase 'Get-Property / ordered dictionary' ([ordered]@{items=@([ordered]@{type='TextBlock'})})
Invoke-PropertyCase 'Get-Property / PSCustomObject' ([pscustomobject]@{items=@([pscustomobject]@{type='TextBlock'})})
Invoke-PositiveCase 'Self-check card' (New-SelfCheckCard)
Invoke-PositiveCase 'Stacked / one ticket' (New-StackedFixture 1)
Invoke-PositiveCase 'Stacked / three tickets' (New-StackedFixture 3)
Invoke-PositiveCase 'Table / one ticket' (New-TableFixture 1)
Invoke-PositiveCase 'Table / three tickets' (New-TableFixture 3)
Invoke-PositiveCase 'Nested serializer / Hashtable objects' (New-HashtableFixture)
Invoke-PositiveCase 'Nested serializer / ordered dictionary objects' (New-OrderedFixture)
Invoke-PositiveCase 'Nested serializer / PSCustomObject objects' (New-PSCustomObjectFixture)
Invoke-NegativeCase 'Exact user output / Self-check attachments object' (New-BadAttachmentsObjectJson (New-SelfCheckCard)) 'attachments: object'
Invoke-NegativeCase 'Exact user output / Stacked one-ticket attachments object' (New-BadAttachmentsObjectJson (New-StackedFixture 1)) 'attachments: object'
Invoke-NegativeCase 'Exact user output / Stacked three-ticket attachments object' (New-BadAttachmentsObjectJson (New-StackedFixture 3)) 'attachments: object'
Invoke-NegativeCase 'Exact user output / Table one-ticket attachments object' (New-BadAttachmentsObjectJson (New-TableFixture 1)) 'attachments: object'
Invoke-NegativeCase 'Exact user output / Table three-ticket attachments object' (New-BadAttachmentsObjectJson (New-TableFixture 3)) 'attachments: object'
Invoke-NegativeCase 'Exact v4.3.55 attachments-object regression' (Get-BadAttachmentsObjectJson) 'attachments: object'
Invoke-PositiveCase 'Exact v4.3.53 pre-send regression / PSCustomObject input' (New-PSCustomObjectFixture)
Invoke-NegativeCase 'Collection implementation properties diagnostic' '{"type":"message","attachments":[{"contentType":"application/vnd.microsoft.card.adaptive","content":{"type":"AdaptiveCard","version":"1.5","body":[{"Capacity":4,"Count":2,"IsFixedSize":false}]}}]}' 'leaked collection implementation properties'
Invoke-NegativeCase 'Missing attachments diagnostic' '{"type":"message"}' 'attachments: missing'
Invoke-NegativeCase 'Empty attachments diagnostic' '{"type":"message","attachments":[]}' 'attachments: array(0)'
try { Write-CaseResult -Name 'Empty verifier detail collection' -Passed $true -Lines @() }
catch { Write-CaseResult -Name 'Empty verifier detail collection' -Passed $false -Lines @('Verifier crashed: ' + $_.Exception.Message) }

if ($script:Failures -eq 0) { Write-Host 'PASS - every case passed.' -ForegroundColor Green; exit 0 }
Write-Host ('FAIL - ' + $script:Failures + ' case(s) failed.') -ForegroundColor Red
exit 1
