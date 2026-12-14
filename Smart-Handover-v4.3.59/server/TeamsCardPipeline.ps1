# Smart Handover 4.3.59 - the single production Teams-card JSON pipeline.
# Windows PowerShell 5.1 compatible. Card JSON never depends on ConvertTo-Json.
Set-StrictMode -Version 2.0

$script:SmartHandoverArrayProperties = @('attachments','body','items','columns','rows','cells','actions')
function Test-JsonArrayPropertyName {
    param([AllowNull()][string]$Name)
    # Windows PowerShell 5.1 can bind generic collection-membership calls differently for
    # HashSet, Dictionary and OrderedDictionary implementations.  The language
    # operator is deterministic for this seven-item string list and cannot call
    # an incompatible collection overload.
    return [bool]($script:SmartHandoverArrayProperties -contains [string]$Name)
}

function Test-JsonMapping {
    param([AllowNull()][object]$Value)
    if ($null -eq $Value) { return $false }
    if ($Value -is [System.Collections.IDictionary]) { return $true }
    if ($Value -is [System.Management.Automation.PSCustomObject]) { return $true }
    return $false
}

function Test-JsonSequence {
    param([AllowNull()][object]$Value)
    if ($null -eq $Value) { return $false }
    if ($Value -is [string] -or $Value -is [char]) { return $false }
    if (Test-JsonMapping $Value) { return $false }
    if ($Value -is [System.Array]) { return $true }
    if ($Value -is [System.Collections.IList]) { return $true }
    if ($Value -is [System.Collections.IEnumerable]) { return $true }
    return $false
}

function Get-SafeProperty {
    [CmdletBinding()]
    param(
        [AllowNull()][object]$InputObject,
        [Parameter(Mandatory=$true)][string]$Name,
        [AllowNull()][object]$Default = $null
    )
    if ($null -eq $InputObject) { return ,$Default }
    if ($InputObject -is [System.Collections.IDictionary]) {
        # Do not call the IDictionary membership method. JavaScriptSerializer returns a
        # generic Dictionary[string,object] whose visible Contains overload in
        # Windows PowerShell 5.1 expects KeyValuePair, producing the observed
        # "Cannot find an overload for Contains" verifier crash.
        foreach ($keyObject in @($InputObject.Keys)) {
            if ([string]::Equals([string]$keyObject,$Name,[StringComparison]::Ordinal)) {
                return ,$InputObject[$keyObject]
            }
        }
        return ,$Default
    }
    $property = $InputObject.PSObject.Properties[$Name]
    if ($null -eq $property) { return ,$Default }
    # The unary comma makes an array(1) one pipeline object instead of allowing
    # the function-output enumerator to unwrap it to its single element.
    return ,$property.Value
}

function Add-JsonStringLiteral {
    param(
        [Parameter(Mandatory=$true)][System.Text.StringBuilder]$Builder,
        [AllowNull()][string]$Text
    )
    if ($null -eq $Text) { [void]$Builder.Append('null'); return }
    [void]$Builder.Append('"')
    foreach ($character in $Text.ToCharArray()) {
        $code = [int][char]$character
        switch ($code) {
            8  { [void]$Builder.Append('\b'); break }
            9  { [void]$Builder.Append('\t'); break }
            10 { [void]$Builder.Append('\n'); break }
            12 { [void]$Builder.Append('\f'); break }
            13 { [void]$Builder.Append('\r'); break }
            34 { [void]$Builder.Append('\"'); break }
            92 { [void]$Builder.Append('\\'); break }
            default {
                if (($code -lt 32) -or ($code -gt 126)) {
                    [void]$Builder.Append(('\u{0:x4}' -f $code))
                } else {
                    [void]$Builder.Append($character)
                }
            }
        }
    }
    [void]$Builder.Append('"')
}

