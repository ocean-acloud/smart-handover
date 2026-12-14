import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const root=new URL('../',import.meta.url),read=p=>readFileSync(new URL(p,root),'utf8');
const appSource=read('src/App.tsx'),serverSource=read('server/SmartHandover.ps1');
const temp=mkdtempSync(join(tmpdir(),'v450-')),entry=join(temp,'entry.ts'),bundle=join(temp,'bundle.mjs'),appPath=new URL('src/App.tsx',root).pathname;
writeFileSync(entry,`export {POSTED_MESSAGE_TITLE,DEFAULT_GREETING_TEMPLATE,LEGACY_SMART_DEFAULT_GREETING_TEMPLATE,HANDOVER_DEFAULT_GREETING_TEMPLATE,migrateSavedGreetingTemplate,normalizePostedText,buildTeamsWebhookEnvelopes,buildSimpleTeamsWebhookEnvelopes,buildTeamsWebhookTestEnvelope,validateAdaptiveEnvelopeForPosting,asciiSafeJsonStringify,adaptiveEnvelopeBytes,missingTrustedTicketKeys,trustedRowJiraUrl,tableHtml} from ${JSON.stringify(appPath)};`);
const esbuild='node_modules/@esbuild/win32-x64/esbuild.exe';
execFileSync(esbuild,[entry,'--bundle','--platform=node','--format=esm','--target=node20',`--outfile=${bundle}`],{stdio:'ignore'});
const app=await import(pathToFileURL(bundle).href+'?v='+Date.now());
const ticket=(id,host='trusted.atlassian.net')=>({id,url:`https://${host}/browse/${id}`,summary:`Summary ${id}`});
const row=(id,extra={})=>({caseId:id,ticketUrl:'https://evil.example/browse/EVIL-999',currentAction:'Investigated the issue.',nextAction:'Monitor the result.',pendingOn:'Support',...extra});
const content=envelope=>envelope.attachments[0].content;
const walk=(value,visit)=>{if(value==null)return;visit(value);if(Array.isArray(value))for(const item of value)walk(item,visit);else if(typeof value==='object')for(const item of Object.values(value))walk(item,visit)};
const values=(value,predicate)=>{const found=[];walk(value,item=>{if(predicate(item))found.push(item)});return found};
const expectedUrl=(id,host='trusted.atlassian.net')=>`https://${host}/browse/${id}`;
const markdown=(id,url)=>`[${id.replace(/([\\`*_[\]{}()#+\-.!])/g,'\\$1')}](${url})`;

function assertNoSmartAndHasHandover(payload){const json=JSON.stringify(payload);assert.doesNotMatch(json,/\bSmart\b/i);assert.match(json,/Handover/)}
function assertStackedLink(envelope,id,url){const container=values(content(envelope).body,item=>item?.type==='Container'&&values(item,x=>x?.type==='TextBlock'&&x.text===markdown(id,url)).length)[0];assert.ok(container,`missing stacked container for ${id}`);assert.deepEqual(container.selectAction,{type:'Action.OpenUrl',url})}
function assertTableLink(envelope,id,url){const table=values(content(envelope).body,item=>item?.type==='Table')[0];assert.ok(table);const dataRow=table.rows.find(item=>item.cells?.[0]?.items?.[0]?.text===markdown(id,url));assert.ok(dataRow,`missing Table row for ${id}`);assert.equal(dataRow.cells[0].items[0].weight,'Bolder');assert.deepEqual(dataRow.cells[0].selectAction,{type:'Action.OpenUrl',url});const fallback=table.fallback.items.find(item=>item.type==='ColumnSet'&&item.columns?.[0]?.items?.[0]?.text===markdown(id,url));assert.ok(fallback,`missing ColumnSet fallback for ${id}`);assert.deepEqual(fallback.selectAction,{type:'Action.OpenUrl',url})}
function assertSimpleLink(envelope,id,url){const block=values(content(envelope).body,item=>item?.type==='TextBlock'&&item.text===markdown(id,url))[0];assert.ok(block,`missing simple-card link for ${id}`);assert.equal(block.weight,'Bolder')}

