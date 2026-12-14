import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

const root=new URL('../',import.meta.url),temp=mkdtempSync(join(tmpdir(),'smart-handover-links-')),entry=join(temp,'entry.ts'),bundle=join(temp,'bundle.mjs'),appPath=new URL('src/App.tsx',root).pathname;
writeFileSync(entry,`export {trustedTicketUrl,trustedJiraUrl,trustedRowJiraUrl,deleteDraftRow,tableHtml} from ${JSON.stringify(appPath)};`);
const esbuild='node_modules/@esbuild/win32-x64/esbuild.exe';
execFileSync(esbuild,[entry,'--bundle','--platform=node','--format=esm','--target=node20',`--outfile=${bundle}`],{stdio:'ignore'});
const {trustedTicketUrl,trustedJiraUrl,trustedRowJiraUrl,deleteDraftRow,tableHtml}=await import(pathToFileURL(bundle).href+'?v='+Date.now());
const tickets=[{id:'MSS-100',url:'https://trusted.atlassian.net/some/import/path',summary:'First ticket'},{id:'MSS-200',url:'https://trusted.atlassian.net/browse/MSS-200',summary:'Second ticket'}];
const row=(caseId,ticketUrl='')=>({caseId,ticketUrl,currentAction:'Current action',nextAction:'Next action',pendingOn:'Owner'});

test('trusted Jira URL is resolved only from synchronized ticket records',()=>{
 assert.equal(trustedJiraUrl('mss-100',tickets),'https://trusted.atlassian.net/browse/MSS-100');
 assert.equal(trustedJiraUrl('MSS-999',tickets),'');
 assert.equal(trustedJiraUrl('MSS-100',[{id:'MSS-100',url:'javascript:alert(1)'}]),'');
});

test('ticket key validation and trusted site origin build the only block URL',()=>{
 assert.equal(trustedTicketUrl(tickets[0]),'https://trusted.atlassian.net/browse/MSS-100');
 assert.equal(trustedTicketUrl({id:'MSS 100',url:'https://trusted.atlassian.net/browse/MSS-100'}),'');
 assert.equal(trustedTicketUrl({id:'-100',url:'https://trusted.atlassian.net/browse/-100'}),'');
 assert.equal(trustedTicketUrl({id:'MSS-100',url:'https://evil.example/browse/MSS-100'}),'');
});

test('copied and Teams-posted handover HTML links Case ID to trusted synchronized URL',()=>{
 const html=tableHtml([row('MSS-100','https://evil.example/rovo-url')],tickets);
 assert.match(html,/href="https:\/\/trusted\.atlassian\.net\/browse\/MSS-100"/);
 assert.match(html,/>MSS-100<\/a>/);
 assert.match(html,/target="_blank"/);
 assert.match(html,/rel="noopener noreferrer"/);
 assert.match(html,/aria-label="Open MSS-100 in Jira"/);
 assert.doesNotMatch(html,/evil\.example/);
});

test('Case ID remains plain text when no synchronized trusted URL exists',()=>{
 const html=tableHtml([row('MSS-999','https://rovo.example/untrusted')],tickets);
 assert.match(html,/<strong>MSS-999<\/strong>/);
 assert.doesNotMatch(html,/<a[^>]*>MSS-999<\/a>/);
 assert.doesNotMatch(html,/rovo\.example/);
});

test('editing non-link handover fields cannot change the trusted URL',()=>{
 const html=tableHtml([{...row('MSS-200'),'currentAction':'Edited elsewhere','nextAction':'Edited next','pendingOn':'Edited owner'}],tickets);
 assert.match(html,/href="https:\/\/trusted\.atlassian\.net\/browse\/MSS-200"/);
 assert.match(html,/Edited elsewhere/);
});

test('editing the displayed Case ID cannot reuse a different persisted or typed URL',()=>{
 const original=[row('MSS-100','https://trusted.atlassian.net/browse/MSS-100'),row('MSS-200','https://trusted.atlassian.net/browse/MSS-200')];
 const edited={...original[0],caseId:'DISPLAY-999'};
 assert.equal(trustedRowJiraUrl(edited,tickets),'');
 const remaining=deleteDraftRow([edited,original[1]],1);
 assert.equal(trustedRowJiraUrl(remaining[0],tickets),'');
 assert.doesNotMatch(tableHtml(remaining,tickets),/href="https:\/\/trusted\.atlassian\.net\/browse\/MSS-100"/);
 assert.match(tableHtml(remaining,tickets),/>DISPLAY-999</);
});

test('preview Case ID link is accessible, safely opened, and separate from the editor',()=>{
 const app=readFileSync(new URL('src/App.tsx',root),'utf8');
 assert.match(app,/className="case-link" href=\{trustedUrl\} target="_blank" rel="noopener noreferrer"/);
 assert.match(app,/aria-label=\{`Open \$\{r\.caseId\|\|'Jira case'\} in Jira`\}/);
 assert.match(app,/className="adaptive-textarea case-id-editor" aria-label=\{`Edit Case ID row/);
 assert.match(app,/trustedRowJiraUrl\(r,tickets\)/);
});

test('My handover and User tickets share accessible synchronized ticket-block links with plain-text fallback',()=>{
 const app=readFileSync(new URL('src/App.tsx',root),'utf8');
 assert.match(app,/className="ticket-strip"[\s\S]{0,1400}trustedTicketUrl\(t\)/);
 assert.match(app,/className="ticket-block-key" href=\{url\} target="_blank" rel="noopener noreferrer"/);
 assert.match(app,/className="ticket-block-title" href=\{url\} target="_blank" rel="noopener noreferrer"/);
 assert.match(app,/:<><strong>\{t\.id\}<\/strong>/);
 assert.match(app,/mode==='user'/);
});

test('processing lock does not make synchronized ticket links inert',()=>{
 const app=readFileSync(new URL('src/App.tsx',root),'utf8'),css=readFileSync(new URL('src/styles.css',root),'utf8');
 assert.doesNotMatch(app,/setAttribute\('inert'/);
 assert.match(css,/\.app-shell\[aria-busy="true"\] \.ticket-chip a[^}]*pointer-events:auto/);
});

test.after(()=>rmSync(temp,{recursive:true,force:true}));
