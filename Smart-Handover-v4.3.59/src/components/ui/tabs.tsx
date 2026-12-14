import * as React from 'react';
export function Tabs({value,onValueChange,items}:{value:string;onValueChange:(v:string)=>void;items:{value:string;label:string}[]}){return <div className="tabs" role="tablist">{items.map(i=><button key={i.value} role="tab" aria-selected={value===i.value} onClick={()=>onValueChange(i.value)}>{i.label}</button>)}</div>}
