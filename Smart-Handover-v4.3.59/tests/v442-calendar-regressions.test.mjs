import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const root=new URL('../',import.meta.url),read=p=>readFileSync(new URL(p,root),'utf8');
const appSource=read('src/App.tsx'),calendarSource=read('src/components/date-range-calendar.tsx'),css=read('src/styles.css');
const temp=mkdtempSync(join(tmpdir(),'v442-calendar-')),entry=join(temp,'entry.ts'),bundle=join(temp,'bundle.mjs');
const appPath=new URL('src/App.tsx',root).pathname,calendarPath=new URL('src/components/date-range-calendar.tsx',root).pathname;
writeFileSync(entry,`export {defaultFollowupWindow,normalizeFollowupWindow,resolveFollowupWindow,customFollowupWindowFromLocal,hcmLocalToIso,isoToHcmLocal,formatResolvedFollowupWindow,normalizeUiState} from ${JSON.stringify(appPath)};export {chooseCalendarDate,hcmTodayKey,compactLocal} from ${JSON.stringify(calendarPath)};`);
const esbuild='node_modules/@esbuild/win32-x64/esbuild.exe';
execFileSync(esbuild,[entry,'--bundle','--platform=node','--format=esm','--target=node20',`--outfile=${bundle}`],{stdio:'ignore'});
const app=await import(pathToFileURL(bundle).href+'?v='+Date.now());

const click=(state,key)=>app.chooseCalendarDate(state,key);
test('two clicks select a normalized range and reverse-order selection is normalized',()=>{
 let state={startDate:'2026-11-26',endDate:'2026-11-27',selecting:'start'};
 state=click(state,'2026-11-28');assert.deepEqual(state,{startDate:'2026-11-28',endDate:'',selecting:'end'});
 state=click(state,'2026-11-29');assert.deepEqual(state,{startDate:'2026-11-28',endDate:'2026-11-29',selecting:'start'});
 state=click(state,'2026-11-29');state=click(state,'2026-11-26');assert.deepEqual(state,{startDate:'2026-11-26',endDate:'2026-11-29',selecting:'start'});
});

test('same day twice is a single-day range and today is selectable in Ho Chi Minh time',()=>{
 let state={startDate:'',endDate:'',selecting:'start'};state=click(state,'2026-11-30');state=click(state,'2026-11-30');assert.deepEqual(state,{startDate:'2026-11-30',endDate:'2026-11-30',selecting:'start'});
 assert.equal(app.hcmTodayKey(Date.parse('2026-11-29T17:00:00.000Z')),'2026-11-30');
 assert.equal(app.hcmTodayKey(Date.parse('2026-11-29T16:59:59.999Z')),'2026-11-29');
});

test('UTC+7 conversion allows today and end times up to now while auto-apply keeps validation inline',()=>{const now=Date.parse('2026-11-30T04:30:45.000Z');const valid=app.resolveFollowupWindow(app.customFollowupWindowFromLocal({startLocal:'2026-11-30T08:00',endLocal:'2026-11-30T11:30'}),now);assert.equal(valid.error,'');assert.equal(valid.end,'2026-11-30T04:30:00.000Z');assert.match(app.resolveFollowupWindow(app.customFollowupWindowFromLocal({startLocal:'2026-11-30T08:00',endLocal:'2026-11-30T11:31'}),now).error,/future/);assert.match(app.resolveFollowupWindow(app.customFollowupWindowFromLocal({startLocal:'2026-11-30T11:00',endLocal:''}),now).error,/valid start and end/);assert.match(calendarSource,/if\(!fetching&&changed&&!validationError&&draft\.startLocal&&draft\.endLocal\)onApply\(draft\)/);assert.doesNotMatch(calendarSource,/>Apply<\/button>|>Cancel<\/button>/);assert.equal(app.formatResolvedFollowupWindow(valid.start,valid.end),'2026-11-30 08:00:00 UTC+07:00 → 2026-11-30 11:30:00 UTC+07:00')});

test('calendar is the only date chooser and uses one tiny completed-state chip',()=>{assert.doesNotMatch(calendarSource,/type="date"/);assert.equal((calendarSource.match(/type="time"/g)||[]).length,2);assert.equal((calendarSource.match(/calendar-status-chip/g)||[]).length,1);for(const value of ['Start time','End time','Pick start','Pick end','Range set'])assert.ok(calendarSource.includes(value),value);assert.equal(app.compactLocal('2026-11-26','10:00'),'26/11/2026 10:00');assert.doesNotMatch(calendarSource,/Selecting:|Choose any two days|The valid range will apply automatically|calendar-live-summary/)});

test('idle calendar ignores the global busy lock and only an active Jira fetch blocks date cells',()=>{assert.match(appSource,/fetching=\{syncing\}/);assert.doesNotMatch(appSource,/DateRangeCalendar[^>]*disabled=\{inputLocked\}/);assert.match(calendarSource,/disabled=\{fetching\|\|future\}/);assert.match(appSource,/>Last 24 hours<\/Button>/);assert.doesNotMatch(calendarSource,/calendar-actions|>Apply<\/button>|>Cancel<\/button>|Reset to last 24 hours/)});

test('hover preview, mouse click, pointer styling, and complete keyboard navigation remain wired',()=>{
 for(const value of ['onMouseEnter','onMouseLeave','onClick={()=>setDate(key)}','onKeyDown','ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown','role="grid"','role="gridcell"'])assert.ok(calendarSource.includes(value),value);
 assert.match(css,/\.calendar-grid button\{pointer-events:auto;touch-action:manipulation\}/);
 assert.match(css,/\.calendar-grid button\.range-preview/);
});

test('applied range persists through normalization and local applied state wins a stale refresh without generation changing it',()=>{let state=app.normalizeUiState(null);state={...state,followupWindow:{mode:'custom',start:'2026-11-26T03:00:00.000Z',end:'2026-11-27T03:00:00.000Z',timeZone:'Asia/Ho_Chi_Minh'}};assert.deepEqual(app.normalizeUiState(JSON.parse(JSON.stringify(state))).followupWindow,state.followupWindow);const migrated=app.normalizeUiState({...state,followupWindow:{mode:'custom',customStartLocal:'2026-11-26T10:00',customEndLocal:'2026-11-27T10:00',timeZone:'Asia/Ho_Chi_Minh'}}).followupWindow;assert.equal(migrated.start,'2026-11-26T03:00:00.000Z');assert.equal(migrated.end,'2026-11-27T03:00:00.000Z');assert.match(appSource,/hasLocalUi=Boolean\(localStorage\.getItem\(savedStateKey\)\)/);assert.match(appSource,/hasServerUi&&hasLocalUi/);assert.doesNotMatch(appSource,/startRovoAutomation[\s\S]{0,4000}setFollowupWindow/)});

test.after(()=>rmSync(temp,{recursive:true,force:true}));
