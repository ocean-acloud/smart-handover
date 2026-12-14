import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

const root=new URL('../',import.meta.url);
const temp=mkdtempSync(join(tmpdir(),'smart-handover-followup-'));
const entry=join(temp,'entry.ts');
const bundle=join(temp,'bundle.mjs');
const appPath=new URL('src/App.tsx',root).pathname;
writeFileSync(entry,`export {parseFollowupBatchResponse,formatColleagueTeamsMessage,jiraCaseCount} from ${JSON.stringify(appPath)};`);
const esbuild='node_modules/@esbuild/win32-x64/esbuild.exe';
execFileSync(esbuild,[entry,'--bundle','--platform=node','--format=esm','--target=node20',`--outfile=${bundle}`],{stdio:'ignore'});
const {parseFollowupBatchResponse,formatColleagueTeamsMessage,jiraCaseCount}=await import(pathToFileURL(bundle).href+'?v='+Date.now());

const tickets=[
 {id:'MSS-2038',url:'https://trusted.atlassian.net/browse/MSS-2038',assignee:'Test preview - me',assigneeAccountId:'smart-handover-test-preview-me',followupRecipientId:'smart-handover-test-preview-me',followupRecipientName:'Test preview - me'},
 {id:'MSS-2034',url:'https://trusted.atlassian.net/browse/MSS-2034',assignee:'Test preview - me',assigneeAccountId:'smart-handover-test-preview-me',followupRecipientId:'smart-handover-test-preview-me',followupRecipientName:'Test preview - me'},
 {id:'MSS-2003',url:'https://trusted.atlassian.net/browse/MSS-2003',assignee:'Test preview - me',assigneeAccountId:'smart-handover-test-preview-me',followupRecipientId:'smart-handover-test-preview-me',followupRecipientName:'Test preview - me'},
 {id:'MSS-2036',url:'https://trusted.atlassian.net/browse/MSS-2036',assignee:'Test preview - me',assigneeAccountId:'smart-handover-test-preview-me',followupRecipientId:'smart-handover-test-preview-me',followupRecipientName:'Test preview - me'}
];
const providedPayload={followups:[{colleagueId:'smart-handover-test-preview-me',colleagueName:'Test preview - me',caseIds:['MSS-2038','MSS-2034','MSS-2003','MSS-2036'],message:'My help: Added a safe Jira support update during the window.\nCurrent status: In Progress with the latest context recorded.\nNext action: The assigned owner should verify the documented handback point.'}]};
const perTicketPayload={followups:[{colleagueId:'smart-handover-test-preview-me',colleagueName:'Test preview - me',tickets:[
 {caseId:'MSS-2038',contribution:'Reviewed the network-outage distribution request and recorded a support update.',currentStatus:'On Hold while the distribution-list requirements are confirmed.',nextAction:'The assigned owner should confirm the remaining requirements before work resumes.'},
 {caseId:'MSS-2034',contribution:'Reviewed the recognition-email issue and added the supported status context.',currentStatus:'On Hold pending clarification of the recognition details.',nextAction:'The assigned owner should obtain the missing recognition details and continue from the documented handback.'},
 {caseId:'MSS-2003',contribution:'Checked the mailbox setup request and documented the current setup position.',currentStatus:'On Hold while the mailbox requirement is confirmed.',nextAction:'The assigned owner should confirm the mailbox requirement before continuing setup.'},
 {caseId:'MSS-2036',contribution:'Investigated the American Express email issue and recorded the observed state.',currentStatus:'On Hold after the reported reading issue was reassessed.',nextAction:'The assigned owner should verify the next supported troubleshooting action from the recorded state.'}
]}]};

function render(input){
 const parsed=parseFollowupBatchResponse(input,tickets);
 assert.equal(parsed.followups.length,1);
 const group=parsed.followups[0];
 const trusted=group.tickets.map(item=>{const ticket=tickets.find(ticket=>ticket.id===item.caseId);assert.ok(ticket);return{caseId:ticket.id,url:ticket.url,contribution:item.contribution,currentStatus:item.currentStatus,nextAction:item.nextAction}});
 return formatColleagueTeamsMessage(group.colleagueName,trusted);
}

