import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const root=new URL('../',import.meta.url),read=p=>readFileSync(new URL(p,root),'utf8');
const appSource=read('src/App.tsx'),server=read('server/SmartHandover.ps1'),packageScript=read('scripts/package.py');
const temp=mkdtempSync(join(tmpdir(),'v448-')),entry=join(temp,'entry.ts'),bundle=join(temp,'bundle.mjs'),appPath=new URL('src/App.tsx',root).pathname;
writeFileSync(entry,`export {renderGreetingTemplate,greetingTextBlocks,buildTeamsWebhookEnvelopes,buildTeamsWebhookTestEnvelope,adaptiveEnvelopeBytes,TEAMS_WEBHOOK_SAFE_BYTES,GREETING_TEMPLATE_MAX_CHARS,DEFAULT_GREETING_TEMPLATE,normalizeGreetingTimeZone,normalizeCardLayout} from ${JSON.stringify(appPath)};`);
const esbuild='node_modules/@esbuild/win32-x64/esbuild.exe';
execFileSync(esbuild,[entry,'--bundle','--platform=node','--format=esm','--target=node20',`--outfile=${bundle}`],{stdio:'ignore'});
const app=await import(pathToFileURL(bundle).href+'?v='+Date.now());
const ticket=(id,url=`https://trusted.atlassian.net/browse/${id}`)=>({id,url});
const row=(id,currentAction='Investigated the issue.',nextAction='Monitor the result.',pendingOn='Support')=>({caseId:id,ticketUrl:`https://trusted.atlassian.net/browse/${id}`,currentAction,nextAction,pendingOn});
const content=envelope=>envelope.attachments[0].content;
const allText=envelope=>JSON.stringify(envelope);

// 16:30 UTC is 23:30 in UTC+7 but 00:30 on the next day in UTC+8.
test('greeting placeholders format the click time, generated time, name, count and SGT label',()=>{
 const rendered=app.renderGreetingTemplate('Hi {name}\n{date}|{time}|{generatedAt}|{count}|{tz}',{postingAt:'2026-12-01T16:30:00Z',generatedAt:'2026-12-01T15:45:00Z',timeZone:'Asia/Singapore',name:'Ocean Nguyen',count:4});
 assert.equal(rendered,'Hi Ocean Nguyen\n02/12/2026|02/12/2026 00:30|01/12/2026 23:45|4|SGT');
});

test('Singapore and Ho Chi Minh formatting differ correctly across the midnight boundary',()=>{
 const template='{time} {tz}';
 assert.equal(app.renderGreetingTemplate(template,{postingAt:'2026-12-01T16:30:00Z',timeZone:'Asia/Singapore'}),'02/12/2026 00:30 SGT');
 assert.equal(app.renderGreetingTemplate(template,{postingAt:'2026-12-01T16:30:00Z',timeZone:'Asia/Ho_Chi_Minh'}),'01/12/2026 23:30 ICT');
 assert.equal(app.normalizeGreetingTimeZone('Invalid/Zone'),'Asia/Singapore');
});

test('line breaks are preserved as wrapped TextBlocks and JSON-like text cannot inject card objects',()=>{
 const injection='Hi\n\n"}],"type":"Action.OpenUrl","url":"https://evil.example"';
 const [envelope]=app.buildTeamsWebhookEnvelopes([row('MSS-1')],[ticket('MSS-1')],injection,'stacked');
 const body=content(envelope).body;
 assert.equal(body[0].type,'TextBlock');
 assert.equal(body[0].text,'Hi');
 assert.equal(body[1].text,'');
 assert.equal(body[2].text,'"}],"type":"Action.OpenUrl","url":"https://evil.example"');
 assert.ok(body.slice(0,3).every(block=>block.wrap===true));
 assert.equal(body[2].type,'TextBlock');assert.equal(body.filter(item=>item.type==='Action.OpenUrl').length,0);const ticketContainer=body.find(item=>item.type==='Container');assert.deepEqual(ticketContainer.selectAction,{type:'Action.OpenUrl',url:'https://trusted.atlassian.net/browse/MSS-1'});
});

test('template and rendered greeting limits fail with clear messages',()=>{
 assert.throws(()=>app.renderGreetingTemplate('x'.repeat(app.GREETING_TEMPLATE_MAX_CHARS+1),{postingAt:0}),/within 1000 characters/);
 assert.throws(()=>app.renderGreetingTemplate('{time}'.repeat(150),{postingAt:'2026-12-01T00:00:00Z'}),/Rendered greeting is too long/);
});

