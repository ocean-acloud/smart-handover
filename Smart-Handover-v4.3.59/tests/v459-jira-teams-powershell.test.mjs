import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const root=new URL('../',import.meta.url);
const read=path=>readFileSync(new URL(path,root),'utf8');
const manifest=JSON.parse(read('browser-extension/manifest.json'));
const worker=read('browser-extension/service-worker.js');
const teams=read('browser-extension/jira-teams-content.js');
const parser=read('browser-extension/jira-ai-response-parser.js');
const app=read('src/App.tsx');
const pipeline=read('server/TeamsCardPipeline.ps1');
const verify=read('verify-teams-card.ps1');
const packager=read('scripts/package.py');

test('manifest routes AI capture to Teams web and not Atlassian Rovo content scripts',()=>{
 const teamsEntry=manifest.content_scripts.find(entry=>entry.js.includes('jira-teams-content.js'));
 assert.ok(teamsEntry);
 assert.ok(teamsEntry.js.includes('jira-ai-response-parser.js'));
 assert.ok(teamsEntry.matches.some(value=>value.includes('teams.microsoft.com')));
 assert.ok(manifest.host_permissions.includes('https://*.atlassian.net/*'),'Jira REST synchronization permission is preserved');
 assert.equal(manifest.content_scripts.some(entry=>entry.js.includes('rovo-content.js')||entry.js.includes('rovo-response-parser.js')),false);
});

test('service worker opens Teams web and injects only the Jira Teams AI bridge',()=>{
 assert.match(worker,/https:\/\/teams\.microsoft\.com\/v2\//);
 assert.match(worker,/files:\['jira-ai-response-parser\.js'\]/);
 assert.match(worker,/files:\['jira-teams-content\.js'\]/);
 assert.doesNotMatch(worker,/files:\['rovo-content\.js'\]/);
 assert.doesNotMatch(worker,/files:\['rovo-response-parser\.js'\]/);
});

test('Teams bridge verifies the Jira app chat, uses the required site identity, and never deletes the persistent chat',()=>{
 for(const token of ['Jira Cloud for Microsoft Teams app','acloud-asia.atlassian.net','jira-chat-not-found','workspaceOwned:false','The persistent Jira app 1:1 chat is never deleted'])assert.ok(teams.includes(token),token);
 assert.ok(parser.includes('SmartHandoverJiraAiResponse'));
});

test('application prompt and UI use Jira AI in Teams instead of Atlassian Rovo generation',()=>{
 assert.match(app,/You are the AI agent in the Jira Cloud for Microsoft Teams app, connected to acloud-asia\.atlassian\.net\./);
 assert.match(app,/Generate with Jira AI/);
 assert.doesNotMatch(app,/Generate with Rovo/);
 assert.doesNotMatch(app,/You are Atlassian Rovo/);
 assert.match(app,/requestRovoCleanup\(pending\.job\.requestId,false\)/);
});

test('PowerShell 5.1 property access preserves array(1) and avoids incompatible Contains overloads',()=>{
 const start=pipeline.indexOf('function Get-SafeProperty');
 const end=pipeline.indexOf('function Add-JsonStringLiteral',start);
 const source=pipeline.slice(start,end);
 assert.match(source,/System\.Collections\.IDictionary/);
 assert.match(source,/foreach \(\$keyObject in @\(\$InputObject\.Keys\)\)/);
 assert.match(source,/return ,\$InputObject\[\$keyObject\]/);
 assert.match(source,/return ,\$property\.Value/);
 assert.doesNotMatch(pipeline,/\.Contains\(/);
});

test('production wire prefix and verifier guard the exact Windows regressions',()=>{
 assert.ok(pipeline.includes(`Append('{"type":"message","attachments":[{"contentType":`));
 for(const property of ['attachments','body','items','columns','rows','cells','actions'])assert.ok(pipeline.includes(`'${property}'`),property);
 for(const leaked of ['Capacity','Count','IsFixedSize'])assert.ok(pipeline.includes(leaked),leaked);
 assert.match(verify,/Literal wire prefix and collection-property guard/);
 assert.match(verify,/Get-Property \/ Hashtable/);
 assert.match(verify,/Get-Property \/ ordered dictionary/);
 assert.match(verify,/Get-Property \/ PSCustomObject/);
 assert.match(packager,/v459-jira-teams-powershell\.test\.mjs/);
});