function Add-JsonArrayLiteral {
    param(
        [Parameter(Mandatory=$true)][System.Text.StringBuilder]$Builder,
        [AllowNull()][object]$Value
    )
    [void]$Builder.Append('[')
    $first = $true
    if ($null -ne $Value) {
        if ((Test-JsonSequence $Value) -and -not (Test-JsonMapping $Value)) {
            foreach ($element in $Value) {
                if (-not $first) { [void]$Builder.Append(',') }
                Add-JsonValueLiteral -Builder $Builder -Value $element
                $first = $false
            }
        } else {
            Add-JsonValueLiteral -Builder $Builder -Value $Value
        }
    }
    [void]$Builder.Append(']')
}

function Add-JsonMappingLiteral {
    param(
        [Parameter(Mandatory=$true)][System.Text.StringBuilder]$Builder,
        [Parameter(Mandatory=$true)][object]$Value
    )
    [void]$Builder.Append('{')
    $first = $true
    if ($Value -is [System.Collections.IDictionary]) {
        foreach ($keyObject in $Value.Keys) {
            $name = [string]$keyObject
            if (-not $first) { [void]$Builder.Append(',') }
            Add-JsonStringLiteral -Builder $Builder -Text $name
            [void]$Builder.Append(':')
            if (Test-JsonArrayPropertyName $name) {
                Add-JsonArrayLiteral -Builder $Builder -Value $Value[$keyObject]
            } else {
                Add-JsonValueLiteral -Builder $Builder -Value $Value[$keyObject]
            }
            $first = $false
        }
    } else {
        foreach ($property in $Value.PSObject.Properties) {
            if ($property.MemberType -notin @('NoteProperty','Property','AliasProperty','ScriptProperty')) { continue }
            $name = [string]$property.Name
            if (-not $first) { [void]$Builder.Append(',') }
            Add-JsonStringLiteral -Builder $Builder -Text $name
            [void]$Builder.Append(':')
            if (Test-JsonArrayPropertyName $name) {
                Add-JsonArrayLiteral -Builder $Builder -Value $property.Value
            } else {
                Add-JsonValueLiteral -Builder $Builder -Value $property.Value
            }
            $first = $false
        }
    }
    [void]$Builder.Append('}')
}

function Add-JsonValueLiteral {
    param(
        [Parameter(Mandatory=$true)][System.Text.StringBuilder]$Builder,
        [AllowNull()][object]$Value
    )
    if ($null -eq $Value) { [void]$Builder.Append('null'); return }
    if ($Value -is [string] -or $Value -is [char] -or $Value -is [guid] -or $Value -is [uri]) {
        Add-JsonStringLiteral -Builder $Builder -Text ([string]$Value)
        return
    }
    if ($Value -is [bool]) {
        if ($Value) { [void]$Builder.Append('true') } else { [void]$Builder.Append('false') }
        return
    }
    if ($Value -is [datetime]) {
        Add-JsonStringLiteral -Builder $Builder -Text $Value.ToString('o',[Globalization.CultureInfo]::InvariantCulture)
        return
    }
    if ($Value -is [datetimeoffset]) {
        Add-JsonStringLiteral -Builder $Builder -Text $Value.ToString('o',[Globalization.CultureInfo]::InvariantCulture)
        return
    }
    if ($Value -is [System.Enum]) {
        Add-JsonStringLiteral -Builder $Builder -Text ([string]$Value)
        return
    }
    if ($Value -is [byte] -or $Value -is [sbyte] -or $Value -is [int16] -or $Value -is [uint16] -or
        $Value -is [int32] -or $Value -is [uint32] -or $Value -is [int64] -or $Value -is [uint64] -or
        $Value -is [single] -or $Value -is [double] -or $Value -is [decimal]) {
        [void]$Builder.Append(([System.IFormattable]$Value).ToString($null,[Globalization.CultureInfo]::InvariantCulture))
        return
    }
    # Mapping is deliberately tested before IEnumerable. Hashtable, OrderedDictionary and
    # PSCustomObject are one JSON object, never an array of their property values.
    if (Test-JsonMapping $Value) {
        Add-JsonMappingLiteral -Builder $Builder -Value $Value
        return
    }
    if (Test-JsonSequence $Value) {
        Add-JsonArrayLiteral -Builder $Builder -Value $Value
        return
    }
    # Only non-collection CLR objects reach this fallback. This prevents ArrayList
    # implementation properties such as Capacity, Count and IsFixedSize entering JSON.
    $propertyMap = [ordered]@{}
    foreach ($property in $Value.PSObject.Properties) {
        if ($property.MemberType -in @('NoteProperty','Property','AliasProperty')) {
            $propertyMap[[string]$property.Name] = $property.Value
        }
    }
    if ($propertyMap.Count -gt 0) {
        Add-JsonMappingLiteral -Builder $Builder -Value $propertyMap
    } else {
        Add-JsonStringLiteral -Builder $Builder -Text ([string]$Value)
    }
}

