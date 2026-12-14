import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app=fs.readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');
const css=fs.readFileSync(new URL('../src/styles.css',import.meta.url),'utf8');
const button=fs.readFileSync(new URL('../src/components/ui/button.tsx',import.meta.url),'utf8');
const has=(source,...values)=>{for(const value of values)assert.match(source,new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')))};

test('idle follow-up state has a rolling default, custom calendar, and one primary generate action',()=>{
 has(app,'Colleague follow-up','Last 24 hours','Custom range','No message yet','Generate follow-up','DateRangeCalendar','range-summary-button');
 assert.doesNotMatch(app,/role="radiogroup"|Production|Test 24h|Test 7d|Try 7 days|Set production cutoff/);
});

test('syncing state is compact and does not add a duplicate follow-up status card',()=>{
 has(app,'Syncing…','compact-status','followup-inline-status');
 const start=app.indexOf("mode==='followup'?<section className=\"followup-workflow\"");
 const end=app.indexOf(':<>',start);
 assert.doesNotMatch(app.slice(start,end),/className={`rovo-status/);
});

test('eligible state lists only contributed tickets with status and collapsed evidence',()=>{
 has(app,'selectedColleagueName','eligibleFollowupTickets','colleague-ticket-list','colleague-ticket','<summary>Details</summary>','ticket.url','ticket.status');
 assert.doesNotMatch(app,/tickets\.map\(ticket=><details className=\{`colleague-ticket|Skipped - no action by current user<\/p>/);
});

test('generating state shows inline spinner and cancel beside the active button',()=>{
 has(app,'followup-action-row','isGenerating||isValidating','busy={isGenerating||isValidating}','cancelRovo()','Cancelling…');
 has(button,'button-spinner-slot','inline-spinner','button-label','aria-busy');
 assert.doesNotMatch(css,/\.button-spinner[^-][^}]*position\s*:\s*absolute/);
});

test('completed state renders an editable rich table per colleague',()=>{
 has(app,'followup-rich-copy','followup-greeting-editor','followup-table','Edit My help for','Edit Current status for','Edit Next action for','adaptive-textarea');
});

test('copied state is per-colleague and transient',()=>{
 has(app,'copyColleagueFollowup','copiedTableKey===copyKey?\'Copied\':\'Copy\'','setTimeout','2000');
});

test('cancelled and validation-error states preserve previous messages',()=>{
 has(app,'Previous valid drafts and follow-ups were preserved.','[validation-or-ack]','Previous valid follow-ups were preserved.','Validating automatically…');
});

test('cleanup retry remains non-blocking in the compact workflow',()=>{
 has(app,'cleanup-status compact','Retry cleanup','requestRovoCleanup(cleanupRequestIdRef.current,false)');
});

test('follow-up has no posting gate, Power Automate control, test mode or lookup checkbox',()=>{
 const start=app.indexOf("mode==='followup'?<section className=\"followup-workflow\"");
 const end=app.indexOf(':<>',start);
 const branch=app.slice(start,end);
 assert.doesNotMatch(branch,/Post to Teams|I reviewed this greeting|Power Automate|Include my own tickets for testing|Include tickets I commented on|self-ticket-checkbox|Session-only test preview/);
 assert.doesNotMatch(branch,/The lookup combines tickets|Only tickets with your verified contribution|Generating never changes the applied window|Selecting: start|The valid range will apply automatically/);
 has(app,'copyColleagueFollowup');
});

test('responsive accessible theme-aware styles avoid horizontal follow-up scrolling',()=>{
 has(css,'.followup-workflow','max-width:100%','@media(max-width:700px)',':focus-visible','var(--bg)','var(--border)','overflow-wrap:anywhere');
 assert.doesNotMatch(css,/\.followup-workflow[^}]*overflow-x\s*:\s*(?:auto|scroll)/);
});
