import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const root=new URL('../',import.meta.url),read=p=>readFileSync(new URL(p,root),'utf8');
const appSource=read('src/App.tsx'),server=read('server/SmartHandover.ps1'),packageScript=read('scripts/package.py');
const temp=mkdtempSync(join(tmpdir(),'v450-')),entry=join(temp,'entry.ts'),bundle=join(temp,'bundle.mjs'),appPath=new URL('src/App.tsx',root).pathname;
writeFileSync(entry,`export {displayedHandoverTickets,deleteDraftRow,restoreDraftRow,normalizeUiState,scopeFor,replaceScope,buildTeamsWebhookEnvelopes,buildSimpleTeamsWebhookEnvelopes,buildTeamsWebhookTestEnvelope,validateAdaptiveEnvelopeForPosting,adaptiveEnvelopeBytes,adaptiveCardElementCount,TEAMS_WEBHOOK_SAFE_BYTES,ADAPTIVE_CARD_VERSION,STACKED_CARD_VERSION,SIMPLE_CARD_VERSION,normalizeGreetingTemplate} from ${JSON.stringify(appPath)};`);
const esbuild='node_modules/@esbuild/win32-x64/esbuild.exe';
execFileSync(esbuild,[entry,'--bundle','--platform=node','--format=esm','--target=node20',`--outfile=${bundle}`],{stdio:'ignore'});
const app=await import(pathToFileURL(bundle).href+'?v='+Date.now());
const ticket=id=>({id,url:`https://trusted.atlassian.net/browse/${id}`,summary:`Summary ${id}`});
const row=id=>({caseId:id,ticketUrl:`https://trusted.atlassian.net/browse/${id}`,currentAction:`Current ${id}`,nextAction:`Next ${id}`,pendingOn:'Support'});
const content=envelope=>envelope.attachments[0].content;

function scope(tickets=[],rows=[],generatedAt=''){return{tickets,rows,followups:[],reply:'',updatedAt:'2026-12-01T00:00:00Z',generatedAt,version:1,evaluationKey:''}}

test('active banner count follows the visible own draft through delete, undo, clear and refresh restore',()=>{
 const tickets=[ticket('MSS-1'),ticket('MSS-2'),ticket('MSS-3')],rows=[row('MSS-1'),row('MSS-2'),row('MSS-3')],generatedAt='2026-12-01T00:00:00Z';
 assert.equal(app.displayedHandoverTickets(tickets,rows,generatedAt).length,3);
 const deleted={row:rows[1],index:1},afterDelete=app.deleteDraftRow(rows,1);
 assert.deepEqual(app.displayedHandoverTickets(tickets,afterDelete,generatedAt).map(item=>item.id),['MSS-1','MSS-3']);
 assert.equal(app.displayedHandoverTickets(tickets,app.restoreDraftRow(afterDelete,deleted),generatedAt).length,3);
 assert.equal(app.displayedHandoverTickets([],[],'').length,0);
 const refreshed=app.normalizeUiState({schemaVersion:4,stateVersion:7,main:scope(tickets,afterDelete,generatedAt),users:{},colleagues:{},followup:scope(),selectedUserEmail:'',selectedColleagueEmail:'',followupWindow:{mode:'rolling24h'},view:{mode:'mine'}});
 assert.equal(app.displayedHandoverTickets(refreshed.main.tickets,refreshed.main.rows,refreshed.main.generatedAt).length,2);
});

test('own and each selected user keep separate ticket sets and switch counts immediately',()=>{
 let state=app.normalizeUiState({schemaVersion:4,stateVersion:1,main:scope([ticket('OWN-1'),ticket('OWN-2')]),users:{'a@example.com':scope([ticket('A-1')]),'b@example.com':scope([ticket('B-1'),ticket('B-2'),ticket('B-3')])},colleagues:{},followup:scope(),selectedUserEmail:'a@example.com',selectedColleagueEmail:'',followupWindow:{mode:'rolling24h'},view:{mode:'mine'}});
 assert.equal(app.scopeFor(state,'mine','').tickets.length,2);
 assert.equal(app.scopeFor(state,'user','a@example.com').tickets.length,1);
 assert.equal(app.scopeFor(state,'user','b@example.com').tickets.length,3);
 state=app.replaceScope(state,'user','a@example.com',scope([ticket('A-1'),ticket('A-2')]));
 assert.equal(app.scopeFor(state,'mine','').tickets.length,2);
 assert.equal(app.scopeFor(state,'user','a@example.com').tickets.length,2);
 assert.equal(app.scopeFor(state,'user','b@example.com').tickets.length,3);
});

test('other-user view is list-only while own view retains Generate, Preview, review and Post controls',()=>{
 for(const token of ["{mode==='mine'&&<Button className=\"generate\"","{mode==='mine'&&<Card><CardHeader><CardTitle>Preview","mode==='mine'&&<Button variant=\"ghost\" size=\"sm\"","const canPost=mode==='mine'"])assert.ok(appSource.includes(token),token);
 assert.match(appSource,/mode==='user'&&<label className="user-email"/);
 assert.match(appSource,/displayedTicketCount/);
 assert.doesNotMatch(appSource,/mode==='user'[^\n]{0,500}Generate with Rovo/);
});

