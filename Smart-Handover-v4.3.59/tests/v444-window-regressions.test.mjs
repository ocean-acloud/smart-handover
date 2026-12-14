import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const root=new URL('../',import.meta.url),appSource=readFileSync(new URL('src/App.tsx',root),'utf8'),workerSource=readFileSync(new URL('browser-extension/service-worker.js',root),'utf8');
const temp=mkdtempSync(join(tmpdir(),'v444-window-')),entry=join(temp,'entry.ts'),bundle=join(temp,'bundle.mjs'),appPath=new URL('src/App.tsx',root).pathname;
writeFileSync(entry,`export {customFollowupWindowFromLocal,normalizeFollowupWindow,resolveFollowupWindow,followupEvaluationKey} from ${JSON.stringify(appPath)};`);
const esbuild='node_modules/@esbuild/win32-x64/esbuild.exe';
execFileSync(esbuild,[entry,'--bundle','--platform=node','--format=esm','--target=node20',`--outfile=${bundle}`],{stdio:'ignore'});
const app=await import(pathToFileURL(bundle).href+'?v='+Date.now());

const START='2026-11-25T17:00:00.000Z',END='2026-11-28T16:59:00.000Z';

test('real calendar payload maps to canonical custom UTC values instead of unused local field names',()=>{
 const state=app.customFollowupWindowFromLocal({startLocal:'2026-11-26T00:00',endLocal:'2026-11-28T23:59'}),resolved=app.resolveFollowupWindow(state,Date.parse('2026-11-30T08:26:00.000Z'));
 assert.deepEqual(state,{mode:'custom',start:START,end:END,timeZone:'Asia/Ho_Chi_Minh'});
 assert.equal(resolved.start,START);assert.equal(resolved.end,END);
 assert.doesNotMatch(appSource,/onApply=\{next=>setFollowupWindow\(current=>\(\{\.\.\.current,mode:'custom',\.\.\.next\}\)\)\}/);
 assert.match(appSource,/onApply=\{next=>\{setFollowupWindow\(customFollowupWindowFromLocal\(next\)\);setCalendarOpen\(false\)\}\}/);
});

test('legacy v4.3.43 saved custom locals migrate once into the canonical contribution window',()=>{
 const migrated=app.normalizeFollowupWindow({mode:'custom',customStartLocal:'2026-11-26T00:00',customEndLocal:'2026-11-28T23:59',timeZone:'Asia/Ho_Chi_Minh'});
 assert.deepEqual(migrated,{mode:'custom',start:START,end:END,timeZone:'Asia/Ho_Chi_Minh'});
 assert.equal(app.followupEvaluationKey(app.resolveFollowupWindow(migrated)),`custom|${START}|${END}|Asia/Ho_Chi_Minh`);
});

test('app transport, effective line, persistence and diagnostics read the canonical window object',()=>{
 for(const token of ['followupWindowRef.current','followupWindow:mode===\'followup\'?range:undefined','selectedRange:{start:requestedFollowupWindow.start','effectiveRange:diagnosticsEffectiveRange','rangesMatch:!rangesDiffer','queryWindow:followupEmptyDiagnostics','range-mismatch-warning'])assert.ok(appSource.includes(token),token);
 assert.match(workerSource,/const contributionWindow=resolveFollowupWindow\(message\)/);
 assert.match(workerSource,/const selectedRange=\{start:periodStart,end:periodEnd,timeZone:contributionWindow\.timeZone\},effectiveRange=selectedRange/);
 assert.match(workerSource,/rangesMatch:selectedRange\.start===effectiveRange\.start/);
});

test('custom Jira discovery has a 36-hour lower margin and no updated upper bound',()=>{
 assert.match(workerSource,/queryStartMs=Date\.parse\(periodStart\)-JQL_SAFE_MARGIN_MS/);
 assert.match(workerSource,/updatedLowerBound=`updated >=/);
 assert.doesNotMatch(workerSource,/updatedWindow=`updated >=[^`]+updated <=/);
 assert.doesNotMatch(workerSource,/status CHANGED BY currentUser\(\)[^`]+ BEFORE /);
 assert.match(workerSource,/ticketsUpdatedInsideWindow=tickets\.filter\(ticket=>inHandoverPeriod\(ticket\.updated,Date\.parse\(periodStart\),Date\.parse\(periodEnd\)\)\)\.length/);
 assert.match(workerSource,/ticketsDiscoveredUpdatedAfterRangeEnd/);
 assert.match(workerSource,/ticketsExcludedByStage/);
});

test.after(()=>rmSync(temp,{recursive:true,force:true}));
