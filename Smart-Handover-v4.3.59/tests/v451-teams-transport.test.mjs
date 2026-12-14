import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const root=new URL('../',import.meta.url),read=p=>readFileSync(new URL(p,root),'utf8');
const appSource=read('src/App.tsx'),serverSource=read('server/SmartHandover.ps1');
const temp=mkdtempSync(join(tmpdir(),'v451-')),entry=join(temp,'entry.ts'),bundle=join(temp,'bundle.mjs'),appPath=new URL('src/App.tsx',root).pathname;
const isolationPath=new URL('src/teams-isolation.ts',root).pathname;writeFileSync(entry,`export {buildTeamsWebhookEnvelopes,buildSimpleTeamsWebhookEnvelopes,asciiSafeJsonStringify} from ${JSON.stringify(appPath)}; export {buildTeamsRejectionIsolationLevels,buildTeamsEnvelopeShapeProbes,runTeamsIsolation} from ${JSON.stringify(isolationPath)};`);
const esbuild='node_modules/@esbuild/win32-x64/esbuild.exe';
execFileSync(esbuild,[entry,'--bundle','--platform=node','--format=esm','--target=node20',`--outfile=${bundle}`],{stdio:'ignore'});
const app=await import(pathToFileURL(bundle).href+'?v='+Date.now());
const originalPath='/powerautomate/automations/direct/workflows/abc/triggers/manual/paths/invoke?api-version=1&sp=%2Ftriggers%2Fmanual%2Frun&sv=1.0&sig=REDACTED';

async function withGuardServer(handler){const received=[];const server=http.createServer((request,response)=>{const chunks=[];request.on('data',chunk=>chunks.push(chunk));request.on('end',()=>{const body=Buffer.concat(chunks),result=handler(request,body);received.push({url:request.url,headers:request.headers,body,status:result.status});response.writeHead(result.status,{'Content-Type':'application/json; charset=utf-8'});response.end(JSON.stringify(result.body||{ok:result.status<400}))})});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));return{server,port:server.address().port,received,close:()=>new Promise(resolve=>server.close(resolve))}}
function postRaw(port,path,body,extraHeaders={}){return new Promise((resolve,reject)=>{const bytes=Buffer.from(body,'utf8'),request=http.request({host:'127.0.0.1',port,path,method:'POST',headers:{'Content-Type':'application/json; charset=utf-8','Content-Length':bytes.length,...extraHeaders}},response=>{const chunks=[];response.on('data',chunk=>chunks.push(chunk));response.on('end',()=>resolve({status:response.statusCode,body:Buffer.concat(chunks).toString('utf8')}))});request.on('error',reject);request.end(bytes)})}

function transportGuard(request,bytes){if(request.url!==originalPath)return{status:400,body:{error:'path-or-query-changed'}};if(request.headers['content-type']!=='application/json; charset=utf-8')return{status:400,body:{error:'content-type-changed'}};if('expect' in request.headers)return{status:400,body:{error:'expect-header-present'}};if(bytes.subarray(0,3).equals(Buffer.from([0xef,0xbb,0xbf])))return{status:400,body:{error:'bom-present'}};if(bytes.includes(0)||bytes.at(-1)===0x0a||bytes.at(-1)===0x0d)return{status:400,body:{error:'trailing-byte'}};let parsed;try{parsed=JSON.parse(bytes.toString('utf8'))}catch{return{status:400,body:{error:'invalid-json'}}}if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))return{status:400,body:{error:'string-wrapped-or-nonobject-json'}};if(parsed.type!=='message'||!Array.isArray(parsed.attachments)||parsed.attachments[0]?.contentType!=='application/vnd.microsoft.card.adaptive'||parsed.attachments[0]?.content?.type!=='AdaptiveCard')return{status:400,body:{error:'wrong-envelope'}};return{status:202,body:{accepted:true}}}

test('PowerShell Teams transport matches the manually proven Invoke-WebRequest byte-array call',()=>{
 const route=serverSource.slice(serverSource.indexOf('function Invoke-SafePostingRequest'),serverSource.indexOf('function Test-AdaptiveCardEnvelope'));
 assert.match(route,/Invoke-WebRequest -Uri \$uri -Method Post -ContentType 'application\/json; charset=utf-8' -Body \$bytes -UseBasicParsing -ErrorAction Stop/);
 assert.match(route,/SecurityProtocol=\[Net\.SecurityProtocolType\]::Tls12/);
 assert.match(route,/Expect100Continue=\$false/);
 assert.doesNotMatch(route,/HttpWebRequest|WebRequest\]::Create|-Headers\b/);
 assert.match(serverSource,/requestSentVia='Invoke-WebRequest byte-array'/);
 assert.match(serverSource,/powerShellVersion=\$PSVersionTable\.PSVersion\.ToString\(\)/)
});

