import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const root=new URL('../',import.meta.url),app=readFileSync(new URL('src/App.tsx',root),'utf8'),calendar=readFileSync(new URL('src/components/date-range-calendar.tsx',root),'utf8'),css=readFileSync(new URL('src/styles.css',root),'utf8');

test('long idle guidance is removed rather than merely restyled',()=>{const removed=['Synchronize one colleague by email','The lookup combines tickets','Selecting: start','Choose any two days','The valid range will apply automatically','Generating never changes the applied window','Uses the same assignee-email','Generation starts only when selected','Jira sync is handled by the extension'];for(const value of removed)assert.ok(!app.includes(value)&&!calendar.includes(value),value)});

test('follow-up uses a collapsed calendar, collapsed diagnostics, compact chips and one summary line',()=>{for(const value of ['calendarOpen','window-compact-row','range-summary-button','aria-expanded={calendarOpen}','setCalendarOpen(false)','<summary>Details</summary>','diagnostic-counts','calendar-status-chip','Pick start','Pick end','Range set'])assert.ok((app+calendar+css).includes(value),value);assert.equal((app.match(/className="range-summary-button"/g)||[]).length,1);assert.doesNotMatch(calendar,/calendar-live-summary|calendar-hint|calendar-actions/)});

test('visible-word ceilings are enforced by the packaged app plus extension browser test',()=>{const integrated=readFileSync(new URL('tests/v444-packaged-app-extension-e2e.test.mjs',root),'utf8');assert.match(integrated,/followupWords<=120/);assert.match(integrated,/userWords<=110/);assert.match(integrated,/data-followup-words/);assert.match(integrated,/data-user-words/)});
