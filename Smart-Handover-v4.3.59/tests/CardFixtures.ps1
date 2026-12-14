function New-Ticket([int]$Number) { [pscustomobject]@{Key=('DEMO-'+$Number);Summary=('Ticket '+$Number);Url=('https://example.invalid/browse/DEMO-'+$Number)} }
function New-SelfCheckCard {
    [ordered]@{type='AdaptiveCard';'$schema'='http://adaptivecards.io/schemas/adaptive-card.json';version='1.5';fallbackText='Handover verification';msteams=[ordered]@{width='Full'};body=@([ordered]@{type='TextBlock';text='Handover verification';wrap=$true})}
}
function New-StackedFixture([int]$Count) {
    $body=New-Object Collections.ArrayList
    [void]$body.Add([ordered]@{type='TextBlock';text='Handover';wrap=$true})
    1..$Count | ForEach-Object { $ticket=New-Ticket $_; [void]$body.Add([ordered]@{type='Container';items=@([ordered]@{type='TextBlock';text=('['+$ticket.Key+']('+$ticket.Url+')');wrap=$true});actions=@([ordered]@{type='Action.OpenUrl';title='Open';url=$ticket.Url})}) }
    [ordered]@{type='AdaptiveCard';'$schema'='http://adaptivecards.io/schemas/adaptive-card.json';version='1.4';fallbackText='Handover verification';body=$body}
}
function New-TableFixture([int]$Count) {
    $rows=New-Object Collections.ArrayList
    1..$Count | ForEach-Object { $ticket=New-Ticket $_; [void]$rows.Add([ordered]@{type='TableRow';cells=@([ordered]@{type='TableCell';items=@([ordered]@{type='TextBlock';text=$ticket.Key;wrap=$true})},[ordered]@{type='TableCell';items=@([ordered]@{type='TextBlock';text=$ticket.Summary;wrap=$true})})}) }
    [ordered]@{type='AdaptiveCard';'$schema'='http://adaptivecards.io/schemas/adaptive-card.json';version='1.5';fallbackText='Handover verification';body=@([ordered]@{type='TextBlock';text='Handover';wrap=$true},[ordered]@{type='Table';columns=@([ordered]@{width=1},[ordered]@{width=3});rows=$rows})}
}
function New-HashtableFixture { @{type='AdaptiveCard';version='1.5';fallbackText='Handover';body=@(@{type='Container';items=@(@{type='TextBlock';text='Hashtable';wrap=$true})})} }
function New-OrderedFixture { [ordered]@{type='AdaptiveCard';version='1.5';fallbackText='Handover';body=@([ordered]@{type='ColumnSet';columns=@([ordered]@{type='Column';items=@([ordered]@{type='TextBlock';text='Ordered';wrap=$true})})})} }
function New-PSCustomObjectFixture { [pscustomobject]@{type='AdaptiveCard';version='1.5';fallbackText='Handover';body=@([pscustomobject]@{type='ActionSet';actions=@([pscustomobject]@{type='Action.OpenUrl';title='Open';url='https://example.invalid/'})})} }
function Get-BadAttachmentsObjectJson { '{"type":"message","attachments":{"contentType":"application/vnd.microsoft.card.adaptive","contentUrl":null,"content":{"type":"AdaptiveCard","version":"1.5","body":[{"type":"TextBlock","text":"bad"}]}}}' }
function New-BadAttachmentsObjectJson([object]$Card) {
    $cardJson = ConvertTo-LiteralJson -InputObject $Card
    return '{"type":"message","attachments":{"contentType":"application/vnd.microsoft.card.adaptive","contentUrl":null,"content":' + $cardJson + '}}'
}