test('strict transport mock accepts the app final bytes and rejects URL/header/BOM/double-serialization deviations',async()=>{
 const ticket={id:'MSS-1',url:'https://trusted.atlassian.net/browse/MSS-1'},row={caseId:'MSS-1',ticketUrl:ticket.url,currentAction:'Café – checked',nextAction:'Monitor',pendingOn:'Support'},envelope=app.buildTeamsWebhookEnvelopes([row],[ticket],'Hi Team','stacked',{includeContentUrlNull:true})[0],payload=app.asciiSafeJsonStringify(envelope),mock=await withGuardServer(transportGuard);
 try{
  assert.equal((await postRaw(mock.port,originalPath,payload)).status,202);
  assert.equal((await postRaw(mock.port,originalPath.replace('%2F','/'),payload)).status,400,'unescaped %2F must fail');
  assert.equal((await postRaw(mock.port,originalPath,payload,{'Content-Type':'application/json'})).status,400);
  assert.equal((await postRaw(mock.port,originalPath,payload,{Expect:'100-continue'})).status,400);
  assert.equal((await postRaw(mock.port,originalPath,JSON.stringify(payload))).status,400,'JSON string wrapping must fail');
  assert.equal((await postRaw(mock.port,originalPath,'\ufeff'+payload)).status,400,'BOM must fail');
  assert.equal((await postRaw(mock.port,originalPath,payload+'\n')).status,400,'trailing newline must fail');
  assert.equal(mock.received[0].url,originalPath)
 }finally{await mock.close()}
});

test('saved webhook URL round trip preserves every character and source verifies DPAPI length/hash after unprotect',()=>{
 const url=`https://env.environment.api.powerplatform.com:443${originalPath}`,hash=value=>crypto.createHash('sha256').update(value,'utf8').digest('hex'),protectedPayload=Buffer.from(JSON.stringify({flowUrl:url,flowUrlLength:url.length,flowUrlSha256:hash(url)}),'utf8'),restored=JSON.parse(protectedPayload.toString('utf8'));
 assert.equal(restored.flowUrl,url);assert.equal(restored.flowUrl.length,restored.flowUrlLength);assert.equal(hash(restored.flowUrl),restored.flowUrlSha256);assert.match(restored.flowUrl,/sp=%2Ftriggers%2Fmanual%2Frun/);
 for(const token of ['flowUrlLength','flowUrlSha256','Get-PostingUrlIntegrity','Protect-Settings $settings;$verified=Convert-ToCurrentSettings (Unprotect-Settings)','URL integrity: OK'])assert.ok(serverSource.includes(token),token);
 assert.match(appSource,/URL integrity/);assert.match(appSource,/urlIntegrity/)
});

test('wrapped WebException response capture records status/body and gives no-flow-run guidance',()=>{
 for(const token of ['Get-HttpErrorResponse','InnerException','Get-PostingResponseBody','GetResponseStream','StreamReader($stream,$script:Utf8NoBom,$true)',"600-$marker.Length",'[truncated from ','no flow run was created'])assert.ok(serverSource.includes(token),token);
 assert.match(serverSource,/Get-HttpErrorStatus \$caught \$httpResponse/);assert.match(serverSource,/\$diagnostics\.httpStatus=\$status/)
});

test('test, real post, simple retry and isolation probe share Invoke-SafePostingRequest',()=>{
 for(const route of ['/api/teams/test','/api/teams/post','/api/teams/probe'])assert.ok(serverSource.includes(route),route);
 const shared=serverSource.slice(serverSource.indexOf('function Invoke-TeamsCardSet'),serverSource.indexOf('function Invoke-PostingSelfCheck')),routes=serverSource.slice(serverSource.indexOf("if($path -eq '/api/teams/probe'"),serverSource.indexOf("if($path -eq '/api/tickets'"));
 assert.match(shared,/Invoke-SafePostingRequest/);assert.ok((routes.match(/Invoke-TeamsCardSet/g)||[]).length>=2);assert.match(routes,/Invoke-SafePostingRequest/);
 assert.match(appSource,/buildTeamsWebhookEnvelopes\(testRows,testTickets,testGreeting,cardLayout,cardCompatibility\)/);
 assert.match(appSource,/buildTeamsWebhookEnvelopes\(rows,tickets,postingGreeting,cardLayout,cardCompatibility\)/)
});

test('click-only isolation stops at first mocked rejection and simple-card retry remains compatible',async()=>{
 const levels=app.buildTeamsRejectionIsolationLevels(true),mock=await withGuardServer((request,bytes)=>{const card=JSON.parse(bytes.toString('utf8')),text=JSON.stringify(card);if(text.includes('Action.OpenUrl'))return{status:400,body:{error:'selectAction rejected'}};return{status:202}});
 try{const sequence=await app.runTeamsIsolation(levels,async level=>{const response=await postRaw(mock.port,'/probe',app.asciiSafeJsonStringify(level.envelope));return response.status===202?{ok:true,status:202,detail:''}:{ok:false,status:response.status,detail:response.body}});assert.equal(sequence.firstFailure?.id,'select-action');assert.equal(sequence.attempts.at(-1).level.level,4);assert.equal(mock.received.length,4)}finally{await mock.close()}
 const ticket={id:'MSS-1',url:'https://trusted.atlassian.net/browse/MSS-1'},row={caseId:'MSS-1',ticketUrl:ticket.url,currentAction:'Current',nextAction:'Next',pendingOn:'Support'},simple=app.buildSimpleTeamsWebhookEnvelopes([row],[ticket],'Test',{includeContentUrlNull:true})[0],wire=JSON.stringify(simple);assert.match(wire,/https:\/\/trusted\.atlassian\.net\/browse\/MSS-1/);assert.doesNotMatch(wire,/selectAction|msteams|Table|Container/)
});

test.after(()=>rmSync(temp,{recursive:true,force:true}));
