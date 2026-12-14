import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const root=new URL('../',import.meta.url),read=p=>readFileSync(new URL(p,root),'utf8');
const appSource=read('src/App.tsx'),workerSource=read('browser-extension/service-worker.js'),server=read('server/SmartHandover.ps1'),css=read('src/styles.css'),packager=read('scripts/package.py');

function workerRuntime(){
 const sessionStore=new Map(),localStore=new Map();
 const area=store=>({async get(key){if(key===null)return Object.fromEntries(store);return{[key]:store.get(key)}},async set(value){for(const[k,v]of Object.entries(value))store.set(k,v)},async remove(keys){for(const key of Array.isArray(keys)?keys:[keys])store.delete(key)}});
 const chrome={storage:{session:area(sessionStore),local:area(localStore)},tabs:{query:async()=>[],get:async()=>{throw new Error('missing')},sendMessage:async()=>({}),onUpdated:{addListener(){}},onRemoved:{addListener(){}}},windows:{get:async()=>{throw new Error('missing')},create:async()=>({}),remove:async()=>{},onRemoved:{addListener(){}}},scripting:{executeScript:async()=>{}},runtime:{onMessage:{addListener(){}}},alarms:{create:async()=>{},clear:async()=>true,onAlarm:{addListener(){}}}};
 const context={console,setTimeout,clearTimeout,structuredClone,URL,URLSearchParams,JSON,Map,Set,Promise,Error,Object,Array,String,Number,Boolean,RegExp,Date,Math,fetch:async()=>{throw new Error('not used')},chrome};context.globalThis=context;vm.createContext(context);vm.runInContext(`'use strict';\n${workerSource}`,context);return{api:context.SmartHandoverServiceWorkerTest,sessionStore,localStore};
}

const baseDiagnostics=()=>({colleagueEmail:'alex@example.com',colleagueAccountResolved:true,windowStart:'2026-11-26T00:00:00.000Z',windowEnd:'2026-11-27T00:00:00.000Z',ticketsFound:1,ticketsUpdatedInsideWindow:1,ticketsScanned:1,commentsScanned:0,commentsByCurrentUser:{accountId:0,displayName:0,email:0},commentsByCurrentUserInsideWindow:0,worklogsByCurrentUser:0,transitionsByCurrentUser:0,changelogByCurrentUser:0,currentUserIdentityStatus:'resolved',lastCurrentUserActivityAt:'',jiraRequests:4,elapsedMs:20});
for(const [name,mutate,expected] of [
 ['assignee email unresolved',d=>{d.colleagueAccountResolved=false},/not resolved to a Jira account/],
 ['zero tickets for assignee or reporter',d=>{d.ticketsFound=0;d.ticketsUpdatedInsideWindow=0},/No related tickets/],
 ['comments exist but none authored by current user',d=>{d.commentsScanned=4},/none was authored/],
 ['current user identity unresolved',d=>{d.currentUserIdentityStatus='unresolved'},/identity could not be resolved/],
 ['related tickets have no current-user contribution',d=>{d.commentsScanned=0},/none contained a signed-in-user contribution/]
])test(`empty diagnostics cause: ${name}`,()=>{const{api}=workerRuntime(),d=baseDiagnostics();mutate(d);assert.match(api.diagnoseFollowupEmpty(d,0).join('\n'),expected)});

test('clear invalidates a pending extension payload so it cannot be redelivered',async()=>{const{api,sessionStore}=workerRuntime(),job={requestId:'request-12345678',scopeKey:'followup:alex@example.com',pendingResult:{response:'secret'},pipelineDiagnostics:{},cancelled:false};sessionStore.set('smartHandoverActiveJob',job);const result=await api.clearAreaState({area:'followup',scopeKey:job.scopeKey,stateVersion:10});assert.equal(result.requestInvalidated,true);assert.equal(sessionStore.has('smartHandoverActiveJob'),false);const delivery=await api.deliverPendingResult(job,true);assert.equal(delivery.stale,true)});

const temp=mkdtempSync(join(tmpdir(),'v438-')),entry=join(temp,'entry.ts'),bundle=join(temp,'bundle.mjs'),appPath=new URL('src/App.tsx',root).pathname;
writeFileSync(entry,`export {normalizeUiState,scopeFor,replaceScope,clearPersistedArea,colleagueFollowupHtml,colleagueFollowupPlainText,validFollowups,successfulFollowupEvaluation} from ${JSON.stringify(appPath)};`);
const esbuild='node_modules/@esbuild/win32-x64/esbuild.exe';
execFileSync(esbuild,[entry,'--bundle','--platform=node','--format=esm','--target=node20',`--outfile=${bundle}`],{stdio:'ignore'});
const app=await import(pathToFileURL(bundle).href+'?v='+Date.now());
const scope=(id='COL-1',greeting='Hi Alex, quick follow-up on the tickets I helped with:')=>({tickets:[{id,url:`https://trusted.atlassian.net/browse/${id}`}],rows:[],followups:[{colleagueId:'alex-id',colleagueName:'Alex',caseIds:[id],ticketUrls:[`https://trusted.atlassian.net/browse/${id}`],greeting,message:`${greeting}\n\n${id}`,status:'Ready',generatedAt:'2026-11-27T00:00:00.000Z',tickets:[{caseId:id,url:`https://trusted.atlassian.net/browse/${id}`,contribution:'Helped.',currentStatus:'Open',nextAction:'Alex checks.'}]}],reply:'',updatedAt:'2026-11-27T00:00:00.000Z',version:0});

