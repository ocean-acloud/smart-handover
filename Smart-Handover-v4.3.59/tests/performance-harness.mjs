import {createServer as createHttpServer} from 'node:http';
import {createServer as createHttpsServer} from 'node:https';
import {mkdtempSync,rmSync,cpSync,readFileSync,writeFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn,spawnSync,execFileSync} from 'node:child_process';

const root=resolve(process.argv[2]);
const out=resolve(process.argv[3]||join(root,'perf-result.json'));
const browser='/usr/bin/microsoft-edge';
if(!existsSync(browser))throw new Error('Microsoft Edge is not installed');
const temp=mkdtempSync(join(tmpdir(),'smart-handover-perf-'));
const stage=join(temp,'dist'),extension=join(temp,'browser-extension'),profile=join(temp,'profile');
cpSync(join(root,'dist'),stage,{recursive:true});cpSync(join(root,'browser-extension'),extension,{recursive:true});
const manifestPath=join(extension,'manifest.json'),manifest=JSON.parse(readFileSync(manifestPath,'utf8'));
manifest.host_permissions=manifest.host_permissions.map(x=>x.replace('127.0.0.1:4317','127.0.0.1:14318'));
manifest.content_scripts=manifest.content_scripts.map(item=>({...item,matches:item.matches.map(x=>x.replace('127.0.0.1:4317','127.0.0.1:14318'))}));
writeFileSync(manifestPath,JSON.stringify(manifest));
const cert=join(temp,'cert.pem'),key=join(temp,'key.pem');
const openssl=spawnSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-subj','/CN=example.atlassian.net','-keyout',key,'-out',cert,'-days','1'],{encoding:'utf8'});if(openssl.status!==0)throw new Error(openssl.stderr);
const appServer=createHttpServer((req,res)=>{const url=new URL(req.url,'http://127.0.0.1:14318');const file=url.pathname==='/'?join(stage,'index.html'):join(stage,url.pathname.replace(/^\//,''));if(!file.startsWith(stage)||!existsSync(file)){res.statusCode=404;res.end('not found');return}res.setHeader('content-type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html');res.end(readFileSync(file))});
const current={accountId:'ocean-id',displayName:'Ocean Nguyen',emailAddress:'ocean@example.com',timeZone:'Asia/Singapore'},colleague={accountId:'alex-id',displayName:'Alex Colleague',emailAddress:'alex@example.com'};
const issues=Array.from({length:28},(_,i)=>({key:`BENCH-${i+1}`,fields:{summary:`Benchmark ${i+1}`,status:{name:'In Progress'},updated:'2026-11-28T10:00:00+08:00',priority:{name:'Medium'},resolution:null,assignee:{accountId:'other-id',displayName:'Other'},reporter:{accountId:'alex-id',displayName:'Alex Colleague'}}}));
let requestCount=0;
const jiraServer=createHttpsServer({key:readFileSync(key),cert:readFileSync(cert)},(req,res)=>{requestCount++;const url=new URL(req.url,'https://example.atlassian.net:18444');res.setHeader('content-type','application/json');if(url.pathname.endsWith('/myself'))return res.end(JSON.stringify(current));if(url.pathname.includes('/user/search'))return res.end(JSON.stringify([colleague]));if(url.pathname.endsWith('/search/jql'))return res.end(JSON.stringify({issues,nextPageToken:'',isLast:true}));if(url.pathname.endsWith('/comment'))return res.end(JSON.stringify({comments:[],total:0,isLast:true}));if(url.pathname.endsWith('/worklog'))return res.end(JSON.stringify({worklogs:[],total:0,isLast:true}));if(url.searchParams.get('expand')==='changelog'||url.pathname.endsWith('/changelog'))return res.end(JSON.stringify(url.pathname.endsWith('/changelog')?{values:[],total:0,isLast:true}:{changelog:{histories:[]}}));res.statusCode=404;res.end('{}')});
const listen=(server,port)=>new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve)}),close=server=>new Promise(resolve=>server.close(resolve));
function sleep(ms){return new Promise(r=>setTimeout(r,ms))}
function rssTree(rootPid){const rows=execFileSync('ps',['-eo','pid=,ppid=,rss='],{encoding:'utf8'}).trim().split(/\n/).map(x=>x.trim().split(/\s+/).map(Number));const children=new Map();for(const [pid,ppid,rss] of rows){if(!children.has(ppid))children.set(ppid,[]);children.get(ppid).push([pid,rss])}let total=0,count=0,queue=[rootPid],seen=new Set();while(queue.length){const pid=queue.pop();if(seen.has(pid))continue;seen.add(pid);const row=rows.find(x=>x[0]===pid);if(row){total+=row[2];count++}for(const [child] of children.get(pid)||[])queue.push(child)}return{rssMiB:Number((total/1024).toFixed(1)),processes:count}}
async function getJson(url){const r=await fetch(url);return r.json()}
let seq=0,pending=new Map(),ws;
function call(method,params={}){const id=++seq;ws.send(JSON.stringify({id,method,params}));return new Promise((resolve,reject)=>pending.set(id,{resolve,reject}))}
async function waitFor(fn,timeout=15000){const end=Date.now()+timeout;while(Date.now()<end){try{const v=await fn();if(v)return v}catch{}await sleep(50)}throw new Error('timeout')}
await listen(appServer,14318);await listen(jiraServer,18444);
const started=Date.now();
const edge=spawn(browser,['--headless=new','--disable-gpu','--no-sandbox','--ignore-certificate-errors','--no-proxy-server','--host-resolver-rules=MAP example.atlassian.net 127.0.0.1','--disable-extensions-except='+extension,'--load-extension='+extension,'--user-data-dir='+profile,'--remote-debugging-port=9226','http://127.0.0.1:14318/'],{stdio:['ignore','ignore','ignore']});
try{
 const target=await waitFor(async()=>{const list=await getJson('http://127.0.0.1:9226/json/list');return list.find(x=>x.type==='page'&&x.url.startsWith('http://127.0.0.1:14318'))});
 ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject});ws.onmessage=event=>{const msg=JSON.parse(event.data);if(msg.id&&pending.has(msg.id)){const p=pending.get(msg.id);pending.delete(msg.id);msg.error?p.reject(new Error(msg.error.message)):p.resolve(msg.result)}};
 await call('Runtime.enable');
 await waitFor(async()=>{const r=await call('Runtime.evaluate',{expression:`document.querySelector('h1')?.textContent==='Smart Handover'`,returnByValue:true});return r.result.value});
 const pageReadyMs=Date.now()-started;await sleep(800);const coldIdle=rssTree(edge.pid);
 const expression=`new Promise((resolve,reject)=>{const requestId='bench-'+Date.now()+'-'+Math.random();const timer=setTimeout(()=>{removeEventListener('message',handler);reject(new Error('sync timeout'))},30000);function handler(event){const m=event.data;if(event.source===window&&m&&m.source==='smart-handover-extension'&&m.requestId===requestId&&(m.type==='JIRA_RESULT'||m.type==='JIRA_ERROR')){clearTimeout(timer);removeEventListener('message',handler);m.type==='JIRA_RESULT'?resolve({count:m.count,jiraRequests:m.diagnostics&&m.diagnostics.jiraRequests}):reject(new Error(m.error||'sync error'))}}addEventListener('message',handler);postMessage({source:'smart-handover-app',type:'START_JIRA_SYNC',requestId,mode:'followup',assigneeEmail:'alex@example.com',siteUrl:'https://example.atlassian.net:18444',followupWindow:{mode:'custom',start:'2026-11-25T17:00:00.000Z',end:'2026-11-29T16:59:00.000Z',timeZone:'Asia/Ho_Chi_Minh'}},location.origin)})`;
 const warmStart=Date.now();await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});const firstSyncMs=Date.now()-warmStart;await call('HeapProfiler.enable');await call('HeapProfiler.collectGarbage');await sleep(800);const idle=rssTree(edge.pid);
 let peak=idle.rssMiB,lastResult=null;const before=requestCount;
 for(let i=0;i<20;i++){const t=Date.now();let sampling=true;const timer=setInterval(()=>{if(sampling)peak=Math.max(peak,rssTree(edge.pid).rssMiB)},25);const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});sampling=false;clearInterval(timer);lastResult=r.result.value;await sleep(30)}
 await call('HeapProfiler.collectGarbage');await sleep(800);const after20=rssTree(edge.pid);
 const appPath=join(stage,'assets','app.js'),appText=readFileSync(appPath,'utf8'),appJs=Buffer.byteLength(appText),initialImports=[...appText.matchAll(/from\s*["']\.\/(chunk-[^"']+\.js)["']/g)].map(match=>match[1]),sharedChunkBytes=initialImports.reduce((sum,name)=>sum+readFileSync(join(stage,'assets',name)).length,0),css=readFileSync(join(stage,'assets','app.css')).length,html=readFileSync(join(stage,'index.html')).length;
 const result={pageReadyMs,coldIdleBrowserAndExtensionRssMiB:coldIdle.rssMiB,idleBrowserAndExtensionRssMiB:idle.rssMiB,peakSyncBrowserAndExtensionRssMiB:peak,after20SyncRssMiB:after20.rssMiB,memoryDeltaAfter20SyncMiB:Number((after20.rssMiB-idle.rssMiB).toFixed(1)),firstSyncMs,jiraRequestsAcross20Syncs:requestCount-before,lastSyncResult:lastResult,initialPageBytes:appJs+sharedChunkBytes+css+html,appJsBytes:appJs,sharedChunkBytes,cssBytes:css,htmlBytes:html,processesIdle:idle.processes,processesAfter20:after20.processes};
 writeFileSync(out,JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
}finally{try{edge.kill('SIGKILL')}catch{};await close(appServer);await close(jiraServer);rmSync(temp,{recursive:true,force:true})}