test('real Stacked and Table builders declare only the versions their elements require',()=>{
 const stacked=app.buildTeamsWebhookEnvelopes([row('MSS-1')],[ticket('MSS-1')],'Hello','stacked')[0];
 const table=app.buildTeamsWebhookEnvelopes([row('MSS-1')],[ticket('MSS-1')],'Hello','table')[0];
 assert.equal(content(stacked).version,app.STACKED_CARD_VERSION);
 assert.equal(content(table).version,app.ADAPTIVE_CARD_VERSION);
 assert.equal(content(stacked).msteams.width,'Full');
 assert.equal(content(table).msteams.width,'Full');
 assert.ok(content(stacked).body.some(item=>item.type==='Container'));
 assert.ok(content(table).body.some(item=>item.type==='Table'));
 assert.equal(app.validateAdaptiveEnvelopeForPosting(table).cardVersion,'1.5');
});

test('a Table card declared below 1.5 is rejected before posting',()=>{
 const table=app.buildTeamsWebhookEnvelopes([row('MSS-1')],[ticket('MSS-1')],'Hello','table')[0];
 content(table).version='1.4';
 assert.throws(()=>app.validateAdaptiveEnvelopeForPosting(table),/Table layout requires Adaptive Card version 1\.5/);
});

test('empty attachments content and cards over 24 KiB are rejected',()=>{
 assert.throws(()=>app.validateAdaptiveEnvelopeForPosting({type:'message',attachments:[{contentType:'application/vnd.microsoft.card.adaptive',content:null}]}),/content is empty/);
 const huge={type:'message',attachments:[{contentType:'application/vnd.microsoft.card.adaptive',content:{type:'AdaptiveCard',version:'1.4',body:[{type:'TextBlock',text:'x'.repeat(app.TEAMS_WEBHOOK_SAFE_BYTES+100),wrap:true}]}}]};
 assert.throws(()=>app.validateAdaptiveEnvelopeForPosting(huge),/exceeds the 24 KiB/);
});

test('large real handovers split safely and report bounded sizes and element counts',()=>{
 const rows=Array.from({length:70},(_,index)=>({...row(`MSS-${1000+index}`),currentAction:'A'.repeat(1800),nextAction:'B'.repeat(1800)})),tickets=rows.map(item=>ticket(item.caseId)),cards=app.buildTeamsWebhookEnvelopes(rows,tickets,'Hello','stacked');
 assert.ok(cards.length>1);
 for(const card of cards){const diagnostics=app.validateAdaptiveEnvelopeForPosting(card);assert.ok(diagnostics.serializedSizeBytes<=app.TEAMS_WEBHOOK_SAFE_BYTES);assert.ok(diagnostics.cardElementCount>0)}
});

test('greeting controls are sanitized and cannot inject invalid JSON control characters',()=>{
 const greeting=app.normalizeGreetingTemplate('Hi\u0000\u0007 Team\nReady');
 assert.equal(greeting,'Hi Team\nReady');
 const card=app.buildTeamsWebhookEnvelopes([row('MSS-1')],[ticket('MSS-1')],greeting,'stacked')[0];
 assert.doesNotMatch(JSON.stringify(card),/\\u0000|\\u0007/);
});

test('simple retry card is 1.3 with plain TextBlocks, no Table, no Container and no msteams width',()=>{
 const [simple]=app.buildSimpleTeamsWebhookEnvelopes([row('MSS-1')],[ticket('MSS-1')],'Hello');
 const card=content(simple),serialized=JSON.stringify(simple);
 assert.equal(card.version,app.SIMPLE_CARD_VERSION);
 assert.equal(card.msteams,undefined);
 assert.doesNotMatch(serialized,/"type":"(?:Table|Container)"/);
 assert.ok(card.body.every(item=>item.type==='TextBlock'));
});

test('Send test uses the same real card builder and server handles every produced message',()=>{
  assert.match(appSource,/cards=postingMode==='teams-webhook'\?buildTeamsWebhookEnvelopes\(testRows,testTickets,testGreeting,cardLayout,cardCompatibility\)/);
 assert.match(server,/\/api\/teams\/test/);
 assert.match(server,/function Invoke-TeamsCardSet/);assert.match(server,/for\(\$index=0;\$index -lt \$items\.Count;\$index\+\+\)/);
 const testCard=app.buildTeamsWebhookTestEnvelope('table');
 assert.equal(content(testCard).version,'1.5');
 assert.ok(content(testCard).body.some(item=>item.type==='Table'));
});

test('posting failure diagnostics include safe response details and simple retry gating',()=>{
 for(const token of ['failureDetail','serializedSizeBytes','cardElementCount','messageCount','httpStatus','postedMessages','Redact-PostingFailureDetail','[redacted-webhook-url]',"600-$marker.Length"])assert.ok(server.includes(token),token);
 assert.match(appSource,/postingFailure\.postedMessages===0/);
 assert.match(appSource,/Post a minimal version of this handover/);
 assert.match(appSource,/retryKind:'simple'/);
 assert.match(server,/https\?\:\/\/\[\^\\s/);
 assert.match(server,/redacted-ticket/);
});

test('saved Teams webhook mode survives migration instead of falling back to legacy HTTP flow',()=>{
 assert.match(server,/postingMode=if\(\[string\]\(Get-Property \$settings 'postingMode' ''\) -eq 'teams-webhook'\)\{'teams-webhook'\}else\{'http-flow'\}/);
 assert.match(server,/postingMode=\(Get-PostingMode \$settings\)/);
 assert.match(appSource,/setPostingMode\(x\.postingMode==='teams-webhook'\?'teams-webhook':'http-flow'\)/);
  assert.match(packageScript,/VERSION = "4\.3\.59"/);
});

test.after(()=>rmSync(temp,{recursive:true,force:true}));