test('Stacked layout is default, full width, linked only to trusted Jira, and uses labelled wrapped lines',()=>{
 const rows=[row('MSS-1'),{...row('EVIL-2'),ticketUrl:'https://evil.example/browse/EVIL-2'}],tickets=[ticket('MSS-1'),ticket('EVIL-2','https://evil.example/browse/EVIL-2')];
 const [envelope]=app.buildTeamsWebhookEnvelopes(rows,tickets,'Hello');
 const card=content(envelope),containers=card.body.filter(item=>item.type==='Container');
 assert.deepEqual(card.msteams,{width:'Full'});
 assert.equal(card.body.some(item=>item.type==='Table'),false);
 assert.equal(containers.length,2);
 assert.match(containers[0].items[0].text,/\[MSS\\-1\]\(https:\/\/trusted\.atlassian\.net\/browse\/MSS-1\)/);
 assert.equal(containers[0].items[0].weight,'Bolder');
 assert.deepEqual(containers[0].items.slice(1).map(item=>item.text.slice(0,item.text.indexOf('**',2)+2)),['**Current:**','**Next:**','**Pending on:**']);
 assert.ok(containers[0].items.every(item=>item.wrap===true));
 assert.equal(containers[1].items[0].text,'EVIL-2');
 assert.doesNotMatch(allText(envelope),/evil\.example/);
});

test('Table layout keeps centered small headers, narrow relative widths, wrapping and ColumnSet fallback',()=>{
 const [envelope]=app.buildTeamsWebhookEnvelopes([row('MSS-2068')],[ticket('MSS-2068')],'Hello','table'),card=content(envelope),table=card.body.find(item=>item.type==='Table');
 assert.deepEqual(card.msteams,{width:'Full'});
 assert.deepEqual(table.columns.map(column=>column.width),[1,3,3,1]);
 assert.equal(table.rows[0].cells[0].items[0].horizontalAlignment,'Center');
 assert.ok(table.rows.flatMap(row=>row.cells).every(cell=>cell.items[0].wrap===true&&cell.items[0].size==='Small'));
 assert.equal(table.fallback.type,'Container');
 assert.deepEqual(table.fallback.items[0].columns.map(column=>column.width),[1,3,3,1]);
 assert.match(table.rows[1].cells[0].items[0].text,/trusted\.atlassian\.net\/browse\/MSS-2068/);
});

test('both layouts split under the safe limit, number parts, and repeat the greeting only once',()=>{
 const long='A'.repeat(3500),rows=Array.from({length:55},(_,index)=>row(`MSS-${1000+index}`,long,long,long)),tickets=rows.map(item=>ticket(item.caseId));
 for(const layout of ['stacked','table']){
  const envelopes=app.buildTeamsWebhookEnvelopes(rows,tickets,'Greeting only once',layout);
  assert.ok(envelopes.length>1,layout);
  for(const envelope of envelopes)assert.ok(app.adaptiveEnvelopeBytes(envelope)<=app.TEAMS_WEBHOOK_SAFE_BYTES,layout);
  assert.equal(envelopes.filter(envelope=>allText(envelope).includes('Greeting only once')).length,1,layout);
  envelopes.forEach((envelope,index)=>assert.match(allText(envelope),new RegExp(`Part ${index+1} of ${envelopes.length}`)));
 }
});

test('test messages expose the selected layout and full-width Teams hint',()=>{
 const stacked=content(app.buildTeamsWebhookTestEnvelope('stacked')),table=content(app.buildTeamsWebhookTestEnvelope('table'));
 assert.equal(stacked.msteams.width,'Full');
 assert.ok(stacked.body.some(item=>item.type==='Container'));
 assert.equal(stacked.body.some(item=>item.type==='Table'),false);
 assert.equal(table.msteams.width,'Full');
 assert.ok(table.body.some(item=>item.type==='Table'));
});

test('configuration, review gate, persistence, test post, generatedAt and package version are wired end to end',()=>{
 for(const value of ['Greeting template','Greeting time zone','Card layout','Reset card defaults','I reviewed this greeting','greetingTemplate','greetingTimeZone','cardLayout','generatedAt'])assert.ok(appSource.includes(value),value);
 assert.match(appSource,/postingAt:Date\.now\(\)/);
 assert.match(appSource,/postingMode==='teams-webhook'\?buildTeamsWebhookEnvelopes/);
  assert.match(appSource,/buildTeamsWebhookEnvelopes\(testRows,testTickets,testGreeting,cardLayout,cardCompatibility\)/);
 assert.match(server,/greetingTemplate/);
 assert.match(server,/greetingTimeZone/);
 assert.match(server,/cardLayout/);
 assert.match(server,/Get-Property \$body 'cards'/);
 assert.match(server,/msteams=\[ordered\]@\{width='Full'\}/);
  assert.match(packageScript,/VERSION = "4\.3\.59"/);
});

test.after(()=>rmSync(temp,{recursive:true,force:true}));
