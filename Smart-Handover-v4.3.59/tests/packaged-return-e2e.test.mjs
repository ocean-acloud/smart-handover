import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

const root=new URL('../',import.meta.url),parserSource=readFileSync(new URL('browser-extension/rovo-response-parser.js',root),'utf8'),contentSource=readFileSync(new URL('browser-extension/rovo-content.js',root),'utf8'),workerSource=readFileSync(new URL('browser-extension/service-worker.js',root),'utf8');
const requestId='stuck-visible-1234',payload=JSON.stringify({rows:[{caseId:'MSS-1',currentAction:'Current action',nextAction:'Next action',pendingOn:'Owner'}]}),tickets=[{id:'MSS-1',url:'https://trusted.atlassian.net/browse/MSS-1'}];
const temp=mkdtempSync(join(tmpdir(),'smart-handover-e2e-')),entry=join(temp,'entry.ts'),bundle=join(temp,'bundle.mjs'),appPath=new URL('src/App.tsx',root).pathname;
writeFileSync(entry,`export {parseRovoRows,validateImportedRows} from ${JSON.stringify(appPath)};`);const esbuild='node_modules/@esbuild/win32-x64/esbuild.exe';execFileSync(esbuild,[entry,'--bundle','--platform=node','--format=esm','--target=node20',`--outfile=${bundle}`],{stdio:'ignore'});const appFns=await import(pathToFileURL(bundle).href+'?v='+Date.now());

function environment(){
 const store=new Map(),workerListeners={},pageEvents=[],localPosts=[];const ui={stage:'Waiting for response',rows:[],acknowledged:false,cleanupStarted:false};
 const session={async get(key){return{[key]:store.get(key)}},async set(value){for(const[key,item]of Object.entries(value))store.set(key,structuredClone(item))},async remove(key){store.delete(key)}};
 let workerMessage;
 const workerChrome={storage:{session,local:session},tabs:{async get(id){return{id,windowId:20,url:'https://example.atlassian.net/rovo/chat/one',status:'complete'}},query:async()=>[],async sendMessage(id,message){if(message.type==='APP_EVENT'){pageEvents.push(message.event);if(message.event.type==='PIPELINE_STAGE')ui.stage=message.event.stage;if(message.event.type==='RESULT'){ui.stage='Delivering result';const rows=appFns.validateImportedRows(appFns.parseRovoRows(message.event.response),tickets);ui.rows=rows;ui.stage='Preview updated';await new Promise(resolve=>workerMessage({type:'ACK_ROVO_RESULT',requestId}, {tab:{id:1,windowId:1}}, response=>{ui.acknowledged=response.ok;resolve()}));}return{forwarded:true}}return{accepted:true}},onUpdated:{addListener(fn){workerListeners.updated=fn}},onRemoved:{addListener(fn){workerListeners.removed=fn}}},windows:{async get(id){return{id}},async remove(){ui.cleanupStarted=true},create:async()=>({id:20,tabs:[{id:10}]}),onRemoved:{addListener(fn){workerListeners.windowRemoved=fn}}},runtime:{onMessage:{addListener(fn){workerMessage=fn}}},alarms:{create:async()=>{},clear:async()=>{},onAlarm:{addListener(fn){workerListeners.alarm=fn}}}};
 const fetch=async(url,init)=>{localPosts.push(JSON.parse(init.body));return{ok:true,status:200,async json(){return{ok:true,requestId,duplicate:false}}}};
 const workerContext={console,setTimeout,clearTimeout,structuredClone,URL,URLSearchParams,JSON,Map,Set,Promise,Error,Object,Array,String,Number,Boolean,RegExp,Date,Math,fetch,chrome:workerChrome,SmartHandoverResultDeliveryDelays:[0,1,1]};workerContext.globalThis=workerContext;vm.createContext(workerContext);vm.runInContext(`'use strict';\n${workerSource}`,workerContext,{filename:'service-worker.js'});
 const candidate={innerText:payload,textContent:payload,getBoundingClientRect:()=>({width:500,height:200}),querySelector:()=>null,closest:()=>null,compareDocumentPosition:()=>0};class Element{};Object.setPrototypeOf(candidate,Element.prototype);const document={documentElement:{},body:{innerText:'',textContent:'',querySelectorAll:()=>[]},querySelector:()=>null,querySelectorAll(selector){return selector.includes('assistant-message')?[candidate]:[]}};
 const contentChrome={runtime:{onMessage:{addListener(){}},sendMessage(message){return new Promise(resolve=>workerMessage(message,{tab:{id:10,windowId:20}},resolve))}}};const contentContext={console,setTimeout,clearTimeout,queueMicrotask,URL,JSON,Map,Set,Promise,Error,Object,Array,String,Number,Boolean,RegExp,Date,Math,document,location:{href:'https://example.atlassian.net/rovo/chat/one',hostname:'example.atlassian.net',pathname:'/rovo/chat/one'},history:{pushState(){},replaceState(){}},Element,HTMLElement:Element,HTMLTextAreaElement:class extends Element{},HTMLInputElement:class extends Element{},Node:{DOCUMENT_POSITION_FOLLOWING:4},InputEvent:class{},Event:class{},KeyboardEvent:class{},getComputedStyle:()=>({display:'block',visibility:'visible'}),addEventListener(){},removeEventListener(){},chrome:contentChrome,SmartHandoverProvenQuietMs:5,SmartHandoverProvenPollMs:1};contentContext.globalThis=contentContext;vm.createContext(contentContext);vm.runInContext(`'use strict';\n${parserSource}`,contentContext);vm.runInContext(`'use strict';\n${contentSource}`,contentContext,{filename:'rovo-content.js'});
 return{store,ui,pageEvents,localPosts,workerMessage,workerContext,contentContext};
}

