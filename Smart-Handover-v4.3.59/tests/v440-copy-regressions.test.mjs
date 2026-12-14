import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const root=new URL('../',import.meta.url),read=p=>readFileSync(new URL(p,root),'utf8');
const appSource=read('src/App.tsx'),css=read('src/styles.css');
const temp=mkdtempSync(join(tmpdir(),'v440-copy-')),entry=join(temp,'entry.ts'),bundle=join(temp,'bundle.mjs'),appPath=new URL('src/App.tsx',root).pathname;
writeFileSync(entry,`export {handoverCopyHtml,handoverPlainText,writeRichTableClipboard,colleagueFollowupHtml,colleagueFollowupPlainText} from ${JSON.stringify(appPath)};`);
const esbuild='node_modules/@esbuild/win32-x64/esbuild.exe';
execFileSync(esbuild,[entry,'--bundle','--platform=node','--format=esm','--target=node20',`--outfile=${bundle}`],{stdio:'ignore'});
const app=await import(pathToFileURL(bundle).href+'?v='+Date.now());

const rows=[{caseId:'MSS-2068',ticketUrl:'https://acloud-asia.atlassian.net/browse/MSS-2068',currentAction:'Investigating sign-in issue',nextAction:'Validate the policy result',pendingOn:'Support'}];
const tickets=[{id:'MSS-2068',url:'https://acloud-asia.atlassian.net/browse/MSS-2068'}];
const greeting='Hi team, here is my handover:';
const savedGlobals={navigator:globalThis.navigator,ClipboardItem:globalThis.ClipboardItem,document:globalThis.document,window:globalThis.window};
function restoreGlobals(){for(const[key,value]of Object.entries(savedGlobals)){if(value===undefined)delete globalThis[key];else Object.defineProperty(globalThis,key,{configurable:true,writable:true,value})}}

test('handover copy writes text/html and text/plain through one ClipboardItem',async()=>{const writes=[];class ClipboardItemMock{constructor(data){this.data=data}}Object.defineProperty(globalThis,'ClipboardItem',{configurable:true,writable:true,value:ClipboardItemMock});Object.defineProperty(globalThis,'navigator',{configurable:true,writable:true,value:{clipboard:{write:async items=>writes.push(items)}}});const html=app.handoverCopyHtml(rows,tickets,greeting),plain=app.handoverPlainText(rows,tickets,greeting),method=await app.writeRichTableClipboard(html,plain);assert.equal(method,'clipboard-item');assert.equal(writes.length,1);const item=writes[0][0];assert.deepEqual(Object.keys(item.data).sort(),['text/html','text/plain']);assert.equal(await item.data['text/html'].text(),html);assert.equal(await item.data['text/plain'].text(),plain)});

test('handover text/plain contains no HTML and keeps a readable greeting and row',()=>{const plain=app.handoverPlainText(rows,tickets,greeting);assert.doesNotMatch(plain,/<\/?(?:table|tr|td|th|a|div)\b/i);assert.ok(plain.startsWith(greeting));assert.match(plain,/Case ID\tCurrent Action\tNext Action\tPending On/);assert.match(plain,/MSS-2068/)});

test('handover rich table preserves trusted Jira links bold headers borders and padding',()=>{const html=app.handoverCopyHtml(rows,tickets,greeting);assert.ok(html.indexOf(greeting)<html.indexOf('<table'));assert.match(html,/href="https:\/\/acloud-asia\.atlassian\.net\/browse\/MSS-2068"/);assert.match(html,/<th style="[^"]*border:1px solid #b7b7b7;[^"]*padding:8px;[^"]*font-weight:700/);assert.match(html,/<strong><a href=/);assert.doesNotMatch(appSource,/navigator\.clipboard\.writeText\(tableHtml/)});

test('selection fallback copies the rendered rich payload when ClipboardItem is unavailable',async()=>{let appended=null,selected=null,removed=false,execCount=0;const selection={removeAllRanges(){},addRange(){}};delete globalThis.ClipboardItem;Object.defineProperty(globalThis,'navigator',{configurable:true,writable:true,value:{clipboard:{}}});Object.defineProperty(globalThis,'window',{configurable:true,writable:true,value:{getSelection:()=>selection}});Object.defineProperty(globalThis,'document',{configurable:true,writable:true,value:{createElement(){return{style:{},innerHTML:'',setAttribute(){},remove(){removed=true}}},body:{appendChild(node){appended=node}},createRange(){return{selectNodeContents(node){selected=node}}},execCommand(command){execCount++;return command==='copy'}}});const html=app.handoverCopyHtml(rows,tickets,greeting),plain=app.handoverPlainText(rows,tickets,greeting),method=await app.writeRichTableClipboard(html,plain);assert.equal(method,'selection-fallback');assert.equal(appended.innerHTML,html);assert.equal(selected,appended);assert.equal(execCount,1);assert.equal(removed,true)});

test('handover and colleague Copy buttons share hover focus active disabled and Copied states',()=>{for(const token of ['copy-table-button:hover:not(:disabled)','copy-table-button:active:not(:disabled)','copy-table-button:focus-visible','copy-table-button[aria-pressed="true"]','copy-table-button:disabled'])assert.ok(css.includes(token),token);assert.match(appSource,/copiedTableKey==='handover'\?'Copied':'Copy'/);assert.match(appSource,/copiedTableKey===copyKey\?'Copied':'Copy'/);assert.match(appSource,/setTimeout\(\(\)=>setCopiedTableKey[\s\S]{0,120}2000\)/);assert.match(appSource,/role="status" aria-live="polite">\{copyAnnouncement\}/);assert.match(appSource,/Copy is disabled while a table is being generated/)});

test('both handover and colleague paths call the shared clipboard implementation',()=>{assert.match(appSource,/copyRichTable\(key,colleagueFollowupHtml\(item\),colleagueFollowupPlainText\(item\)/);assert.match(appSource,/copyRichTable\('handover',handoverCopyHtml\(rows,tickets,reply\),handoverPlainText\(rows,tickets,reply\)/);assert.equal((appSource.match(/export async function writeRichTableClipboard/g)||[]).length,1)});

test.after(()=>{restoreGlobals();rmSync(temp,{recursive:true,force:true})});
