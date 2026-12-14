import React from 'react';
import {createRoot,Root} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {DateRangeCalendar,hcmTodayKey} from '../src/components/date-range-calendar';

type Range={startLocal:string;endLocal:string};
const rootNode=document.getElementById('root')!;
let root:Root|undefined,applied:Range|null=null;
const wait=()=>new Promise(resolve=>setTimeout(resolve,0));
const minusDays=(key:string,count:number)=>{const [y,m,d]=key.split('-').map(Number),date=new Date(Date.UTC(y,m-1,d));date.setUTCDate(date.getUTCDate()-count);return date.toISOString().slice(0,10)};
const validate=(range:Range)=>{if(!range.startLocal||!range.endLocal)return'Choose a valid start and end date and time.';const toMs=(value:string)=>Date.parse(value+':00+07:00'),start=toMs(range.startLocal),end=toMs(range.endLocal);if(start>=end)return'The contribution range start must be before its end.';if(end>Date.now())return'The contribution range cannot be in the future.';return''};
const assert=(condition:unknown,message:string)=>{if(!condition)throw new Error(message)};
const day=(key:string)=>rootNode.querySelector<HTMLButtonElement>(`button[data-date="${key}"]`)!;
const render=async(startLocal:string,endLocal:string,fetching=false)=>{applied=null;if(root)root.unmount();root=createRoot(rootNode);flushSync(()=>root!.render(<DateRangeCalendar startLocal={startLocal} endLocal={endLocal} fetching={fetching} validate={validate} onApply={next=>{applied=next}}/>));await wait()};
const setInput=async(input:HTMLInputElement,value:string)=>{const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!;setter.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));await wait()};

(async()=>{try{
 const today=hcmTodayKey(),d1=minusDays(today,4),d2=minusDays(today,3),d3=minusDays(today,2),d4=minusDays(today,1);
 await render(`${d1}T08:00`,`${d2}T09:00`);
 assert(rootNode.querySelectorAll('input[type="date"]').length===0,'standalone date inputs rendered');
 assert(rootNode.querySelectorAll('input[type="time"]').length===2,'expected exactly two time inputs');
 day(d3).click();await wait();day(d4).click();await wait();
 assert(rootNode.querySelector('.calendar-status-chip')!.textContent==='Range set','completed selection did not show Range set');
 assert(applied?.startLocal===`${d3}T00:00`&&applied?.endLocal===`${d4}T23:59`,'two-click automatic apply failed');
 await render(`${d1}T08:00`,`${d2}T09:00`);day(d4).click();await wait();day(d1).click();await wait();assert(applied?.startLocal===`${d1}T00:00`&&applied?.endLocal===`${d4}T23:59`,'reverse-order automatic selection was not normalized');
 await render(`${d1}T08:00`,`${d2}T09:00`);day(d3).click();await wait();day(d3).click();await wait();assert(rootNode.querySelectorAll(`button[data-date="${d3}"].range-start.range-end`).length===1,'single-day highlight failed');
 const times=rootNode.querySelectorAll<HTMLInputElement>('input[type="time"]');await setInput(times[0],'07:15');await setInput(times[1],'10:45');assert(applied?.startLocal.endsWith('T07:15')&&applied?.endLocal.endsWith('T10:45'),'time inputs did not update the applied range');
 day(today).click();await wait();assert(day(today).classList.contains('range-start'),'today could not be selected as the start');
 day(d4).dispatchEvent(new MouseEvent('mouseover',{bubbles:true}));await wait();assert(rootNode.querySelectorAll('.range-preview').length>0,'hover preview did not render');
 day(d4).focus();day(d4).dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}));await wait();assert(document.activeElement===day(d3),'keyboard day navigation failed');
 await render(`${d1}T08:00`,`${d2}T09:00`,true);assert(day(d3).disabled,'active fetch did not block day selection');
 await render(`${d1}T10:00`,`${d1}T09:00`);assert(Boolean(rootNode.querySelector('[role="alert"]')),'automatic validation message was not inline');assert(rootNode.querySelectorAll('.calendar-actions button').length===0,'obsolete calendar actions rendered');
 document.body.innerHTML='<pre id="calendar-test-result" data-status="pass">v4.3.59 calendar DOM interactions passed</pre>';
 }catch(error){document.body.innerHTML=`<pre id="calendar-test-result" data-status="fail">${String(error instanceof Error?error.stack:error)}</pre>`;throw error}})();
