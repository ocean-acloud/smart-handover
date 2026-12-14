import test from 'node:test';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const parserUrl=new URL('../browser-extension/rovo-response-parser.js',import.meta.url);
await import(pathToFileURL(parserUrl.pathname).href+'?v='+Date.now());
const parser=globalThis.SmartHandoverRovoResponse;
const expected=['MSS-2038','MSS-2034','MSS-2003','MSS-2036'];
const payload={followups:[{colleagueId:'smart-handover-test-preview-me',colleagueName:'Test preview - me',tickets:[
 {caseId:'MSS-2038',contribution:'Help one',currentStatus:'Status one',nextAction:'Owner action one'},{caseId:'MSS-2034',contribution:'Help two',currentStatus:'Status two',nextAction:'Owner action two'},{caseId:'MSS-2003',contribution:'Help three',currentStatus:'Status three',nextAction:'Owner action three'},{caseId:'MSS-2036',contribution:'Help four',currentStatus:'Status four',nextAction:'Owner action four'}
]}]};
for(const [name,input] of [
 ['plain',JSON.stringify(payload)],
 ['fenced','```json\n'+JSON.stringify(payload)+'\n```'],
 ['double encoded',JSON.stringify(JSON.stringify(payload))],
 ['surrounding prose','Rovo response follows:\n'+JSON.stringify(payload)+'\nEnd of response.']
])test(name+' expected JSON is extracted and complete',()=>{const result=parser.extract(input,expected);assert.equal(result.ok,true);assert.deepEqual(result.missing,[]);assert.deepEqual(result.duplicates,[]);assert.deepEqual(result.unknown,[]);assert.deepEqual(JSON.parse(result.value),payload)});

test('missing duplicate and unknown IDs are diagnosed',()=>{
 const missing=parser.extract(JSON.stringify({followups:[{tickets:[{caseId:'MSS-2038'}]}]}),expected);assert.equal(missing.ok,false);assert.deepEqual(missing.missing.sort(),['MSS-2003','MSS-2034','MSS-2036'].sort());assert.equal(missing.validJson,true);
 const duplicate=parser.extract(JSON.stringify({followups:[{tickets:[{caseId:'MSS-2038'},{caseId:'MSS-2038'},{caseId:'MSS-2034'},{caseId:'MSS-2003'},{caseId:'MSS-2036'}]}]}),expected);assert.deepEqual(duplicate.duplicates,['MSS-2038']);
 const unknown=parser.extract(JSON.stringify({followups:[{tickets:[{caseId:'MSS-2038'},{caseId:'MSS-2034'},{caseId:'MSS-2003'},{caseId:'UNKNOWN-1'}]}]}),expected);assert.deepEqual(unknown.unknown,['UNKNOWN-1']);assert.deepEqual(unknown.missing,['MSS-2036']);
});


test('shared detector validates handover row schema and exact expected tickets',()=>{
 const handover={rows:[
  {caseId:'MSS-2038',currentAction:'Current one',nextAction:'Next one',pendingOn:'Team one'},
  {caseId:'MSS-2034',currentAction:'Current two',nextAction:'Next two',pendingOn:'Team two'},
  {caseId:'MSS-2003',currentAction:'Current three',nextAction:'Next three',pendingOn:'Team three'},
  {caseId:'MSS-2036',currentAction:'Current four',nextAction:'Next four',pendingOn:'Team four'}
 ]};
 const result=parser.extract(JSON.stringify(handover),expected,'mine');assert.equal(result.ok,true);assert.deepEqual(result.missing,[]);
 const incomplete=parser.extract(JSON.stringify({rows:[{caseId:'MSS-2038',currentAction:'Only'}]}),expected,'mine');assert.equal(incomplete.ok,false);assert.ok(incomplete.invalidRows?.includes('MSS-2038'));
});

const handoverPayload={rows:[
 {caseId:'MSS-2038',currentAction:'Current one',nextAction:'Next one',pendingOn:'Team one'},
 {caseId:'MSS-2034',currentAction:'Current two',nextAction:'Next two',pendingOn:'Team two'},
 {caseId:'MSS-2003',currentAction:'Current three',nextAction:'Next three',pendingOn:'Team three'},
 {caseId:'MSS-2036',currentAction:'Current four',nextAction:'Next four',pendingOn:'Team four'}
]};
for(const [name,input] of [
 ['plain',JSON.stringify(handoverPayload)],
 ['fenced','```json\n'+JSON.stringify(handoverPayload)+'\n```'],
 ['double encoded',JSON.stringify(JSON.stringify(handoverPayload))],
 ['prose wrapped','Here is the handover result:\n'+JSON.stringify(handoverPayload)+'\nEnd.']
])test('handover '+name+' JSON is extracted with every complete expected row',()=>{const result=parser.extract(input,expected,'mine');assert.equal(result.ok,true);assert.deepEqual(result.missing,[]);assert.deepEqual(JSON.parse(result.value),handoverPayload)});

test('handover rejects duplicate unknown missing and incomplete rows',()=>{
 const duplicate={rows:[...handoverPayload.rows.slice(0,3),handoverPayload.rows[0]]};let result=parser.extract(JSON.stringify(duplicate),expected,'mine');assert.equal(result.ok,false);assert.deepEqual(result.duplicates,['MSS-2038']);
 const unknown={rows:[...handoverPayload.rows.slice(0,3),{...handoverPayload.rows[3],caseId:'OTHER-1'}]};result=parser.extract(JSON.stringify(unknown),expected,'mine');assert.equal(result.ok,false);assert.deepEqual(result.unknown,['OTHER-1']);assert.deepEqual(result.missing,['MSS-2036']);
 const incomplete={rows:handoverPayload.rows.map((row,index)=>index===2?(({pendingOn,...rest})=>rest)(row):row)};result=parser.extract(JSON.stringify(incomplete),expected,'mine');assert.equal(result.ok,false);assert.ok(result.invalidRows.includes('MSS-2003'));
});

test('screenshot-shaped nested conversation chooses newest valid formatted answer above composer',()=>{
 const screenshotPayload={followups:[{colleagueId:'smart-handover-test-preview-me',colleagueName:'Test preview - me',tickets:[
  {caseId:'MSS-2038',contribution:'Reviewed the network-outage request.',currentStatus:'On Hold.',nextAction:'Owner should confirm distribution requirements.'},
  {caseId:'MSS-2034',contribution:'Reviewed the recognition item.',currentStatus:'On Hold pending clarification.',nextAction:'Owner should obtain the missing details.'},
  {caseId:'MSS-2003',contribution:'Checked the setup request.',currentStatus:'On Hold pending confirmation.',nextAction:'Owner should confirm the mailbox requirement.'},
  {caseId:'MSS-2036',contribution:'Investigated the email issue.',currentStatus:'On Hold.',nextAction:'Owner should verify the next troubleshooting action.'}
 ]}]};
 const structuralCandidates=[
  'Earlier assistant code block: {"rows":[{"caseId":"OLD-1"}]}',
  'User submitted prompt containing instructions but no complete result',
  'status container',
  'Nested formatted assistant descendants\n'+JSON.stringify(screenshotPayload),
  'composer footer navigation'
 ];
 const selected=parser.selectLatestValidCandidate(structuralCandidates,expected,'followup');assert.equal(selected.validation.ok,true);assert.equal(selected.index,3);assert.deepEqual(JSON.parse(selected.validation.value),screenshotPayload);assert.equal(selected.diagnostics.candidateCount,5);
});
