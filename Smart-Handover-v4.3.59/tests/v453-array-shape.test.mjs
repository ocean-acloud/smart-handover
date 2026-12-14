import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const root=new URL('../',import.meta.url),read=p=>readFileSync(new URL(p,root),'utf8');
const serverSource=read('server/SmartHandover.ps1'),pipelineSource=read('server/TeamsCardPipeline.ps1'),runtimeScript=read('scripts/test_powershell_runtime.py');
const temp=mkdtempSync(join(tmpdir(),'v453-')),entry=join(temp,'entry.ts'),bundle=join(temp,'bundle.mjs'),appPath=new URL('src/App.tsx',root).pathname,isolationPath=new URL('src/teams-isolation.ts',root).pathname;
writeFileSync(entry,`export {buildTeamsWebhookEnvelopes,buildSimpleTeamsWebhookEnvelopes,buildTeamsWebhookTestEnvelope,asciiSafeJsonStringify,validateAdaptiveEnvelopeForPosting,validateAdaptiveListShape} from ${JSON.stringify(appPath)}; export {buildTeamsRejectionIsolationLevels,buildTeamsEnvelopeShapeProbes} from ${JSON.stringify(isolationPath)};`);
const esbuild='node_modules/@esbuild/win32-x64/esbuild.exe';
execFileSync(esbuild,[entry,'--bundle','--platform=node','--format=esm','--target=node20',`--outfile=${bundle}`],{stdio:'ignore'});
const app=await import(pathToFileURL(bundle).href+'?v='+Date.now());
const listProperties=new Set(['attachments','body','items','columns','rows','cells','actions']);
const mismatch={error:{code:'TriggerInputSchemaMismatch',message:"The input body for trigger 'manual' of type 'Request' did not match its schema definition. Error details: 'Invalid type. Expected Array but got Object.'"}};

function firstShapeMismatch(value,path=''){
 if(value===null||typeof value!=='object')return'';
 if(Array.isArray(value)){for(let index=0;index<value.length;index++){const found=firstShapeMismatch(value[index],`${path}[${index}]`);if(found)return found}return''}
 for(const [key,item] of Object.entries(value)){const itemPath=path?`${path}.${key}`:key;if(listProperties.has(key)&&!Array.isArray(item))return itemPath;const found=firstShapeMismatch(item,itemPath);if(found)return found}
 const required=value.type==='Container'||value.type==='Column'||value.type==='TableCell'?['items']:value.type==='ColumnSet'?['columns']:value.type==='Table'?['columns','rows']:value.type==='TableRow'?['cells']:value.type==='ActionSet'?['actions']:[];
 for(const key of required)if(!Array.isArray(value[key]))return path?`${path}.${key}`:key;
 return'';
}
function collapseSingletonArraysLikeV452(value){if(Array.isArray(value)){const mapped=value.map(collapseSingletonArraysLikeV452);return mapped.length===1?mapped[0]:mapped}if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,collapseSingletonArraysLikeV452(item)]));return value}
async function strictMock(){const received=[];const server=http.createServer((request,response)=>{const chunks=[];request.on('data',chunk=>chunks.push(chunk));request.on('end',()=>{const wire=Buffer.concat(chunks).toString('utf8');let parsed,path='',status=202,body={accepted:true};try{parsed=JSON.parse(wire);path=firstShapeMismatch(parsed);if(parsed?.type!=='message'||!Array.isArray(parsed.attachments)||parsed.attachments.length!==1||path){status=400;body=mismatch}}catch{status=400;body=mismatch}received.push({wire,parsed,path,status});response.writeHead(status,{'Content-Type':'application/json'});response.end(JSON.stringify(body))})});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));return{server,port:server.address().port,received,close:()=>new Promise(resolve=>server.close(resolve))}}
function post(port,payload){return new Promise((resolve,reject)=>{const bytes=Buffer.from(payload,'utf8'),request=http.request({host:'127.0.0.1',port,path:'/trigger',method:'POST',headers:{'Content-Type':'application/json; charset=utf-8','Content-Length':bytes.length}},response=>{const chunks=[];response.on('data',chunk=>chunks.push(chunk));response.on('end',()=>resolve({status:response.statusCode,body:Buffer.concat(chunks).toString('utf8')}))});request.on('error',reject);request.end(bytes)})}
function assertEveryListIsArray(value,path=''){if(value===null||typeof value!=='object')return;if(Array.isArray(value)){value.forEach((item,index)=>assertEveryListIsArray(item,`${path}[${index}]`));return}for(const [key,item] of Object.entries(value)){const itemPath=path?`${path}.${key}`:key;if(listProperties.has(key))assert.ok(Array.isArray(item),`${itemPath} must be an array`);assertEveryListIsArray(item,itemPath)}}