async function send(handler,message,sender){return new Promise(resolve=>handler(message,sender,resolve))}

test('exact stuck-after-visible-completion path reaches Preview once through packaged content worker callback and app validation',async()=>{
 const env=environment(),job={requestId,mode:'mine',expectedCaseIds:['MSS-1'],appTabId:1,rovoTabId:10,rovoWindowId:20,workspaceOwnerRequestId:requestId,workspaceConversationOwned:true,pipelineStage:'waiting-response',pipelineDiagnostics:{expectedIds:['MSS-1'],missingIds:['MSS-1']}};await env.workerContext.chrome.storage.session.set({smartHandoverActiveJob:job,smartHandoverRovoTabId:10,smartHandoverRovoWindowId:20});
 const detected=await env.contentContext.SmartHandoverRovoContentTest.waitForProvenHandoverResponse(requestId,{requestId,mode:'mine',expectedCaseIds:['MSS-1'],prompt:'prompt'},new Set());assert.equal(detected,payload);await send(env.workerMessage,{type:'ROVO_EVENT',requestId,event:{type:'RESULT',response:detected,workspaceOwned:true}},{tab:{id:10,windowId:20}});await new Promise(resolve=>setTimeout(resolve,30));
 assert.equal(env.localPosts.length,1);assert.equal(env.localPosts[0].requestId,requestId);assert.equal(env.ui.rows.length,1);assert.equal(env.ui.rows[0].caseId,'MSS-1');assert.equal(env.ui.stage,'preview-updated');assert.equal(env.ui.acknowledged,true);assert.equal(env.pageEvents.filter(event=>event.type==='RESULT').length,1);const active=env.store.get('smartHandoverActiveJob');assert.equal(active.appAcknowledged,true);assert.equal(active.pipelineDiagnostics.cleanupGating,'allowed');assert.equal(env.ui.cleanupStarted,false);
});

test.after(()=>rmSync(temp,{recursive:true,force:true}));
