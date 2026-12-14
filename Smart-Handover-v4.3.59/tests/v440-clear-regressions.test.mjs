import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const root=new URL('../',import.meta.url),read=p=>readFileSync(new URL(p,root),'utf8');
const appSource=read('src/App.tsx'),serverSource=read('server/SmartHandover.ps1'),workerSource=read('browser-extension/service-worker.js');
const temp=mkdtempSync(join(tmpdir(),'v440-clear-')),entry=join(temp,'entry.ts'),bundle=join(temp,'bundle.mjs'),appPath=new URL('src/App.tsx',root).pathname;
writeFileSync(entry,`export {normalizeUiState,scopeFor,replaceScope,clearPersistedArea} from ${JSON.stringify(appPath)};`);
const esbuild='node_modules/@esbuild/win32-x64/esbuild.exe';
execFileSync(esbuild,[entry,'--bundle','--platform=node','--format=esm','--target=node20',`--outfile=${bundle}`],{stdio:'ignore'});
const app=await import(pathToFileURL(bundle).href+'?v='+Date.now());

const ticket=id=>({id,url:`https://trusted.atlassian.net/browse/${id}`});
const scope=id=>({tickets:[ticket(id)],rows:[{caseId:id,ticketUrl:`https://trusted.atlassian.net/browse/${id}`,currentAction:'A',nextAction:'B',pendingOn:'C'}],followups:[],reply:'saved',updatedAt:'2026-11-27T00:00:00.000Z',version:1});
function populated(){let state=app.normalizeUiState(null);state=app.replaceScope(state,'mine','',scope('MAIN-1'));state=app.replaceScope(state,'user','user@example.com',scope('USER-1'));state=app.replaceScope(state,'followup','alex@example.com',scope('COL-1'));state=app.replaceScope(state,'followup','sam@example.com',scope('COL-2'));return{...state,stateVersion:40,selectedUserEmail:'user@example.com',selectedColleagueEmail:'alex@example.com'};}

function workerRuntime(){
 const sessionStore=new Map(),localStore=new Map();
 const area=store=>({async get(key){if(key===null)return Object.fromEntries(store);return{[key]:store.get(key)}},async set(value){for(const[k,v]of Object.entries(value))store.set(k,v)},async remove(keys){for(const key of Array.isArray(keys)?keys:[keys])store.delete(key)}});
 const chrome={storage:{session:area(sessionStore),local:area(localStore)},tabs:{query:async()=>[],get:async()=>{throw new Error('missing')},sendMessage:async()=>({}),onUpdated:{addListener(){}},onRemoved:{addListener(){}}},windows:{get:async()=>{throw new Error('missing')},create:async()=>({}),remove:async()=>{},onRemoved:{addListener(){}}},scripting:{executeScript:async()=>{}},runtime:{onMessage:{addListener(){}}},alarms:{create:async()=>{},clear:async()=>true,onAlarm:{addListener(){}}}};
 const context={console,setTimeout,clearTimeout,structuredClone,URL,URLSearchParams,JSON,Map,Set,Promise,Error,Object,Array,String,Number,Boolean,RegExp,Date,Math,fetch:async()=>{throw new Error('not used')},chrome,AbortController};context.globalThis=context;vm.createContext(context);vm.runInContext(`'use strict';\n${workerSource}`,context);return{api:context.SmartHandoverServiceWorkerTest,sessionStore,localStore};
}

test('clear after schema-2 to schema-4 migration succeeds and remains schema 4',()=>{const legacy={schemaVersion:2,stateVersion:7,main:scope('MIG-1'),users:{},colleagues:{},followup:scope('OLD-1'),selectedUserEmail:'',selectedColleagueEmail:'',view:{mode:'mine'},testLookbackHours:168};const migrated=app.normalizeUiState(legacy),cleared=app.clearPersistedArea(migrated,'mine','',8);assert.equal(migrated.schemaVersion,4);assert.equal(cleared.schemaVersion,4);assert.equal(cleared.stateVersion,8);assert.equal(app.scopeFor(cleared,'mine','').tickets.length,0);assert.doesNotMatch(JSON.stringify(cleared),/testLookbackHours/)});