test('clear then refresh and restart remains empty with a higher state version',()=>{let state=app.normalizeUiState(null);state=app.replaceScope(state,'mine','',scope());const cleared=app.clearPersistedArea(state,'mine','',100);const restarted=app.normalizeUiState(JSON.parse(JSON.stringify(cleared)));assert.equal(app.scopeFor(restarted,'mine','').tickets.length,0);assert.equal(app.scopeFor(restarted,'mine','').followups.length,0);assert.equal(restarted.stateVersion,100)});

test('clearing one colleague removes that saved profile and leaves another colleague intact',()=>{let state=app.normalizeUiState(null);state=app.replaceScope(state,'followup','alex@example.com',scope('COL-1'));state=app.replaceScope(state,'followup','sam@example.com',scope('COL-2','Hi Sam'));state={...state,selectedColleagueEmail:'alex@example.com'};const cleared=app.clearPersistedArea(state,'followup','alex@example.com',200);assert.equal(app.scopeFor(cleared,'followup','alex@example.com').tickets.length,0);assert.equal(app.scopeFor(cleared,'followup','sam@example.com').tickets.length,1);assert.deepEqual(Object.keys(cleared.colleagues),['sam@example.com']);assert.equal(cleared.selectedColleagueEmail,'')});

test('clear all removes saved colleague profiles and selections but preserves the user email',()=>{let state=app.normalizeUiState(null);state=app.replaceScope(state,'followup','alex@example.com',scope());state={...state,selectedColleagueEmail:'alex@example.com',selectedUserEmail:'user@example.com'};const cleared=app.clearPersistedArea(state,'all','',300);assert.equal(cleared.selectedColleagueEmail,'');assert.equal(cleared.selectedUserEmail,'user@example.com');assert.deepEqual(cleared.colleagues,{})});

test('autosave in flight is generation-guarded and server rejects stale cleared state',()=>{assert.match(appSource,/generation!==clearGenerationRef\.current/);assert.match(server,/Stale UI state was ignored/);assert.match(server,/result belongs to state that was cleared/)});

test('generation and refresh keep the accepted result while no cutoff is persisted',()=>{let state=app.normalizeUiState(null);state=app.replaceScope(state,'followup','alex@example.com',scope());const restored=app.normalizeUiState(JSON.parse(JSON.stringify(state))),after=app.scopeFor(restored,'followup','alex@example.com');assert.equal(after.followups.length,1);assert.equal(after.tickets.length,1);assert.ok(!('followupWindowStart' in after));assert.doesNotMatch(appSource,/setFollowupPeriodStart|production cutoff/i)});

test('successful changed-range evaluation discards a stale result even when the new result is empty',()=>{const previous={...scope(),evaluationKey:'custom|old'},next=app.successfulFollowupEvaluation(previous,[],'custom|new','2026-11-30T00:00:00.000Z');assert.equal(next.tickets.length,0);assert.equal(next.followups.length,0);assert.equal(next.rows.length,0);assert.equal(next.reply,'');assert.equal(next.evaluationKey,'custom|new')});

test('greeting is outside and above an unclipped auto-sized table in copy output',()=>{const item=scope().followups[0],html=app.colleagueFollowupHtml(item),plain=app.colleagueFollowupPlainText(item);assert.ok(html.indexOf(item.greeting)<html.indexOf('<table'));assert.match(html,/height:auto/);assert.doesNotMatch(html,/max-height|overflow-y/);assert.ok(plain.indexOf(item.greeting)<plain.indexOf('COL-1'));assert.match(appSource,/followup-greeting-editor[\s\S]{0,400}followup-table-wrap/);assert.match(css,/\.followup-table-wrap\{[^}]*overflow-y:visible/)});

test('edited greeting persists through valid follow-up restore',()=>{const item=scope('COL-1','Hello Alex - follow-up:').followups[0],restored=app.validFollowups(JSON.parse(JSON.stringify([item])),item.generatedAt);assert.equal(restored[0].greeting,'Hello Alex - follow-up:');assert.match(restored[0].message,/^Hello Alex - follow-up:/)});

test('authorship appears in UI manifest package launcher and diagnostics but never generated output',()=>{const manifest=JSON.parse(read('browser-extension/manifest.json')),pkg=JSON.parse(read('package.json')),item=scope().followups[0],generated=app.colleagueFollowupHtml(item)+app.colleagueFollowupPlainText(item);assert.equal(manifest.author,'Ocean Nguyen <ocean.nguyen@acloud.asia>');assert.equal(pkg.author.email,'ocean.nguyen@acloud.asia');assert.match(appSource,/Smart Handover v\{APP_VERSION\} by \{APP_AUTHOR\}/);assert.match(packager,/rem Smart Handover by Ocean Nguyen/);assert.match(appSource,/author:`\$\{APP_AUTHOR\}/);assert.doesNotMatch(generated,/Ocean Nguyen|ocean\.nguyen@acloud\.asia/i)});

test.after(()=>rmSync(temp,{recursive:true,force:true}));
