import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const root=new URL('../',import.meta.url);
const read=path=>readFileSync(new URL(path,root),'utf8');
const server=read('server/SmartHandover.ps1');
const pipeline=read('server/TeamsCardPipeline.ps1');
const verify=read('verify-teams-card.ps1');
const packager=read('scripts/package.py');

function functionSlice(name,nextName){const start=server.indexOf(`function ${name}`);assert.notEqual(start,-1,`${name} missing`);const end=nextName?server.indexOf(`function ${nextName}`,start+1):server.length;assert.notEqual(end,-1,`${nextName} missing`);return server.slice(start,end)}

test('Get-Property supports Hashtable, OrderedDictionary, and PSCustomObject without enumerating one-item arrays',()=>{
 const source=functionSlice('Get-Property','Get-PropertyNoEnumerate');
 assert.match(source,/System\.Collections\.IDictionary/);
 assert.match(source,/\.PSObject\.Properties/);
 assert.match(source,/StringComparison\]::OrdinalIgnoreCase/);
 assert.match(source,/return ,\$obj\[\$key\]/);
 assert.match(source,/return ,\$property\.Value/);
 for(const label of ['Hashtable','ordered dictionary','PSCustomObject'])assert.match(verify,new RegExp(`Get-Property / ${label}`));
});

test('validator serializes first and validates the parsed final wire object instead of the normalized builder object',()=>{
 const route=functionSlice('Test-AdaptiveCardEnvelope','New-TestWebhookEnvelope');
 const serializeAt=route.indexOf('$json=ConvertTo-TeamsEnvelopeJson -Envelope $normalized');
 const validateAt=route.indexOf('$wireValidation=Test-TeamsMessageJson -Json $json');
 assert.ok(serializeAt>=0&&validateAt>serializeAt);
 assert.doesNotMatch(route,/Get-Property(?:NoEnumerate)? \$normalized ['"]attachments/);
 assert.match(route,/\$finalEnvelope=\$shapeResult\.parsed/);
});

test('array-preserving parser and final shape validator report actual attachment type/count plus content-free cardShape',()=>{
 const parser=functionSlice('ConvertFrom-ArrayPreservingJson','Get-NormalizedRowValue');
 assert.match(parser,/System\.Web\.Script\.Serialization\.JavaScriptSerializer/);
 assert.match(parser,/DeserializeObject\(\$json\)/);
 const validator=functionSlice('Test-StrictAdaptiveCardJsonShape','Get-SafePostingUrlDiagnostics');
 for(const token of ["Get-JsonPropertyShape $parsed 'attachments'",'attachments[0].contentType','attachments[0].content:','attachments[0].content.','$bodyShape','Throw-CardShapeValidationFailure'])assert.ok(validator.includes(token),token);
 for(const expected of ['attachments: object','attachments: missing','attachments: array(0)'])assert.ok(verify.includes(expected),expected);
 for(const expected of ['ConvertFrom-LiteralJson','JavaScriptSerializer','CardShape','attachments: object; expected array(1).'])assert.ok(pipeline.includes(expected),expected);
 assert.doesNotMatch(functionSlice('Get-CardShapeOutline','Throw-CardShapeValidationFailure'),/\.Value|text=|url=/i);
});

test('offline verification covers self-check plus one-ticket and three-ticket Stacked and Table cards and every app list property',()=>{
 for(const token of ['Self-check card','Stacked / one ticket','Stacked / three tickets','Table / one ticket','Table / three tickets','Exact v4.3.53 pre-send regression / PSCustomObject input','Get-Property / Hashtable','Get-Property / ordered dictionary','Get-Property / PSCustomObject','no network and no webhook URL'])assert.ok(verify.includes(token),token);
 for(const token of ['Test-TeamsMessageJson -Json $json','Test-ActualJsonArray $parsedAttachments','attachments":[{"contentType"'])assert.ok(verify.includes(token),token);
 for(const listName of ['attachments','body','items','columns','rows','cells','actions'])assert.ok(server.includes(`'${listName}'`),listName);
});

test('release package includes the offline verifier and this regression suite',()=>{
 assert.match(packager,/verify-teams-card\.ps1/);
 assert.match(packager,/v454-final-wire-validator\.test\.mjs/);
});