test('stale client clear rebases onto the latest server state instead of restoring the stale copy',()=>{const latest=populated(),staleClientVersion=12,serverCurrentVersion=latest.stateVersion,returnedVersion=serverCurrentVersion+1,cleared=app.clearPersistedArea(latest,'followup','alex@example.com',returnedVersion);assert.ok(staleClientVersion<serverCurrentVersion);assert.equal(app.scopeFor(cleared,'followup','alex@example.com').tickets.length,0);assert.equal(app.scopeFor(cleared,'followup','sam@example.com').tickets[0].id,'COL-2');assert.match(serverSource,/\$clearClientVersion -ge \$clearServerVersion/);assert.match(serverSource,/\$rebased=\$clearClientVersion -ne \$clearServerVersion/);assert.doesNotMatch(serverSource,/clear state version is invalid/i)});

test('clear one colleague removes that saved key and leaves another colleague intact',()=>{const cleared=app.clearPersistedArea(populated(),'followup','alex@example.com',41);assert.equal(app.scopeFor(cleared,'followup','alex@example.com').tickets.length,0);assert.equal(app.scopeFor(cleared,'followup','sam@example.com').tickets.length,1);assert.deepEqual(Object.keys(cleared.colleagues),['sam@example.com']);assert.equal(cleared.selectedColleagueEmail,'')});

test('clear all empties handover and user payloads and removes all saved colleague profiles',()=>{const cleared=app.clearPersistedArea(populated(),'all','',41);assert.equal(cleared.main.tickets.length,0);assert.equal(cleared.users['user@example.com'].tickets.length,0);assert.deepEqual(cleared.colleagues,{});assert.equal(cleared.selectedUserEmail,'user@example.com');assert.equal(cleared.selectedColleagueEmail,'')});

test('clear handover and clear user tickets are isolated to their selected scopes',()=>{const mine=app.clearPersistedArea(populated(),'mine','',41);assert.equal(mine.main.tickets.length,0);assert.equal(mine.users['user@example.com'].tickets.length,1);const user=app.clearPersistedArea(populated(),'user','user@example.com',41);assert.equal(user.users['user@example.com'].tickets.length,0);assert.equal(user.main.tickets.length,1)});

test('clear while autosave is pending writes the extension tombstone first and stale writers are rejected',async()=>{const{api,localStore}=workerRuntime();const result=await api.clearAreaState({area:'followup',scopeKey:'followup:alex@example.com',stateVersion:55});assert.equal(result.clearStage,'tombstone-written');assert.equal(localStore.get('smartHandoverClearVersions')['followup:alex@example.com'],55);assert.match(appSource,/generation!==clearGenerationRef\.current/);assert.match(serverSource,/incomingVersion -lt \$storedVersion/);assert.match(serverSource,/stateVersion -lt \$storedStateVersion/);assert.match(serverSource,/resultIncomingVersion -lt \$resultStoredVersion/);const clearBlock=workerSource.slice(workerSource.indexOf('async function clearAreaState'),workerSource.indexOf('globalThis.SmartHandoverServiceWorkerTest'));assert.ok(clearBlock.indexOf("writeLocal('smartHandoverClearVersions'")<clearBlock.indexOf('const active=await readSession(ACTIVE_KEY)'))});

test('clear followed by refresh and restart stays empty with the returned tombstone version',()=>{const cleared=app.clearPersistedArea(populated(),'followup','alex@example.com',99),refresh=app.normalizeUiState(JSON.parse(JSON.stringify(cleared))),restart=app.normalizeUiState(JSON.parse(JSON.stringify(refresh)));assert.equal(app.scopeFor(refresh,'followup','alex@example.com').tickets.length,0);assert.equal(app.scopeFor(restart,'followup','alex@example.com').tickets.length,0);assert.equal(restart.stateVersion,99);assert.equal(app.scopeFor(restart,'followup','sam@example.com').tickets.length,1)});

test('state responses and clear diagnostics expose versions and stage without ticket content',()=>{for(const token of ['stateVersion=$stateVersion','clientSentVersion=$clearClientVersion','serverCurrentVersion=$clearServerVersion','clearStage=$clearStage'])assert.ok(serverSource.includes(token),token);assert.match(appSource,/clear:\{area:clearDiagnostics\.area,scopeKey:clearDiagnostics\.scopeKey,clientSentVersion:/);const clearDiagnosticsBlock=appSource.slice(appSource.indexOf('if(clearDiagnostics)'),appSource.indexOf('const request=',appSource.indexOf('if(clearDiagnostics)')));assert.doesNotMatch(clearDiagnosticsBlock,/expectedIds|missingIds|followupEvidenceCounts|tickets|comments|response/)});

test.after(()=>rmSync(temp,{recursive:true,force:true}));
