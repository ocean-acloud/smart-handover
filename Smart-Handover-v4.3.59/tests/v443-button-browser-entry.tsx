import React from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {Button} from '../src/components/ui/button';

const rootNode=document.getElementById('root')!;
const tabs=[
 {name:'My handover',buttons:[['Generate with Rovo','default'],['Refresh Jira','outline'],['Clear handover','ghost']]},
 {name:"User's tickets",buttons:[['Generate with Rovo','default'],['Refresh Jira','outline'],["Clear user's tickets",'ghost']]},
 {name:'Colleague follow-up',buttons:[['Generate follow-up','default'],['Refresh Jira','outline'],['Copy','outline'],['Clear colleague follow-up','ghost'],['Reset to last 24 hours','outline']]}
] as const;
flushSync(()=>createRoot(rootNode).render(<>{tabs.map(tab=><section data-tab={tab.name} key={tab.name}>{tab.buttons.map(([label,variant],index)=><Button key={label} data-action-button="true" variant={variant} size={index%2?'sm':'default'} reserveLabel="Starting Rovo in background">{label}</Button>)}</section>)}</>));
const values=[...rootNode.querySelectorAll<HTMLButtonElement>('[data-action-button="true"]')].map(node=>{const style=getComputedStyle(node);return{height:style.height,paddingLeft:style.paddingLeft,paddingRight:style.paddingRight,fontSize:style.fontSize,borderRadius:style.borderRadius,minWidth:style.minWidth}}),first=JSON.stringify(values[0]),pass=values.length===11&&values.every(value=>JSON.stringify(value)===first)&&values[0].height==='38px'&&values[0].paddingLeft==='14px'&&values[0].fontSize==='13px'&&values[0].borderRadius==='8px'&&values[0].minWidth==='144px';
document.body.innerHTML=`<pre id="button-test-result" data-status="${pass?'pass':'fail'}">${JSON.stringify(values)}</pre>`;
if(!pass)throw new Error('Action button computed sizes differ across tabs: '+JSON.stringify(values));