for(const [name,input] of [
 ['plain JSON',JSON.stringify(perTicketPayload)],
 ['fenced JSON','```json\n'+JSON.stringify(perTicketPayload)+'\n```'],
 ['JSON-string-encoded JSON',JSON.stringify(JSON.stringify(perTicketPayload))],
 ['surrounding Rovo prose','Here is the requested result:\n'+JSON.stringify(perTicketPayload)+'\nI hope this helps.'],
 ['provided grouped payload',JSON.stringify(providedPayload)]
]){
 test(name+' renders trusted per-ticket plain-text fallback blocks without a JSON envelope',()=>{
  const message=render(input);
  for(const ticket of tickets){assert.match(message,new RegExp(`${ticket.id} — ${ticket.url.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}`));}
  assert.equal((message.match(/^MSS-/gm)||[]).length,4);
  assert.doesNotMatch(message,/\{\s*"followups"|```|let me know if you need anything else|is there anything else you need from me/i);
  assert.match(message,/^Hi Test preview - me, quick follow-up on the tickets I helped with:/);
  assert.equal((message.match(/My help:/g)||[]).length,4);
  assert.equal((message.match(/Current status:/g)||[]).length,4);
  assert.equal((message.match(/Next action:/g)||[]).length,4);
  assert.doesNotMatch(message,/review whether work can resume|determine the next step|continue handling the request|status:\s*(?:open|in progress|on hold)\s*$/im);
 });
}

test('missing duplicate and unknown ticket IDs are rejected without usable output',()=>{
 const invalid=[
  {followups:[{colleagueId:'smart-handover-test-preview-me',tickets:[{caseId:'MSS-2038',contribution:'Helped',currentStatus:'In Progress',nextAction:'Owner should verify'}]}]},
  {followups:[{colleagueId:'smart-handover-test-preview-me',tickets:[{caseId:'MSS-2038',contribution:'Helped',currentStatus:'In Progress',nextAction:'Owner should verify'},{caseId:'MSS-2038',contribution:'Again',currentStatus:'In Progress',nextAction:'Owner should verify'},{caseId:'MSS-2034',contribution:'Two',currentStatus:'On Hold',nextAction:'Owner should confirm'},{caseId:'MSS-2003',contribution:'Three',currentStatus:'On Hold',nextAction:'Owner should confirm'},{caseId:'MSS-2036',contribution:'Four',currentStatus:'On Hold',nextAction:'Owner should confirm'}]}]},
  {followups:[{colleagueId:'smart-handover-test-preview-me',tickets:[{caseId:'UNKNOWN-1',contribution:'Unknown',currentStatus:'Open',nextAction:'Owner should verify'}]}]}
 ];
 for(const value of invalid)assert.throws(()=>parseFollowupBatchResponse(JSON.stringify(value),tickets),/Previous valid follow-ups were preserved/);
});

test('generic status-only contribution or next action is rejected',()=>{
 const generic={followups:[{colleagueId:'smart-handover-test-preview-me',tickets:tickets.map(ticket=>({caseId:ticket.id,contribution:'The ticket is In Progress.',currentStatus:'In Progress',nextAction:'Continue handling the request.'}))}]};
 assert.throws(()=>parseFollowupBatchResponse(JSON.stringify(generic),tickets),/too generic|Previous valid follow-ups were preserved/);
});

process.on('exit',()=>rmSync(temp,{recursive:true,force:true}));

test('Jira synchronization count grammar is exact',()=>{
 assert.equal(jiraCaseCount(1,true),'1 open Jira case');
 assert.equal(jiraCaseCount(5,true),'5 open Jira cases');
 assert.equal(jiraCaseCount(1),'1 case');
 assert.equal(jiraCaseCount(5),'5 cases');
});
