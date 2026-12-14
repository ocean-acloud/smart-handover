import React,{useEffect,useMemo,useRef,useState} from 'react';

type RangeValue={startLocal:string;endLocal:string};
type Props={
 startLocal:string;
 endLocal:string;
 fetching?:boolean;
 validate:(next:RangeValue)=>string;
 onApply:(next:RangeValue)=>void;
};
const pad=(value:number)=>String(value).padStart(2,'0');
const datePart=(value:string)=>/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)?value.slice(0,10):'';
const timePart=(value:string,fallback:string)=>/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)?value.slice(11,16):fallback;
const localValue=(date:string,time:string)=>date&&time?`${date}T${time}`:'';
const parseDateKey=(key:string)=>{const [year,month,day]=key.split('-').map(Number);return new Date(Date.UTC(year,month-1,day))};
const dateKey=(date:Date)=>`${date.getUTCFullYear()}-${pad(date.getUTCMonth()+1)}-${pad(date.getUTCDate())}`;
const addDays=(key:string,days:number)=>{const date=parseDateKey(key);date.setUTCDate(date.getUTCDate()+days);return dateKey(date)};
const monthKey=(date:Date)=>`${date.getUTCFullYear()}-${pad(date.getUTCMonth()+1)}`;
const orderedDates=(first:string,second:string):[string,string]=>first<=second?[first,second]:[second,first];
export const compactLocal=(date:string,time:string)=>{if(!date)return'—';const [year,month,day]=date.split('-');return`${day}/${month}/${year} ${time||'—'}`};
export type CalendarSelection={startDate:string;endDate:string;selecting:'start'|'end'};
export function chooseCalendarDate(current:CalendarSelection,key:string):CalendarSelection{if(current.selecting==='start')return{startDate:key,endDate:'',selecting:'end'};const [startDate,endDate]=orderedDates(current.startDate||key,key);return{startDate,endDate,selecting:'start'}}

export function hcmTodayKey(now=Date.now()){return dateKey(new Date(now+7*60*60*1000))}