function ConvertTo-LiteralJson {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory=$true,ValueFromPipeline=$true)][AllowNull()][object]$InputObject,
        [string[]]$ArrayPropertyNames = $script:SmartHandoverArrayProperties
    )
    begin { $received = New-Object System.Collections.ArrayList }
    process { [void]$received.Add($InputObject) }
    end {
        $builder = New-Object System.Text.StringBuilder
        if ($received.Count -eq 1) {
            Add-JsonValueLiteral -Builder $builder -Value $received[0]
        } else {
            Add-JsonArrayLiteral -Builder $builder -Value $received
        }
        return $builder.ToString()
    }
}

function Get-OneSequenceItem {
    param(
        [AllowNull()][object]$Value,
        [Parameter(Mandatory=$true)][ref]$Item
    )
    $Item.Value = $null
    if ($null -eq $Value) { return $false }
    if (Test-JsonMapping $Value) { $Item.Value = $Value; return $true }
    if (-not (Test-JsonSequence $Value)) { $Item.Value = $Value; return $true }
    $count = 0
    foreach ($element in $Value) {
        $count++
        if ($count -eq 1) { $Item.Value = $element }
        if ($count -gt 1) { return $false }
    }
    return ($count -eq 1)
}

function New-TeamsMessageJson {
    [CmdletBinding()]
    param([Parameter(Mandatory=$true)][object]$Card)
    $singleCard = $null
    if (-not (Get-OneSequenceItem -Value $Card -Item ([ref]$singleCard))) {
        throw 'Card must be exactly one JSON object.'
    }
    if (-not (Test-JsonMapping $singleCard)) {
        throw 'Card must be a Hashtable, OrderedDictionary, or PSCustomObject.'
    }
    # Append the wire contract directly into one StringBuilder. Recursive serializer
    # functions write only to this builder and emit no pipeline objects.
    $builder = New-Object System.Text.StringBuilder
    [void]$builder.Append('{"type":"message","attachments":[{"contentType":"application/vnd.microsoft.card.adaptive","contentUrl":null,"content":')
    Add-JsonValueLiteral -Builder $builder -Value $singleCard
    [void]$builder.Append('}]}')
    return $builder.ToString()
}

