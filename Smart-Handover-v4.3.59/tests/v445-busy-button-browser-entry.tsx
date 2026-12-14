import React from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {Button} from '../src/components/ui/button';

const rootNode=document.getElementById('root')!;
const actions=[
 ['My handover','Generate with Rovo','Waiting for Rovo','Starting Rovo in background','default'],
 ['My handover','Refresh','Refreshing…','Refreshing Jira','outline'],
 ['My handover','Clear','Clearing…','Clearing saved state','ghost'],
 ['My handover','Retry','Retrying…','Retrying Rovo generation','outline'],
 ['My handover','Undo delete','Restoring…','Restoring deleted row','outline'],
 ['My handover','Delete','Deleting…','Deleting preview row','ghost'],
 ['My handover','Copy','Copying…','Copying handover table','outline'],
 ['My handover','Post to Teams','Posting to Teams…','Posting to Teams…','default'],
 ["User's tickets",'Generate / replace result','Validating automatically…','Starting Rovo in background','default'],
 ["User's tickets",'Refresh','Refreshing…','Refreshing Jira','outline'],
 ["User's tickets",'Clear','Clearing…','Clearing saved state','ghost'],
 ["User's tickets",'Copy','Copying…','Copying handover table','outline'],
 ["User's tickets",'Post to Teams','Posting to Teams…','Posting to Teams…','default'],
 ['Colleague follow-up','Sync','Syncing…','Synchronizing Jira','outline'],
 ['Colleague follow-up','Last 24 hours','Updating…','Updating contribution window','default'],
 ['Colleague follow-up','Custom range','Opening…','Opening custom contribution range','outline'],
 ['Colleague follow-up','Generate follow-up','Waiting for Rovo','Starting Rovo in background','default'],
 ['Colleague follow-up','Refresh','Refreshing…','Refreshing Jira','outline'],
 ['Colleague follow-up','Copy','Copying…','Copying colleague follow-up','outline'],
 ['Colleague follow-up','Clear','Clearing…','Clearing colleague follow-up','ghost'],
 ['Global','Copy diagnostics','Copying diagnostics…','Copying diagnostics…','outline'],
 ['Global','Diagnostics copied','Copying diagnostics…','Copying diagnostics…','outline'],
 ['Global','Clear all','Clearing…','Clearing all saved state','ghost'],
 ['Global','Configure','Opening…','Opening configuration','ghost'],
 ['Global','Retry cleanup','Retrying cleanup…','Retrying cleanup…','outline'],
 ['Global','Cancel','Cancelling…','Cancelling Rovo automation','outline'],
 ['Global','Save','Saving…','Saving configuration','default'],
 ['Global','Stop app','Stopping…','Stopping Smart Handover','ghost']
] as const;
flushSync(()=>createRoot(rootNode).render(<><div id="light-buttons">{actions.map(([tab,idle,busy,reserve,variant],index)=><div className="button-pair" data-pair={index} data-tab={tab} key={`${tab}-${idle}`}><Button data-state="idle" variant={variant} size={index%2?'sm':'default'} reserveLabel={reserve} busyStatus={reserve}>{idle}</Button><Button data-state="busy" variant={variant} size={index%2?'sm':'default'} reserveLabel={reserve} busyStatus={busy} busy disabled>{busy}</Button></div>)}</div><div className="dark" id="dark-buttons"><Button data-contrast="dark" busy disabled busyStatus="Waiting for Rovo" reserveLabel="Starting Rovo in background">Waiting for Rovo</Button></div></>));
const rect=(node:Element)=>node.getBoundingClientRect(),pairs=[...rootNode.querySelectorAll<HTMLElement>('.button-pair')],failures:string[]=[];
for(const pair of pairs){const idle=pair.querySelector<HTMLButtonElement>('[data-state="idle"]')!,busy=pair.querySelector<HTMLButtonElement>('[data-state="busy"]')!,idleLabel=idle.querySelector<HTMLElement>('.button-label')!,spinner=busy.querySelector<HTMLElement>('.button-spinner-slot')!,label=busy.querySelector<HTMLElement>('.button-label')!,i=rect(idle),il=rect(idleLabel),b=rect(busy),s=rect(spinner),l=rect(label),idleStyle=getComputedStyle(idle),innerLeft=i.left+parseFloat(idleStyle.borderLeftWidth),innerRight=i.right-parseFloat(idleStyle.borderRightWidth),leftGap=il.left-innerLeft,rightGap=innerRight-il.right,gapDelta=Math.abs(leftGap-rightGap),intersects=!(s.right<=l.left||l.right<=s.left||s.bottom<=l.top||l.bottom<=s.top),fullyVisible=l.left>=b.left-.1&&l.right<=b.right+.1&&label.scrollWidth<=label.clientWidth+1,same=Math.abs(i.width-b.width)<.1&&Math.abs(i.height-b.height)<.1;if(gapDelta>1)failures.push(`idle-off-center:${pair.dataset.tab}:${pair.dataset.pair}:${leftGap.toFixed(2)}/${rightGap.toFixed(2)}`);if(idle.querySelector('.button-spinner-slot'))failures.push(`idle-spinner-slot:${pair.dataset.pair}`);if(intersects)failures.push(`overlap:${pair.dataset.pair}`);if(!fullyVisible)failures.push(`clipped:${pair.dataset.pair}`);if(!same)failures.push(`size:${pair.dataset.pair}:${i.width}x${i.height}/${b.width}x${b.height}`);if(getComputedStyle(spinner).position==='absolute')failures.push(`absolute-spinner:${pair.dataset.pair}`)}
const parse=(value:string)=>{const m=value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);return m?[+m[1],+m[2],+m[3]]:[0,0,0]},lum=(rgb:number[])=>{const c=rgb.map(x=>{const v=x/255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4});return .2126*c[0]+.7152*c[1]+.0722*c[2]},ratio=(a:number[],b:number[])=>{const x=lum(a),y=lum(b);return(Math.max(x,y)+.05)/(Math.min(x,y)+.05)};
const light=rootNode.querySelector<HTMLButtonElement>('[data-state="busy"]')!,dark=rootNode.querySelector<HTMLButtonElement>('[data-contrast="dark"]')!,lightStyle=getComputedStyle(light),darkStyle=getComputedStyle(dark),lightContrast=ratio(parse(lightStyle.color),parse(lightStyle.backgroundColor)),darkContrast=ratio(parse(darkStyle.color),parse(darkStyle.backgroundColor));if(lightContrast<4.5)failures.push(`light-contrast:${lightContrast}`);if(darkContrast<4.5)failures.push(`dark-contrast:${darkContrast}`);
const first=getComputedStyle(rootNode.querySelector<HTMLButtonElement>('[data-state="idle"]')!);if(first.height!=='38px'||first.paddingLeft!=='14px'||first.fontSize!=='13px'||first.borderRadius!=='8px'||first.minWidth!=='144px')failures.push(`shared-size:${first.height}/${first.paddingLeft}/${first.fontSize}/${first.borderRadius}/${first.minWidth}`);
const pass=pairs.length===actions.length&&!failures.length;document.body.innerHTML=`<pre id="busy-button-test-result" data-status="${pass?'pass':'fail'}" data-pairs="${pairs.length}" data-light-contrast="${lightContrast.toFixed(2)}" data-dark-contrast="${darkContrast.toFixed(2)}">${JSON.stringify(failures)}</pre>`;if(!pass)throw new Error('Busy button geometry failed: '+JSON.stringify(failures));