export function DateRangeCalendar({startLocal,endLocal,fetching=false,validate,onApply}:Props){
 const today=hcmTodayKey();
 const appliedStartDate=datePart(startLocal),appliedEndDate=datePart(endLocal);
 const [startDate,setStartDate]=useState(appliedStartDate);
 const [startTime,setStartTime]=useState(timePart(startLocal,'00:00'));
 const [endDate,setEndDate]=useState(appliedEndDate);
 const [endTime,setEndTime]=useState(timePart(endLocal,'23:59'));
 const [selecting,setSelecting]=useState<'start'|'end'>('start');
 const [hoveredDate,setHoveredDate]=useState('');
 const [focusedDate,setFocusedDate]=useState(appliedStartDate||today);
 const initial=appliedStartDate||today;
 const [visibleMonth,setVisibleMonth]=useState(()=>parseDateKey(`${initial.slice(0,7)}-01`));
 const gridRef=useRef<HTMLDivElement>(null);
 const days=useMemo(()=>{const first=new Date(visibleMonth),offset=(first.getUTCDay()+6)%7,start=new Date(first);start.setUTCDate(first.getUTCDate()-offset);return Array.from({length:42},(_,index)=>{const day=new Date(start);day.setUTCDate(start.getUTCDate()+index);return day})},[visibleMonth]);
 const draft={startLocal:localValue(startDate,startTime),endLocal:localValue(endDate,endTime)};
 const validationError=validate(draft);
 const changed=draft.startLocal!==startLocal||draft.endLocal!==endLocal;
 const previewEnd=selecting==='end'&&startDate&&hoveredDate?hoveredDate:endDate;
 const [rangeStart,rangeEnd]=startDate&&previewEnd?orderedDates(startDate,previewEnd):[startDate,previewEnd];

 useEffect(()=>{setStartDate(datePart(startLocal));setStartTime(timePart(startLocal,'00:00'));setEndDate(datePart(endLocal));setEndTime(timePart(endLocal,'23:59'));setSelecting('start');setHoveredDate('')},[startLocal,endLocal]);
 useEffect(()=>{const target=appliedStartDate||today;setFocusedDate(target);setVisibleMonth(parseDateKey(`${target.slice(0,7)}-01`))},[appliedStartDate,today]);
 useEffect(()=>{if(!fetching&&changed&&!validationError&&draft.startLocal&&draft.endLocal)onApply(draft)},[draft.startLocal,draft.endLocal,fetching,changed,validationError,onApply]);

 const setDate=(key:string)=>{if(fetching||key>today)return;const wasSelecting=selecting,next=chooseCalendarDate({startDate,endDate,selecting},key);setStartDate(next.startDate);setEndDate(next.endDate);if(wasSelecting==='start')setStartTime('00:00');else setEndTime(key===today?new Date(Date.now()+7*60*60*1000).toISOString().slice(11,16):'23:59');setSelecting(next.selecting);setHoveredDate('');setFocusedDate(next.selecting==='end'?key:next.endDate)};
 const moveMonth=(amount:number)=>{const next=new Date(visibleMonth);next.setUTCMonth(next.getUTCMonth()+amount);setVisibleMonth(next)};
 const focusDate=(key:string)=>{if(key>today)key=today;setFocusedDate(key);const targetMonth=key.slice(0,7);if(targetMonth!==monthKey(visibleMonth)){const next=parseDateKey(`${targetMonth}-01`);setVisibleMonth(next);requestAnimationFrame(()=>gridRef.current?.querySelector<HTMLButtonElement>(`button[data-date="${key}"]`)?.focus())}else gridRef.current?.querySelector<HTMLButtonElement>(`button[data-date="${key}"]`)?.focus()};
 const onDayKeyDown=(event:React.KeyboardEvent<HTMLButtonElement>,key:string)=>{const moves:Record<string,number>={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7};if(event.key in moves){event.preventDefault();focusDate(addDays(key,moves[event.key]))}else if(event.key==='Home'||event.key==='End'){event.preventDefault();const current=parseDateKey(key),weekday=(current.getUTCDay()+6)%7;focusDate(addDays(key,event.key==='Home'?-weekday:6-weekday))}else if(event.key==='PageUp'||event.key==='PageDown'){event.preventDefault();const next=new Date(parseDateKey(key));next.setUTCMonth(next.getUTCMonth()+(event.key==='PageUp'?-1:1));const nextKey=dateKey(next);focusDate(nextKey>today?today:nextKey)}};
 return <div className="date-range-calendar" aria-label="Custom contribution date and time range" aria-busy={fetching}>
  <div className="calendar-toolbar"><button type="button" aria-label="Previous month" disabled={fetching} onClick={()=>moveMonth(-1)}>‹</button><strong aria-live="polite">{visibleMonth.toLocaleString('en',{month:'long',year:'numeric',timeZone:'UTC'})}</strong><button type="button" aria-label="Next month" disabled={fetching||monthKey(visibleMonth)>=today.slice(0,7)} onClick={()=>moveMonth(1)}>›</button></div>
  <div className="calendar-weekdays" aria-hidden="true">{['Mo','Tu','We','Th','Fr','Sa','Su'].map(day=><span key={day}>{day}</span>)}</div>
  <div className="calendar-grid" role="grid" aria-label={`${visibleMonth.toLocaleString('en',{month:'long',year:'numeric',timeZone:'UTC'})} date range`} ref={gridRef} onMouseLeave={()=>setHoveredDate('')}>
   {days.map(day=>{const key=dateKey(day),outside=key.slice(0,7)!==monthKey(visibleMonth),start=key===rangeStart,end=key===rangeEnd,between=Boolean(rangeStart&&rangeEnd&&key>rangeStart&&key<rangeEnd),future=key>today,preview=Boolean(selecting==='end'&&hoveredDate&&(start||end||between));return <button type="button" role="gridcell" data-date={key} key={key} className={`${outside?'outside ':''}${start?'range-start ':''}${end?'range-end ':''}${between?'in-range ':''}${preview?'range-preview ':''}`.trim()} aria-label={`${day.toLocaleString('en',{weekday:'long',month:'long',day:'numeric',year:'numeric',timeZone:'UTC'})}${start?', selected as range start':''}${end?', selected as range end':''}`} aria-selected={Boolean((start||end)&&!preview)} tabIndex={key===focusedDate?0:-1} disabled={fetching||future} onMouseEnter={()=>{if(selecting==='end'&&!future)setHoveredDate(key)}} onFocus={()=>{setFocusedDate(key);if(selecting==='end'&&!future)setHoveredDate(key)}} onClick={()=>setDate(key)} onKeyDown={event=>onDayKeyDown(event,key)}>{day.getUTCDate()}</button>})}
  </div>
  <span className="calendar-status-chip" role="status">{selecting==='end'?'Pick end':startDate&&endDate?'Range set':'Pick start'}</span>
  <div className="calendar-time-fields">
   <label><span>Start time</span><input type="time" aria-label="Start time" value={startTime} disabled={fetching||!startDate} onChange={event=>setStartTime(event.target.value)}/></label>
   <label><span>End time</span><input type="time" aria-label="End time" value={endTime} disabled={fetching||!endDate} onChange={event=>setEndTime(event.target.value)}/></label>
  </div>
  {(fetching||validationError)&&<div className="calendar-message-slot">{fetching?<p className="calendar-fetch-status" role="status">Syncing…</p>:<p className="window-validation-error" role="alert">{validationError}</p>}</div>}
 </div>
}
