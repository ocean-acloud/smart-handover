import test from'node:test';
import assert from'node:assert/strict';
import http from'node:http';
import{readFileSync,writeFileSync,mkdtempSync,rmSync}from'node:fs';
import{tmpdir}from'node:os';
import{join}from'node:path';
import{execFileSync,spawnSync}from'node:child_process';
import{pathToFileURL}from'node:url';

const root=new URL('../',import.meta.url),read=p=>readFileSync(new URL(p,root),'utf8');
const appSource=read('src/App.tsx'),serverSource=read('server/SmartHandover.ps1'),styles=read('src/styles.css'),packager=read('scripts/package.py');
const temp=mkdtempSync(join(tmpdir(),'v452-')),entry=join(temp,'entry.ts'),bundle=join(temp,'bundle.mjs'),appPath=new URL('src/App.tsx',root).pathname;
writeFileSync(entry,`export {buildTeamsWebhookEnvelopes,buildSimpleTeamsWebhookEnvelopes,asciiSafeJsonStringify,adaptiveEnvelopeBytes} from ${JSON.stringify(appPath)};`);
const esbuild='node_modules/@esbuild/win32-x64/esbuild.exe';
execFileSync(esbuild,[entry,'--bundle','--platform=node','--format=esm','--target=node20',`--outfile=${bundle}`],{stdio:'ignore'});
const app=await import(pathToFileURL(bundle).href+'?v='+Date.now());

async function withStrictServer(){const received=[];const server=http.createServer((request,response)=>{const chunks=[];request.on('data',chunk=>chunks.push(chunk));request.on('end',()=>{const bytes=Buffer.concat(chunks);let status=202,error='';try{assert.equal(request.method,'POST');assert.equal(request.headers['content-type'],'application/json; charset=utf-8');assert.equal(request.headers.expect,undefined);assert.equal(bytes.subarray(0,3).equals(Buffer.from([0xef,0xbb,0xbf])),false);assert.notEqual(bytes.at(-1),0);assert.notEqual(bytes.at(-1),10);assert.notEqual(bytes.at(-1),13);assert.ok([...bytes].every(value=>value<128));const envelope=JSON.parse(bytes.toString('utf8'));assert.equal(envelope.type,'message');assert.equal(envelope.attachments?.[0]?.contentType,'application/vnd.microsoft.card.adaptive');assert.equal(envelope.attachments?.[0]?.content?.type,'AdaptiveCard')}catch(exception){status=400;error=String(exception.message||exception)}received.push({status,bytes});response.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});response.end(JSON.stringify(status===202?{accepted:true}:{error}))})});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));return{server,port:server.address().port,received,close:()=>new Promise(resolve=>server.close(resolve))}}
function post(port,payload){return new Promise((resolve,reject)=>{const bytes=Buffer.from(payload,'utf8'),request=http.request({host:'127.0.0.1',port,path:'/real-handover',method:'POST',headers:{'Content-Type':'application/json; charset=utf-8','Content-Length':bytes.length}},response=>{response.resume();response.on('end',()=>resolve(response.statusCode))});request.on('error',reject);request.end(bytes)})}

test('resolved extension path is supplied by the server and every displayed path has a same-style Copy/Copied control',()=>{
 assert.match(serverSource,/\$script:ExtensionPath = \[IO\.Path\]::GetFullPath\(\(Join-Path \$script:Root 'browser-extension'\)\)/);
 assert.match(serverSource,/extensionPath=\$script:ExtensionPath/);
 assert.doesNotMatch(appSource,/%LOCALAPPDATA%.*browser-extension/);
 assert.ok((appSource.match(/\{extensionPathControl\}/g)||[]).length>=3);
 for(const token of ['navigator.clipboard.writeText(extensionPath)','Copy browser extension folder path',"extensionPathCopied?'Copied':'Copy'",'variant="outline" size="sm"','extension-path-row'])assert.ok(appSource.includes(token)||styles.includes(token),token)
});

test('reserved PowerShell variable scanner catches case-insensitive writes and passes the packaged scripts',()=>{
 const scanner=new URL('scripts/check_powershell_variables.py',root).pathname,rootPath=new URL('.',root).pathname,clean=spawnSync('python3',[scanner,rootPath],{encoding:'utf8'});assert.equal(clean.status,0,clean.stderr||clean.stdout);
 const bad=join(temp,'bad.ps1');writeFileSync(bad,'$hOsT = "collision"\nforeach($PID in 1..2){}\n');const rejected=spawnSync('python3',[scanner,bad],{encoding:'utf8'});assert.notEqual(rejected.status,0);assert.match(rejected.stderr,/reserved variable \$hOsT/i);assert.match(rejected.stderr,/reserved variable \$PID/i);
 assert.doesNotMatch(serverSource,/\$(?:host|ErrorActionPreference)\s*=/i);assert.match(serverSource,/\$uriHost=/);assert.doesNotMatch(read('packaging/launcher.ps1'),/\$ErrorActionPreference\s*=/i)
});