async function postAsciiPayloadsToStrictUtf8Mock(payloads){
 const received=[];
 const server=http.createServer((request,response)=>{const chunks=[];request.on('data',chunk=>chunks.push(chunk));request.on('end',()=>{try{const bytes=Buffer.concat(chunks);assert.equal(request.headers['content-type'],'application/json; charset=utf-8');assert.notDeepEqual([...bytes.subarray(0,3)],[0xef,0xbb,0xbf]);const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);assert.ok([...bytes].every(byte=>byte<128),'wire payload must be pure ASCII after JSON escaping');received.push(JSON.parse(text));response.writeHead(200,{'Content-Type':'application/json; charset=utf-8'});response.end('{"ok":true}')}catch(error){response.writeHead(400);response.end(String(error?.message||error))}})});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const {port}=server.address();
 try{for(const payload of payloads){const body=app.asciiSafeJsonStringify(payload);await new Promise((resolve,reject)=>{const request=http.request({host:'127.0.0.1',port,path:'/',method:'POST',headers:{'Content-Type':'application/json; charset=utf-8','Content-Length':Buffer.byteLength(body,'utf8')}},response=>{const chunks=[];response.on('data',chunk=>chunks.push(chunk));response.on('end',()=>response.statusCode===200?resolve():reject(new Error(Buffer.concat(chunks).toString()))) });request.on('error',reject);request.end(Buffer.from(body,'utf8'))})}}finally{await new Promise(resolve=>server.close(resolve))}
 return received
}

test('posted text normalizes dangerous whitespace while preserving international characters',()=>{
 const input='Hi\u00a0\u202f Team\u200b\u200c\u200d\ufeff  café tiếng Việt 中文 😀';
 assert.equal(app.normalizePostedText(input),'Hi Team café tiếng Việt 中文 😀');
 const [card]=app.buildTeamsWebhookEnvelopes([row('MSS-1',{currentAction:'Curly “quote” – café',nextAction:'Tiếng Việt 中文 😀'})],[ticket('MSS-1')],input,'stacked');
 const wire=app.asciiSafeJsonStringify(card);assert.doesNotMatch(wire,/[^\x00-\x7f]/);assert.match(wire,/\\u00e9/);assert.match(wire,/\\ud83d\\ude00/i);const restored=JSON.parse(wire);assert.match(JSON.stringify(restored),/Hi Team café tiếng Việt 中文 😀/);assert.doesNotMatch(JSON.stringify(restored),/[\u00a0\u202f\u200b\u200c\u200d\ufeff]/)
});

test('Stacked, Table, fallback, simple retry, test and legacy HTML use only trusted synchronized Jira links',()=>{
 const tickets=[ticket('MSS-2068'),ticket('OIT-1593')],rows=[row('MSS-2068'),row('OIT-1593')];
 assert.equal(app.trustedRowJiraUrl(rows[0],tickets),expectedUrl('MSS-2068'));assert.notEqual(app.trustedRowJiraUrl(rows[0],tickets),rows[0].ticketUrl);
 const [stacked]=app.buildTeamsWebhookEnvelopes(rows,tickets,'Hello','stacked'),[table]=app.buildTeamsWebhookEnvelopes(rows,tickets,'Hello','table'),[simple]=app.buildSimpleTeamsWebhookEnvelopes(rows,tickets,'Hello');
 for(const id of ['MSS-2068','OIT-1593']){const url=expectedUrl(id);assertStackedLink(stacked,id,url);assertTableLink(table,id,url);assertSimpleLink(simple,id,url)}
 const testCard=app.buildTeamsWebhookTestEnvelope('stacked',rows[1],tickets);assertStackedLink(testCard,'OIT-1593',expectedUrl('OIT-1593'));
 const html=app.tableHtml(rows,tickets);for(const id of ['MSS-2068','OIT-1593'])assert.match(html,new RegExp(`href="${expectedUrl(id)}"`));assert.doesNotMatch(html,/evil\.example/)
});

test('missing or invalid trusted Jira links remain plain text and are listed for review',()=>{
 const rows=[row('MSS-1'),row('BAD KEY'),row('OIT-2')],tickets=[ticket('MSS-1'),{id:'OIT-2',url:'https://evil.example/browse/OIT-2'}];
 assert.deepEqual(app.missingTrustedTicketKeys(rows,tickets),['BAD KEY','OIT-2']);const [card]=app.buildTeamsWebhookEnvelopes(rows,tickets,'','stacked');
 assert.doesNotMatch(JSON.stringify(card),/evil\.example/);assert.ok(values(card,item=>item?.type==='TextBlock'&&item.text==='BAD KEY').length);assert.match(appSource,/missingTicketLinks\.join\('\, '\)/)
});

test('split numbered messages preserve every trusted key link and container OpenUrl action',()=>{
 const rows=Array.from({length:72},(_,index)=>{const prefix=index%2?'OIT':'MSS',id=`${prefix}-${3000+index}`;return row(id,{currentAction:'A'.repeat(1500),nextAction:'B'.repeat(1500)})}),tickets=rows.map(item=>ticket(item.caseId)),cards=app.buildTeamsWebhookEnvelopes(rows,tickets,'Handover','stacked');assert.ok(cards.length>1);
 for(const item of rows){const url=expectedUrl(item.caseId),matches=cards.filter(card=>values(card,node=>node?.selectAction?.type==='Action.OpenUrl'&&node.selectAction.url===url).length>0);assert.equal(matches.length,1,`${item.caseId} link count`);assertStackedLink(matches[0],item.caseId,url)}
});

