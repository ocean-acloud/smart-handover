# Smart Handover by Ocean Nguyen <ocean.nguyen@acloud.asia>
param([int]$Port = 4317,[switch]$PostingTransportOnly)
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$script:Version = '4.3.59'
$script:Author = 'Ocean Nguyen <ocean.nguyen@acloud.asia>'
$script:Root = Split-Path -Parent $PSScriptRoot
$script:Dist = Join-Path $script:Root 'dist'
$script:ExtensionPath = [IO.Path]::GetFullPath((Join-Path $script:Root 'browser-extension'))
$script:DataDir = Join-Path $env:LOCALAPPDATA 'SmartHandover'
$script:SecureFile = Join-Path $script:DataDir 'settings.bin'
$script:ErrorLog = Join-Path $script:DataDir 'server-error.log'
$script:PidFile = Join-Path $script:DataDir 'server.pid'
$script:Running = $true
$script:RovoResults = @{}
$script:TeamsCliCancelled = @{}
$script:LastPersistenceDiagnostics = $null
$script:LastPostingDiagnostics = $null
$script:PostingSelfCheck = $null
$script:Utf8NoBom = New-Object Text.UTF8Encoding($false,$true)
$script:PostedMessageTitle = 'Handover'
$script:CardListProperties = @('attachments','body','items','columns','rows','cells','actions')
$script:DefaultGreeting = "Hi Team,`n`nPlease find my handover tickets for my shift today.`nGenerated: {time} {tz}"
$script:TeamsCardPipelinePath = Join-Path $PSScriptRoot 'TeamsCardPipeline.ps1'
if (!(Test-Path -LiteralPath $script:TeamsCardPipelinePath -PathType Leaf)) { throw ('Required Teams card pipeline was not found: ' + $script:TeamsCardPipelinePath) }
. $script:TeamsCardPipelinePath
$script:LegacySmartDefaultGreeting = "Smart Handover`n`n"+$script:DefaultGreeting
$script:HandoverDefaultGreeting = "Handover`n`n"+$script:DefaultGreeting
New-Item -ItemType Directory -Force -Path $script:DataDir | Out-Null