function ConvertTo-TeamsEnvelopeJson {
    [CmdletBinding()]
    param([Parameter(Mandatory=$true)][object]$Envelope)
    if (-not (Test-JsonMapping $Envelope)) { throw 'Teams envelope must be a JSON object.' }
    if ([string](Get-SafeProperty -InputObject $Envelope -Name 'type' -Default '') -ne 'message') {
        throw 'Teams envelope type must be message.'
    }
    $sentinel = New-Object object
    $attachmentsValue = Get-SafeProperty -InputObject $Envelope -Name 'attachments' -Default $sentinel
    if ([object]::ReferenceEquals($attachmentsValue,$sentinel)) { throw 'Teams envelope attachments is missing.' }
    $attachment = $null
    if (-not (Get-OneSequenceItem -Value $attachmentsValue -Item ([ref]$attachment))) {
        throw 'Teams envelope attachments must contain exactly one object.'
    }
    if (-not (Test-JsonMapping $attachment)) { throw 'Teams envelope attachments[0] must be an object.' }
    $content = Get-SafeProperty -InputObject $attachment -Name 'content' -Default $sentinel
    if ([object]::ReferenceEquals($content,$sentinel)) { throw 'Teams envelope attachments[0].content is missing.' }
    return New-TeamsMessageJson -Card $content
}

function ConvertFrom-LiteralJson {
    [CmdletBinding()]
    param([Parameter(Mandatory=$true)][AllowEmptyString()][string]$Json)
    # JavaScriptSerializer is used only for parsing final JSON text. It preserves JSON
    # arrays as Object[] under Windows PowerShell 5.1. It never serializes PowerShell data.
    Add-Type -AssemblyName System.Web.Extensions -ErrorAction Stop
    $parser = New-Object System.Web.Script.Serialization.JavaScriptSerializer
    $parser.MaxJsonLength = [int]::MaxValue
    $parsed = $parser.DeserializeObject($Json)
    return ,$parsed
}

function Test-ActualJsonArray {
    param([AllowNull()][object]$Value)
    if ($null -eq $Value) { return $false }
    return (($Value -is [System.Array]) -or ($Value -is [System.Collections.IList]))
}

function Add-ValidationLine {
    param(
        [Parameter(Mandatory=$true)][AllowEmptyCollection()][System.Collections.Generic.List[string]]$Target,
        [AllowNull()][AllowEmptyString()][string]$Line
    )
    if (-not [string]::IsNullOrWhiteSpace($Line)) { [void]$Target.Add($Line) }
}

function Get-JsonShapeLines {
    [CmdletBinding()]
    param([AllowNull()][object]$Root)
    $lines = New-Object System.Collections.Generic.List[string]
    function Add-ShapeNode {
        param(
            [AllowNull()][object]$Node,
            [Parameter(Mandatory=$true)][AllowEmptyString()][string]$Path,
            [Parameter(Mandatory=$true)][AllowEmptyCollection()][System.Collections.Generic.List[string]]$Target
        )
        $displayPath = if ([string]::IsNullOrEmpty($Path)) { 'root' } else { $Path }
        if ($null -eq $Node) { [void]$Target.Add($displayPath + ':null'); return }
        if (Test-ActualJsonArray $Node) {
            $arrayItems = @($Node)
            [void]$Target.Add($displayPath + ':array(' + $arrayItems.Count + ')')
            $index = 0
            foreach ($element in $Node) {
                Add-ShapeNode -Node $element -Path ($displayPath + '[' + $index + ']') -Target $Target
                $index++
            }
            return
        }
        if (Test-JsonMapping $Node) {
            [void]$Target.Add($displayPath + ':object')
            if ($Node -is [System.Collections.IDictionary]) {
                foreach ($keyObject in $Node.Keys) {
                    $name = [string]$keyObject
                    $childPath = if ($displayPath -eq 'root') { $name } else { $displayPath + '.' + $name }
                    Add-ShapeNode -Node $Node[$keyObject] -Path $childPath -Target $Target
                }
            } else {
                foreach ($property in $Node.PSObject.Properties) {
                    if ($property.MemberType -notin @('NoteProperty','Property','AliasProperty','ScriptProperty')) { continue }
                    $childPath = if ($displayPath -eq 'root') { $property.Name } else { $displayPath + '.' + $property.Name }
                    Add-ShapeNode -Node $property.Value -Path $childPath -Target $Target
                }
            }
            return
        }
        $kind = if ($Node -is [bool]) { 'boolean' } elseif ($Node -is [string] -or $Node -is [char]) { 'string' } elseif ($Node -is [ValueType]) { 'number' } else { 'scalar' }
        [void]$Target.Add($displayPath + ':' + $kind)
    }
    Add-ShapeNode -Node $Root -Path '' -Target $lines
    return [string[]]$lines.ToArray()
}