test('startup and Configure-save posting self-check use a strict local loopback listener and expose exact safe failure context',()=>{
 for(const token of ['LoopbackPostingProbe','Invoke-PostingSelfCheck','$script:PostingSelfCheck=Invoke-PostingSelfCheck','postingSelfCheck=$script:PostingSelfCheck','exceptionMessage','scriptName','lineNumber','scriptLine'])assert.ok(serverSource.includes(token),token);
 for(const token of ['Posting self-check: OK','postingSelfCheck','posting-self-check','scriptLine'])assert.ok(appSource.includes(token)||styles.includes(token)||serverSource.includes(token),token);
 assert.match(packager,/test_powershell_runtime\.py/)
});

test('test and real posting share one card-set send function and every failure returns a full postingFailure block',()=>{
 assert.ok((serverSource.match(/Invoke-TeamsCardSet @\(Get-Property \$body 'cards' @\(\)\)/g)||[]).length>=2);
 assert.match(serverSource,/function Invoke-TeamsCardSet/);assert.match(serverSource,/Invoke-SafePostingRequest \$url/);
 assert.match(serverSource,/if\(\$null -eq \$postingDiagnostics\).*New-PostingDiagnostics/s);
 for(const token of ['Full postingFailure block','JSON.stringify(postingFailure,null,2)','postingFailure.failureDetail','minimalPostResult','postingSelfCheck'])assert.ok(appSource.includes(token),token)
});

test('minimal handover is click-only, version 1.3, keeps markdown Jira links, and omits width/selectAction',()=>{
 for(const token of ['Post a minimal version of this handover','postMinimalHandover','SIMPLE_CARD_VERSION','includeMsteamsWidth:false','includeSelectAction:false','retryKind:\'simple\''])assert.ok(appSource.includes(token),token);
 const ticket={id:'MSS-1',url:'https://trusted.atlassian.net/browse/MSS-1'},row={caseId:'MSS-1',ticketUrl:ticket.url,currentAction:'Current',nextAction:'Next',pendingOn:'Support'},envelope=app.buildSimpleTeamsWebhookEnvelopes([row],[ticket],'Hi Team')[0],card=envelope.attachments[0].content,wire=JSON.stringify(envelope);assert.equal(card.version,'1.3');assert.equal(card.msteams,undefined);assert.ok(card.body.some(item=>String(item.text||'').includes('https://trusted.atlassian.net/browse/MSS-1')));assert.doesNotMatch(wire,/selectAction/)
});

test('real handover Jira-style content succeeds through strict final-wire checks in Stacked and Table layouts',async()=>{
 const exotic=['Café “résolu” — naïve','Đã kiểm tra kết nối; chờ phản hồi','已验证网络，继续监控','Emoji 🚀✅ and NBSP\u00a0plus narrow\u202fspace','Curly ‘quotes’ and a very long value '+('x'.repeat(1800))];
 const tickets=Array.from({length:28},(_,index)=>({id:`MSS-${1000+index}`,url:`https://trusted.atlassian.net/browse/MSS-${1000+index}`}));
 const rows=tickets.map((ticket,index)=>({caseId:ticket.id,ticketUrl:ticket.url,currentAction:exotic[index%exotic.length],nextAction:exotic[(index+1)%exotic.length],pendingOn:index%2?'Khách hàng 客户':'Support'}));
 for(const layout of ['stacked','table']){const envelopes=app.buildTeamsWebhookEnvelopes(rows,tickets,'Hi Team,\nGenerated: 01/12/2026 16:33 ICT',layout,{includeMsteamsWidth:true,includeSelectAction:true,includeContentUrlNull:true}),mock=await withStrictServer();try{assert.ok(envelopes.length>=1);for(const envelope of envelopes){const payload=app.asciiSafeJsonStringify(envelope);assert.ok(Buffer.byteLength(payload)<24577);assert.equal(await post(mock.port,payload),202)}assert.equal(mock.received.length,envelopes.length);assert.ok(mock.received.every(item=>item.status===202))}finally{await mock.close()}}
});

test.after(()=>rmSync(temp,{recursive:true,force:true}));