# Call Windows DPAPI directly so settings protection works even when the optional
# System.Security.Cryptography.ProtectedData managed type is not installed.
if (-not ('SmartHandover.NativeDpapi' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace SmartHandover {
  public static class NativeDpapi {
    [StructLayout(LayoutKind.Sequential)]
    private struct DATA_BLOB { public int cbData; public IntPtr pbData; }

    [DllImport("crypt32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CryptProtectData(ref DATA_BLOB dataIn, string description, IntPtr optionalEntropy, IntPtr reserved, IntPtr prompt, uint flags, out DATA_BLOB dataOut);
    [DllImport("crypt32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CryptUnprotectData(ref DATA_BLOB dataIn, out IntPtr description, IntPtr optionalEntropy, IntPtr reserved, IntPtr prompt, uint flags, out DATA_BLOB dataOut);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr LocalFree(IntPtr memory);
    private const uint CRYPTPROTECT_UI_FORBIDDEN = 0x1;

    public static byte[] Protect(byte[] data) { return Transform(data, true); }
    public static byte[] Unprotect(byte[] data) { return Transform(data, false); }
    private static byte[] Transform(byte[] data, bool protect) {
      if (data == null) throw new ArgumentNullException("data");
      DATA_BLOB input = new DATA_BLOB(); DATA_BLOB output = new DATA_BLOB(); IntPtr description = IntPtr.Zero;
      try {
        input.cbData = data.Length;
        if (data.Length > 0) { input.pbData = Marshal.AllocHGlobal(data.Length); Marshal.Copy(data, 0, input.pbData, data.Length); }
        bool ok = protect
          ? CryptProtectData(ref input, null, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, CRYPTPROTECT_UI_FORBIDDEN, out output)
          : CryptUnprotectData(ref input, out description, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, CRYPTPROTECT_UI_FORBIDDEN, out output);
        if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error());
        byte[] result = new byte[output.cbData]; if (output.cbData > 0) Marshal.Copy(output.pbData, result, 0, output.cbData); return result;
      } finally {
        ZeroAndFreeHGlobal(input.pbData, input.cbData); ZeroAndLocalFree(output.pbData, output.cbData); if (description != IntPtr.Zero) LocalFree(description);
      }
    }
    private static void ZeroAndFreeHGlobal(IntPtr memory, int length) { if (memory == IntPtr.Zero) return; for (int i = 0; i < length; i++) Marshal.WriteByte(memory, i, 0); Marshal.FreeHGlobal(memory); }
    private static void ZeroAndLocalFree(IntPtr memory, int length) { if (memory == IntPtr.Zero) return; for (int i = 0; i < length; i++) Marshal.WriteByte(memory, i, 0); LocalFree(memory); }
  }

  public sealed class LoopbackPostingProbe : IDisposable {
    private readonly TcpListener listener;
    private readonly Thread worker;
    public string Url { get; private set; }
    public string Error { get; private set; }
    public int BodyBytes { get; private set; }

    public LoopbackPostingProbe() {
      listener = new TcpListener(IPAddress.Loopback, 0);
      listener.Start();
      int port = ((IPEndPoint)listener.LocalEndpoint).Port;
      Url = "http://127.0.0.1:" + port + "/posting-self-check?sp=%2Ftriggers%2Fmanual%2Frun";
      worker = new Thread(Run);
      worker.IsBackground = true;
      worker.Name = "SmartHandoverPostingSelfCheck";
      worker.Start();
    }

    private static int HeaderEnd(List<byte> bytes) {
      for (int index = 3; index < bytes.Count; index++)
        if (bytes[index - 3] == 13 && bytes[index - 2] == 10 && bytes[index - 1] == 13 && bytes[index] == 10) return index - 3;
      return -1;
    }

    private void Run() {
      try {
        using (TcpClient client = listener.AcceptTcpClient())
        using (NetworkStream stream = client.GetStream()) {
          stream.ReadTimeout = 10000;
          List<byte> received = new List<byte>();
          byte[] buffer = new byte[4096];
          int headerStart = -1;
          while (headerStart < 0 && received.Count < 65536) {
            int count = stream.Read(buffer, 0, buffer.Length);
            if (count <= 0) throw new IOException("The loopback request ended before its headers were complete.");
            for (int i = 0; i < count; i++) received.Add(buffer[i]);
            headerStart = HeaderEnd(received);
          }
          if (headerStart < 0) throw new IOException("The loopback request headers exceeded the bounded size.");
          int bodyStart = headerStart + 4;
          string headers = Encoding.ASCII.GetString(received.ToArray(), 0, bodyStart);
          string[] lines = headers.Split(new[] { "\r\n" }, StringSplitOptions.None);
          if (lines.Length == 0 || !lines[0].StartsWith("POST /posting-self-check?sp=%2Ftriggers%2Fmanual%2Frun ", StringComparison.Ordinal)) throw new InvalidDataException("The posting self-check changed the method, path, or percent escapes.");
          int contentLength = -1;
          string contentType = "";
          bool hasExpect = false;
          foreach (string line in lines) {
            int colon = line.IndexOf(':');
            if (colon <= 0) continue;
            string name = line.Substring(0, colon).Trim();
            string value = line.Substring(colon + 1).Trim();
            if (name.Equals("Content-Length", StringComparison.OrdinalIgnoreCase)) contentLength = Int32.Parse(value);
            if (name.Equals("Content-Type", StringComparison.OrdinalIgnoreCase)) contentType = value;
            if (name.Equals("Expect", StringComparison.OrdinalIgnoreCase)) hasExpect = true;
          }
          if (contentLength < 0 || contentLength > 262144) throw new InvalidDataException("The posting self-check Content-Length was missing or invalid.");
          if (!contentType.Equals("application/json; charset=utf-8", StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("The posting self-check Content-Type changed.");
          if (hasExpect) throw new InvalidDataException("The posting self-check unexpectedly sent an Expect header.");
          while (received.Count - bodyStart < contentLength) {
            int count = stream.Read(buffer, 0, Math.Min(buffer.Length, contentLength - (received.Count - bodyStart)));
            if (count <= 0) throw new IOException("The loopback request ended before the declared body was received.");
            for (int i = 0; i < count; i++) received.Add(buffer[i]);
          }
          byte[] body = received.GetRange(bodyStart, contentLength).ToArray();
          BodyBytes = body.Length;
          if (body.Length == 0 || (body.Length >= 3 && body[0] == 0xEF && body[1] == 0xBB && body[2] == 0xBF)) throw new InvalidDataException("The posting self-check body was empty or contained a UTF-8 BOM.");
          if (body[body.Length - 1] == 0 || body[body.Length - 1] == 10 || body[body.Length - 1] == 13) throw new InvalidDataException("The posting self-check body contained a trailing null or newline.");
          foreach (byte value in body) if (value > 127) throw new InvalidDataException("The posting self-check wire body was not ASCII-safe.");
          string json = Encoding.UTF8.GetString(body);
           if (!json.StartsWith("{\"type\":\"message\"", StringComparison.Ordinal) || json.IndexOf("\"contentType\":\"application/vnd.microsoft.card.adaptive\"", StringComparison.Ordinal) < 0) throw new InvalidDataException("The posting self-check envelope shape changed.");
           string[] singletonLists = new[] { "attachments", "body", "items", "columns", "rows", "cells", "actions" };
           foreach (string listName in singletonLists) if (json.IndexOf("\"" + listName + "\":[{", StringComparison.Ordinal) < 0) throw new InvalidDataException("The posting self-check did not preserve the singleton " + listName + " array.");
          byte[] response = Encoding.ASCII.GetBytes("HTTP/1.1 202 Accepted\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
          stream.Write(response, 0, response.Length);
          stream.Flush();
        }
      } catch (Exception exception) { Error = exception.GetType().Name + ": " + exception.Message; }
      finally { try { listener.Stop(); } catch { } }
    }

    public bool Wait(int milliseconds) { return worker.Join(milliseconds); }
    public void Dispose() { try { listener.Stop(); } catch { } if (worker.IsAlive) worker.Join(1000); }
  }
}
'@
}

function Get-Property($obj,[string]$name,$default=$null) {
  if($null -eq $obj){return $default}
  if($obj -is [System.Collections.IDictionary]){
    foreach($key in @($obj.Keys)){if([string]::Equals([string]$key,$name,[StringComparison]::OrdinalIgnoreCase)){return $obj[$key]}}
    return $default
  }
  foreach($property in @($obj.PSObject.Properties)){if([string]::Equals([string]$property.Name,$name,[StringComparison]::OrdinalIgnoreCase)){return $property.Value}}
  return $default
}
function Get-PropertyNoEnumerate($obj,[string]$name,$default=$null) {
  if($null -eq $obj){return ,$default}
  if($obj -is [System.Collections.IDictionary]){
    foreach($key in @($obj.Keys)){if([string]::Equals([string]$key,$name,[StringComparison]::OrdinalIgnoreCase)){return ,$obj[$key]}}
    return ,$default
  }
  foreach($property in @($obj.PSObject.Properties)){if([string]::Equals([string]$property.Name,$name,[StringComparison]::OrdinalIgnoreCase)){return ,$property.Value}}
  return ,$default
}
function Test-HasProperty($obj,[string]$name) {
  if($null -eq $obj){return $false}
  if($obj -is [System.Collections.IDictionary]){foreach($key in @($obj.Keys)){if([string]::Equals([string]$key,$name,[StringComparison]::OrdinalIgnoreCase)){return $true}};return $false}
  foreach($property in @($obj.PSObject.Properties)){if([string]::Equals([string]$property.Name,$name,[StringComparison]::OrdinalIgnoreCase)){return $true}}
  return $false
}
function Test-JsonArrayValue($value) { return ($value -is [System.Array] -or $value -is [System.Collections.IList]) -and !($value -is [string]) }
function Test-JsonObjectValue($value) { return $null -ne $value -and !($value -is [string]) -and !(Test-JsonArrayValue $value) -and ($value -is [System.Collections.IDictionary] -or $value -is [pscustomobject]) }
function Test-CardListProperty([string]$name) { return [bool]($name -and $script:CardListProperties -contains $name.ToLowerInvariant()) }
function Get-ObjectKeys($obj) { if($null -eq $obj){return @()};if($obj -is [System.Collections.IDictionary]){return @($obj.Keys|ForEach-Object{[string]$_})};return @($obj.PSObject.Properties.Name|ForEach-Object{[string]$_}) }
function Get-ValueTypeName($value) { if($null -eq $value){return 'null'};if($value -is [string]){return 'string'};if($value -is [System.Collections.IDictionary]){return 'object'};if($value -is [System.Collections.IEnumerable] -and !($value -is [string])){return 'array'};return $value.GetType().Name }
function Get-JsonTypeAndCount($value) { if(Test-JsonArrayValue $value){return 'array('+([object[]]$value).Count+')'};if(Test-JsonObjectValue $value){return 'object'};if($null -eq $value){return 'null'};if($value -is [string]){return 'string'};if($value -is [bool]){return 'boolean'};if($value -is [ValueType]){return 'number'};return 'object' }
function Get-JsonPropertyShape($obj,[string]$name) { if(!(Test-HasProperty $obj $name)){return $name+': missing'};return $name+': '+(Get-JsonTypeAndCount (Get-PropertyNoEnumerate $obj $name)) }
function ConvertFrom-ArrayPreservingJson([string]$json) {
  if(!$json){throw 'The final Teams webhook JSON was empty.'}
  if(-not ('System.Web.Script.Serialization.JavaScriptSerializer' -as [type])){try{Add-Type -AssemblyName System.Web.Extensions -ErrorAction Stop|Out-Null}catch{}}
  if('System.Web.Script.Serialization.JavaScriptSerializer' -as [type]){$serializer=New-Object System.Web.Script.Serialization.JavaScriptSerializer;$serializer.MaxJsonLength=1048576;return ,$serializer.DeserializeObject($json)}
  return ,(ConvertFrom-Json -InputObject $json)
}
function Get-NormalizedRowValue($row,[string[]]$aliases) { $wanted=@($aliases|ForEach-Object{([string]$_).ToLowerInvariant() -replace '[^a-z0-9]',''});foreach($key in @(Get-ObjectKeys $row)){$normalized=([string]$key).ToLowerInvariant() -replace '[^a-z0-9]','';if($wanted -contains $normalized){return Get-Property $row $key}};return $null }
function Set-PropertyValue($obj,[string]$name,$value) { if($null -eq $obj){return};if($obj -is [System.Collections.IDictionary]){$obj[$name]=$value;return};$property=@($obj.PSObject.Properties|Where-Object{$_.Name -ieq $name}|Select-Object -First 1);if($property.Count){$property[0].Value=$value}else{$obj|Add-Member -NotePropertyName $name -NotePropertyValue $value} }
function Remove-PropertyValue($obj,[string]$name) { if($null -eq $obj){return};if($obj -is [System.Collections.IDictionary]){foreach($key in @($obj.Keys)){if([string]::Equals([string]$key,$name,[StringComparison]::OrdinalIgnoreCase)){$obj.Remove($key);break}};return};$property=@($obj.PSObject.Properties|Where-Object{$_.Name -ieq $name}|Select-Object -First 1);if($property.Count){$obj.PSObject.Properties.Remove($property[0].Name)} }
function Test-StaleFollowupText([string]$text) { return ([string]$text -match '(?i)\b(?:not confirmed in jira|specific waiting item and next action)\b') }
function Test-StaleFollowupItem($item) { if($null -eq $item){return $true};if(Test-StaleFollowupText ([string](Get-Property $item 'message' ''))){return $true};foreach($row in @(Get-Property $item 'tickets' @())){foreach($name in @('contribution','currentStatus','nextAction')){if(Test-StaleFollowupText ([string](Get-Property $row $name ''))){return $true}}};return $false }
function Get-CleanSavedFollowups($items) { $clean=@();foreach($item in @($items)){if(!(Test-StaleFollowupItem $item)){$clean+=$item}};return @($clean) }
function Sanitize-SavedScope($scope) { if($null -eq $scope){return $scope};Set-PropertyValue $scope 'followups' @(Get-CleanSavedFollowups (Get-Property $scope 'followups' @()));foreach($obsolete in @('testFollowups','followupWindowStart','followupLookupComments')){Remove-PropertyValue $scope $obsolete};return $scope }
function Sanitize-SavedUiState($state) { if($null -eq $state){return $null};$main=Get-Property $state 'main';if($main){Sanitize-SavedScope $main|Out-Null};$followup=Get-Property $state 'followup';if($followup){Sanitize-SavedScope $followup|Out-Null};foreach($collectionName in @('users','colleagues')){$collection=Get-Property $state $collectionName;if($collection -is [System.Collections.IDictionary]){foreach($key in @($collection.Keys)){Sanitize-SavedScope $collection[$key]|Out-Null}}elseif($collection){foreach($property in @($collection.PSObject.Properties)){Sanitize-SavedScope $property.Value|Out-Null}}};$view=Get-Property $state 'view';if($view){foreach($obsolete in @('followupTestMode','testLookbackHours')){Remove-PropertyValue $view $obsolete}};$window=Get-Property $state 'followupWindow';if($null -eq $window){$now=[DateTimeOffset]::UtcNow;Set-PropertyValue $state 'followupWindow' ([pscustomobject]@{mode='rolling24h';customStartLocal=$now.AddHours(-16).ToString('yyyy-MM-ddTHH:mm');customEndLocal=$now.AddHours(8).ToString('yyyy-MM-ddTHH:mm');timeZone='Asia/Singapore'})}else{Set-PropertyValue $window 'timeZone' 'Asia/Singapore';if(@('rolling24h','custom') -notcontains [string](Get-Property $window 'mode' '')){Set-PropertyValue $window 'mode' 'rolling24h'}};Set-PropertyValue $state 'schemaVersion' 4;return $state }
function New-EmptyUiScope([long]$version=0) { return [pscustomobject]@{tickets=@();rows=@();followups=@();reply='';updatedAt='';generatedAt='';version=$version;evaluationKey=''} }
function Copy-JsonObject($value) { if($null -eq $value){return $null};return (($value|ConvertTo-Json -Depth 30 -Compress)|ConvertFrom-Json) }
function Ensure-UiStateShape($state) {
  $value=Copy-JsonObject $state;if($null -eq $value){$value=[pscustomobject]@{schemaVersion=4;stateVersion=0;main=(New-EmptyUiScope);users=[pscustomobject]@{};colleagues=[pscustomobject]@{};followup=(New-EmptyUiScope);selectedUserEmail='';selectedColleagueEmail='';view=[pscustomobject]@{mode='mine'}}}
  Sanitize-SavedUiState $value|Out-Null
  if($null -eq (Get-Property $value 'main')){Set-PropertyValue $value 'main' (New-EmptyUiScope)}
  if($null -eq (Get-Property $value 'users')){Set-PropertyValue $value 'users' ([pscustomobject]@{})}
  if($null -eq (Get-Property $value 'colleagues')){Set-PropertyValue $value 'colleagues' ([pscustomobject]@{})}
  if($null -eq (Get-Property $value 'followup')){Set-PropertyValue $value 'followup' (New-EmptyUiScope)}
  if($null -eq (Get-Property $value 'view')){Set-PropertyValue $value 'view' ([pscustomobject]@{mode='mine'})}
  if($null -eq (Get-Property $value 'selectedUserEmail')){Set-PropertyValue $value 'selectedUserEmail' ''}
  if($null -eq (Get-Property $value 'selectedColleagueEmail')){Set-PropertyValue $value 'selectedColleagueEmail' ''}
  Set-PropertyValue $value 'schemaVersion' 4;Set-PropertyValue $value 'stateVersion' ([long](Get-Property $value 'stateVersion' 0));return $value
}
function Clear-UiScope($scope,[long]$stateVersion) { if($null -eq $scope){$scope=New-EmptyUiScope};Set-PropertyValue $scope 'tickets' @();Set-PropertyValue $scope 'rows' @();Set-PropertyValue $scope 'followups' @();Set-PropertyValue $scope 'reply' '';Set-PropertyValue $scope 'evaluationKey' '';Set-PropertyValue $scope 'generatedAt' '';Set-PropertyValue $scope 'updatedAt' ([DateTime]::UtcNow.ToString('o'));Set-PropertyValue $scope 'version' ([Math]::Max([long](Get-Property $scope 'version' 0)+1,$stateVersion));return $scope }
function Clear-UiMapEntry($map,[string]$email,[long]$stateVersion) { $scope=Get-Property $map $email;if($null -eq $scope){$scope=New-EmptyUiScope};Set-PropertyValue $map $email (Clear-UiScope $scope $stateVersion) }
function Remove-UiMapEntry($map,[string]$email) { if($null -eq $map){return};Remove-PropertyValue $map $email }
function Clear-UiMapAll($map,[long]$stateVersion) { foreach($key in @(Get-ObjectKeys $map)){Set-PropertyValue $map $key (Clear-UiScope (Get-Property $map $key) $stateVersion)} }
function Clear-PersistedUiArea($state,[string]$area,[string]$scopeEmail,[long]$stateVersion) {
  $ui=Ensure-UiStateShape $state;Set-PropertyValue $ui 'stateVersion' $stateVersion;Set-PropertyValue $ui 'schemaVersion' 4
  if($area -eq 'all'){Set-PropertyValue $ui 'main' (Clear-UiScope (Get-Property $ui 'main') $stateVersion);Clear-UiMapAll (Get-Property $ui 'users') $stateVersion;Set-PropertyValue $ui 'colleagues' ([pscustomobject]@{});Set-PropertyValue $ui 'selectedColleagueEmail' '';Set-PropertyValue $ui 'followup' (Clear-UiScope (Get-Property $ui 'followup') $stateVersion);Remove-PropertyValue $ui 'acceptedDraft';return $ui}
  if($area -eq 'mine'){Set-PropertyValue $ui 'main' (Clear-UiScope (Get-Property $ui 'main') $stateVersion)}elseif($area -eq 'user'){Clear-UiMapEntry (Get-Property $ui 'users') $scopeEmail $stateVersion}elseif($area -eq 'followup'){Remove-UiMapEntry (Get-Property $ui 'colleagues') $scopeEmail;if(([string](Get-Property $ui 'selectedColleagueEmail' '')).Trim().ToLowerInvariant() -eq $scopeEmail){Set-PropertyValue $ui 'selectedColleagueEmail' ''};Set-PropertyValue $ui 'followup' (New-EmptyUiScope $stateVersion)}
  $draft=Get-Property $ui 'acceptedDraft';if($draft){$draftMode=[string](Get-Property $draft 'mode' '');$draftEmail=([string](Get-Property $draft 'scopeEmail' '')).Trim().ToLowerInvariant();if($draftMode -eq $area -and ($area -eq 'mine' -or $draftEmail -eq $scopeEmail)){Remove-PropertyValue $ui 'acceptedDraft'}};return $ui
}
function Get-CurrentStateVersion($settings) { return [long](Get-Property (Get-Property $settings 'uiState') 'stateVersion' 0) }
function Sanitize-SavedDraft($draft) { if($null -eq $draft){return $null};if([string](Get-Property $draft 'mode' '') -eq 'followup'){foreach($item in @(Get-Property $draft 'followups' @())){if(Test-StaleFollowupItem $item){return $null}}};return $draft }
function Convert-PostedGreetingTemplate([string]$value) { if($value -ceq $script:LegacySmartDefaultGreeting){return $script:HandoverDefaultGreeting};return $value }
 function Get-DefaultOneDriveHandoverFolder {
  foreach ($base in @($env:OneDriveCommercial, $env:OneDrive)) {
    if (-not [string]::IsNullOrWhiteSpace($base) -and (Test-Path -LiteralPath $base -PathType Container)) {
      return (Join-Path $base 'SmartHandover')
    }
  }
  return ''
}
 function New-Settings { return [pscustomobject]@{ schemaVersion='4.3.54-persisted-ui'; postingMode='http-flow'; oneDriveFolder=(Get-DefaultOneDriveHandoverFolder); flowUrl=''; flowUrlLength=0; flowUrlSha256=''; jiraSiteUrl=''; greetingTemplate=$script:DefaultGreeting; greetingTimeZone='Asia/Singapore'; cardLayout='table'; cardUseMsteamsWidth=$true; cardUseSelectAction=$true; cardIncludeContentUrlNull=$true; cardUseSimpleCard=$false; tickets=@(); ticketScope=$null; ticketRevision=''; draft=$null;uiState=$null } }
function Protect-Settings($value) {
  $json = $value | ConvertTo-Json -Depth 30 -Compress
  $raw = $script:Utf8NoBom.GetBytes($json)
  $protected = [SmartHandover.NativeDpapi]::Protect($raw)
  $tempFile=$script:SecureFile+'.tmp';[IO.File]::WriteAllBytes($tempFile,$protected);Move-Item -Force $tempFile $script:SecureFile
}
function Unprotect-Settings {
  if (!(Test-Path $script:SecureFile)) { return New-Settings }
  try { $protected=[IO.File]::ReadAllBytes($script:SecureFile);$raw=[SmartHandover.NativeDpapi]::Unprotect($protected);return ($script:Utf8NoBom.GetString($raw)|ConvertFrom-Json) } catch { return New-Settings }
}
function Convert-ToCurrentSettings($settings) {
  return [ordered]@{
    schemaVersion='4.3.54-persisted-ui'
    postingMode=if([string](Get-Property $settings 'postingMode' '') -eq 'onedrive-html'){'onedrive-html'}elseif([string](Get-Property $settings 'postingMode' '') -eq 'teams-webhook'){'teams-webhook'}else{'http-flow'}
    oneDriveFolder=if([string](Get-Property $settings 'oneDriveFolder' '')){([string](Get-Property $settings 'oneDriveFolder' '')).Trim()}else{(Get-DefaultOneDriveHandoverFolder)}
    flowUrl=[string](Get-Property $settings 'flowUrl' '')
    flowUrlLength=if([int](Get-Property $settings 'flowUrlLength' 0) -gt 0){[int](Get-Property $settings 'flowUrlLength' 0)}else{([string](Get-Property $settings 'flowUrl' '')).Length}
    flowUrlSha256=if([string](Get-Property $settings 'flowUrlSha256' '')){[string](Get-Property $settings 'flowUrlSha256' '')}elseif([string](Get-Property $settings 'flowUrl' '')){Get-TextSha256 ([string](Get-Property $settings 'flowUrl' ''))}else{''}
    jiraSiteUrl=[string](Get-Property $settings 'jiraSiteUrl' '')
    greetingTemplate=(Convert-PostedGreetingTemplate ([string](Get-Property $settings 'greetingTemplate' $script:DefaultGreeting)))
    greetingTimeZone=if(@('Asia/Singapore','Asia/Ho_Chi_Minh','UTC','Europe/London','America/New_York','Australia/Sydney') -contains [string](Get-Property $settings 'greetingTimeZone' '')){[string](Get-Property $settings 'greetingTimeZone' '')}else{'Asia/Singapore'}
    cardLayout=if([string](Get-Property $settings 'cardLayout' '') -eq 'stacked'){'stacked'}else{'table'}
    cardUseMsteamsWidth=if($null -eq (Get-Property $settings 'cardUseMsteamsWidth')){$true}else{[bool](Get-Property $settings 'cardUseMsteamsWidth' $true)}
    cardUseSelectAction=if($null -eq (Get-Property $settings 'cardUseSelectAction')){$true}else{[bool](Get-Property $settings 'cardUseSelectAction' $true)}
    cardIncludeContentUrlNull=if($null -eq (Get-Property $settings 'cardIncludeContentUrlNull')){$true}else{[bool](Get-Property $settings 'cardIncludeContentUrlNull' $true)}
    cardUseSimpleCard=[bool](Get-Property $settings 'cardUseSimpleCard' $false)
    tickets=@(Get-Property $settings 'tickets' @())
    ticketScope=(Get-Property $settings 'ticketScope')
    ticketRevision=[string](Get-Property $settings 'ticketRevision' '')
    draft=(Sanitize-SavedDraft (Get-Property $settings 'draft'))
    uiState=(Sanitize-SavedUiState (Get-Property $settings 'uiState'))
  }
}
function Ensure-SettingsMigrated {
  $settings=Unprotect-Settings
  $current=[string](Get-Property $settings 'schemaVersion' '')
  $hasRetiredSecrets=($settings.PSObject.Properties.Name -contains 'client') -or ($settings.PSObject.Properties.Name -contains 'tokens')
  $converted=Convert-ToCurrentSettings $settings;$before=$settings|ConvertTo-Json -Depth 30 -Compress;$after=$converted|ConvertTo-Json -Depth 30 -Compress
  if($current -ne '4.3.54-persisted-ui' -or $hasRetiredSecrets -or $before -ne $after){Protect-Settings $converted}
}
function Save-Setting([string]$name,$value) {
  $settings=Convert-ToCurrentSettings (Unprotect-Settings)
  $settings[$name]=$value
  Protect-Settings $settings
}
function Redact-DiagnosticText([string]$text) { if(!$text){return ''};$value=$text -replace '(?i)https?://[^\s,;]+','[redacted-url]';$value=$value -replace '(?i)(authorization|token|secret|password|sig|signature)\s*[:=]\s*[^\s,;]+','$1=[redacted]';return $value }
function Write-Diagnostic([string]$method,[string]$path,$errorRecord) {
  $id=([guid]::NewGuid().ToString('N')).Substring(0,12)
  try {
    $type=if($errorRecord.Exception){$errorRecord.Exception.GetType().FullName}else{'Unknown'}
    $message=if($errorRecord.Exception){[string]$errorRecord.Exception.Message}else{[string]$errorRecord}
    $message=Redact-DiagnosticText $message
    if($message.Length -gt 2000){$message=$message.Substring(0,2000)}
    $line='['+[DateTime]::UtcNow.ToString('o')+'] diagnostic='+$id+' '+[string]$method+' '+[string]$path+' type='+[string]$type+' message='+[string]($message -replace "`r|`n",' ')
    if((Test-Path $script:ErrorLog) -and (Get-Item $script:ErrorLog).Length -gt 2097152){Move-Item $script:ErrorLog ($script:ErrorLog+'.previous') -Force}
    [IO.File]::AppendAllText($script:ErrorLog,$line+[Environment]::NewLine,[Text.Encoding]::UTF8)
  } catch {}
  return $id
}
function Write-StderrSafe([string]$text) { try { [Console]::Error.WriteLine([string]$text) } catch {} }
function Limit-RovoResultCache { $limit=64;if($script:RovoResults.Count -le $limit){return};$removeCount=$script:RovoResults.Count-$limit;$oldest=@($script:RovoResults.GetEnumerator()|Sort-Object{[string]$_.Value.receivedAt}|Select-Object -First $removeCount);foreach($entry in $oldest){$script:RovoResults.Remove([string]$entry.Key)} }

function Get-MojibakeScore([string]$text) { if(!$text){return 0};return ([regex]::Matches($text,'(?:\u00C3.|\u00C2.|\u00E2.|\u00F0\u0178|\u00EF\u00BF\u00BD|\uFFFD)')).Count }
function Repair-Mojibake([string]$text) {
  if(!$text){return ''};$result=$text
  for($pass=0;$pass -lt 2;$pass++){
    $score=Get-MojibakeScore $result;if($score -eq 0){break}
    try {$cp1252=[Text.Encoding]::GetEncoding(1252);$representable=$true;foreach($ch in $result.ToCharArray()){$encodedChar=$cp1252.GetBytes([string]$ch);if($cp1252.GetString($encodedChar) -ne [string]$ch){$representable=$false;break}};if(!$representable){break};$bytes=$cp1252.GetBytes($result);$strictUtf8=New-Object Text.UTF8Encoding($false,$true);$candidate=$strictUtf8.GetString($bytes);if((Get-MojibakeScore $candidate) -ge $score){break};$result=$candidate}catch{break}
  }
  return (($result -replace "`0",'' -replace "[ `t]+`n","`n" -replace "`n{3,}","`n`n" -replace '[ \t]{2,}',' ').Trim())
}
function Convert-ToPlainText($value) {
  if($null -eq $value){return ''};if($value -is [string]){return Repair-Mojibake ([string]$value)};if($value -is [ValueType]){return [string]$value}
  if($value -is [System.Collections.IEnumerable] -and !($value -is [System.Collections.IDictionary])){$parts=@();foreach($item in $value){$part=Convert-ToPlainText $item;if($part){$parts+=$part}};return Repair-Mojibake ($parts -join "`n")}
  $type=[string](Get-Property $value 'type' '');if($type -eq 'hardBreak'){return "`n"};$attrs=Get-Property $value 'attrs'
  if($type -eq 'mention'){return Repair-Mojibake ([string](Get-Property $attrs 'text' (Get-Property $attrs 'displayName' '')))}
  if($type -eq 'emoji'){return Repair-Mojibake ([string](Get-Property $attrs 'text' (Get-Property $attrs 'shortName' '')))}
  if($type -match '^media'){$alt=Repair-Mojibake ([string](Get-Property $attrs 'alt' ''));if($alt){return '[Attachment: '+$alt+']'};return '[Attachment]'}
  $text=Get-Property $value 'text';if($null -ne $text -and [string]$text){return Repair-Mojibake ([string]$text)}
  $content=Get-Property $value 'content';if($content){$parts=@();foreach($item in @($content)){$part=Convert-ToPlainText $item;if($part){$parts+=$part}};$separator=if($type -match '^(doc|blockquote|bulletList|orderedList|table|tableRow)$'){"`n"}else{' '};return Repair-Mojibake ($parts -join $separator)}
  # Unknown Jira/ADF objects are intentionally ignored so implementation tokens do not leak.
  return ''
}
function Limit-Text([string]$text,[int]$limit=220) { $clean=Repair-Mojibake ([string]$text);if($clean.Length -le $limit){return $clean};return $clean.Substring(0,$limit-3).TrimEnd()+'...' }
function Convert-Comment($comment) { $body=Convert-ToPlainText (Get-Property $comment 'body' $comment);if(!$body){return $null};$authorValue=Get-Property $comment 'author';$author=if($authorValue){Convert-ToPlainText (Get-Property $authorValue 'displayName' $authorValue)}else{''};return [pscustomobject]@{body=$body;author=$author;created=[string](Get-Property $comment 'created' '');isCurrentUser=([bool](Get-Property $comment 'isCurrentUser' $false))} }
function Convert-Activity($activity) { $clean=@();foreach($item in @($activity)){$type=Limit-Text (Convert-ToPlainText (Get-Property $item 'type' '')) 80;$at=[string](Get-Property $item 'at' '');$author=Limit-Text (Convert-ToPlainText (Get-Property $item 'author' '')) 120;$fact=Limit-Text (Convert-ToPlainText (Get-Property $item 'fact' '')) 500;$summary=Limit-Text (Convert-ToPlainText (Get-Property $item 'summary' '')) 1200;if($type -and $at -and ($fact -or $summary)){$clean+=[pscustomobject]@{type=$type;at=$at;author=$author;fact=$fact;summary=$summary}}};return @($clean) }
function Convert-TicketToCleanData($ticket) {
  $comments=@();foreach($comment in @(Get-Property $ticket 'comments' @())){$clean=Convert-Comment $comment;if($clean){$comments+=$clean}}
  return [pscustomobject]@{id=([string](Get-Property $ticket 'id' '')).Trim().ToUpperInvariant();url=[string](Get-Property $ticket 'url' '');summary=Convert-ToPlainText (Get-Property $ticket 'summary' '');description=Convert-ToPlainText (Get-Property $ticket 'description' '');status=Convert-ToPlainText (Get-Property $ticket 'status' '');updated=[string](Get-Property $ticket 'updated' '');priority=Convert-ToPlainText (Get-Property $ticket 'priority' '');resolution=Convert-ToPlainText (Get-Property $ticket 'resolution' '');assignee=Convert-ToPlainText (Get-Property $ticket 'assignee' '');reporter=Convert-ToPlainText (Get-Property $ticket 'reporter' '');assigneeAccountId=Limit-Text (Convert-ToPlainText (Get-Property $ticket 'assigneeAccountId' '')) 160;reporterAccountId=Limit-Text (Convert-ToPlainText (Get-Property $ticket 'reporterAccountId' '')) 160;comments=@($comments);activity=@(Convert-Activity (Get-Property $ticket 'activity' @()));followupEligible=([bool](Get-Property $ticket 'followupEligible' $false));followupStatus=Limit-Text (Convert-ToPlainText (Get-Property $ticket 'followupStatus' '')) 120;activityPeriodStart=[string](Get-Property $ticket 'activityPeriodStart' '');currentUser=Limit-Text (Convert-ToPlainText (Get-Property $ticket 'currentUser' '')) 120;currentUserAccountId=Limit-Text (Convert-ToPlainText (Get-Property $ticket 'currentUserAccountId' '')) 180;currentUserEmail=Limit-Text (Convert-ToPlainText (Get-Property $ticket 'currentUserEmail' '')) 220;selfAssigned=([bool](Get-Property $ticket 'selfAssigned' $false));customerIsCurrentUser=([bool](Get-Property $ticket 'customerIsCurrentUser' $false));followupRecipientId=Limit-Text (Convert-ToPlainText (Get-Property $ticket 'followupRecipientId' '')) 160;followupRecipientName=Limit-Text (Convert-ToPlainText (Get-Property $ticket 'followupRecipientName' '')) 160;testSelfIncluded=([bool](Get-Property $ticket 'testSelfIncluded' $false))}
}
function Normalize-ImportedTickets($tickets) { $clean=@();$seen=@{};foreach($ticket in @($tickets)){$item=Convert-TicketToCleanData $ticket;if(!$item.id -or $item.url -notmatch '^https://'){throw 'An imported Jira ticket is missing a valid case ID or HTTPS URL.'};if($seen.ContainsKey($item.id)){throw ('Duplicate imported Jira case ID: '+$item.id)};$seen[$item.id]=$true;$clean+=$item};return @($clean) }
function Test-ContainsJiraMarkup([string]$text) { return ([string]$text -match '(?i)@type\s*=|type\s*=\s*(mention|hardBreak|media)|\battrs\s*=|\[object Object\]') }
function Remove-GenericAssistanceClosings([string]$text) { if(!$text){return ''};$pattern='(?im)^\s*(?:is there anything else (?:you )?need from me|(?:please\s+)?let me know if (?:you need|there is) anything else(?: from me)?(?: on these)?|let me know if i can help with anything else|feel free to (?:reach out|let me know) if (?:you need|there is) anything else|happy to help with anything else)[^\r\n]*[.!?]?\s*$';return (($text -replace $pattern,'') -replace "`n{3,}","`n`n").Trim() }
function Test-StructuredFollowupEnvelope([string]$text) { return ([string]$text -match '(?is)^\s*```|^\s*[\{\[]|["'']?followups["'']?\s*:') }
function Test-FollowupMessageQuality([string]$text,$caseIds,[string]$recipientName='') { if(!$text){return $false};if($text -notmatch '(?im)^\s*(?:My help|My test activity)\s*:' -or $text -notmatch '(?im)^\s*Current status\s*:'){return $false};if($text -match '(?i)\b(?:specific waiting item and next action|not confirmed in jira|review whether work can resume|determine the next step|continue handling the request|continue with the request|proceed as needed|follow up as appropriate|take it from here)\b'){return $false};if($recipientName -and $text -match ('(?im)^\s*'+[regex]::Escape($recipientName)+'\s*(?:[-:]|\p{Pd})')){return $false};foreach($caseId in @($caseIds)){if($text -notmatch [regex]::Escape([string]$caseId)){return $false}};return $true }
function Normalize-HandoverRows($inputValue,$tickets) {
  $expected=@($tickets|ForEach-Object{([string](Get-Property $_ 'id' '')).Trim().ToUpperInvariant()});$source=@{};foreach($ticket in @($tickets)){$source[([string](Get-Property $ticket 'id' '')).Trim().ToUpperInvariant()]=$ticket}
  $wrapper=$inputValue;$wrapperRule='direct-array';if($wrapper -isnot [System.Collections.IEnumerable] -or $wrapper -is [string] -or $wrapper -is [System.Collections.IDictionary]){$nested=Get-Property $wrapper 'rows' $null;if($null -ne $nested){$wrapper=$nested;$wrapperRule='rows-wrapper'}elseif($wrapper -is [System.Collections.IDictionary] -or $wrapper.PSObject.Properties.Count){$wrapper=@($wrapper);$wrapperRule='single-row-wrapper'}}
  $rawRows=@($wrapper);$clean=@();$seen=@{};$rejected=$null
  foreach($row in $rawRows){
    $keys=@(Get-ObjectKeys $row);$types=[ordered]@{};foreach($key in $keys){$types[$key]=Get-ValueTypeName (Get-Property $row $key)}
    $caseRaw=$null;$currentRaw=$null;$nextRaw=$null;$pendingRaw=$null;$rule='canonical-object'
    $cells=Get-NormalizedRowValue $row @('cells','rowCells','values');if($null -ne $cells -and $cells -is [System.Collections.IEnumerable] -and !($cells -is [string])){$values=@($cells);$rule='cells-array-by-position';if($values.Count -gt 0){$caseRaw=$values[0]};if($values.Count -gt 1){$currentRaw=$values[1]};if($values.Count -gt 2){$nextRaw=$values[2]};if($values.Count -gt 3){$pendingRaw=$values[3]}}
    else{$caseRaw=Get-NormalizedRowValue $row @('caseId','Case ID','case_id','ticketId','issueKey','key');$currentRaw=Get-NormalizedRowValue $row @('currentAction','Current Action','current_action');$nextRaw=Get-NormalizedRowValue $row @('nextAction','Next Action','next_action');$pendingRaw=Get-NormalizedRowValue $row @('pendingOn','Pending On','pending_on')}
    $caseId=([string](Convert-ToPlainText $caseRaw)).Trim().ToUpperInvariant();if(!$caseId){if(!$rejected){$rejected=[pscustomobject]@{receivedKeyNames=@($keys);receivedValueTypes=$types;normalizationRule='missing-caseId-field';wrapperRule=$wrapperRule}};continue};if(!$source.ContainsKey($caseId)){if(!$rejected){$rejected=[pscustomobject]@{receivedKeyNames=@($keys);receivedValueTypes=$types;normalizationRule='unknown-caseId';wrapperRule=$wrapperRule}};continue};if($seen.ContainsKey($caseId)){if(!$rejected){$rejected=[pscustomobject]@{receivedKeyNames=@($keys);receivedValueTypes=$types;normalizationRule='duplicate-caseId';wrapperRule=$wrapperRule}};continue}
    $current=Limit-Text (Convert-ToPlainText $currentRaw) 260;$next=Limit-Text (Convert-ToPlainText $nextRaw) 220;$pending=Limit-Text (Convert-ToPlainText $pendingRaw) 100;if(!$current -or !$next -or !$pending){if(!$rejected){$rejected=[pscustomobject]@{receivedKeyNames=@($keys);receivedValueTypes=$types;normalizationRule='missing-required-field';wrapperRule=$wrapperRule}};continue};if((Test-ContainsJiraMarkup $current) -or (Test-ContainsJiraMarkup $next) -or (Test-ContainsJiraMarkup $pending)){if(!$rejected){$rejected=[pscustomobject]@{receivedKeyNames=@($keys);receivedValueTypes=$types;normalizationRule='jira-markup';wrapperRule=$wrapperRule}};continue}
    $seen[$caseId]=$true;$clean+=[pscustomobject]@{caseId=$caseId;ticketUrl=[string](Get-Property $source[$caseId] 'url' '');currentAction=$current;nextAction=$next;pendingOn=$pending}
  }
  $missing=@();foreach($id in $expected){if(!$seen.ContainsKey($id)){$reason=if($rejected){[string]$rejected.normalizationRule}else{'not-found-after-normalization'};$missing+=[pscustomobject]@{caseId=$id;reason=$reason}}};$unknown=@($clean|Where-Object{$expected -notcontains $_.caseId}|ForEach-Object{$_.caseId});$ordered=@();foreach($id in $expected){$match=@($clean|Where-Object{$_.caseId -eq $id}|Select-Object -First 1);if($match.Count){$ordered+=$match[0]}}
  return [pscustomobject]@{rows=@($ordered);diagnostics=[pscustomobject]@{rowsReceived=$rawRows.Count;rowsNormalized=$clean.Count;rowsPersisted=0;expectedIdsNotFound=@($missing);unknownIds=@($unknown);firstRejectedRow=$rejected;normalizationContract='caseId-currentAction-nextAction-pendingOn-v1'}}
}
function Convert-ImportedDraft($body,[string]$mode,$tickets) {
  if($mode -eq 'followup'){
    $source=@{};$expectedGroups=@{};$groupOrder=@()
    foreach($ticket in @($tickets)){
      $caseId=[string]$ticket.id;$source[$caseId]=$ticket;$recipientId=[string](Get-Property $ticket 'followupRecipientId' '');if(!$recipientId){$recipientId=[string](Get-Property $ticket 'assigneeAccountId' (Get-Property $ticket 'assignee' ''))};$recipientName=[string](Get-Property $ticket 'followupRecipientName' '');if(!$recipientName){$recipientName=[string](Get-Property $ticket 'assignee' 'Colleague')};$key=$recipientId.Trim().ToLowerInvariant();if(!$key){$key=$recipientName.Trim().ToLowerInvariant()};if(!$key){throw ('Eligible ticket '+$caseId+' has no follow-up recipient.')}
      if(!$expectedGroups.ContainsKey($key)){$expectedGroups[$key]=[pscustomobject]@{colleagueId=$recipientId;colleagueName=$recipientName;caseIds=@()};$groupOrder+=$key};$expectedGroups[$key].caseIds+=@($caseId)
    }
    $raw=@(Get-Property $body 'followups' @());if($raw.Count -ne $expectedGroups.Count){throw ('Expected exactly '+$expectedGroups.Count+' colleague follow-up message(s), but received '+$raw.Count+'.')}
    $seenCases=@{};$seenGroups=@{};$clean=@()
    foreach($item in $raw){
      $caseIds=@();foreach($rawId in @(Get-Property $item 'caseIds' @())){$id=([string]$rawId).Trim().ToUpperInvariant();if($id){$caseIds+=$id}};if($caseIds.Count -eq 0){$legacy=([string](Get-Property $item 'caseId' '')).Trim().ToUpperInvariant();if($legacy){$caseIds+=@($legacy)}};if($caseIds.Count -eq 0){throw 'A colleague follow-up is missing its Case ID list.'}
      $groupKey='';$urls=@();foreach($caseId in $caseIds){if(!$source.ContainsKey($caseId)){throw ('Unknown follow-up Case ID: '+$caseId)};if($seenCases.ContainsKey($caseId)){throw ('Duplicate follow-up Case ID: '+$caseId)};$ticket=$source[$caseId];$key=([string](Get-Property $ticket 'followupRecipientId' '')).Trim().ToLowerInvariant();if(!$key){$key=([string](Get-Property $ticket 'assigneeAccountId' '')).Trim().ToLowerInvariant()};if(!$key){$key=([string](Get-Property $ticket 'followupRecipientName' '')).Trim().ToLowerInvariant()};if(!$key){$key=([string](Get-Property $ticket 'assignee' '')).Trim().ToLowerInvariant()};if($groupKey -and $groupKey -ne $key){throw 'One follow-up combined tickets owned by different colleagues.'};$groupKey=$key;$seenCases[$caseId]=$true;$urls+=@([string]$ticket.url)}
      if($seenGroups.ContainsKey($groupKey)){throw ('Duplicate colleague follow-up for '+[string]$expectedGroups[$groupKey].colleagueName)};$seenGroups[$groupKey]=$true;$recipientName=[string]$expectedGroups[$groupKey].colleagueName;$generatedAt=[string](Get-Property $item 'generatedAt' '');$parsedGenerated=[DateTime]::MinValue;if(!$generatedAt -or ![DateTime]::TryParse($generatedAt,[ref]$parsedGenerated)){throw ('The colleague follow-up generatedAt timestamp is missing or invalid for '+$recipientName)};$generatedAt=$parsedGenerated.ToUniversalTime().ToString('o');$greeting=Limit-Text (Remove-GenericAssistanceClosings (Convert-ToPlainText (Get-Property $item 'greeting' ''))) 500;if(!$greeting){$greeting='Hi '+$recipientName+', quick follow-up on the tickets I helped with:'};$message=Limit-Text (Remove-GenericAssistanceClosings (Convert-ToPlainText (Get-Property $item 'message' ''))) 12000;if(!$message){throw ('Colleague follow-up message is required for '+$recipientName)};if(Test-StructuredFollowupEnvelope $message){throw ('The colleague follow-up contains a serialized JSON envelope for '+$recipientName)};if(!(Test-FollowupMessageQuality $message $caseIds $recipientName)){throw ('The colleague follow-up must contain specific My help and Current status facts without placeholders, template text, or a repeated recipient prefix for '+$recipientName)};if(Test-ContainsJiraMarkup $message){throw ('The colleague follow-up contains Jira markup for '+$recipientName)}
      $rawTableRows=@(Get-Property $item 'tickets' @());$tableRows=@();if($rawTableRows.Count){if($rawTableRows.Count -ne $caseIds.Count){throw ('The editable follow-up table row count did not match the ticket count for '+$recipientName)};foreach($caseId in $caseIds){$row=@($rawTableRows|Where-Object{([string](Get-Property $_ 'caseId' '')).Trim().ToUpperInvariant() -eq $caseId}|Select-Object -First 1);if(!$row.Count){throw ('The editable follow-up table is missing '+$caseId)};$contribution=Limit-Text (Convert-ToPlainText (Get-Property $row[0] 'contribution' '')) 1200;$currentStatus=Limit-Text (Convert-ToPlainText (Get-Property $row[0] 'currentStatus' '')) 500;$nextAction=Limit-Text (Convert-ToPlainText (Get-Property $row[0] 'nextAction' '')) 800;if(!$contribution -or !$currentStatus){throw ('The editable follow-up table is missing My help or Current status for '+$caseId)};if(($contribution+' '+$currentStatus+' '+$nextAction) -match '(?i)\b(?:specific waiting item and next action|not confirmed in jira)\b'){throw ('The editable follow-up table contains placeholder or instruction text for '+$caseId)};if($recipientName -and (($contribution -match ('(?i)^\s*'+[regex]::Escape($recipientName)+'\s*(?:[-:]|\p{Pd})')) -or ($currentStatus -match ('(?i)^\s*'+[regex]::Escape($recipientName)+'\s*(?:[-:]|\p{Pd})')) -or ($nextAction -match ('(?i)^\s*'+[regex]::Escape($recipientName)+'\s*(?:[-:]|\p{Pd})')))){throw ('The editable follow-up table repeats the recipient name inside '+$caseId)};$sourceTicket=$source[$caseId];$isClosed=([string](Get-Property $sourceTicket 'status' '') -match '^(?i:resolved|closed|done)$') -or ([string](Get-Property $sourceTicket 'resolution' '') -match '^(?i:done|resolved|closed|fixed|completed)$');if($isClosed){$currentStatus='Closed';$nextAction='Closed - no further action needed'};$tableRows+=[pscustomobject]@{caseId=$caseId;url=[string](Get-Property $sourceTicket 'url' '');contribution=$contribution;currentStatus=$currentStatus;nextAction=$nextAction}}}
      $clean+=[pscustomobject]@{colleagueId=[string]$expectedGroups[$groupKey].colleagueId;colleagueName=$recipientName;caseIds=@($caseIds);ticketUrls=@($urls);tickets=@($tableRows);greeting=$greeting;message=$message;status='Ready for review';generatedAt=$generatedAt}
    }
    foreach($ticket in @($tickets)){if(!$seenCases.ContainsKey([string]$ticket.id)){throw ('Missing follow-up Case ID: '+[string]$ticket.id)}};foreach($key in $groupOrder){if(!$seenGroups.ContainsKey($key)){throw ('Missing colleague follow-up for '+[string]$expectedGroups[$key].colleagueName)}}
    $ordered=@();foreach($key in $groupOrder){$ordered+=@($clean|Where-Object{$_.colleagueId -eq [string]$expectedGroups[$key].colleagueId}|Select-Object -First 1)};return @{reply='';followups=@($ordered)}
  }
  $normalized=Normalize-HandoverRows (Get-Property $body 'rows' @()) $tickets;$diagnostics=$normalized.diagnostics;if($diagnostics.rowsReceived -ne @($tickets).Count -or $diagnostics.rowsNormalized -ne @($tickets).Count -or @($diagnostics.expectedIdsNotFound).Count -or @($diagnostics.unknownIds).Count){$script:LastPersistenceDiagnostics=$diagnostics;throw ('Handover row normalization failed. Received '+$diagnostics.rowsReceived+', normalized '+$diagnostics.rowsNormalized+', expected '+@($tickets).Count+'.')};return [pscustomobject]@{rows=@($normalized.rows);rowDiagnostics=$diagnostics}
}
function Save-Tickets($tickets,[bool]$preserveFollowupDraft=$false,[string]$mode='',[string]$scopeEmail='',[long]$stateVersion=0) {
  $list=@(Normalize-ImportedTickets $tickets);$settings=Convert-ToCurrentSettings (Unprotect-Settings);$storedStateVersion=Get-CurrentStateVersion $settings;if($stateVersion -lt $storedStateVersion){throw 'This Jira synchronization belongs to state that was cleared and cannot restore tickets.'};$old=@(Get-Property $settings 'tickets' @());$oldJson=$old|ConvertTo-Json -Depth 30 -Compress;$newJson=$list|ConvertTo-Json -Depth 30 -Compress;$newScope=[pscustomobject]@{mode=$mode;scopeEmail=$scopeEmail;stateVersion=$stateVersion};$oldScopeJson=(Get-Property $settings 'ticketScope')|ConvertTo-Json -Depth 10 -Compress;$newScopeJson=$newScope|ConvertTo-Json -Depth 10 -Compress;$revision=[string](Get-Property $settings 'ticketRevision' '')
  if($oldJson -ne $newJson -or !$revision -or $oldScopeJson -ne $newScopeJson){$revision=[guid]::NewGuid().ToString('N');$draft=Get-Property $settings 'draft';if($preserveFollowupDraft -and $draft -and [string](Get-Property $draft 'mode' '') -eq 'followup'){$draft.ticketRevision=$revision}else{$draft=$null};$settings['tickets']=$list;$settings['ticketScope']=$newScope;$settings['ticketRevision']=$revision;$settings['draft']=$draft;Protect-Settings $settings};return $revision
}

function Read-Body($request) { $sr=New-Object IO.StreamReader($request.InputStream,$script:Utf8NoBom,$true,4096,$false);try{$text=$sr.ReadToEnd()}finally{$sr.Dispose()};if(!$text){return $null};return $text|ConvertFrom-Json }
function Send-Bytes($response,[byte[]]$bytes,[string]$contentType,[int]$status=200) { try{$response.StatusCode=$status;$response.ContentType=$contentType;$response.ContentLength64=$bytes.Length;$response.OutputStream.Write($bytes,0,$bytes.Length)}catch [IO.IOException]{}catch [ObjectDisposedException]{}finally{try{$response.OutputStream.Close()}catch{};try{$response.Close()}catch{}} }
function Send-Json($response,$value,[int]$status=200) { $json=$value|ConvertTo-Json -Depth 30 -Compress;Send-Bytes $response ($script:Utf8NoBom.GetBytes($json)) 'application/json; charset=utf-8' $status }
function Send-File($response,[string]$path) { if(!(Test-Path $path)){Send-Bytes $response ([byte[]]@()) 'text/plain; charset=utf-8' 404;return};$ext=[IO.Path]::GetExtension($path);$types=@{'.html'='text/html; charset=utf-8';'.js'='application/javascript; charset=utf-8';'.css'='text/css; charset=utf-8';'.svg'='image/svg+xml'};$type=if($types[$ext]){$types[$ext]}else{'application/octet-stream'};Send-Bytes $response ([IO.File]::ReadAllBytes($path)) $type 200 }
function Get-TextSha256([string]$text) { $sha=[Security.Cryptography.SHA256]::Create();try{return ([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes([string]$text))).Replace('-','').ToLowerInvariant())}finally{$sha.Dispose()} }

function Normalize-PostingString([string]$text) {
  if($null -eq $text){return ''};$result=([regex]::Replace($text,'(?i)\bSmart Handover\b','Handover')).Replace([string][char]0x00A0,' ').Replace([string][char]0x202F,' ')
  foreach($code in @(0x200B,0x200C,0x200D,0xFEFF)){$result=$result.Replace([string][char]$code,'')}
  $result=$result -replace "`r`n?","`n" -replace '[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]',''
  $lines=@($result -split "`n",-1|ForEach-Object{(($_ -replace '[\t ]+',' ').Trim())});return (($lines -join "`n") -replace "`n{3,}","`n`n")
}
function Normalize-PostingValue($value,[string]$propertyName='') {
  if(Test-CardListProperty $propertyName){if($null -eq $value){$source=[object[]]@()}elseif(Test-JsonArrayValue $value){$source=[object[]]$value}else{$source=[object[]]@($value)};$normalized=New-Object object[] $source.Count;for($index=0;$index -lt $source.Count;$index++){$normalized[$index]=Normalize-PostingValue $source[$index] ''};return ,([object[]]$normalized)}
  if($null -eq $value){return $null};if($value -is [string]){return (Normalize-PostingString ([string]$value))};if($value -is [ValueType]){return $value}
  if(Test-JsonArrayValue $value){$source=[object[]]$value;$normalized=New-Object object[] $source.Count;for($index=0;$index -lt $source.Count;$index++){$normalized[$index]=Normalize-PostingValue $source[$index] ''};return ,([object[]]$normalized)}
  if($value -is [System.Collections.IDictionary]){$copy=[ordered]@{};foreach($key in @($value.Keys)){$name=[string]$key;$copy[$name]=Normalize-PostingValue $value[$key] $name};return $copy}
  $copy=[ordered]@{};foreach($property in @($value.PSObject.Properties)){$copy[$property.Name]=Normalize-PostingValue $property.Value $property.Name};return $copy
}
function ConvertTo-AsciiJsonString([string]$text) {
  $builder=New-Object Text.StringBuilder
  Add-JsonStringLiteral -Builder $builder -Text ([string]$text)
  return $builder.ToString()
}
function ConvertTo-AsciiCardJsonValue($value,[string]$propertyName='') {
  # Compatibility wrapper retained for older callers. The deterministic production
  # writer handles mappings before collections and writes all card-list brackets.
  return ConvertTo-LiteralJson -InputObject $value
}
function ConvertTo-AsciiJson($value) { return ConvertTo-LiteralJson -InputObject $value }
function Get-NonAsciiJsonDiagnostics([string]$json) {
  $count=0;$firstCharIndex=-1;$points=@{}
  for($index=0;$index -lt $json.Length;$index++){$code=[int][char]$json[$index];if($code -le 127){continue};if($firstCharIndex -lt 0){$firstCharIndex=$index};if($code -ge 0xD800 -and $code -le 0xDBFF -and $index+1 -lt $json.Length){$low=[int][char]$json[$index+1];if($low -ge 0xDC00 -and $low -le 0xDFFF){$code=0x10000+(($code-0xD800)*0x400)+($low-0xDC00);$index++}};$count++;$points[$code]=$true}
  $byteIndex=if($firstCharIndex -ge 0){$script:Utf8NoBom.GetByteCount($json.Substring(0,$firstCharIndex))}else{-1}
  return [pscustomobject]@{present=($count -gt 0);count=$count;codePoints=@($points.Keys|ForEach-Object{[int]$_}|Sort-Object);firstByteIndex=$byteIndex}
}
function Get-PostingMode($settings) { $pm=[string](Get-Property $settings 'postingMode' '');if($pm -eq 'onedrive-html'){return 'onedrive-html'};if($pm -eq 'teams-webhook'){return 'teams-webhook'};return 'http-flow' }
 function Get-PostingUrlIntegrity($settings) {
   $url=[string](Get-Property $settings 'flowUrl' '');if(!$url){return [pscustomobject]@{status='not-configured';message='URL integrity: not configured';storedLength=0;expectedLength=0;lengthMatches=$true;hashMatches=$true;escapedSpPresent=$false}}
   $storedLength=$url.Length;$expectedLength=[int](Get-Property $settings 'flowUrlLength' 0);$expectedHash=[string](Get-Property $settings 'flowUrlSha256' '');$actualHash=Get-TextSha256 $url;$lengthMatches=$expectedLength -gt 0 -and $storedLength -eq $expectedLength;$hashMatches=[bool]$expectedHash -and $actualHash -ceq $expectedHash;$ok=$lengthMatches -and $hashMatches;return [pscustomobject]@{status=if($ok){'ok'}else{'changed'};message=if($ok){'URL integrity: OK'}else{'URL changed since saving (length or hash differs)'};storedLength=$storedLength;expectedLength=$expectedLength;lengthMatches=$lengthMatches;hashMatches=$hashMatches;escapedSpPresent=($url -match '(?i)(?:[?&]sp=)%2ftriggers%2fmanual%2frun(?:&|$)')}
 }
function Get-HttpErrorResponse($errorRecord) {
  $exception=$null;try{$exception=$errorRecord.Exception}catch{};$seen=New-Object 'Collections.Generic.HashSet[int]'
  while($exception){$identity=[Runtime.CompilerServices.RuntimeHelpers]::GetHashCode($exception);if(!$seen.Add($identity)){break};try{if($exception.Response){return $exception.Response}}catch{};try{$exception=$exception.InnerException}catch{$exception=$null}}
  return $null
}
function Get-HttpErrorStatus($errorRecord,$response) {
  $status=0;try{if($response -and $response.StatusCode){$status=[int]$response.StatusCode}}catch{};if(!$status){try{if([string]$errorRecord.Exception.Message -match '(?i)(?:HTTP[^0-9]*)?\(?([45]\d\d)\)?'){$status=[int]$matches[1]}}catch{}};return $status
}
function Get-PostingResponseBody($errorRecord,$response=$null) {
  $text='';if($response){try{$stream=$response.GetResponseStream();if($stream){$reader=New-Object IO.StreamReader($stream,$script:Utf8NoBom,$true);try{$text=$reader.ReadToEnd()}finally{$reader.Dispose();$stream.Dispose()}}}catch{}}
  if(!$text){try{$text=[string]$errorRecord.ErrorDetails.Message}catch{}}
  if(!$text){try{$text=[string]$errorRecord.Exception.Message}catch{}};return $text
}
function Get-CardTextValues($value) {
  $values=@();if($null -eq $value){return @()};if($value -is [string]){return @()};if($value -is [System.Collections.IEnumerable] -and !($value -is [System.Collections.IDictionary])){foreach($item in @($value)){$values+=@(Get-CardTextValues $item)};return @($values)}
  foreach($key in @(Get-ObjectKeys $value)){$item=Get-Property $value $key;if($key -ieq 'text' -and $item -is [string] -and ([string]$item).Length -ge 4){$values+=[string]$item}elseif($item -and !($item -is [ValueType])){$values+=@(Get-CardTextValues $item)}};return @($values)
}
function Redact-PostingFailureDetail([string]$text,[string]$uri,$payload) {
  $detail=[string]$text;if(!$detail){return 'No response body was returned.'};if($uri){$detail=$detail.Replace($uri,'[redacted-webhook-url]')};$detail=$detail -replace '(?i)https?://[^\s"''<>]+','[redacted-url]' -replace '\b[A-Z][A-Z0-9_]*-\d+\b','[redacted-ticket]'
  $tokens=@(Get-CardTextValues $payload|Sort-Object Length -Descending -Unique);foreach($token in $tokens){if($token){$detail=[regex]::Replace($detail,[regex]::Escape([string]$token),'[redacted-card-text]',[Text.RegularExpressions.RegexOptions]::IgnoreCase)}}
  if($detail -match '(?is)<table|"html"\s*:|current action|pending on'){$detail='[response body contained redacted handover content]'};$detail=($detail -replace '[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]',' ' -replace '\s+',' ').Trim();if($detail.Length -gt 600){$originalLength=$detail.Length;$marker=' [truncated from '+$originalLength+' characters]';$keep=[Math]::Max(0,600-$marker.Length);$detail=$detail.Substring(0,$keep)+$marker};return $detail
}
function Get-CardElementCount($value) { if($null -eq $value){return 0};$count=0;if($value -is [System.Collections.IEnumerable] -and !($value -is [string]) -and !($value -is [System.Collections.IDictionary])){foreach($item in @($value)){$count+=Get-CardElementCount $item};return $count};if($value -is [string] -or $value -is [ValueType]){return 0};if([string](Get-Property $value 'type' '')){$count++};foreach($key in @(Get-ObjectKeys $value)){$item=Get-Property $value $key;if($item -and !($item -is [string]) -and !($item -is [ValueType])){$count+=Get-CardElementCount $item}};return $count }
function Test-CardElementType($value,[string]$wanted) { if($null -eq $value){return $false};if($value -is [System.Collections.IEnumerable] -and !($value -is [string]) -and !($value -is [System.Collections.IDictionary])){foreach($item in @($value)){if(Test-CardElementType $item $wanted){return $true}};return $false};if($value -is [string] -or $value -is [ValueType]){return $false};if([string](Get-Property $value 'type' '') -eq $wanted){return $true};foreach($key in @(Get-ObjectKeys $value)){$item=Get-Property $value $key;if($item -and !($item -is [string]) -and !($item -is [ValueType]) -and (Test-CardElementType $item $wanted)){return $true}};return $false }
function Test-InvalidCardText($value) { foreach($text in @(Get-CardTextValues $value)){if([string]$text -match '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]'){return $true}};return $false }
function Assert-CardArrayProperty($obj,[string]$name,[string]$path,[bool]$required=$true) {
  $propertyPath=if($path){$path+'.'+$name}else{$name};if(!(Test-HasProperty $obj $name)){if($required){throw ($propertyPath+' is required and must be an array.')};return ,([object[]]@())};$value=Get-PropertyNoEnumerate $obj $name;if(!(Test-JsonArrayValue $value)){throw ($propertyPath+' must be an array but was '+(Get-ValueTypeName $value)+'.')};return ,([object[]]$value)
}
function Test-CardJsonNodeShape($value,[string]$path) {
  if($null -eq $value -or $value -is [string] -or $value -is [ValueType]){return};if(Test-JsonArrayValue $value){$index=0;foreach($item in [object[]]$value){Test-CardJsonNodeShape $item ($path+'['+$index+']');$index++};return}
  $elementType=[string](Get-PropertyNoEnumerate $value 'type' '');foreach($listName in $script:CardListProperties){if(Test-HasProperty $value $listName){[void](Assert-CardArrayProperty $value $listName $path $false)}}
  if($elementType -eq 'Container' -or $elementType -eq 'Column' -or $elementType -eq 'TableCell'){[void](Assert-CardArrayProperty $value 'items' $path $true)}
  if($elementType -eq 'ColumnSet'){[void](Assert-CardArrayProperty $value 'columns' $path $true)}
  if($elementType -eq 'Table'){[void](Assert-CardArrayProperty $value 'columns' $path $true);[void](Assert-CardArrayProperty $value 'rows' $path $true)}
  if($elementType -eq 'TableRow'){[void](Assert-CardArrayProperty $value 'cells' $path $true)}
  if($elementType -eq 'ActionSet'){[void](Assert-CardArrayProperty $value 'actions' $path $true)}
  foreach($key in @(Get-ObjectKeys $value)){$child=Get-PropertyNoEnumerate $value $key;$childPath=if($path){$path+'.'+[string]$key}else{[string]$key};Test-CardJsonNodeShape $child $childPath}
}
function Get-CardShapeOutline($value) {
  $lines=New-Object 'Collections.Generic.HashSet[string]';function Add-ShapeNode($node,[string]$path){$kind=Get-JsonTypeAndCount $node;$displayPath=if($path){$path}else{'root'};[void]$lines.Add($displayPath+':'+$kind);if(Test-JsonArrayValue $node){foreach($item in [object[]]$node){Add-ShapeNode $item ($path+'[]')}}elseif(Test-JsonObjectValue $node){foreach($key in @(Get-ObjectKeys $node)){$child=Get-PropertyNoEnumerate $node $key;$childPath=if($path){$path+'.'+[string]$key}else{[string]$key};Add-ShapeNode $child $childPath}}};Add-ShapeNode $value '';return @($lines|Sort-Object)
}
function Throw-CardShapeValidationFailure([string]$detail,$parsed,$shape=$null) {
  $outline=if($shape){[object[]]$shape}else{@(Get-CardShapeOutline $parsed)};$shapeText=if($outline.Count){[string]::Join('; ',[string[]]$outline)}else{'root:unavailable'};$message=$detail+'; cardShape: '+$shapeText;if($message.Length -gt 1800){$message=$message.Substring(0,1780)+' [shape truncated]'};$exception=New-Object Exception($message);$exception.Data['CardShape']=[object[]]$outline;throw $exception
}
function Test-StrictAdaptiveCardJsonShape([string]$json) {
  $parsed=$null
  try{$parsed=ConvertFrom-ArrayPreservingJson $json}catch{Throw-CardShapeValidationFailure ('Final card JSON is invalid: '+[string]$_.Exception.Message) $null @('root:invalid-json')}
  $shape=@(Get-CardShapeOutline $parsed)
  if(!(Test-JsonObjectValue $parsed)){Throw-CardShapeValidationFailure ('root: '+(Get-JsonTypeAndCount $parsed)+'; expected object') $parsed $shape}
  if([string](Get-PropertyNoEnumerate $parsed 'type' '') -ne 'message'){$typeShape=if(Test-HasProperty $parsed 'type'){Get-JsonTypeAndCount (Get-PropertyNoEnumerate $parsed 'type')}else{'missing'};Throw-CardShapeValidationFailure ('type: '+$typeShape+'; expected message') $parsed $shape}
  $attachmentsShape=Get-JsonPropertyShape $parsed 'attachments'
  if(!(Test-HasProperty $parsed 'attachments')){Throw-CardShapeValidationFailure $attachmentsShape $parsed $shape}
  $attachmentsValue=Get-PropertyNoEnumerate $parsed 'attachments'
  if(!(Test-JsonArrayValue $attachmentsValue)){Throw-CardShapeValidationFailure $attachmentsShape $parsed $shape}
  [object[]]$attachments=$attachmentsValue
  if($attachments.Count -ne 1){Throw-CardShapeValidationFailure $attachmentsShape $parsed $shape}
  $attachment=$attachments[0]
  if(!(Test-JsonObjectValue $attachment)){Throw-CardShapeValidationFailure ('attachments[0]: '+(Get-JsonTypeAndCount $attachment)+'; expected object') $parsed $shape}
  if([string](Get-PropertyNoEnumerate $attachment 'contentType' '') -ne 'application/vnd.microsoft.card.adaptive'){$contentTypeShape=if(Test-HasProperty $attachment 'contentType'){Get-JsonTypeAndCount (Get-PropertyNoEnumerate $attachment 'contentType')}else{'missing'};Throw-CardShapeValidationFailure ('attachments[0].contentType: '+$contentTypeShape+'; expected application/vnd.microsoft.card.adaptive') $parsed $shape}
  $content=Get-PropertyNoEnumerate $attachment 'content'
  if(!(Test-JsonObjectValue $content)){$contentShape=if(Test-HasProperty $attachment 'content'){Get-JsonTypeAndCount $content}else{'missing'};Throw-CardShapeValidationFailure ('attachments[0].content: '+$contentShape+'; expected object') $parsed $shape}
  $bodyShape=Get-JsonPropertyShape $content 'body'
  if(!(Test-HasProperty $content 'body')){Throw-CardShapeValidationFailure ('attachments[0].content.'+$bodyShape) $parsed $shape}
  $bodyValue=Get-PropertyNoEnumerate $content 'body'
  if(!(Test-JsonArrayValue $bodyValue)){Throw-CardShapeValidationFailure ('attachments[0].content.'+$bodyShape) $parsed $shape}
  if(([object[]]$bodyValue).Count -eq 0){Throw-CardShapeValidationFailure ('attachments[0].content.'+$bodyShape) $parsed $shape}
  try{Test-CardJsonNodeShape $parsed ''}catch{Throw-CardShapeValidationFailure ([string]$_.Exception.Message) $parsed $shape}
  return [pscustomobject]@{parsed=$parsed;cardShape=[object[]]$shape}
}
function Get-SafePostingUrlDiagnostics([string]$uri) {
  $scheme='';$uriHost='';$pathLength=0;$preserved=$false;try{$parsed=New-Object Uri($uri,[UriKind]::Absolute);$scheme=$parsed.Scheme;$uriHost=$parsed.Host;$pathLength=$parsed.AbsolutePath.Length;$preserved=($parsed.OriginalString -ceq $uri);if($uri -match '(?i)%2f'){$preserved=$preserved -and ($parsed.OriginalString -match '(?i)%2f')}}catch{};return [pscustomobject]@{scheme=$scheme;host=$uriHost;pathLength=$pathLength;percentEscapesPreserved=[bool]$preserved}
}
function New-PostingDiagnostics([string]$postingMode,[string]$layout,[string]$cardVersion,[int]$bytes,[int]$elements,[int]$messageCount,[int]$messageIndex,[bool]$hasWidth,[string]$retryKind,$unicodeDiagnostics) {
  if($null -eq $unicodeDiagnostics){$unicodeDiagnostics=[pscustomobject]@{present=$false;count=0;codePoints=@();firstByteIndex=-1}}
  return [pscustomobject]@{postingMode=$postingMode;layout=$layout;cardVersion=$cardVersion;serializedSizeBytes=$bytes;cardElementCount=$elements;messageCount=$messageCount;messageIndex=$messageIndex;postedMessages=0;httpStatus=0;hasMsteamsWidth=$hasWidth;retryKind=$retryKind;bodyEncoding='utf-8-no-bom';wireAsciiEscaped=$true;nonAsciiPresent=[bool]$unicodeDiagnostics.present;nonAsciiCharacterCount=[int]$unicodeDiagnostics.count;nonAsciiCodePoints=@($unicodeDiagnostics.codePoints|ForEach-Object{[int]$_});firstNonAsciiByteIndex=[int]$unicodeDiagnostics.firstByteIndex;cardShape=@();failureDetail='';exceptionMessage='';scriptName='';lineNumber=0;scriptLine='';urlScheme='';urlHost='';urlPathLength=0;urlPercentEscapesPreserved=$false;requestMethod='POST';contentType='application/json; charset=utf-8';expect100Continue=$false;tlsVersion='Tls12';requestSentVia='Invoke-WebRequest byte-array';powerShellVersion=$PSVersionTable.PSVersion.ToString();urlIntegrityStatus='unknown'}
}
function Set-PostingExceptionContext($diagnostics,$errorRecord,[string]$uri='',$redactionPayload=$null) {
  if($null -eq $diagnostics){return};$rawMessage='';try{$rawMessage=[string]$errorRecord.Exception.Message}catch{};$diagnostics.exceptionMessage=Redact-PostingFailureDetail $rawMessage $uri $redactionPayload
  $invocation=$null;try{$invocation=$errorRecord.InvocationInfo}catch{};$scriptName='SmartHandover.ps1';$lineNumber=0;$scriptLine=''
  if($invocation){try{if([string]$invocation.ScriptName){$scriptName=Split-Path -Leaf ([string]$invocation.ScriptName)}}catch{};try{$lineNumber=[int]$invocation.ScriptLineNumber}catch{};try{$scriptLine=Redact-PostingFailureDetail ([string]$invocation.Line) $uri $redactionPayload}catch{}}
  $diagnostics.scriptName=$scriptName;$diagnostics.lineNumber=$lineNumber;$diagnostics.scriptLine=$scriptLine
}
function Invoke-SafePostingRequest([string]$uri,[string]$payload,$diagnostics,$redactionPayload=$null,$urlIntegrity=$null) {
  $bytes=$script:Utf8NoBom.GetBytes([string]$payload);$urlDiagnostics=Get-SafePostingUrlDiagnostics $uri;$diagnostics.urlScheme=$urlDiagnostics.scheme;$diagnostics.urlHost=$urlDiagnostics.host;$diagnostics.urlPathLength=$urlDiagnostics.pathLength;$diagnostics.urlPercentEscapesPreserved=$urlDiagnostics.percentEscapesPreserved;$diagnostics.urlIntegrityStatus=if($urlIntegrity){[string]$urlIntegrity.status}else{'not-checked'}
  if($urlIntegrity -and [string]$urlIntegrity.status -ne 'ok'){$diagnostics.failureDetail=[string]$urlIntegrity.message;$script:LastPostingDiagnostics=$diagnostics;$exception=New-Object Exception($diagnostics.failureDetail);$exception.Data['PostingDiagnostics']=$diagnostics;throw $exception}
  if(!$urlDiagnostics.percentEscapesPreserved){$diagnostics.failureDetail='The saved webhook URL did not survive an exact string round trip.';$script:LastPostingDiagnostics=$diagnostics;$exception=New-Object Exception($diagnostics.failureDetail);$exception.Data['PostingDiagnostics']=$diagnostics;throw $exception}
  $previousProtocol=[Net.ServicePointManager]::SecurityProtocol;$previousExpect=[Net.ServicePointManager]::Expect100Continue
  try {
    [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12;[Net.ServicePointManager]::Expect100Continue=$false
    $response=Invoke-WebRequest -Uri $uri -Method Post -ContentType 'application/json; charset=utf-8' -Body $bytes -UseBasicParsing -ErrorAction Stop
    $status=[int]$response.StatusCode
    $diagnostics.httpStatus=$status;$script:LastPostingDiagnostics=$diagnostics;return $status
  }
  catch {$caught=$_;$httpResponse=Get-HttpErrorResponse $caught;$status=Get-HttpErrorStatus $caught $httpResponse;$responseBody=Get-PostingResponseBody $caught $httpResponse;try{if($httpResponse){$httpResponse.Dispose()}}catch{};$detail=Redact-PostingFailureDetail $responseBody $uri $redactionPayload;$diagnostics.httpStatus=$status;$diagnostics.failureDetail=$detail;Set-PostingExceptionContext $diagnostics $caught $uri $redactionPayload;$script:LastPostingDiagnostics=$diagnostics;$guidance=if($status -eq 400){' The gateway rejected the request before the flow started; no flow run was created.'}else{''};$message=if($status){'Posting endpoint returned HTTP status '+$status+'. '+$detail+$guidance}else{'Posting endpoint request failed. '+$detail};$exception=New-Object Exception($message);$exception.Data['PostingDiagnostics']=$diagnostics;throw $exception}
  finally {[Net.ServicePointManager]::SecurityProtocol=$previousProtocol;[Net.ServicePointManager]::Expect100Continue=$previousExpect}
}
function Test-AdaptiveCardEnvelope($envelope,[string]$layout='stacked',[int]$messageCount=1,[int]$messageIndex=1,[string]$retryKind='none') {
  $diagnostics=New-PostingDiagnostics 'teams-webhook' $layout 'unknown' 0 0 $messageCount $messageIndex $false $retryKind $null;$script:LastPostingDiagnostics=$diagnostics
  try {
    $rawInputJson=Microsoft.PowerShell.Utility\ConvertTo-Json -InputObject $envelope -Depth 50 -Compress;$unicodeDiagnostics=Get-NonAsciiJsonDiagnostics $rawInputJson;$normalized=Normalize-PostingValue $envelope ''
    $json=ConvertTo-TeamsEnvelopeJson -Envelope $normalized
    $wireValidation=Test-TeamsMessageJson -Json $json
    if(!$wireValidation.Success){$wireException=New-Object Exception(('Final Teams JSON validation failed: '+($wireValidation.Lines -join ' ')));$wireException.Data['CardShape']=[object[]]$wireValidation.CardShape;throw $wireException}
    $shapeResult=Test-StrictAdaptiveCardJsonShape $json
    $finalEnvelope=$shapeResult.parsed;$diagnostics.cardShape=[object[]]$shapeResult.cardShape
    [object[]]$attachments=Get-PropertyNoEnumerate $finalEnvelope 'attachments' @();$attachment=$attachments[0];$content=Get-PropertyNoEnumerate $attachment 'content';[object[]]$body=Get-PropertyNoEnumerate $content 'body' @()
    if((Get-ObjectKeys $attachment) -contains 'contentUrl' -and $null -ne (Get-PropertyNoEnumerate $attachment 'contentUrl')){throw 'attachments[0].contentUrl: non-null; expected null or missing.'}
    if([string](Get-PropertyNoEnumerate $content 'type' '') -ne 'AdaptiveCard'){throw 'attachments[0].content.type: invalid; expected AdaptiveCard.'}
    $versionText=[string](Get-PropertyNoEnumerate $content 'version' '');$parsedVersion=[version]'0.0';if(!$versionText -or ![version]::TryParse($versionText,[ref]$parsedVersion)){throw 'attachments[0].content.version: missing or invalid.'};$hasTable=Test-CardElementType $body 'Table';if($hasTable -and $parsedVersion -lt [version]'1.5'){throw 'The Table layout requires Adaptive Card version 1.5 or later.'};if(Test-InvalidCardText $content){throw 'The Adaptive Card contains invalid control characters.'}
    $bytes=$script:Utf8NoBom.GetByteCount($json);$msteams=Get-PropertyNoEnumerate $content 'msteams';$diagnostics.cardVersion=$versionText;$diagnostics.serializedSizeBytes=$bytes;$diagnostics.cardElementCount=Get-CardElementCount $body;$diagnostics.hasMsteamsWidth=([string](Get-PropertyNoEnumerate $msteams 'width' '') -eq 'Full');$diagnostics.nonAsciiPresent=[bool]$unicodeDiagnostics.present;$diagnostics.nonAsciiCharacterCount=[int]$unicodeDiagnostics.count;$diagnostics.nonAsciiCodePoints=@($unicodeDiagnostics.codePoints|ForEach-Object{[int]$_});$diagnostics.firstNonAsciiByteIndex=[int]$unicodeDiagnostics.firstByteIndex;$script:LastPostingDiagnostics=$diagnostics
    if($bytes -gt 24576){throw 'An Adaptive Card message exceeds the 24 KiB application limit.'};return [pscustomobject]@{payload=$json;diagnostics=$diagnostics;envelope=$finalEnvelope}
  } catch {$caught=$_;$failureShape=$caught.Exception.Data['CardShape'];if($failureShape){$diagnostics.cardShape=[object[]]$failureShape};$diagnostics.failureDetail=Redact-PostingFailureDetail ([string]$caught.Exception.Message) '' $envelope;Set-PostingExceptionContext $diagnostics $caught '' $envelope;$script:LastPostingDiagnostics=$diagnostics;$exception=New-Object Exception($diagnostics.failureDetail);$exception.Data['PostingDiagnostics']=$diagnostics;throw $exception}
}
function New-TestWebhookEnvelope {
  $action=[ordered]@{type='Action.OpenUrl';title='Open test link';url='https://example.invalid/browse/TEST-1'}
  $actionSet=[ordered]@{type='ActionSet';actions=[object[]]@($action)}
  $cell=[ordered]@{type='TableCell';items=[object[]]@($actionSet)}
  $row=[ordered]@{type='TableRow';cells=[object[]]@($cell)}
  $table=[ordered]@{type='Table';columns=[object[]]@([ordered]@{width=1});rows=[object[]]@($row)}
  $column=[ordered]@{type='Column';width='stretch';items=[object[]]@($table)}
  $columnSet=[ordered]@{type='ColumnSet';columns=[object[]]@($column)}
  $container=[ordered]@{type='Container';items=[object[]]@($columnSet)}
  $content=[ordered]@{type='AdaptiveCard';'$schema'='http://adaptivecards.io/schemas/adaptive-card.json';version='1.5';fallbackText='Handover test message';msteams=[ordered]@{width='Full'};body=[object[]]@($container)}
  $attachment=[ordered]@{contentType='application/vnd.microsoft.card.adaptive';contentUrl=$null;content=$content}
  return [ordered]@{type='message';attachments=[object[]]@($attachment)}
}
function New-VerificationHandoverEnvelope([ValidateSet('stacked','table')][string]$layout='stacked',[ValidateRange(1,3)][int]$ticketCount=1) {
  $ticketBlocks=New-Object 'Collections.Generic.List[object]'
  for($ticketIndex=1;$ticketIndex -le $ticketCount;$ticketIndex++){
    $ticketKey='TEST-'+$ticketIndex;$ticketUrl='https://example.invalid/browse/'+$ticketKey
    if($layout -eq 'table'){
      $linkAction=[ordered]@{type='Action.OpenUrl';title=$ticketKey;url=$ticketUrl}
      $keyCell=[ordered]@{type='TableCell';items=[object[]]@([ordered]@{type='ActionSet';actions=[object[]]@($linkAction)})}
      $actionCell=[ordered]@{type='TableCell';items=[object[]]@([ordered]@{type='TextBlock';text='Current action '+$ticketIndex;wrap=$true})}
      $nextCell=[ordered]@{type='TableCell';items=[object[]]@([ordered]@{type='TextBlock';text='Next action '+$ticketIndex;wrap=$true})}
      $ticketBlocks.Add([ordered]@{type='TableRow';cells=[object[]]@($keyCell,$actionCell,$nextCell)})
    } else {
      $linkAction=[ordered]@{type='Action.OpenUrl';title=('Open '+$ticketKey);url=$ticketUrl}
      $ticketBlocks.Add([ordered]@{type='Container';items=[object[]]@([ordered]@{type='TextBlock';text=$ticketKey;weight='Bolder'},[ordered]@{type='TextBlock';text=('Current action '+$ticketIndex);wrap=$true},[ordered]@{type='ActionSet';actions=[object[]]@($linkAction)});separator=$true})
    }
  }
  $greeting=[ordered]@{type='TextBlock';text='Hi Team - verification handover';wrap=$true}
  if($layout -eq 'table'){$table=[ordered]@{type='Table';columns=[object[]]@([ordered]@{width=1},[ordered]@{width=2},[ordered]@{width=2});rows=[object[]]$ticketBlocks.ToArray()};$body=[object[]]@($greeting,$table);$version='1.5'}else{$body=[object[]]@($greeting)+[object[]]$ticketBlocks.ToArray();$version='1.4'}
  $content=[ordered]@{type='AdaptiveCard';'$schema'='http://adaptivecards.io/schemas/adaptive-card.json';version=$version;fallbackText='Handover verification';msteams=[ordered]@{width='Full'};body=[object[]]$body}
  $attachment=[ordered]@{contentType='application/vnd.microsoft.card.adaptive';contentUrl=$null;content=$content}
  return [ordered]@{type='message';attachments=[object[]]@($attachment)}
}
function Invoke-TeamsCardSet($cards,[string]$url,[string]$layout,[string]$retryKind,$urlIntegrity) {
  [object[]]$items=@($cards);while($items.Count -eq 1 -and ($items[0] -is [System.Array] -or $items[0] -is [System.Collections.IList])){$items=[object[]]$items[0]};if(!$items.Count){throw 'No Adaptive Card message was provided.'};if($items.Count -gt 20){throw 'The handover requires too many Teams messages. Shorten the draft and retry.'};$status=0;$posted=0
  for($index=0;$index -lt $items.Count;$index++){try{$validated=Test-AdaptiveCardEnvelope $items[$index] $layout $items.Count ($index+1) $retryKind;$validated.diagnostics.postedMessages=$posted;$status=Invoke-SafePostingRequest $url $validated.payload $validated.diagnostics $validated.envelope $urlIntegrity;$posted++}catch{if($_.Exception.Data['PostingDiagnostics']){$_.Exception.Data['PostingDiagnostics'].postedMessages=$posted};throw}}
  return [pscustomobject]@{statusCode=$status;postedMessages=$posted;postingDiagnostics=$script:LastPostingDiagnostics}
}
function Invoke-PostingSelfCheck {
  $checkedAt=[DateTime]::UtcNow.ToString('o');$previousDiagnostics=$script:LastPostingDiagnostics;$probe=$null
  try {
    $probe=New-Object SmartHandover.LoopbackPostingProbe;$validated=Test-AdaptiveCardEnvelope (New-TestWebhookEnvelope) 'stacked' 1 1 'self-check';$status=Invoke-SafePostingRequest ([string]$probe.Url) $validated.payload $validated.diagnostics $validated.envelope $null
    if(!$probe.Wait(10000)){throw 'Posting self-check loopback listener timed out.'};if([string]$probe.Error){throw ([string]$probe.Error)};if($status -ne 202){throw ('Posting self-check expected HTTP 202 but received '+$status+'.')}
    return [pscustomobject]@{status='ok';message='Posting self-check: OK';checkedAt=$checkedAt;httpStatus=$status;bodyBytes=[int]$probe.BodyBytes;exceptionMessage='';scriptName='';lineNumber=0;scriptLine=''}
  } catch {$caught=$_;$diagnostics=$caught.Exception.Data['PostingDiagnostics'];if($null -eq $diagnostics){$diagnostics=$script:LastPostingDiagnostics};if($null -eq $diagnostics){$diagnostics=New-PostingDiagnostics 'teams-webhook' 'self-check' 'unknown' 0 0 1 1 $false 'self-check' $null;Set-PostingExceptionContext $diagnostics $caught};$message=Redact-PostingFailureDetail ([string]$caught.Exception.Message) '' $null;return [pscustomobject]@{status='error';message=('Posting self-check failed: '+$message);checkedAt=$checkedAt;httpStatus=[int](Get-Property $diagnostics 'httpStatus' 0);bodyBytes=[int](Get-Property $diagnostics 'serializedSizeBytes' 0);exceptionMessage=[string](Get-Property $diagnostics 'exceptionMessage' $message);scriptName=[string](Get-Property $diagnostics 'scriptName' 'SmartHandover.ps1');lineNumber=[int](Get-Property $diagnostics 'lineNumber' 0);scriptLine=[string](Get-Property $diagnostics 'scriptLine' '')}
  } finally {if($probe){$probe.Dispose()};$script:LastPostingDiagnostics=$previousDiagnostics}
}

if($PostingTransportOnly){return}

Ensure-SettingsMigrated
$script:PostingSelfCheck=Invoke-PostingSelfCheck
function Get-TeamsCliPaths {
  foreach ($localName in @('bin\teams.exe', 'bin\teams-cli.exe')) {
    $localExe = Join-Path $script:DataDir $localName
    if (Test-Path -LiteralPath $localExe -PathType Leaf) {
      return [pscustomobject]@{ ExePath = $localExe }
    }
  }
  foreach ($cmdName in @('teams.exe', 'teams-cli.exe', 'teams', 'teams-cli')) {
    $cmd = Get-Command $cmdName -ErrorAction SilentlyContinue
    if ($null -ne $cmd -and $cmd.Source -and ($cmd.Source -match '\.exe$' -or $cmd.CommandType -eq 'Application')) {
      return [pscustomobject]@{ ExePath = $cmd.Source }
    }
  }
  return $null
}

function Invoke-TeamsCliCommand {
  param(
    [Parameter(Mandatory=$true)][string[]]$CliArgs,
    [string]$StdinText = '',
    [int]$TimeoutMs = 30000
  )
  $paths = Get-TeamsCliPaths
  if ($null -eq $paths) {
    throw 'teams.exe (rvben/teams-cli) is not installed in %LOCALAPPDATA%\SmartHandover\bin\teams.exe.'
  }
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $paths.ExePath
  $quoted = New-Object System.Collections.ArrayList
  foreach ($argItem in $CliArgs) {
    $safeArg = [string]$argItem
    if ($safeArg -match '[\s"]') {
      [void]$quoted.Add(('"' + $safeArg.Replace('"', '\"') + '"'))
    } else {
      [void]$quoted.Add($safeArg)
    }
  }
  $psi.Arguments = ($quoted -join ' ')
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.StandardOutputEncoding = $script:Utf8NoBom
  $psi.StandardErrorEncoding = $script:Utf8NoBom
  if ($StdinText) {
    $psi.RedirectStandardInput = $true
  }
  $proc = New-Object System.Diagnostics.Process
  $proc.StartInfo = $psi
  [void]$proc.Start()
  if ($StdinText) {
    $inBytes = $script:Utf8NoBom.GetBytes($StdinText)
    $proc.StandardInput.BaseStream.Write($inBytes, 0, $inBytes.Length)
    $proc.StandardInput.BaseStream.Flush()
    $proc.StandardInput.Close()
  }
  $outTask = $proc.StandardOutput.ReadToEndAsync()
  $errTask = $proc.StandardError.ReadToEndAsync()
  if (-not $proc.WaitForExit($TimeoutMs)) {
    try { $proc.Kill() } catch {}
    throw 'teams.exe command timed out.'
  }
  $proc.WaitForExit()
  return [pscustomobject]@{
    ExitCode = $proc.ExitCode
    StdOut   = $outTask.Result
    StdErr   = $errTask.Result
  }
}

function Convert-TeamsMessageHtmlToText {
  param([AllowNull()][string]$RawContent)
  if ([string]::IsNullOrWhiteSpace($RawContent)) { return '' }
  $text = [string]$RawContent
  $text = [regex]::Replace($text, '<br\s*/?>', "`n", [Text.RegularExpressions.RegexOptions]::IgnoreCase)
  $text = [regex]::Replace($text, '</(?:p|div|li|tr|h[1-6])>', "`n", [Text.RegularExpressions.RegexOptions]::IgnoreCase)
  $text = [regex]::Replace($text, '<td[^>]*>', ' ', [Text.RegularExpressions.RegexOptions]::IgnoreCase)
  $text = [regex]::Replace($text, '<[^>]+>', '')
  $text = [System.Net.WebUtility]::HtmlDecode($text)
  return $text.Trim()
}

function Get-TeamsCliStatus {
  param([string]$SavedChatId = '')
  $paths = Get-TeamsCliPaths
  if ($null -eq $paths) {
    return [pscustomobject]@{
      installed     = $false
      authenticated = $false
      jiraChatFound = $false
      jiraChatId    = $SavedChatId
      detail        = 'teams.exe (rvben/teams-cli) is not installed.'
    }
  }
  $docRes = Invoke-TeamsCliCommand -CliArgs @('doctor', '-o', 'json') -TimeoutMs 20000
  $docObj = $null
  if (-not [string]::IsNullOrWhiteSpace($docRes.StdOut)) {
    try { $docObj = ConvertFrom-LiteralJson -Json $docRes.StdOut } catch {}
  }
  $backendName = if ($null -ne $docObj) { [string](Get-SafeProperty -InputObject $docObj -Name 'backend' -Default '') } else { '' }
  if ($null -ne $docObj -and $backendName -and $backendName -ne 'desktop') {
    return [pscustomobject]@{
      installed     = $true
      authenticated = $false
      jiraChatFound = $false
      jiraChatId    = $SavedChatId
      detail        = 'Teams CLI must use the local desktop backend (no OAuth/Graph). Run Smart-Handover.cmd to configure it.'
    }
  }
  $healthy = ($docRes.ExitCode -eq 0) -and ($null -ne $docObj) -and ($backendName -eq 'desktop') -and ([bool](Get-SafeProperty -InputObject $docObj -Name 'healthy' -Default $false))
  if (-not $healthy) {
    $failedDetails = New-Object System.Collections.ArrayList
    if ($null -ne $docObj) {
      $checksList = Get-SafeProperty -InputObject $docObj -Name 'checks' -Default @()
      foreach ($chk in $checksList) {
        $chkStatus = [string](Get-SafeProperty -InputObject $chk -Name 'status' -Default '')
        if ($chkStatus -eq 'fail') {
          $chkName = [string](Get-SafeProperty -InputObject $chk -Name 'name' -Default '')
          $chkDetail = [string](Get-SafeProperty -InputObject $chk -Name 'detail' -Default '')
          [void]$failedDetails.Add(("$chkName ($chkDetail)").Trim())
        }
      }
    }
    $errText = if ($failedDetails.Count -gt 0) {
      'Teams CLI setup incomplete: ' + ($failedDetails -join '; ')
    } else {
      $combined = ([string]$docRes.StdErr + "`n" + [string]$docRes.StdOut).Trim()
      if ($combined) { $combined } else { 'Run Smart-Handover.cmd to connect Teams Desktop.' }
    }
    return [pscustomobject]@{
      installed     = $true
      authenticated = $false
      jiraChatFound = $false
      jiraChatId    = $SavedChatId
      detail        = Limit-Text $errText 300
    }
  }
  $cfgRes = Invoke-TeamsCliCommand -CliArgs @('config', 'show', '-o', 'json') -TimeoutMs 10000
  if ($cfgRes.ExitCode -eq 0 -and -not [string]::IsNullOrWhiteSpace($cfgRes.StdOut)) {
    try {
      $cfgObj = ConvertFrom-LiteralJson -Json $cfgRes.StdOut
      $isReadOnly = [bool](Get-SafeProperty -InputObject $cfgObj -Name 'read_only' -Default $false)
      $allowSend = Get-SafeProperty -InputObject $cfgObj -Name 'allow_send' -Default $null
      if ($isReadOnly -or ($null -ne $allowSend -and -not [bool]$allowSend)) {
        return [pscustomobject]@{
          installed     = $true
          authenticated = $false
          jiraChatFound = $false
          jiraChatId    = $SavedChatId
          detail        = 'Teams CLI profile is read-only. Re-run setup (teams init) and enable sending (--allow-send).'
        }
      }
    } catch {}
  }
  $resolvedChatId = if ($SavedChatId) { $SavedChatId.Trim() } else { '' }
  $chatFound = [bool]$resolvedChatId
  if (-not $chatFound) {
    try {
      $resolvedChatId = Find-TeamsCliJiraChatId -PreferredChatId ''
      $chatFound = [bool]$resolvedChatId
    } catch {
      $chatFound = $false
    }
  }
  $backendName = if ($null -ne $docObj) { [string](Get-Property $docObj 'backend' 'desktop') } else { 'desktop' }
  $detailText = if ($chatFound) { "Teams CLI ($backendName) connected and Jira chat ready." } else { "Teams CLI ($backendName) connected, but no Jira app 1:1 chat was found yet. Open Jira Cloud in Teams, accept permissions, and send ""hi"" once." }
  return [pscustomobject]@{
    installed     = $true
    authenticated = $true
    jiraChatFound = $chatFound
    jiraChatId    = $resolvedChatId
    detail        = $detailText
  }
}

function Find-TeamsCliJiraChatId {
  param([string]$PreferredChatId = '')
  if (-not [string]::IsNullOrWhiteSpace($PreferredChatId)) { return $PreferredChatId.Trim() }
  $candidates = New-Object System.Collections.ArrayList
  $cursor = ''
  for ($page = 0; $page -lt 5; $page++) {
    $cmdArgs = New-Object System.Collections.ArrayList
    [void]$cmdArgs.Add('chats')
    [void]$cmdArgs.Add('list')
    [void]$cmdArgs.Add('--limit')
    [void]$cmdArgs.Add('50')
    [void]$cmdArgs.Add('-o')
    [void]$cmdArgs.Add('json')
    if ($cursor) {
      [void]$cmdArgs.Add('--cursor')
      [void]$cmdArgs.Add($cursor)
    }
    $listRes = Invoke-TeamsCliCommand -CliArgs ([string[]]$cmdArgs.ToArray([string])) -TimeoutMs 25000
    if ($listRes.ExitCode -ne 0 -or [string]::IsNullOrWhiteSpace($listRes.StdOut)) {
      if ($page -eq 0) {
        $errText = ([string]$listRes.StdErr).Trim()
        if ($errText) { throw ('teams chats list failed: ' + (Limit-Text $errText 300)) }
        throw 'teams chats list returned no output.'
      }
      break
    }
    $parsedList = $null
    try { $parsedList = ConvertFrom-LiteralJson -Json $listRes.StdOut } catch { break }
    $listItems = Get-SafeProperty -InputObject $parsedList -Name 'items' -Default $null
    if ($null -eq $listItems) { $listItems = Get-SafeProperty -InputObject $parsedList -Name 'chats' -Default $null }
    if ($null -eq $listItems -and ($parsedList -is [System.Collections.IEnumerable])) { $listItems = $parsedList }
    if ($null -ne $listItems) {
      foreach ($item in $listItems) { [void]$candidates.Add($item) }
    }
    $nextCursor = [string](Get-SafeProperty -InputObject $parsedList -Name 'next_cursor' -Default '')
    if (-not $nextCursor) { break }
    $cursor = $nextCursor
  }

  $bestOneOnOneId = ''
  $fallbackTopicId = ''
  foreach ($chatItem in $candidates) {
    $cid = [string](Get-SafeProperty -InputObject $chatItem -Name 'id' -Default '')
    if (-not $cid) { continue }
    $chatType = [string](Get-SafeProperty -InputObject $chatItem -Name 'chatType' -Default '')
    $members = Get-SafeProperty -InputObject $chatItem -Name 'members' -Default $null
    if ($null -eq $members) { $members = Get-SafeProperty -InputObject $chatItem -Name 'participants' -Default @() }
    $memberMatched = $false
    foreach ($p in $members) {
      $pName = [string](Get-SafeProperty -InputObject $p -Name 'displayName' -Default '')
      if (-not $pName) { $pName = [string](Get-SafeProperty -InputObject $p -Name 'name' -Default '') }
      if (-not $pName) { $pName = [string](Get-SafeProperty -InputObject $p -Name 'display_name' -Default '') }
      if ($pName -match '(?i)\bjira\b') { $memberMatched = $true; break }
    }
    if ($memberMatched -and $chatType -eq 'oneOnOne') { $bestOneOnOneId = $cid; break }
    if ($memberMatched -and -not $fallbackTopicId) { $fallbackTopicId = $cid }
    $topic = [string](Get-SafeProperty -InputObject $chatItem -Name 'topic' -Default '')
    if (-not $topic) { $topic = [string](Get-SafeProperty -InputObject $chatItem -Name 'title' -Default '') }
    if ($topic -match '(?i)\bjira\b' -and -not $fallbackTopicId) { $fallbackTopicId = $cid }
  }
  $bestId = if ($bestOneOnOneId) { $bestOneOnOneId } else { $fallbackTopicId }
  if (-not $bestId) {
    throw 'Could not find the Jira app 1:1 chat via teams-cli. Open Jira > Chat in Teams once or set the Jira Chat ID in Configure.'
  }
  Save-Setting 'teamsCliJiraChatId' $bestId
  return $bestId
}

function Invoke-TeamsCliGeneration {
  param(
    [Parameter(Mandatory=$true)][string]$RequestId,
    [Parameter(Mandatory=$true)][string]$Prompt,
    [string]$PromptMarker = '',
    [string]$PreferredChatId = '',
    [string]$Mode = 'mine',
    [string[]]$ExpectedCaseIds = @(),
    [int]$TimeoutSeconds = 180
  )
  $script:TeamsCliCancelled.Remove($RequestId)
  $status = Get-TeamsCliStatus -SavedChatId $PreferredChatId
  if (-not $status.installed) { throw $status.detail }
  if (-not $status.authenticated) { throw $status.detail }
  $chatId = Find-TeamsCliJiraChatId -PreferredChatId $PreferredChatId
  $normalizedExpected = New-Object System.Collections.ArrayList
  foreach ($rawCaseId in @($ExpectedCaseIds)) {
    $cleanId = ([string]$rawCaseId).Trim().ToUpperInvariant()
    if ($cleanId) { [void]$normalizedExpected.Add($cleanId) }
  }

  $sendStartedUtc = [DateTimeOffset]::UtcNow
  $latestBaselineUtc = $null
  $beforeRes = Invoke-TeamsCliCommand -CliArgs @('messages', 'list', '--chat', $chatId, '--limit', '20', '-o', 'json') -TimeoutMs 20000
  $baselineIds = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::Ordinal)
  if ($beforeRes.ExitCode -eq 0 -and -not [string]::IsNullOrWhiteSpace($beforeRes.StdOut)) {
    try {
      $beforeParsed = ConvertFrom-LiteralJson -Json $beforeRes.StdOut
      $beforeMsgs = Get-SafeProperty -InputObject $beforeParsed -Name 'items' -Default $null
      if ($null -eq $beforeMsgs) { $beforeMsgs = Get-SafeProperty -InputObject $beforeParsed -Name 'messages' -Default $null }
      if ($null -eq $beforeMsgs -and ($beforeParsed -is [System.Collections.IEnumerable])) { $beforeMsgs = $beforeParsed }
      if ($null -ne $beforeMsgs) {
        foreach ($m in $beforeMsgs) {
          $mid = [string](Get-SafeProperty -InputObject $m -Name 'id' -Default '')
          if ($mid) { [void]$baselineIds.Add($mid) }
          $cmid = [string](Get-SafeProperty -InputObject $m -Name 'clientMessageId' -Default '')
          if ($cmid) { [void]$baselineIds.Add($cmid) }
          $createdText = [string](Get-SafeProperty -InputObject $m -Name 'createdDateTime' -Default '')
          $parsedTs = [DateTimeOffset]::MinValue
          if ($createdText -and [DateTimeOffset]::TryParse($createdText, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::RoundtripKind, [ref]$parsedTs)) {
            if ($null -eq $latestBaselineUtc -or $parsedTs -gt $latestBaselineUtc) {
              $latestBaselineUtc = $parsedTs
            }
          }
        }
      }
    } catch {}
  }
  if ($Prompt.Length -gt 27500) {
    throw ("Prompt length ($($Prompt.Length) characters) exceeds Microsoft Teams 28,000-character message limit.")
  }
  $sendRes = Invoke-TeamsCliCommand -CliArgs @('messages', 'send', '--chat', $chatId, '--body', '-', '--yes', '-o', 'json') -StdinText $Prompt -TimeoutMs 30000
  if ($sendRes.ExitCode -ne 0) {
    $sendErr = ([string]$sendRes.StdErr + "`n" + [string]$sendRes.StdOut).Trim()
    if (-not $sendErr) { $sendErr = 'teams messages send failed.' }
    throw ('teams-cli failed to send prompt: ' + (Limit-Text $sendErr 400))
  }
  $sentId = ''
  $sentClientId = ''
  $sentCreatedUtc = $null
  try {
    $sentParsed = ConvertFrom-LiteralJson -Json $sendRes.StdOut
    $sentId = [string](Get-SafeProperty -InputObject $sentParsed -Name 'id' -Default '')
    $sentClientId = [string](Get-SafeProperty -InputObject $sentParsed -Name 'clientMessageId' -Default '')
    $sentCreatedText = [string](Get-SafeProperty -InputObject $sentParsed -Name 'createdDateTime' -Default '')
    $parsedSentTs = [DateTimeOffset]::MinValue
    if ($sentCreatedText -and [DateTimeOffset]::TryParse($sentCreatedText, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::RoundtripKind, [ref]$parsedSentTs)) {
      $sentCreatedUtc = $parsedSentTs
    }
  } catch {}
  if ($sentId) { [void]$baselineIds.Add($sentId) }
  if ($sentClientId) { [void]$baselineIds.Add($sentClientId) }

  $minReplyUtc = $sendStartedUtc.AddSeconds(-2)
  if ($null -ne $latestBaselineUtc -and $latestBaselineUtc -gt $minReplyUtc) {
    $minReplyUtc = $latestBaselineUtc
  }
  if ($null -ne $sentCreatedUtc -and $sentCreatedUtc -gt $minReplyUtc) {
    $minReplyUtc = $sentCreatedUtc
  }

  $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
  $lastCandidateText = ''
  $stableCount = 0
  while ([DateTime]::UtcNow -lt $deadline) {
    if ($script:TeamsCliCancelled.ContainsKey($RequestId)) {
      $script:TeamsCliCancelled.Remove($RequestId)
      throw 'Generation was cancelled.'
    }
    Start-Sleep -Milliseconds 1500
    $listRes = Invoke-TeamsCliCommand -CliArgs @('messages', 'list', '--chat', $chatId, '--limit', '10', '-o', 'json') -TimeoutMs 20000
    if ($listRes.ExitCode -ne 0 -or [string]::IsNullOrWhiteSpace($listRes.StdOut)) { continue }
    $listParsed = $null
    try { $listParsed = ConvertFrom-LiteralJson -Json $listRes.StdOut } catch { continue }
    $msgs = Get-SafeProperty -InputObject $listParsed -Name 'items' -Default $null
    if ($null -eq $msgs) { $msgs = Get-SafeProperty -InputObject $listParsed -Name 'messages' -Default $null }
    if ($null -eq $msgs -and ($listParsed -is [System.Collections.IEnumerable])) { $msgs = $listParsed }
    if ($null -eq $msgs) { continue }
    $replyText = ''
    foreach ($msg in $msgs) {
      if ([bool](Get-SafeProperty -InputObject $msg -Name 'deleted' -Default $false)) { continue }
      $mid = [string](Get-SafeProperty -InputObject $msg -Name 'id' -Default '')
      if ($mid -and $baselineIds.Contains($mid)) { continue }
      $cmid = [string](Get-SafeProperty -InputObject $msg -Name 'clientMessageId' -Default '')
      if ($cmid -and $baselineIds.Contains($cmid)) { continue }
      $msgCreatedText = [string](Get-SafeProperty -InputObject $msg -Name 'createdDateTime' -Default '')
      $msgUtc = [DateTimeOffset]::MinValue
      if ($msgCreatedText -and [DateTimeOffset]::TryParse($msgCreatedText, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::RoundtripKind, [ref]$msgUtc)) {
        if ($msgUtc -le $minReplyUtc) { continue }
      }
      $fromObj = Get-SafeProperty -InputObject $msg -Name 'from' -Default $null
      $userObj = if ($null -ne $fromObj) { Get-SafeProperty -InputObject $fromObj -Name 'user' -Default $null } else { $null }
      $senderId = if ($null -ne $userObj) { [string](Get-SafeProperty -InputObject $userObj -Name 'id' -Default '') } else { '' }
      $senderName = if ($null -ne $userObj) { [string](Get-SafeProperty -InputObject $userObj -Name 'displayName' -Default '') } else { '' }
      if ($senderId -and -not $senderId.StartsWith('28:') -and $senderName -notmatch '(?i)jira') { continue }
      $bodyObj = Get-SafeProperty -InputObject $msg -Name 'body' -Default $null
      $rawContent = if ($bodyObj -is [string]) {
        [string]$bodyObj
      } elseif ($null -ne $bodyObj) {
        [string](Get-SafeProperty -InputObject $bodyObj -Name 'content' -Default '')
      } else {
        [string](Get-SafeProperty -InputObject $msg -Name 'content' -Default '')
      }
      if (-not $rawContent) { continue }
      if (($rawContent -match '<URIObject\b[^>]*type="SWIFT\.1"') -and ($rawContent -notmatch '\{')) { continue }
      $plain = Convert-TeamsMessageHtmlToText -RawContent $rawContent
      if (-not $plain) { continue }
      if ($PromptMarker -and $plain.Contains($PromptMarker)) { continue }
      $hasHtmlTable = ($rawContent -match '(?i)<table\b') -and ($rawContent -match '(?i)</table>')
      $hasPipeTable = ($plain -match '(?m)^\s*\|.+\|\s*$')
      $hasJson = ($plain -match '[\{\[]')
      if (-not ($hasHtmlTable -or $hasPipeTable -or $hasJson)) { continue }
      if (-not $hasHtmlTable -and -not $hasJson -and (($plain.Length -lt 20) -or ($plain -match '(?i)^(thinking|working|searching|one moment|just a moment|generating)'))) { continue }
      if ($normalizedExpected.Count -gt 0) {
        $allIdsFound = $true
        foreach ($cid in $normalizedExpected) {
          if ($plain.IndexOf($cid, [StringComparison]::OrdinalIgnoreCase) -lt 0) {
            $allIdsFound = $false
            break
          }
        }
        if (-not $allIdsFound) { continue }
      }
      $replyText = if ($hasHtmlTable) { $rawContent.Trim() } else { $plain }
      break
    }
    if ($replyText) {
      if ($replyText -eq $lastCandidateText) {
        $stableCount++
        if ($stableCount -ge 1) {
          return [pscustomobject]@{ ok = $true; chatId = $chatId; response = $replyText }
        }
      } else {
        $lastCandidateText = $replyText
        $stableCount = 0
      }
    }
  }
  if ($lastCandidateText) {
    return [pscustomobject]@{ ok = $true; chatId = $chatId; response = $lastCandidateText }
  }
  throw 'Timed out waiting for the Jira app reply via teams-cli.'
}

$listener=New-Object Net.HttpListener
$listener.Prefixes.Add("http://127.0.0.1:$Port/")
try{$listener.Start()}catch{throw "Could not start Smart Handover on port $Port. $($_.Exception.Message)"}
[IO.File]::WriteAllText($script:PidFile,[string]$PID)
try {
 while($script:Running -and $listener.IsListening){
  try{$ctx=$listener.GetContext()}catch{if(!$script:Running -or !$listener.IsListening){break};Write-Diagnostic 'LISTENER' '/' $_|Out-Null;continue}
  $req=$ctx.Request;$res=$ctx.Response;$origin=[string]$req.Headers['Origin']
  if($origin -match '^https://[a-z0-9-]+\.atlassian\.net$'){$res.Headers['Access-Control-Allow-Origin']=$origin;$res.Headers['Vary']='Origin'}
  $res.Headers['Access-Control-Allow-Headers']='Content-Type';$res.Headers['Access-Control-Allow-Methods']='GET, POST, OPTIONS'
  if($req.HttpMethod -eq 'OPTIONS'){$res.StatusCode=204;$res.Close();continue}
  try {
   $path=$req.Url.AbsolutePath;$clearStage='';$clearClientVersion=0L;$clearServerVersion=0L;$clearReturnedVersion=0L
   if($path -eq '/api/health'){Send-Json $res @{ok=$true;version=$script:Version;author=$script:Author};continue}
    if($path -eq '/api/rovo/result' -and $req.HttpMethod -eq 'POST'){$body=Read-Body $req;$resultSettings=Unprotect-Settings;$resultStoredVersion=Get-CurrentStateVersion $resultSettings;$resultIncomingVersion=[long](Get-Property $body 'stateVersion' 0);if($resultIncomingVersion -lt $resultStoredVersion){throw 'This Rovo result belongs to state that was cleared and cannot be retained.'};$requestId=([string](Get-Property $body 'requestId' '')).Trim();$responseText=[string](Get-Property $body 'response' '');$mode=[string](Get-Property $body 'mode' '');if($requestId -notmatch '^[a-zA-Z0-9-]{8,100}$'){throw 'The Rovo result correlation ID is invalid.'};if(!$responseText -or $responseText.Length -gt 1000000){throw 'The Rovo result body is empty or exceeds the bounded size.'};$hash=Get-TextSha256 $responseText;$decision='new';$duplicate=$false;if($script:RovoResults.ContainsKey($requestId)){$existing=$script:RovoResults[$requestId];if([string]$existing.hash -ne $hash){throw 'A different Rovo result already exists for this correlation ID.'};if([string]$existing.ackStage -eq 'ui-acknowledged'){$decision='duplicate-after-success';$duplicate=$true}else{$decision='reprocessed'}}else{$script:RovoResults[$requestId]=[pscustomobject]@{hash=$hash;mode=$mode;scopeKey=[string](Get-Property $body 'scopeKey' '');stateVersion=[long](Get-Property $body 'stateVersion' 0);receivedAt=[DateTime]::UtcNow.ToString('o');ackStage='received';persistenceDiagnostics=$null}};Limit-RovoResultCache;Send-Json $res @{ok=$true;requestId=$requestId;accepted=$true;duplicate=$duplicate;idempotencyDecision=$decision;acknowledgmentStage=[string]$script:RovoResults[$requestId].ackStage;stateVersion=$resultStoredVersion;schemaVersion=4};continue}
   if($path -eq '/api/state'){$settings=Convert-ToCurrentSettings (Unprotect-Settings);$revision=[string](Get-Property $settings 'ticketRevision' '');$draft=Get-Property $settings 'draft';if($draft -and [string](Get-Property $draft 'ticketRevision' '') -ne $revision){$draft=$null};$ui=Ensure-UiStateShape (Get-Property $settings 'uiState');$stateVersion=[long](Get-Property $ui 'stateVersion' 0);Send-Json $res @{version=$script:Version;extensionPath=$script:ExtensionPath;postingSelfCheck=$script:PostingSelfCheck;stateVersion=$stateVersion;schemaVersion=4;postingMode=(Get-PostingMode $settings);oneDriveFolder=[string](Get-Property $settings 'oneDriveFolder' (Get-DefaultOneDriveHandoverFolder));flowUrlConfigured=([string](Get-Property $settings 'flowUrl' '')).Length -gt 0;urlIntegrity=(Get-PostingUrlIntegrity $settings);jiraSiteUrl=[string](Get-Property $settings 'jiraSiteUrl' '');teamsCliJiraChatId=[string](Get-Property $settings 'teamsCliJiraChatId' '');greetingTemplate=(Convert-PostedGreetingTemplate ([string](Get-Property $settings 'greetingTemplate' $script:DefaultGreeting)));greetingTimeZone=[string](Get-Property $settings 'greetingTimeZone' 'Asia/Singapore');cardLayout=[string](Get-Property $settings 'cardLayout' 'table');cardUseMsteamsWidth=[bool](Get-Property $settings 'cardUseMsteamsWidth' $true);cardUseSelectAction=[bool](Get-Property $settings 'cardUseSelectAction' $true);cardIncludeContentUrlNull=[bool](Get-Property $settings 'cardIncludeContentUrlNull' $true);cardUseSimpleCard=[bool](Get-Property $settings 'cardUseSimpleCard' $false);tickets=@(Get-Property $settings 'tickets' @());ticketRevision=$revision;draft=$draft;uiState=$ui};continue}
   if($path -eq '/api/teams-cli/status'){$settings=Convert-ToCurrentSettings (Unprotect-Settings);$cliStatus=Get-TeamsCliStatus -SavedChatId ([string](Get-Property $settings 'teamsCliJiraChatId' ''));Send-Json $res $cliStatus;continue}
   if($path -eq '/api/teams-cli/generate' -and $req.HttpMethod -eq 'POST'){$body=Read-Body $req;$reqId=([string](Get-Property $body 'requestId' '')).Trim();$promptText=[string](Get-Property $body 'prompt' '');$markerText=[string](Get-Property $body 'promptMarker' '');$prefChat=[string](Get-Property $body 'jiraChatId' '');$modeText=[string](Get-Property $body 'mode' 'mine');$expectedIds=@(Get-Property $body 'expectedCaseIds' @()|ForEach-Object{([string]$_).Trim().ToUpperInvariant()}|Where-Object{$_});if(!$reqId -or !$promptText){throw 'requestId and prompt are required.'};$settings=Convert-ToCurrentSettings (Unprotect-Settings);if(-not $prefChat){$prefChat=[string](Get-Property $settings 'teamsCliJiraChatId' '')};$genResult=Invoke-TeamsCliGeneration -RequestId $reqId -Prompt $promptText -PromptMarker $markerText -PreferredChatId $prefChat -Mode $modeText -ExpectedCaseIds $expectedIds;Send-Json $res $genResult;continue}
   if($path -eq '/api/teams-cli/cancel' -and $req.HttpMethod -eq 'POST'){$body=Read-Body $req;$reqId=([string](Get-Property $body 'requestId' '')).Trim();if($reqId){$script:TeamsCliCancelled[$reqId]=$true};Send-Json $res @{ok=$true};continue}
    if($path -eq '/api/draft/validate' -and $req.HttpMethod -eq 'POST'){$body=Read-Body $req;$clean=@(Normalize-ImportedTickets @($body.tickets));$draft=Convert-ImportedDraft $body ([string]$body.mode) $clean;Send-Json $res $draft;continue}
     if($path -eq '/api/draft/import' -and $req.HttpMethod -eq 'POST'){$script:LastPersistenceDiagnostics=$null;$body=Read-Body $req;$requestId=([string](Get-Property $body 'requestId' '')).Trim();$status=if($requestId -and $script:RovoResults.ContainsKey($requestId)){$script:RovoResults[$requestId]}else{$null};$decision=if($status){if([string]$status.ackStage -eq 'ui-acknowledged'){'duplicate-after-success'}elseif([string]$status.ackStage -eq 'persisted'){'reprocessed'}else{'new'}}else{'new'};$settingsBefore=Unprotect-Settings;$storedStateVersion=[long](Get-Property (Get-Property $settingsBefore 'uiState') 'stateVersion' 0);$incomingStateVersion=[long](Get-Property $body 'stateVersion' 0);if($incomingStateVersion -lt $storedStateVersion){throw 'This Rovo result belongs to state that was cleared and cannot be restored.'};$existingDraft=Get-Property $settingsBefore 'draft';if(($decision -eq 'duplicate-after-success' -or $decision -eq 'reprocessed') -and $existingDraft -and [string](Get-Property $existingDraft 'requestId' '') -eq $requestId){$pd=Get-Property $existingDraft 'persistenceDiagnostics';Send-Json $res @{rows=@(Get-Property $existingDraft 'rows' @());followups=@(Get-Property $existingDraft 'followups' @());reply=[string](Get-Property $existingDraft 'reply' '');requestId=$requestId;duplicate=($decision -eq 'duplicate-after-success');idempotencyDecision=$decision;acknowledgmentStage=if($decision -eq 'duplicate-after-success'){'ui-acknowledged'}else{'persisted'};persistenceDiagnostics=$pd;importedAt=[string](Get-Property $existingDraft 'importedAt' '');stateVersion=$storedStateVersion};continue};$clean=@(Normalize-ImportedTickets @($body.tickets));$rowsReceived=@(Get-Property $body 'rows' @()).Count;$expectedBefore=@($clean|ForEach-Object{([string]$_.id).Trim().ToUpperInvariant()});$preNotFound=@($expectedBefore|ForEach-Object{[pscustomobject]@{caseId=$_;reason='not-yet-normalized'}});$prePd=[pscustomobject]@{rowsReceived=$rowsReceived;rowsNormalized=0;rowsPersisted=0;expectedIdsNotFound=@($preNotFound);idempotencyDecision=$decision;acknowledgmentStage='received'};if($status){$status.persistenceDiagnostics=$prePd;$script:RovoResults[$requestId]=$status};$draft=Convert-ImportedDraft $body ([string]$body.mode) $clean;$rowsReceived=@(Get-Property $body 'rows' @()).Count;$rowsNormalized=@(Get-Property $draft 'rows' @()).Count;$expectedIds=@($clean|ForEach-Object{([string]$_.id).Trim().ToUpperInvariant()});$normalizedIds=@(Get-Property $draft 'rows' @()|ForEach-Object{([string](Get-Property $_ 'caseId' '')).Trim().ToUpperInvariant()});$notFound=@();foreach($id in $expectedIds){if($normalizedIds -notcontains $id){$notFound+=[pscustomobject]@{caseId=$id;reason='not-found-after-normalization'}}};$revision=Save-Tickets $clean $false ([string]$body.mode) ([string](Get-Property $body 'scopeEmail' '')) ([long](Get-Property $body 'stateVersion' 0));$rawDiagnostics=Get-Property $body 'diagnostics';$diagnostics=$null;if($rawDiagnostics){$metadataKeys=@();foreach($key in @(Get-Property $rawDiagnostics 'metadataKeys' @())){$cleanKey=Limit-Text (Convert-ToPlainText $key) 80;if($cleanKey){$metadataKeys+=$cleanKey}};$warnings=@();foreach($warning in @(Get-Property $rawDiagnostics 'warnings' @())){$cleanWarning=Limit-Text (Convert-ToPlainText $warning) 240;if($cleanWarning){$warnings+=$cleanWarning}};$diagnostics=[pscustomobject]@{format=Limit-Text (Convert-ToPlainText (Get-Property $rawDiagnostics 'format' '')) 40;selectedPath=Limit-Text (Convert-ToPlainText (Get-Property $rawDiagnostics 'selectedPath' '')) 240;metadataKeys=@($metadataKeys|Select-Object -First 20);warnings=@($warnings|Select-Object -First 10)}};$rowDiag=Get-Property $draft 'rowDiagnostics';$pd=[pscustomobject]@{rowsReceived=if($rowDiag){[int](Get-Property $rowDiag 'rowsReceived' $rowsReceived)}else{$rowsReceived};rowsNormalized=if($rowDiag){[int](Get-Property $rowDiag 'rowsNormalized' $rowsNormalized)}else{$rowsNormalized};rowsPersisted=$rowsNormalized;expectedIdsNotFound=if($rowDiag){@(Get-Property $rowDiag 'expectedIdsNotFound' @())}else{@($notFound)};firstRejectedRow=if($rowDiag){Get-Property $rowDiag 'firstRejectedRow'}else{$null};normalizationContract=if($rowDiag){[string](Get-Property $rowDiag 'normalizationContract' '')}else{'caseId-currentAction-nextAction-pendingOn-v1'};idempotencyDecision=$decision;acknowledgmentStage='persisted'};$importedAt=[DateTime]::UtcNow.ToString('o');$saved=[pscustomobject]@{requestId=$requestId;mode=[string]$body.mode;scopeEmail=[string](Get-Property $body 'scopeEmail' '');stateVersion=[long](Get-Property $body 'stateVersion' 0);rows=@(Get-Property $draft 'rows' @());followups=@(Get-Property $draft 'followups' @());reply=[string](Get-Property $draft 'reply' '');diagnostics=$diagnostics;persistenceDiagnostics=$pd;source='rovo-browser-import';importedAt=$importedAt;ticketRevision=$revision};Save-Setting 'draft' $saved;if($status){$status.ackStage='persisted';$status.persistenceDiagnostics=$pd;$script:RovoResults[$requestId]=$status};Send-Json $res @{rows=@(Get-Property $draft 'rows' @());followups=@(Get-Property $draft 'followups' @());reply=[string](Get-Property $draft 'reply' '');requestId=$requestId;duplicate=$false;idempotencyDecision=$decision;acknowledgmentStage='persisted';persistenceDiagnostics=$pd;importedAt=$importedAt;stateVersion=[long](Get-CurrentStateVersion (Unprotect-Settings))};continue}
    if($path -eq '/api/rovo/ack' -and $req.HttpMethod -eq 'POST'){$body=Read-Body $req;$requestId=([string](Get-Property $body 'requestId' '')).Trim();if(!$requestId -or !$script:RovoResults.ContainsKey($requestId)){throw 'No received Rovo result matches this acknowledgment.'};$settings=Unprotect-Settings;$draft=Get-Property $settings 'draft';if(!$draft -or [string](Get-Property $draft 'requestId' '') -ne $requestId){throw 'The correlated Rovo result is not persisted yet.'};$status=$script:RovoResults[$requestId];$status.ackStage='ui-acknowledged';$pd=Get-Property $draft 'persistenceDiagnostics';if($pd){$pd.acknowledgmentStage='ui-acknowledged';$draft.persistenceDiagnostics=$pd;Save-Setting 'draft' $draft;$status.persistenceDiagnostics=$pd};$script:RovoResults[$requestId]=$status;Send-Json $res @{ok=$true;requestId=$requestId;acknowledgmentStage='ui-acknowledged';persistenceDiagnostics=$pd;stateVersion=[long](Get-CurrentStateVersion (Unprotect-Settings));schemaVersion=4};continue}
    if($path -eq '/api/clear' -and $req.HttpMethod -eq 'POST'){$clearStage='validate-request';$body=Read-Body $req;$area=[string](Get-Property $body 'area' '');if(@('mine','user','followup','all') -notcontains $area){throw 'Unknown clear area.'};$scopeEmail=([string](Get-Property $body 'scopeEmail' '')).Trim().ToLowerInvariant();if(($area -eq 'user' -or $area -eq 'followup') -and $scopeEmail -notmatch '^[^\s@]+@[^\s@]+\.[^\s@]+$'){throw 'A valid scoped email is required for this clear action.'};$clearClientVersion=[long](Get-Property $body 'stateVersion' 0);$clearStage='load-current-state';$settings=Convert-ToCurrentSettings (Unprotect-Settings);$storedUi=Get-Property $settings 'uiState';$clearServerVersion=[long](Get-Property $storedUi 'stateVersion' 0);$incomingUi=Get-Property $body 'uiState';$baseUi=if($null -ne $incomingUi -and $clearClientVersion -ge $clearServerVersion){Ensure-UiStateShape $incomingUi}elseif($null -ne $storedUi){Ensure-UiStateShape $storedUi}elseif($null -ne $incomingUi){Ensure-UiStateShape $incomingUi}else{Ensure-UiStateShape $null};$nowVersion=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds();$clearReturnedVersion=[Math]::Max($nowVersion,[Math]::Max($clearServerVersion+1,$clearClientVersion+1));$rebased=$clearClientVersion -ne $clearServerVersion;$clearStage='apply-clear';$clearedUi=Clear-PersistedUiArea $baseUi $area $scopeEmail $clearReturnedVersion;$scopeKey=if($area -eq 'mine'){'mine'}elseif($area -eq 'all'){'*'}else{$area+':'+$scopeEmail};$ticketScope=Get-Property $settings 'ticketScope';$ticketMatches=$area -eq 'all' -or ([string](Get-Property $ticketScope 'mode' '') -eq $area -and ($area -eq 'mine' -or ([string](Get-Property $ticketScope 'scopeEmail' '')).ToLowerInvariant() -eq $scopeEmail));if($ticketMatches){$settings['tickets']=@();$settings['ticketScope']=$null;$settings['ticketRevision']=[guid]::NewGuid().ToString('N')};$draft=Get-Property $settings 'draft';$draftMatches=$draft -and ($area -eq 'all' -or ([string](Get-Property $draft 'mode' '') -eq $area -and ($area -eq 'mine' -or ([string](Get-Property $draft 'scopeEmail' '')).ToLowerInvariant() -eq $scopeEmail)));if($draftMatches){$settings['draft']=$null};$settings['uiState']=$clearedUi;$clearStage='persist-atomic';Protect-Settings $settings;$clearStage='invalidate-runtime';$runtimeWarning='';try{foreach($key in @($script:RovoResults.Keys)){if($area -eq 'all' -or [string](Get-Property $script:RovoResults[$key] 'scopeKey' '') -eq $scopeKey){$script:RovoResults.Remove($key)}}}catch{$runtimeWarning='runtime-invalidation: '+[string]$_.Exception.Message};$clearStage='committed';Send-Json $res @{ok=$true;uiState=$clearedUi;revision=[string]$settings['ticketRevision'];schemaVersion=4;stateVersion=$clearReturnedVersion;clientSentVersion=$clearClientVersion;serverCurrentVersion=$clearServerVersion;rebased=$rebased;clearStage=$clearStage;cleanupWarning=$runtimeWarning};continue}
    if($path -eq '/api/ui/state' -and $req.HttpMethod -eq 'POST'){$body=Read-Body $req;$incomingSchema=[int](Get-Property $body 'schemaVersion' 0);if(@(2,3,4) -notcontains $incomingSchema){throw 'Unsupported persisted UI state schema version.'};$settings=Convert-ToCurrentSettings (Unprotect-Settings);$storedVersion=Get-CurrentStateVersion $settings;$incomingVersion=[long](Get-Property $body 'stateVersion' 0);if($incomingVersion -lt $storedVersion){throw 'Stale UI state was ignored because a newer clear version is already persisted.'};$json=$body|ConvertTo-Json -Depth 30 -Compress;if($json.Length -gt 2000000){throw 'Persisted UI state exceeds the bounded size.'};$sanitized=Ensure-UiStateShape $body;$settings['uiState']=$sanitized;Protect-Settings $settings;Send-Json $res @{ok=$true;schemaVersion=4;stateVersion=$incomingVersion};continue}
    if($path -eq '/api/config' -and $req.HttpMethod -eq 'POST'){
     $body=Read-Body $req;$hasFlow=$body.PSObject.Properties.Name -contains 'flowUrl';$hasJira=$body.PSObject.Properties.Name -contains 'jiraSiteUrl';$hasMode=$body.PSObject.Properties.Name -contains 'postingMode';$names=@($body.PSObject.Properties.Name);$settings=Convert-ToCurrentSettings (Unprotect-Settings)
     if($names -contains 'postingMode'){$postingMode=[string]$body.postingMode;if(@('onedrive-html','teams-webhook','http-flow') -notcontains $postingMode){throw 'Choose OneDrive HTML, Teams webhook, or HTTP flow posting mode.'};$settings['postingMode']=$postingMode}
     if($names -contains 'oneDriveFolder'){$odFolder=([string]$body.oneDriveFolder).Trim();if($odFolder -match '[\x00-\x1F\x7F]'){throw 'OneDrive folder contains invalid control characters.'};$settings['oneDriveFolder']=$odFolder}
     if($names -contains 'flowUrl'){$url=[string]$body.flowUrl;if($url -ne $url.Trim() -or $url -match '[\x00-\x20\x7F]'){throw 'The posting URL contains whitespace or hidden control characters. Paste the exact webhook URL again.'};if($url -and $url -notmatch '^https://'){throw 'The posting URL must use HTTPS.'};if($url.Length -gt 8192){throw 'The posting URL is unexpectedly long and was not saved.'};$settings['flowUrl']=$url;$settings['flowUrlLength']=$url.Length;$settings['flowUrlSha256']=if($url){Get-TextSha256 $url}else{''}}
     if($names -contains 'jiraSiteUrl'){$jira=[string]$body.jiraSiteUrl;if($jira){try{$jiraUri=New-Object Uri $jira;if($jiraUri.Scheme -ne 'https' -or $jiraUri.Host -notmatch '^[a-z0-9-]+\.atlassian\.net$'){throw 'invalid'}}catch{throw 'Jira Cloud site must be an HTTPS *.atlassian.net URL.'};$jira=$jiraUri.GetLeftPart([UriPartial]::Authority)};$settings['jiraSiteUrl']=$jira}
     if($names -contains 'teamsCliJiraChatId'){$settings['teamsCliJiraChatId']=([string]$body.teamsCliJiraChatId).Trim()}
     if($names -contains 'greetingTemplate'){$template=Convert-PostedGreetingTemplate ((Normalize-PostingString ([string]$body.greetingTemplate)).Replace([string][char]0,''));if($template.Length -gt 1000){throw 'Greeting template is too long. Keep it within 1000 characters.'};$settings['greetingTemplate']=$template}
     if($names -contains 'greetingTimeZone'){$zone=[string]$body.greetingTimeZone;if(@('Asia/Singapore','Asia/Ho_Chi_Minh','UTC','Europe/London','America/New_York','Australia/Sydney') -notcontains $zone){throw 'Choose a supported greeting time zone.'};$settings['greetingTimeZone']=$zone}
     if($names -contains 'cardLayout'){$layout=[string]$body.cardLayout;if(@('stacked','table') -notcontains $layout){throw 'Choose Stacked or Table card layout.'};$settings['cardLayout']=$layout}
     foreach($flag in @('cardUseMsteamsWidth','cardUseSelectAction','cardIncludeContentUrlNull','cardUseSimpleCard')){if($names -contains $flag){$settings[$flag]=[bool](Get-Property $body $flag $false)}}
     Protect-Settings $settings;$verified=Convert-ToCurrentSettings (Unprotect-Settings);$urlIntegrity=Get-PostingUrlIntegrity $verified;$script:PostingSelfCheck=Invoke-PostingSelfCheck;Send-Json $res @{ok=$true;postingSelfCheck=$script:PostingSelfCheck;postingMode=(Get-PostingMode $verified);oneDriveFolder=[string]$verified['oneDriveFolder'];flowUrlConfigured=([string](Get-Property $verified 'flowUrl' '')).Length -gt 0;urlIntegrity=$urlIntegrity;greetingTemplate=[string]$verified['greetingTemplate'];greetingTimeZone=[string]$verified['greetingTimeZone'];cardLayout=[string]$verified['cardLayout'];cardUseMsteamsWidth=[bool]$verified['cardUseMsteamsWidth'];cardUseSelectAction=[bool]$verified['cardUseSelectAction'];cardIncludeContentUrlNull=[bool]$verified['cardIncludeContentUrlNull'];cardUseSimpleCard=[bool]$verified['cardUseSimpleCard']};continue
    }
    if($path -eq '/api/onedrive/publish' -and $req.HttpMethod -eq 'POST'){
      $body=Read-Body $req;$html=[string](Get-Property $body 'html' '');if([string]::IsNullOrWhiteSpace($html)){throw 'Handover HTML content is empty.'}
      $settings=Convert-ToCurrentSettings (Unprotect-Settings);$reqFolder=([string](Get-Property $body 'oneDriveFolder' '')).Trim()
      $targetFolder=if($reqFolder){$reqFolder}else{[string](Get-Property $settings 'oneDriveFolder' (Get-DefaultOneDriveHandoverFolder))}
      if([string]::IsNullOrWhiteSpace($targetFolder)){throw 'OneDrive handover folder is not configured.'}
      if(-not (Test-Path -LiteralPath $targetFolder -PathType Container)){New-Item -ItemType Directory -Force -Path $targetFolder|Out-Null}
      $sgtNow=[DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(8));$isTest=[bool](Get-Property $body 'isTest' $false)
      $prefix=if($isTest){'handover-test-'}else{'handover-'};$fileName=$prefix+$sgtNow.ToString('yyyyMMdd-HHmmss')+'.html';$fullPath=Join-Path $targetFolder $fileName
      [IO.File]::WriteAllText($fullPath,$html,$script:Utf8NoBom)
      Send-Json $res @{ok=$true;fileName=$fileName;filePath=$fullPath;bytes=$script:Utf8NoBom.GetByteCount($html)};continue
    }
     if($path -eq '/api/teams/probe' -and $req.HttpMethod -eq 'POST'){$script:LastPostingDiagnostics=$null;$body=Read-Body $req;$settings=Convert-ToCurrentSettings (Unprotect-Settings);$url=[string](Get-Property $settings 'flowUrl' '');if(!$url){throw 'Configure and save a posting URL first.'};if((Get-PostingMode $settings) -ne 'teams-webhook'){throw 'Rejection isolation requires Teams webhook posting mode.'};$urlIntegrity=Get-PostingUrlIntegrity $settings;$card=Get-Property $body 'card';if($null -eq $card){throw 'No marked compatibility test card was provided.'};$validated=Test-AdaptiveCardEnvelope $card 'stacked' 1 1 'isolation';$validated.diagnostics.postedMessages=0;$status=Invoke-SafePostingRequest $url $validated.payload $validated.diagnostics $validated.envelope $urlIntegrity;Send-Json $res @{ok=$true;statusCode=$status;postingDiagnostics=$script:LastPostingDiagnostics};continue}
     if($path -eq '/api/teams/test' -and $req.HttpMethod -eq 'POST'){$script:LastPostingDiagnostics=$null;$body=Read-Body $req;$settings=Convert-ToCurrentSettings (Unprotect-Settings);$url=[string](Get-Property $settings 'flowUrl' '');if(!$url){throw 'Configure and save a posting URL first.'};$urlIntegrity=Get-PostingUrlIntegrity $settings;$postingMode=Get-PostingMode $settings;$status=0;$posted=0;$layout=[string](Get-Property $body 'cardLayout' (Get-Property $settings 'cardLayout' 'table'));if($postingMode -eq 'teams-webhook'){$sendResult=Invoke-TeamsCardSet @(Get-Property $body 'cards' @()) $url $layout 'none' $urlIntegrity;$status=[int]$sendResult.statusCode;$posted=[int]$sendResult.postedMessages}else{$legacy=@{mode='test';html=[string](Get-Property $body 'html' '<p>Handover test message</p>');source='Handover';version=$script:Version;test=$true};$rawLegacy=$legacy|ConvertTo-Json -Depth 30 -Compress;$unicodeDiagnostics=Get-NonAsciiJsonDiagnostics $rawLegacy;$normalizedLegacy=Normalize-PostingValue $legacy;$payload=ConvertTo-AsciiJson $normalizedLegacy;$diagnostics=New-PostingDiagnostics 'http-flow' 'legacy-html' 'none' ($script:Utf8NoBom.GetByteCount($payload)) 0 1 1 $false 'none' $unicodeDiagnostics;$status=Invoke-SafePostingRequest $url $payload $diagnostics $normalizedLegacy $urlIntegrity;$posted=1};Send-Json $res @{ok=$true;postingMode=$postingMode;statusCode=$status;postedMessages=$posted;cardLayout=$layout;postingDiagnostics=$script:LastPostingDiagnostics};continue}
    if($path -eq '/api/teams/post' -and $req.HttpMethod -eq 'POST'){$script:LastPostingDiagnostics=$null;$body=Read-Body $req;$settings=Convert-ToCurrentSettings (Unprotect-Settings);$url=[string](Get-Property $settings 'flowUrl' '');if(!$url){throw 'Configure and save a posting URL first.'};$urlIntegrity=Get-PostingUrlIntegrity $settings;$postingMode=Get-PostingMode $settings;$status=0;$posted=0;$layout=[string](Get-Property $body 'cardLayout' (Get-Property $settings 'cardLayout' 'table'));$retryKind=if([string](Get-Property $body 'retryKind' '') -eq 'simple'){'simple'}else{'none'};if($postingMode -eq 'teams-webhook'){$sendResult=Invoke-TeamsCardSet @(Get-Property $body 'cards' @()) $url $layout $retryKind $urlIntegrity;$status=[int]$sendResult.statusCode;$posted=[int]$sendResult.postedMessages}else{$legacy=@{mode=$body.mode;html=$body.html;source='Handover';version=$script:Version};$rawLegacy=$legacy|ConvertTo-Json -Depth 30 -Compress;$unicodeDiagnostics=Get-NonAsciiJsonDiagnostics $rawLegacy;$normalizedLegacy=Normalize-PostingValue $legacy;$payload=ConvertTo-AsciiJson $normalizedLegacy;$diagnostics=New-PostingDiagnostics 'http-flow' 'legacy-html' 'none' ($script:Utf8NoBom.GetByteCount($payload)) 0 1 1 $false 'none' $unicodeDiagnostics;$status=Invoke-SafePostingRequest $url $payload $diagnostics $normalizedLegacy $urlIntegrity;$posted=1};Send-Json $res @{ok=$true;postingMode=$postingMode;statusCode=$status;postedMessages=$posted;postingDiagnostics=$script:LastPostingDiagnostics};continue}
   if($path -eq '/api/tickets' -and $req.HttpMethod -eq 'POST'){$body=Read-Body $req;$revision=Save-Tickets @($body.tickets) ([bool](Get-Property $body 'preserveFollowupDraft' $false)) ([string](Get-Property $body 'mode' '')) ([string](Get-Property $body 'scopeEmail' '')) ([long](Get-Property $body 'stateVersion' 0));Send-Json $res @{ok=$true;revision=$revision;stateVersion=[long](Get-CurrentStateVersion (Unprotect-Settings));schemaVersion=4};continue}
   if($path -eq '/api/stop' -and $req.HttpMethod -eq 'POST'){Send-Json $res @{ok=$true};$script:Running=$false;continue}
   $relative=$path.TrimStart('/');if(!$relative){$relative='index.html'};$file=Join-Path $script:Dist ($relative -replace '/','\');if(!(Test-Path $file)){$file=Join-Path $script:Dist 'index.html'};Send-File $res $file
  } catch {
    $message=Redact-DiagnosticText $_.Exception.Message;$diagnosticId=Write-Diagnostic $req.HttpMethod $req.Url.AbsolutePath $_;$stderrLine='['+[DateTime]::UtcNow.ToString('o')+'] diagnostic='+$diagnosticId+' '+[string]$req.HttpMethod+' '+[string]$req.Url.AbsolutePath+': '+[string]$message;Write-StderrSafe $stderrLine;$failurePd=$null;if($req.Url.AbsolutePath -eq '/api/draft/import' -and $requestId -and $script:RovoResults.ContainsKey($requestId)){$failurePd=if($script:LastPersistenceDiagnostics){$script:LastPersistenceDiagnostics}else{$script:RovoResults[$requestId].persistenceDiagnostics};if($failurePd){if(!($failurePd.PSObject.Properties.Name -contains 'idempotencyDecision')){$failurePd|Add-Member -NotePropertyName idempotencyDecision -NotePropertyValue $decision};if(!($failurePd.PSObject.Properties.Name -contains 'acknowledgmentStage')){$failurePd|Add-Member -NotePropertyName acknowledgmentStage -NotePropertyValue 'received'};$script:RovoResults[$requestId].persistenceDiagnostics=$failurePd}};$failure=[ordered]@{error=$message;diagnosticId=$diagnosticId;persistenceDiagnostics=$failurePd};if($req.Url.AbsolutePath -match '^/api/teams/(?:post|test|probe)$'){$postingDiagnostics=$_.Exception.Data['PostingDiagnostics'];if($null -eq $postingDiagnostics){$postingDiagnostics=$script:LastPostingDiagnostics};if($null -eq $postingDiagnostics){$postingDiagnostics=New-PostingDiagnostics 'unknown' 'unknown' 'unknown' 0 0 1 1 $false 'none' $null;$postingDiagnostics.failureDetail=Redact-PostingFailureDetail ([string]$_.Exception.Message) '' $null;Set-PostingExceptionContext $postingDiagnostics $_};$failure['postingDiagnostics']=$postingDiagnostics};if($req.Url.AbsolutePath -eq '/api/clear'){$failure['clearStage']=if($clearStage){$clearStage}else{'server-clear'};$failure['clientSentVersion']=$clearClientVersion;$failure['serverCurrentVersion']=$clearServerVersion;$failure['stateVersion']=$clearReturnedVersion};Send-Json $res $failure 500
  }
 }
} finally {
 if($listener.IsListening){$listener.Stop()};$listener.Close();try{if((Test-Path $script:PidFile) -and [IO.File]::ReadAllText($script:PidFile).Trim() -eq [string]$PID){Remove-Item $script:PidFile -Force}}catch{}
}