function Test-TeamsMessageJson {
    [CmdletBinding()]
    param([Parameter(Mandatory=$true)][AllowEmptyString()][string]$Json)
    $errors = New-Object System.Collections.Generic.List[string]
    $notes = New-Object System.Collections.Generic.List[string]
    $parsed = $null
    if ([string]::IsNullOrWhiteSpace($Json)) {
        Add-ValidationLine -Target $errors -Line 'JSON text is empty.'
        return [pscustomobject]@{ Success=$false; Lines=[string[]]$errors.ToArray(); Parsed=$null; CardShape=[string[]]@('root:null') }
    }
    if (-not $Json.StartsWith('{"type":"message","attachments":[{"contentType":')) {
        Add-ValidationLine -Target $errors -Line 'JSON text must begin exactly {"type":"message","attachments":[{"contentType":.'
    }
    if (($Json -match '"Capacity"\s*:') -or ($Json -match '"Count"\s*:') -or ($Json -match '"IsFixedSize"\s*:')) {
        Add-ValidationLine -Target $errors -Line 'JSON contains leaked collection implementation properties.'
    }
    foreach ($name in $script:SmartHandoverArrayProperties) {
        $propertyMatches = [regex]::Matches($Json, '"' + [regex]::Escape($name) + '"\s*:\s*')
        foreach ($match in $propertyMatches) {
            $position = $match.Index + $match.Length
            if (($position -ge $Json.Length) -or ($Json[$position] -ne '[')) {
                Add-ValidationLine -Target $errors -Line ('JSON text property ' + $name + ' must be followed by a literal [.')
            }
        }
    }
    try { $parsed = ConvertFrom-LiteralJson -Json $Json }
    catch { Add-ValidationLine -Target $errors -Line ('Invalid JSON: ' + $_.Exception.Message) }
    if ($null -ne $parsed) {
        if (-not (Test-JsonMapping $parsed)) {
            Add-ValidationLine -Target $errors -Line 'root: expected object.'
        } else {
            $rootType = Get-SafeProperty -InputObject $parsed -Name 'type' -Default $null
            if ($rootType -ne 'message') { Add-ValidationLine -Target $errors -Line 'type: missing or not message.' }
            $sentinel = New-Object object
            $attachments = Get-SafeProperty -InputObject $parsed -Name 'attachments' -Default $sentinel
            if ([object]::ReferenceEquals($attachments,$sentinel)) {
                Add-ValidationLine -Target $errors -Line 'attachments: missing.'
            } elseif (-not (Test-ActualJsonArray $attachments)) {
                Add-ValidationLine -Target $errors -Line 'attachments: object; expected array(1).'
            } else {
                $attachmentCount = @($attachments).Count
                if ($attachmentCount -ne 1) {
                    Add-ValidationLine -Target $errors -Line ('attachments: array(' + $attachmentCount + '); expected array(1).')
                } else {
                    $attachment = @($attachments)[0]
                    if (-not (Test-JsonMapping $attachment)) {
                        Add-ValidationLine -Target $errors -Line 'attachments[0]: expected object.'
                    } else {
                        if ((Get-SafeProperty -InputObject $attachment -Name 'contentType' -Default '') -ne 'application/vnd.microsoft.card.adaptive') {
                            Add-ValidationLine -Target $errors -Line 'attachments[0].contentType: invalid.'
                        }
                        $card = Get-SafeProperty -InputObject $attachment -Name 'content' -Default $sentinel
                        if ([object]::ReferenceEquals($card,$sentinel) -or -not (Test-JsonMapping $card)) {
                            Add-ValidationLine -Target $errors -Line 'attachments[0].content: missing or not object.'
                        }
                    }
                }
            }
        }
        function Test-NestedJsonArrays {
            param(
                [AllowNull()][object]$Node,
                [Parameter(Mandatory=$true)][AllowEmptyString()][string]$Path,
                [Parameter(Mandatory=$true)][AllowEmptyCollection()][System.Collections.Generic.List[string]]$Target
            )
            if ($null -eq $Node) { return }
            if (Test-ActualJsonArray $Node) {
                $index = 0
                foreach ($element in $Node) {
                    $childPath = if ([string]::IsNullOrEmpty($Path)) { '[' + $index + ']' } else { $Path + '[' + $index + ']' }
                    Test-NestedJsonArrays -Node $element -Path $childPath -Target $Target
                    $index++
                }
                return
            }
            if (Test-JsonMapping $Node) {
                if ($Node -is [System.Collections.IDictionary]) {
                    foreach ($keyObject in $Node.Keys) {
                        $name = [string]$keyObject
                        $childPath = if ([string]::IsNullOrEmpty($Path)) { $name } else { $Path + '.' + $name }
                        $childValue = $Node[$keyObject]
                        if (($script:SmartHandoverArrayProperties -contains $name) -and -not (Test-ActualJsonArray $childValue)) {
                            Add-ValidationLine -Target $Target -Line ($childPath + ': expected array.')
                        }
                        Test-NestedJsonArrays -Node $childValue -Path $childPath -Target $Target
                    }
                } else {
                    foreach ($property in $Node.PSObject.Properties) {
                        if ($property.MemberType -notin @('NoteProperty','Property','AliasProperty','ScriptProperty')) { continue }
                        $name = [string]$property.Name
                        $childPath = if ([string]::IsNullOrEmpty($Path)) { $name } else { $Path + '.' + $name }
                        if (($script:SmartHandoverArrayProperties -contains $name) -and -not (Test-ActualJsonArray $property.Value)) {
                            Add-ValidationLine -Target $Target -Line ($childPath + ': expected array.')
                        }
                        Test-NestedJsonArrays -Node $property.Value -Path $childPath -Target $Target
                    }
                }
            }
        }
        Test-NestedJsonArrays -Node $parsed -Path '' -Target $errors
    }
    $shape = if ($null -eq $parsed) { [string[]]@('root:null') } else { [string[]]@(Get-JsonShapeLines -Root $parsed) }
    if ($errors.Count -eq 0) {
        Add-ValidationLine -Target $notes -Line 'Final JSON text and parsed JSON shape are valid; attachments is array(1).'
    }
    $lineArray = if ($errors.Count -gt 0) { [string[]]$errors.ToArray() } else { [string[]]$notes.ToArray() }
    return [pscustomobject]@{
        Success = ($errors.Count -eq 0)
        Lines = $lineArray
        Parsed = $parsed
        CardShape = $shape
    }
}

function Send-TeamsMessageJson {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory=$true)][string]$WebhookUrl,
        [Parameter(Mandatory=$true)][object]$Card
    )
    $json = New-TeamsMessageJson -Card $Card
    $validation = Test-TeamsMessageJson -Json $json
    if (-not $validation.Success) {
        throw ('Refusing to post invalid Teams JSON: ' + ($validation.Lines -join ' ') + ' cardShape: ' + ($validation.CardShape -join '; '))
    }
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    [Net.ServicePointManager]::Expect100Continue = $false
    $bytes = New-Object byte[] ([Text.Encoding]::UTF8.GetByteCount($json))
    [void][Text.Encoding]::UTF8.GetBytes($json,0,$json.Length,$bytes,0)
    return Invoke-WebRequest -Uri $WebhookUrl -Method Post -ContentType 'application/json; charset=utf-8' -Body $bytes -UseBasicParsing -ErrorAction Stop
}
