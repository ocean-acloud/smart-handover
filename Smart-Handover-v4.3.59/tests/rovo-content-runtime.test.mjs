import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const root=new URL('../',import.meta.url);
const parserSource=readFileSync(new URL('browser-extension/rovo-response-parser.js',root),'utf8');
const contentSource=readFileSync(new URL('browser-extension/rovo-content.js',root),'utf8');

function loadRuntime(){
 const listeners=[];
 class FakeElement {}
 const documentElement={};
 const document={documentElement,body:{innerText:'',textContent:''},querySelector:()=>null,querySelectorAll:()=>[]};
 const context={
  console,setTimeout,clearTimeout,queueMicrotask,URL,JSON,Map,Set,Promise,Error,Object,Array,String,Number,Boolean,RegExp,Date,Math,
  document,location:{href:'https://example.atlassian.net/',hostname:'example.atlassian.net',pathname:'/'},history:{pushState(){},replaceState(){}},
  Element:FakeElement,HTMLElement:FakeElement,HTMLTextAreaElement:class extends FakeElement{},HTMLInputElement:class extends FakeElement{},Node:{DOCUMENT_POSITION_FOLLOWING:4},
  InputEvent:class{},Event:class{},KeyboardEvent:class{},getComputedStyle:()=>({display:'block',visibility:'visible'}),addEventListener(){},removeEventListener(){},
  chrome:{runtime:{onMessage:{addListener(fn){listeners.push(fn)}},sendMessage:()=>Promise.resolve({})}}
 };
 context.globalThis=context;
 vm.createContext(context);
 vm.runInContext(`'use strict';\n${parserSource}` ,context,{filename:'rovo-response-parser.js'});
 vm.runInContext(`'use strict';\n${contentSource}` ,context,{filename:'rovo-content.js'});
 return {context,listeners};
}

function startDetector(context,{requestId='request-1',mode='followup',expectedCaseIds=['A-1'],getCandidates,getFallbackCandidates=()=>[],readCandidate=node=>node.value,quietPeriodMs=12,timeoutMs=120,isStreaming=()=>false,setTimer=setTimeout,clearTimer=clearTimeout}){
 const observers=[];
 class Observer{constructor(callback){this.callback=callback;this.disconnected=false;observers.push(this)}observe(node){this.node=node}disconnect(){this.disconnected=true}trigger(){if(!this.disconnected)this.callback([])}}
 const detector=context.SmartHandoverRovoContentTest.createResultDetector({
   requestId,job:{requestId,mode,expectedCaseIds,prompt:'unique prompt that is not in the result'},before:new Set(),collectCandidates:getCandidates,collectFallbackCandidates:getFallbackCandidates,readCandidate,
   isCandidateStreaming:isStreaming,observerFactory:callback=>new Observer(callback),checkSignIn:()=>false,getRovoError:()=>'',quietPeriodMs,timeoutMs,now:()=>Date.now(),setTimer,clearTimer
 });
 return {detector,observers};
}

const followupPayload=JSON.stringify({followups:[{colleagueId:'C1',colleagueName:'Colleague',tickets:[{caseId:'A-1',contribution:'Added a supported Jira update.',currentStatus:'In Progress with current context recorded.',nextAction:'The assigned owner should verify the documented handback.'}]}]});
const handoverPayload=JSON.stringify({rows:[{caseId:'A-1',currentAction:'Current',nextAction:'Next',pendingOn:'Owner'}]});

test('actual strict-mode content script initializes detector without undeclared candidate globals',async()=>{
 const {context}=loadRuntime();assert.ok(context.SmartHandoverRovoContentTest);
 const {detector}=startDetector(context,{getCandidates:()=>[],timeoutMs:20});
 await assert.rejects(detector.promise,error=>error.phase==='timeout'&&!/responseCandidates is not defined/.test(error.message));
});

test('actual detector captures a successful colleague follow-up',async()=>{
 const {context}=loadRuntime();const node={value:followupPayload};const {detector}=startDetector(context,{getCandidates:()=>[node]});
 assert.equal(await detector.promise,followupPayload);
});

test('actual detector captures a successful handover with the shared state machine',async()=>{
 const {context}=loadRuntime();const node={value:handoverPayload};const {detector}=startDetector(context,{mode:'mine',getCandidates:()=>[node]});
 assert.equal(await detector.promise,handoverPayload);
});

test('complete handover survives replacement of the original assistant node',async()=>{
 const {context}=loadRuntime();let candidates=[{value:'{"rows":[{"caseId":"A-1","currentAction":"Current"}]}'}];const {detector,observers}=startDetector(context,{mode:'mine',getCandidates:()=>candidates,quietPeriodMs:15,timeoutMs:180});
 await new Promise(resolve=>setTimeout(resolve,5));const original=candidates[0],replacement={value:handoverPayload};candidates=[replacement];observers[0].trigger();
 assert.equal(await detector.promise,handoverPayload);assert.ok(observers.some(observer=>observer.node===original));assert.ok(observers.some(observer=>observer.node===replacement));
});