const ticket={id:'MSS-1',url:'https://trusted.atlassian.net/browse/MSS-1'},row={caseId:'MSS-1',ticketUrl:ticket.url,currentAction:'Current',nextAction:'Next',pendingOn:'Support'};
const singletonTableEnvelope={type:'message',attachments:[{contentType:'application/vnd.microsoft.card.adaptive',content:{type:'AdaptiveCard',version:'1.5',body:[{type:'Container',items:[{type:'ColumnSet',columns:[{type:'Column',items:[{type:'Table',columns:[{width:1}],rows:[{type:'TableRow',cells:[{type:'TableCell',items:[{type:'ActionSet',actions:[{type:'Action.OpenUrl',title:'Open',url:ticket.url}]}]}]}]}]}]}]}]}}]};

test('v4.3.52 singleton pipeline collapse is reproduced and the strict trigger returns the observed schema error',async()=>{const old=collapseSingletonArraysLikeV452(singletonTableEnvelope);assert.equal(Array.isArray(old.attachments),false);assert.equal(typeof old.attachments,'object');const mock=await strictMock();try{const result=await post(mock.port,JSON.stringify(old));assert.equal(result.status,400);assert.deepEqual(JSON.parse(result.body),mismatch);assert.equal(mock.received[0].path,'attachments')}finally{await mock.close()}});

test('new wire serialization keeps every list property bracketed for singleton nested lists',async()=>{app.validateAdaptiveEnvelopeForPosting(singletonTableEnvelope);const payload=app.asciiSafeJsonStringify(singletonTableEnvelope),parsed=JSON.parse(payload);assertEveryListIsArray(parsed);for(const name of listProperties)assert.match(payload,new RegExp(`"${name}":\\[`),`${name} was not emitted with [`);const mock=await strictMock();try{const result=await post(mock.port,payload);assert.equal(result.status,202,result.body);assert.equal(mock.received[0].path,'')}finally{await mock.close()}});

test('all production builders and isolation builders retain arrays with exactly one ticket',()=>{const envelopes=[...app.buildTeamsWebhookEnvelopes([row],[ticket],'Hi','stacked'),...app.buildTeamsWebhookEnvelopes([row],[ticket],'Hi','table'),...app.buildSimpleTeamsWebhookEnvelopes([row],[ticket],'Hi'),app.buildTeamsWebhookTestEnvelope('stacked',row,[ticket]),...app.buildTeamsRejectionIsolationLevels(true).map(level=>level.envelope),...app.buildTeamsEnvelopeShapeProbes().map(level=>level.envelope)];for(const envelope of envelopes){app.validateAdaptiveEnvelopeForPosting(envelope);assertEveryListIsArray(JSON.parse(app.asciiSafeJsonStringify(envelope)))}});

test('strict client check reports the precise collapsed list path before posting',()=>{const broken=structuredClone(singletonTableEnvelope);broken.attachments[0].content.body[0].items=broken.attachments[0].content.body[0].items[0];assert.throws(()=>app.validateAdaptiveEnvelopeForPosting(broken),/attachments\[0\]\.content\.body\[0\]\.items must be an array but was object/)});

test('PowerShell card path uses the shared literal writer, final strict validation, safe shape diagnostics, and 600-character marked detail cap',()=>{const cardRoute=serverSource.slice(serverSource.indexOf('function Test-AdaptiveCardEnvelope'),serverSource.indexOf('function New-TestWebhookEnvelope'));assert.match(cardRoute,/ConvertTo-TeamsEnvelopeJson -Envelope \$normalized/);assert.match(cardRoute,/Test-TeamsMessageJson -Json \$json/);assert.match(cardRoute,/Test-StrictAdaptiveCardJsonShape \$json/);assert.doesNotMatch(cardRoute,/\$normalized\s*\|\s*ConvertTo-Json/);for(const token of ['System.Text.StringBuilder','Add-JsonMappingLiteral','Add-JsonArrayLiteral','New-TeamsMessageJson','"attachments":[{','AllowEmptyCollection','leaked collection implementation properties'])assert.ok(pipelineSource.includes(token),token);for(const token of ["$script:CardListProperties = @('attachments','body','items','columns','rows','cells','actions')",'Assert-CardArrayProperty','Get-CardShapeOutline','cardShape=@()','[truncated from ','600-$marker.Length'])assert.ok(serverSource.includes(token),token);for(const token of ["attachments=[object[]]@($attachment)","body=[object[]]@($container)","items=[object[]]@($columnSet)","columns=[object[]]@($column)","rows=[object[]]@($row)","cells=[object[]]@($cell)","actions=[object[]]@($action)"])assert.ok(serverSource.includes(token),token)});

test('optional PowerShell runtime harness reproduces pipeline collapse and proves the serializer emits every singleton array',()=>{for(const token of ["@(@{a=1}) | ConvertTo-Json -Compress",'legacySingletonPipelineCollapsed','"attachments":[{','"actions":[{'])assert.ok(runtimeScript.includes(token),token)});

test.after(()=>rmSync(temp,{recursive:true,force:true}));