test('all built-in posted payload variants remove Smart but retain Handover',()=>{
 const rows=[row('MSS-1')],tickets=[ticket('MSS-1')],payloads=[...app.buildTeamsWebhookEnvelopes(rows,tickets,'','stacked'),...app.buildTeamsWebhookEnvelopes(rows,tickets,'','table'),...app.buildSimpleTeamsWebhookEnvelopes(rows,tickets,''),...app.buildTeamsWebhookEnvelopes(rows,tickets,'Smart Handover custom greeting','stacked'),app.buildTeamsWebhookTestEnvelope('stacked',rows[0],tickets)];
 const splitRows=Array.from({length:60},(_,index)=>row(`MSS-${5000+index}`,{currentAction:'A'.repeat(1800),nextAction:'B'.repeat(1800)})),splitTickets=splitRows.map(item=>ticket(item.caseId));payloads.push(...app.buildTeamsWebhookEnvelopes(splitRows,splitTickets,'','stacked'));for(const payload of payloads)assertNoSmartAndHasHandover(payload);
 const route=serverSource.slice(serverSource.indexOf("if($path -eq '/api/teams/test'"),serverSource.indexOf("if($path -eq '/api/tickets'"));assert.doesNotMatch(route,/source='Smart Handover'|<p>Smart Handover/);assert.match(route,/source='Handover'/)
});

test('saved greeting migration changes only the exact legacy default and preserves custom greetings',()=>{
 assert.equal(app.migrateSavedGreetingTemplate(app.LEGACY_SMART_DEFAULT_GREETING_TEMPLATE),app.HANDOVER_DEFAULT_GREETING_TEMPLATE);assert.equal(app.migrateSavedGreetingTemplate('Smart Handover - my custom greeting'),'Smart Handover - my custom greeting');assert.equal(app.migrateSavedGreetingTemplate(app.DEFAULT_GREETING_TEMPLATE),app.DEFAULT_GREETING_TEMPLATE)
});

test('strict UTF-8 mock accepts actual ASCII wire payloads for every required scenario',async()=>{
 const international='Hi\u00a0Team café tiếng Việt 中文 😀',baseRows=[row('MSS-1',{currentAction:'Curly “quote” – café',nextAction:'Tiếng Việt 中文 😀'})],baseTickets=[ticket('MSS-1')],payloads=[];
 payloads.push(...app.buildTeamsWebhookEnvelopes(baseRows,baseTickets,international,'stacked'));payloads.push(...app.buildTeamsWebhookEnvelopes(baseRows,baseTickets,international,'table'));payloads.push(...app.buildSimpleTeamsWebhookEnvelopes(baseRows,baseTickets,international));payloads.push(app.buildTeamsWebhookTestEnvelope('stacked',baseRows[0],baseTickets));
 const splitRows=Array.from({length:65},(_,index)=>row(`OIT-${7000+index}`,{currentAction:`${international} ${'A'.repeat(1500)}`,nextAction:'B'.repeat(1500)})),splitTickets=splitRows.map(item=>ticket(item.caseId));const split=app.buildTeamsWebhookEnvelopes(splitRows,splitTickets,international,'stacked');assert.ok(split.length>1);payloads.push(...split);
 const received=await postAsciiPayloadsToStrictUtf8Mock(payloads);assert.equal(received.length,payloads.length);for(const payload of received){assertNoSmartAndHasHandover(payload);app.validateAdaptiveEnvelopeForPosting(payload)}
});

test('packaged PowerShell transport writes explicit UTF-8 bytes without BOM and exposes content-free encoding diagnostics',()=>{
 for(const token of ["New-Object Text.UTF8Encoding($false,$true)",'ConvertTo-AsciiJson','Get-NonAsciiJsonDiagnostics',"-ContentType 'application/json; charset=utf-8'",'-Body $bytes',"bodyEncoding='utf-8-no-bom'",'wireAsciiEscaped=$true','nonAsciiCharacterCount','nonAsciiCodePoints','firstNonAsciiByteIndex','PostingTransportOnly'])assert.ok(serverSource.includes(token),token);
 assert.match(serverSource,/Invoke-WebRequest -Uri \$uri -Method Post/);assert.doesNotMatch(serverSource,/HttpWebRequest|WebRequest\]::Create/);assert.match(serverSource,/StreamReader\(\$request\.InputStream,\$script:Utf8NoBom/);assert.equal([...serverSource].filter(char=>char.charCodeAt(0)>127).length,0)
});

test.after(()=>rmSync(temp,{recursive:true,force:true}));