test('nested descendant visible text is parsed as one complete handover result',async()=>{
 const {context}=loadRuntime();const node={children:[{text:'{"rows":['},{text:'{"caseId":"A-1","currentAction":"Current",'},{text:'"nextAction":"Next","pendingOn":"Owner"}]}'}]};
 const readCandidate=value=>value.children.map(child=>child.text).join('');const {detector}=startDetector(context,{mode:'mine',getCandidates:()=>[node],readCandidate});
 assert.equal(await detector.promise,handoverPayload);
});

test('document fallback captures complete handover rendered outside structural selectors',async()=>{
 const {context}=loadRuntime();const fallback={node:{},text:'Rendered elsewhere\n'+handoverPayload,source:'document-fallback'};const {detector}=startDetector(context,{mode:'mine',getCandidates:()=>[],getFallbackCandidates:()=>[fallback]});
 assert.equal(await detector.promise,handoverPayload);
});

test('generic stale indicators do not block a valid stable document fallback handover',async()=>{
 const {context}=loadRuntime();const fallback={node:{},text:handoverPayload,source:'document-fallback'};const {detector}=startDetector(context,{mode:'mine',getCandidates:()=>[],getFallbackCandidates:()=>[fallback],isStreaming:()=>true});
 assert.equal(await detector.promise,handoverPayload);
});

test('DOM mutation and virtualization replace the selected node and rebind observation',async()=>{
 const {context}=loadRuntime();let candidates=[{value:'{"followups":[{"tickets":[]}]}'}];const {detector,observers}=startDetector(context,{getCandidates:()=>candidates,quietPeriodMs:15,timeoutMs:150});
 await new Promise(resolve=>setTimeout(resolve,5));const firstBound=observers.some(observer=>observer.node===candidates[0]);
 const replacement={value:followupPayload};candidates=[replacement];observers[0].trigger();
 assert.equal(await detector.promise,followupPayload);assert.equal(firstBound,true);assert.ok(observers.some(observer=>observer.node===replacement));
});

test('cancellation stops the active detector and rejects late completion',async()=>{
 const {context}=loadRuntime();let candidates=[];const {detector,observers}=startDetector(context,{getCandidates:()=>candidates,timeoutMs:200});
 detector.cancel();await assert.rejects(detector.promise,error=>error.phase==='cancelled');candidates=[{value:followupPayload}];for(const observer of observers)observer.trigger();await new Promise(resolve=>setTimeout(resolve,20));assert.ok(observers.every(observer=>observer.disconnected));
});

test('timeout diagnostics are stage-specific and contain no response content',async()=>{
 const {context}=loadRuntime();const {detector}=startDetector(context,{expectedCaseIds:['A-1','A-2'],getCandidates:()=>[{value:'{"followups":[{"tickets":[{"caseId":"A-1"}]}]}'}],timeoutMs:25});
 await assert.rejects(detector.promise,error=>/Candidate containers: 1/.test(error.message)&&/Valid JSON seen: yes/.test(error.message)&&/Missing expected Case IDs: A-2/.test(error.message)&&!/followups/.test(error.message));
});

test('candidate state is isolated between concurrent requests',async()=>{
 const {context}=loadRuntime();const a=JSON.stringify({followups:[{tickets:[{caseId:'A-1',contribution:'Help A',currentStatus:'Status A',nextAction:'Owner action A'}]}]}),b=JSON.stringify({followups:[{tickets:[{caseId:'B-1',contribution:'Help B',currentStatus:'Status B',nextAction:'Owner action B'}]}]});
 const first=startDetector(context,{requestId:'first',expectedCaseIds:['A-1'],getCandidates:()=>[{value:a}]}).detector;
 const second=startDetector(context,{requestId:'second',expectedCaseIds:['B-1'],getCandidates:()=>[{value:b}]}).detector;
 const results=await Promise.all([first.promise,second.promise]);assert.deepEqual(results.map(value=>JSON.parse(value).followups[0].tickets[0].caseId),['A-1','B-1']);
});

test('twenty completed generation detectors release every request observer and timer owner',async()=>{
 const {context}=loadRuntime(),activeTimers=new Set();
 const trackedSet=(callback,delay)=>{const id=setTimeout(()=>{activeTimers.delete(id);callback()},delay);activeTimers.add(id);return id},trackedClear=id=>{activeTimers.delete(id);clearTimeout(id)};
 for(let index=0;index<20;index++){
  const node={value:followupPayload},run=startDetector(context,{requestId:`cycle-${index}`,getCandidates:()=>[node],quietPeriodMs:2,timeoutMs:80,setTimer:trackedSet,clearTimer:trackedClear});
  assert.equal(await run.detector.promise,followupPayload);
  assert.ok(run.observers.length>=2,`cycle ${index} did not create both document and response observers`);
  assert.ok(run.observers.every(observer=>observer.disconnected),`cycle ${index} retained an observer after completion`);
  assert.equal(activeTimers.size,0,`cycle ${index} retained a timer after completion`);
 }
});
