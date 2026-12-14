import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const root=new URL('../',import.meta.url),read=p=>readFileSync(new URL(p,root),'utf8');
const appSource=read('src/App.tsx'),server=read('server/SmartHandover.ps1');
const temp=mkdtempSync(join(tmpdir(),'v447-')),entry=join(temp,'entry.ts'),bundle=join(temp,'bundle.mjs'),appPath=new URL('src/App.tsx',root).pathname;
writeFileSync(entry,`export {buildTeamsWebhookEnvelopes,buildTeamsWebhookTestEnvelope,adaptiveEnvelopeBytes,TEAMS_WEBHOOK_SAFE_BYTES} from ${JSON.stringify(appPath)};`);
const esbuild='node_modules/@esbuild/win32-x64/esbuild.exe';
execFileSync(esbuild,[entry,'--bundle','--platform=node','--format=esm','--target=node20',`--outfile=${bundle}`],{stdio:'ignore'});
const app=await import(pathToFileURL(bundle).href+'?v='+Date.now());
const ticket=id=>({id,url:`https://trusted.atlassian.net/browse/${id}`});
const row=(id,currentAction='Investigated the issue.',nextAction='Monitor the result.',pendingOn='Support')=>({caseId:id,ticketUrl:`https://trusted.atlassian.net/browse/${id}`,currentAction,nextAction,pendingOn});
const card=envelope=>envelope.attachments[0].content;

test('Teams webhook uses the required message and Adaptive Card attachment envelope',()=>{const [envelope]=app.buildTeamsWebhookEnvelopes([row('MSS-1')],[ticket('MSS-1')],'Hello team');assert.equal(envelope.type,'message');assert.equal(envelope.attachments.length,1);assert.equal(envelope.attachments[0].contentType,'application/vnd.microsoft.card.adaptive');assert.equal(card(envelope).type,'AdaptiveCard');assert.equal(card(envelope).version,'1.4');assert.ok(app.adaptiveEnvelopeBytes(envelope)<=app.TEAMS_WEBHOOK_SAFE_BYTES)});

test('Adaptive Card Table has a bold header, trusted Jira link, four columns, and ColumnSet fallback rows',()=>{const [envelope]=app.buildTeamsWebhookEnvelopes([row('MSS-2068')],[ticket('MSS-2068')],'','table');const table=card(envelope).body.find(item=>item.type==='Table');assert.ok(table);assert.equal(table.firstRowAsHeaders,true);assert.equal(table.rows.length,2);assert.equal(table.rows[0].cells.length,4);for(const cell of table.rows[0].cells)assert.equal(cell.items[0].weight,'Bolder');assert.match(table.rows[1].cells[0].items[0].text,/\[MSS\\-2068\]\(https:\/\/trusted\.atlassian\.net\/browse\/MSS-2068\)/);assert.equal(table.fallback.type,'Container');assert.equal(table.fallback.items[0].type,'ColumnSet');assert.equal(table.fallback.items[1].columns.length,4);assert.match(table.fallback.items[1].columns[0].items[0].text,/trusted\.atlassian\.net\/browse\/MSS-2068/)});

test('Case links are created only from synchronized trusted Jira URLs',()=>{const rows=[row('MSS-1'),{...row('EVIL-2'),ticketUrl:'https://evil.example/browse/EVIL-2'}],tickets=[ticket('MSS-1'),{id:'EVIL-2',url:'https://evil.example/browse/EVIL-2'}];const [envelope]=app.buildTeamsWebhookEnvelopes(rows,tickets,'','table'),table=card(envelope).body.find(item=>item.type==='Table');assert.match(table.rows[1].cells[0].items[0].text,/trusted\.atlassian\.net/);assert.equal(table.rows[2].cells[0].items[0].text,'EVIL-2');assert.doesNotMatch(JSON.stringify(envelope),/evil\.example/)});

test('large handovers are split or truncated with a clear note and every envelope stays under the safe limit',()=>{const long='A'.repeat(4000),rows=Array.from({length:55},(_,index)=>row(`MSS-${1000+index}`,long,long,long)),tickets=rows.map(item=>ticket(item.caseId)),envelopes=app.buildTeamsWebhookEnvelopes(rows,tickets,'Long handover','table');assert.ok(envelopes.length>1);let dataRows=0;for(const envelope of envelopes){assert.ok(app.adaptiveEnvelopeBytes(envelope)<=app.TEAMS_WEBHOOK_SAFE_BYTES);const content=card(envelope),table=content.body.find(item=>item.type==='Table'),note=content.body.filter(item=>item.type==='TextBlock').map(item=>item.text).join(' ');dataRows+=table.rows.length-1;assert.match(note,/Part \d+ of \d+|shortened/)}assert.equal(dataRows,rows.length)});

test('test message is a small content-free Adaptive Card envelope',()=>{const envelope=app.buildTeamsWebhookTestEnvelope();assert.equal(envelope.type,'message');assert.equal(envelope.attachments[0].contentType,'application/vnd.microsoft.card.adaptive');assert.match(JSON.stringify(envelope),/Handover test/);assert.doesNotMatch(JSON.stringify(envelope),/Smart Handover/);assert.ok(app.adaptiveEnvelopeBytes(envelope)<4096)});

test('server preserves HTTP-flow posting and adds webhook posting and exact test routes',()=>{for(const value of ["postingMode='http-flow'","'teams-webhook'","/api/teams/test","/api/teams/post",'Test-AdaptiveCardEnvelope','postedMessages','legacy=@{mode=$body.mode;html=$body.html'])assert.ok(server.includes(value),value);assert.match(server,/if\(\$postingMode -eq 'teams-webhook'\)[\s\S]{0,2600}else\{\$legacy=@\{mode=\$body\.mode;html=\$body\.html/)});

test('review gate remains and only own handover can post',()=>{assert.match(appSource,/const canPost=mode==='mine'&&reviewed&&hasSavedFlowUrl&&rows\.length>0/);assert.match(appSource,/if\(busyRef\.current\|\|mode!=='mine'\)return/);assert.match(appSource,/I reviewed this greeting/)});

test('saved posting URL is DPAPI protected, never returned in state, displayed in full, or copied to diagnostics',()=>{assert.match(server,/CryptProtectData/);const stateRoute=server.slice(server.indexOf("if($path -eq '/api/state')"),server.indexOf("if($path -eq '/api/draft/validate'"));assert.match(stateRoute,/flowUrlConfigured/);assert.doesNotMatch(stateRoute,/flowUrl=\[string\]/);assert.match(appSource,/type="password"/);assert.match(appSource,/never displayed in full or included in diagnostics/);const diagnostics=appSource.slice(appSource.indexOf('async function copyPipelineDiagnostics'),appSource.indexOf('function updateRow'));assert.doesNotMatch(diagnostics,/flowUrl|postingUrl|webhookUrl/)});

test('server redacts URLs and card text and returns a bounded posting response detail',()=>{assert.match(server,/function Redact-DiagnosticText/);assert.match(server,/function Redact-PostingFailureDetail/);assert.match(server,/\[redacted-webhook-url\]/);assert.match(server,/\[redacted-card-text\]/);assert.match(server,/600-\$marker\.Length/);assert.match(server,/\[truncated from /);assert.doesNotMatch(server,/Invoke-SafePostingRequest[\s\S]{0,1800}throw \$_/);assert.match(server,/\$message=Redact-DiagnosticText \$_\.Exception\.Message/)});

test.after(()=>rmSync(temp,{recursive:true,force:true}));
