// Smart Handover by Ocean Nguyen <ocean.nguyen@acloud.asia>
(() => {
  'use strict';
  const CONTENT_VERSION='4.3.59';
  if(globalThis.SmartHandoverRovoBridge&&globalThis.SmartHandoverRovoBridge.version===CONTENT_VERSION){globalThis.SmartHandoverRovoBridge.heartbeat();return}
  const documentIdentity=`${globalThis.performance&&globalThis.performance.timeOrigin||Date.now()}:${Math.random().toString(16).slice(2)}`;
  let activeRequestId = '';
  let cancelled = false;
  let recoverableJob = null, recoverableBefore = new Set(),captureProbe=null;
  const completedRequestIds = new Set();
  function rememberCompletedRequest(requestId){completedRequestIds.delete(requestId);completedRequestIds.add(requestId);while(completedRequestIds.size>64)completedRequestIds.delete(completedRequestIds.values().next().value)}
  let cancelActiveWait = null;
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const text = node => String(node && (node.innerText || node.textContent) || '').trim();
  const visible = node => {
    if (!node || !(node instanceof Element)) return false;
    const style = getComputedStyle(node), box = node.getBoundingClientRect();
    return style.display !== 'none' && style.visibility !== 'hidden' && box.width > 0 && box.height > 0;
  };
  function emit(requestId, event) {
    chrome.runtime.sendMessage({ type: 'ROVO_EVENT', requestId, event }).catch(() => {});
  }
  async function emitAcknowledged(requestId,event){try{return await chrome.runtime.sendMessage({type:'ROVO_EVENT',requestId,event})}catch{return null}}
  async function emitEventReliably(requestId,event){const delays=[0,100,300,700,1500];let last='';for(const delay of delays){if(delay)await sleep(delay);try{const receipt=await chrome.runtime.sendMessage({type:'ROVO_EVENT',requestId,event});if(receipt&&receipt.accepted)return receipt;last=String(receipt&&receipt.phase||'not accepted');if(receipt&&['cancelled','stale','workspace-mismatch','result-conflict'].includes(receipt.phase))break}catch(error){last=String(error&&error.message||error)}}throw Object.assign(new Error(`[stage-emission] ${String(event.stage||event.type)} was not acknowledged by the service worker: ${last}`),{phase:'waiting',recoverable:true})}
  function heartbeat(){chrome.runtime.sendMessage({type:'ROVO_HEARTBEAT',version:CONTENT_VERSION,requestId:activeRequestId||recoverableJob&&recoverableJob.requestId||'',documentIdentity,url:location.href,submitState:activeRequestId?'active':completedRequestIds.has(recoverableJob&&recoverableJob.requestId)?'completed':recoverableJob?'initialized':'idle'}).catch(()=>{})}
  globalThis.SmartHandoverRovoBridge={version:CONTENT_VERSION,documentIdentity,heartbeat};
  addEventListener('pageshow',heartbeat);addEventListener('popstate',heartbeat);addEventListener('hashchange',heartbeat);if(typeof setInterval==='function')setInterval(heartbeat,5000);heartbeat();
  async function emitResultReliably(requestId,response,workspaceOwned=true,onAttempt=null) {
    const delays=[0,200,600,1200,2400];let last='';
    for(let index=0;index<delays.length;index++){const delay=delays[index];if(delay)await sleep(delay);if(onAttempt)await onAttempt(index+1);try{const receipt=await chrome.runtime.sendMessage({type:'ROVO_EVENT',requestId,event:{type:'RESULT',response,workspaceOwned}});if(receipt&&receipt.accepted)return receipt;last=String(receipt&&receipt.phase||'not accepted');if(receipt&&['cancelled','stale','workspace-mismatch','result-conflict'].includes(receipt.phase))break}catch(error){last=String(error&&error.message||error)}}
    throw Object.assign(new Error('[content-result-emission] The completed result remains visible in the request-owned workspace because service-worker receipt failed: '+last),{phase:'waiting',recoverable:true});
  }
  function signInRequired() {
    if (/id\.atlassian\.com/i.test(location.hostname) || /\/login|\/signin/i.test(location.pathname)) return true;
    if (document.querySelector('input[type="password"]')) return true;
    return Boolean(document.querySelector('form[action*="login" i],form[action*="signin" i],[data-testid*="login" i],[data-testid*="signin" i]'));
  }
  const ROVO_LAUNCHER_SELECTORS={
    spotlightExact:'button[data-spotlight-target="rovo-chat-ask-rovo-button"]',
    spotlightAny:'[data-spotlight-target]',
    dataTestId:'button[data-testid="rovo-chat-button"],button[data-testid*="ask-rovo" i],button[data-testid*="rovo" i][aria-haspopup],[role="button"][data-testid*="rovo" i],a[data-testid*="rovo" i][href]',
    aria:'[role="button"][aria-controls*="rovo" i],button[aria-controls*="rovo" i],button[aria-haspopup][aria-describedby*="rovo" i]'
  };
  function enabledButton(node){const button=node&&(node.tagName==='BUTTON'||node.matches&&node.matches('button,[role="button"]'))?node:node&&node.closest&&node.closest('button,[role="button"]');return button&&visible(button)&&!button.disabled&&button.getAttribute('aria-disabled')!=='true'?button:null}
  function rovoLogoSvg(button){const required=['--rovo-blue-color','--rovo-green-color','--rovo-purple-color','--rovo-yellow-color'];return[...button.querySelectorAll('svg')].some(svg=>{const fills=new Set([...svg.querySelectorAll('path')].map(path=>String(path.getAttribute('fill')||path.style&&path.style.fill||'').toLowerCase()));return required.every(color=>[...fills].some(fill=>fill.includes(color)))})}
  function launcherDiagnostics(){return{selectorCounts:{spotlightExact:0,spotlightAny:0,dataTestId:0,aria:0,logo:0},buttonFound:false,buttonClicked:false,composerAppeared:false,strategy:'none'}}
  function findRovoLauncher(previous=launcherDiagnostics()) {
    const diagnostics={...previous,selectorCounts:{...previous.selectorCounts}};
    const exact=[...document.querySelectorAll(ROVO_LAUNCHER_SELECTORS.spotlightExact)];diagnostics.selectorCounts.spotlightExact=exact.length;
    const any=[...document.querySelectorAll(ROVO_LAUNCHER_SELECTORS.spotlightAny)].filter(node=>{const value=String(node.getAttribute('data-spotlight-target')||'').toLowerCase();return value.includes('rovo')&&value.includes('chat')});diagnostics.selectorCounts.spotlightAny=any.length;
    const testIds=[...document.querySelectorAll(ROVO_LAUNCHER_SELECTORS.dataTestId)];diagnostics.selectorCounts.dataTestId=testIds.length;
    const aria=[...document.querySelectorAll(ROVO_LAUNCHER_SELECTORS.aria)];diagnostics.selectorCounts.aria=aria.length;
    const logo=[...document.querySelectorAll('button,[role="button"]')].filter(node=>visible(node)&&!node.disabled&&node.getAttribute('aria-disabled')!=='true'&&rovoLogoSvg(node));diagnostics.selectorCounts.logo=logo.length;
    for(const [strategy,nodes] of [['spotlightExact',exact],['spotlightAny',any],['dataTestId',testIds],['aria',aria],['logo',logo]]){const button=nodes.map(enabledButton).find(Boolean);if(button){diagnostics.buttonFound=true;diagnostics.strategy=strategy;return{button,diagnostics}}}
    diagnostics.buttonFound=false;diagnostics.strategy='none';return{button:null,diagnostics};
  }
  function findNewConversationButton() {
    const selectors = [
      'button[data-testid*="new-chat" i]', 'button[data-testid*="new-conversation" i]',
      '[data-testid*="conversation" i] button[data-testid*="new" i]', 'a[href*="/rovo/chat/new" i]'
    ];
    for (const selector of selectors) { const found = [...document.querySelectorAll(selector)].find(visible); if (found) return found; }
    const navigation=[...document.querySelectorAll('nav,[role="navigation"],[data-testid*="sidebar" i]')].filter(visible);return navigation.flatMap(scope=>[...scope.querySelectorAll('button')]).find(node=>visible(node)&&!node.disabled&&node.querySelector('svg'))||null;
  }
  function composerValue(composer) { return String(composer && ('value' in composer ? composer.value : composer.textContent) || ''); }
  async function prepareTemporaryConversation(requestId) {
    const button = findNewConversationButton();
    if (!button) {const composer=findComposer();if(composer&&composerScore(composer)>=4)return{createdByRequest:true,workspaceComposer:true};throw Object.assign(new Error('[composer-not-found] A request-owned Rovo composer was not available.'),{phase:'rovo-error',stage:'composer-not-found',recoverable:true});}
    button.click();
    emit(requestId, { type: 'STATUS', phase: 'waiting', detail: 'Creating a dedicated temporary Rovo conversation.' });
    for (let attempt = 0; attempt < 30 && !cancelled; attempt++) {
      const composer = findComposer();
      if (composer && composerScore(composer) >= 4) return { createdByRequest: true };
      await sleep(300);
    }
    throw new Error('The request-owned new Rovo conversation did not expose a usable composer within the bounded wait.');
  }
  function composerScore(node) {
    if (!visible(node) || node.disabled || node.readOnly || node.getAttribute('aria-disabled') === 'true' || node.getAttribute('contenteditable') === 'false') return -1;
    let score = 0;
    if (node.matches('textarea,[contenteditable="true"],[role="textbox"]')) score += 4;
    if (node.closest('form')) score += 4;
    if (node.closest('main,[role="main"],[role="dialog"],[role="log"]')) score += 2;
    if (node.getAttribute('aria-multiline') === 'true' || node.tagName === 'TEXTAREA') score += 1;
    const box=node.getBoundingClientRect();score+=Math.min(3,Math.max(0,Math.floor(box.top/300)));
    return score;
  }
  function findComposer() {
    const candidates = [...document.querySelectorAll('textarea,[contenteditable="true"],[role="textbox"]')];
    return candidates.sort((a, b) => composerScore(b) - composerScore(a))[0] || null;
  }
  function rovoComposerScope(node){return node&&node.closest('[data-testid*="rovo" i],[data-testid*="chat" i],[data-testid*="conversation" i],[data-spotlight-target*="rovo" i],[role="dialog"],[role="log"]')}
  function findRovoComposer(){const candidates=[...document.querySelectorAll('textarea,[contenteditable="true"],[role="textbox"]')].filter(node=>composerScore(node)>=4&&Boolean(rovoComposerScope(node)));return candidates.sort((a,b)=>composerScore(b)-composerScore(a))[0]||null}
  async function ensureRovoChatOpen(requestId,timeoutMs=45000){
    const deadline=Date.now()+timeoutMs,quietMs=Number(globalThis.SmartHandoverLauncherQuietMs||500),clicked=new WeakSet();let diagnostics=launcherDiagnostics(),lastMutation=Date.now(),route=location.href,observer=null,wake=null;
    const waitForChange=()=>new Promise(resolve=>{let settled=false;const done=()=>{if(settled)return;settled=true;wake=null;resolve()};wake=done;setTimeout(done,200)});
    try{observer=new MutationObserver(()=>{lastMutation=Date.now();if(wake)wake()});observer.observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['data-spotlight-target','data-testid','aria-controls','aria-disabled','disabled']})}catch{}
    try{while(Date.now()<deadline&&!cancelled){
      if(signInRequired())throw Object.assign(new Error('Sign in to Atlassian in this browser profile, then retry from Smart Handover.'),{phase:'sign-in-required',stage:'sign-in-required'});
      const composer=findRovoComposer();if(composer){diagnostics.composerAppeared=true;emit(requestId,{type:'PIPELINE_STAGE',stage:'rovo-chat-opened',diagnostics:{launcherDiagnostics:diagnostics}});return composer}
      if(location.href!==route){route=location.href;lastMutation=Date.now()}
      const found=findRovoLauncher(diagnostics);diagnostics=found.diagnostics;
      if(found.button&&document.readyState==='complete'&&Date.now()-lastMutation>=quietMs&&!clicked.has(found.button)){clicked.add(found.button);diagnostics.buttonClicked=true;found.button.click()}
      await waitForChange();
    }}finally{if(observer)observer.disconnect();wake=null}
    const failure=Object.assign(new Error('[rovo-chat-not-opened] Ask Rovo launcher/composer did not become available within the bounded wait. The request-owned workspace remains open.'),{phase:'rovo-error',stage:'rovo-chat-not-opened',recoverable:true,launcherDiagnostics:diagnostics});emit(requestId,{type:'PIPELINE_STAGE',stage:'rovo-chat-not-opened',detail:failure.message,diagnostics:{launcherDiagnostics:diagnostics}});throw failure
  }
  async function waitForPageReady(requestId,timeoutMs=45000,requireRovoScope=false) {
    const deadline=Date.now()+timeoutMs,quietMs=Number(globalThis.SmartHandoverPageQuietMs||800);let lastMutation=Date.now(),missingSince=0,observer=null;
    try{observer=new MutationObserver(records=>{if(records.some(record=>record.type==='childList'&&record.addedNodes.length+record.removedNodes.length>0))lastMutation=Date.now()});observer.observe(document.documentElement,{childList:true,subtree:true})}catch{}
    try{while(Date.now()<deadline&&!cancelled){if(signInRequired())throw Object.assign(new Error('Sign in to Atlassian in this browser profile, then retry from Smart Handover.'),{phase:'sign-in-required',stage:'sign-in-required'});let composer=requireRovoScope?findRovoComposer():findComposer();if(!composer&&requireRovoScope){if(!missingSince)missingSince=Date.now();if(Date.now()-missingSince>=600){composer=await ensureRovoChatOpen(requestId,Math.min(15000,Math.max(500,deadline-Date.now())));missingSince=0;lastMutation=Date.now()}}else if(composer)missingSince=0;if(document.readyState==='complete'&&composer&&composerScore(composer)>=4&&Date.now()-lastMutation>=quietMs){emit(requestId,{type:'PIPELINE_STAGE',stage:'page-ready'});return composer}await sleep(200)}}finally{if(observer)observer.disconnect()}
    throw Object.assign(new Error('[page-not-ready] The request-owned Rovo page did not settle with a visible editable composer.'),{phase:'rovo-error',stage:'page-not-ready',recoverable:true});
  }
  async function waitForComposer(requestId) {
    for (let attempt = 0; attempt < 80 && !cancelled; attempt++) {
      if (signInRequired()) throw Object.assign(new Error('Sign in to Atlassian in this browser profile, then retry from Smart Handover.'), { phase: 'sign-in-required' });
      const composer = findComposer();
      if (composer && composerScore(composer) >= 4) return composer;
      if (attempt === 0 || attempt === 20) {
        const launcher = findRovoLauncher().button;
        if (launcher) launcher.click();
      }
      if (attempt === 20) emit(requestId, { type: 'STATUS', phase: 'waiting', detail: 'Rovo is loading; Smart Handover is still waiting.' });
      await sleep(500);
    }
    throw Object.assign(new Error('[composer-not-found] A visible enabled editable Rovo composer was not found.'),{phase:'rovo-error',stage:'composer-not-found',recoverable:true});
  }
  function setComposerValue(node, value) {
    node.focus();
    if(node.isContentEditable&&document.execCommand){try{document.execCommand('selectAll',false);document.execCommand('insertText',false,value)}catch{}}
    if (node instanceof HTMLTextAreaElement || node instanceof HTMLInputElement) {
      const prototype = node instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(prototype, 'value').set;
      setter.call(node, value);
    } else if(!composerValue(node).includes(value)) {
      node.textContent = value;
    }
    try{node.dispatchEvent(new InputEvent('beforeinput',{bubbles:true,cancelable:true,inputType:'insertText',data:value}))}catch{}
    node.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
    node.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function findSubmit(composer) {
    const scope = composer.closest('form') || composer.parentElement || document;
    const candidates = [...scope.querySelectorAll('button')].filter(visible);
    return candidates.find(node => node.type === 'submit' && !node.disabled && node.getAttribute('aria-disabled')!=='true')
      || [...candidates].reverse().find(node => !node.disabled && node.getAttribute('aria-disabled')!=='true')
      || null;
  }
  function submitPrompt(composer) {
    const button = findSubmit(composer);
    if (button) { button.click(); return; }
    composer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
    composer.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }));
  }
  function markerInUserTurn(marker){if(!marker)return false;return [...document.querySelectorAll('[data-message-author-role="user"],[data-author-role="user"],[data-role="user"],[data-testid*="user-message" i],[data-testid*="user-turn" i]')].some(node=>visible(node)&&text(node).includes(marker))}
  async function confirmPromptSent(marker,composer,timeoutMs=10000){const deadline=Date.now()+timeoutMs;while(Date.now()<deadline&&!cancelled){if(markerInUserTurn(marker)&&(!composer.isConnected||!composerValue(composer).trim()))return true;if(signInRequired())throw Object.assign(new Error('Atlassian sign-in is required before prompt submission can complete.'),{phase:'sign-in-required',stage:'sign-in-required'});await sleep(150)}return false}
  async function submitPromptReliably(composer,value,marker,requestId,requireRovoScope=false) {
    const delays=Array.isArray(globalThis.SmartHandoverSubmitRetryDelays)?globalThis.SmartHandoverSubmitRetryDelays:[0,400,1000],confirmMs=Number(globalThis.SmartHandoverSubmitConfirmMs||10000);let failure='send-not-confirmed';
    for(let attempt=0;attempt<delays.length&&!cancelled;attempt++){
      if(delays[attempt])await sleep(delays[attempt]);if(markerInUserTurn(marker))return{confirmed:true,duplicateAvoided:true};
      composer=await waitForPageReady(requestId,15000,requireRovoScope);setComposerValue(composer,value);await sleep(100);
      if(!composerValue(composer).includes(marker)){failure='prompt-not-inserted';continue}emit(requestId,{type:'PIPELINE_STAGE',stage:'prompt-inserted'});
      const button=findSubmit(composer);if(button)button.click();else submitPrompt(composer);
      if(await confirmPromptSent(marker,composer,confirmMs)){emit(requestId,{type:'PIPELINE_STAGE',stage:'prompt-submitted'});return{confirmed:true}}
      failure='send-not-confirmed';
    }
    throw Object.assign(new Error(`[${failure}] Rovo prompt submission could not be confirmed after bounded retries.`),{phase:'rovo-error',stage:failure,recoverable:true});
  }
  function composerScopes() {
    return [...document.querySelectorAll('textarea,[contenteditable="true"],[role="textbox"]')].filter(visible).map(node => node.closest('form,[data-testid*="composer" i],[data-testid*="prompt" i],[data-testid*="chat-input" i]') || node);
  }
  function ignoredResponseNode(node) {
    if (!node || !(node instanceof Element) || !visible(node)) return true;
    if (isUserAuthored(node)) return true;
    if (node.closest('nav,header,footer,[role="navigation"],[data-testid*="navigation" i],[data-testid*="footer" i],[data-testid*="composer" i],[data-testid*="prompt" i],[data-testid*="chat-input" i]')) return true;
    return composerScopes().some(scope => scope === node || scope.contains(node) || node.contains(scope));
  }
  function isUserAuthored(node){if(!node||!(node instanceof Element))return false;const own=[node.getAttribute&&node.getAttribute('data-message-author-role'),node.getAttribute&&node.getAttribute('data-author-role'),node.getAttribute&&node.getAttribute('data-role')].filter(Boolean).join(' ').toLowerCase();if(own.split(/\s+/).includes('user'))return true;return Boolean(node.closest&&node.closest('[data-message-author-role="user"],[data-author-role="user"],[data-role="user"],[data-testid*="user-message" i],[data-testid*="user-turn" i]'))}
  function candidateContainers() {
    const selectors = [
      '[data-testid*="assistant-message" i]', '[data-testid*="assistant-turn" i]', '[data-testid*="rovo-message" i]', '[data-testid*="conversation-turn" i]', '[data-testid*="chat-message" i]',
      '[role="article"]', 'article', '[role="listitem"]', '[role="log"] > *', '[aria-live="polite"] > *'
    ];
    const result = [], seen = new Set();
    for (const selector of selectors) for (const node of document.querySelectorAll(selector)) {
      if (seen.has(node) || ignoredResponseNode(node)) continue;
      const value = text(node);
      if (!value || value.length < 10) continue;
      seen.add(node); result.push(node);
    }
    for (const node of document.querySelectorAll('main section,main div,[data-testid*="conversation" i] section,[data-testid*="conversation" i] div')) {
      if (seen.has(node) || ignoredResponseNode(node)) continue;
      const value = text(node);
      if (!value || value.length < 20 || !/[\[{]/.test(value)) continue;
      seen.add(node); result.push(node);
    }
    return result.sort((left, right) => left === right ? 0 : left.compareDocumentPosition(right) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
  }
  function structuredTableValue(node){if(!node||!node.querySelectorAll)return'';const table=node.matches&&node.matches('table,[role="table"],[role="grid"]')&&node.outerHTML?node:node.querySelector&&node.querySelector('table,[role="table"],[role="grid"]');if(table&&table.outerHTML)return table.outerHTML;const scope=table||node,rows=[];for(const row of scope.querySelectorAll('[role="row"]')){const cells=[...row.querySelectorAll('[role="columnheader"],[role="cell"],[role="gridcell"]')].map(cell=>cleanCandidateText(cell.innerText||cell.textContent));if(cells.length)rows.push(`| ${cells.join(' | ')} |`)}return rows.join('\n')}
  function cleanCandidateText(value){return String(value||'').replace(/\s+/g,' ').trim()}
  function responseValue(node) {const table=structuredTableValue(node);if(table)return table;const code=node&&node.querySelector&&node.querySelector('pre code');return String(code?code.textContent:node&&(node.innerText||node.textContent)||'').trim(); }
  function ignoredFallbackNode(node) {
    if (!node || !(node instanceof Element) || !visible(node)) return true;
    return Boolean(node.closest('nav,header,footer,[role="navigation"],[data-testid*="navigation" i],[data-testid*="footer" i],[data-testid*="composer" i],[data-testid*="prompt" i],[data-testid*="chat-input" i]'));
  }
  function documentFallbackCandidates() {
    const result = [], seenText = new Set(), roots = [
      ...document.querySelectorAll('main,[role="main"],[role="log"],[data-testid*="conversation" i],[data-testid*="chat" i]'),
      document.body
    ].filter(Boolean);
    const add = node => {
      if (!node || ignoredFallbackNode(node)) return;
      const value = responseValue(node);
      if (value.length < 20 || !/[\[{]/.test(value) || seenText.has(value)) return;
      seenText.add(value); result.push({ node, text: value, source: 'document-fallback' });
    };
    for (const root of roots) {
      const descendants = [...root.querySelectorAll('article,section,div,pre,code,[role="article"],[role="listitem"]')];
      for (let index = Math.max(0, descendants.length - 300); index < descendants.length; index++) add(descendants[index]);
      add(root);
    }
    return result;
  }
  function promptEcho(node,value,job){if(isUserAuthored(node))return true;if(job.promptMarker&&String(value).includes(job.promptMarker))return true;if(job.promptHash&&payloadHash(String(value))===job.promptHash)return true;if(job.prompt&&String(value).includes(job.prompt.slice(0,160)))return true;return false}
  function rejectionReason(descriptor,validation){if(!descriptor.visible)return'not-visible';if(descriptor.userAuthored||descriptor.promptEcho)return'prompt-echo';if(!validation.responseFormatDetected)return'none-format';if(validation.invalidRows||validation.invalidTickets)return'missing-fields';if(validation.duplicates&&validation.duplicates.length)return'duplicate-ids';if(validation.unknown&&validation.unknown.length)return'unknown-ids';if(validation.missing&&validation.missing.length)return'missing-ids';return''}
  function candidateDescriptors(job){const selectors=['[data-testid*="assistant-message" i]','[data-testid*="assistant-turn" i]','[data-testid*="rovo-message" i]','[data-testid*="conversation-turn" i]','[data-testid*="chat-message" i]','[data-testid*="user-message" i]','[data-testid*="user-turn" i]','[role="article"]','article','[role="listitem"]','[role="log"] > *','[aria-live="polite"] > *','main section','main div','[data-testid*="conversation" i] section','[data-testid*="conversation" i] div'],nodes=[],seen=new Set();for(const selector of selectors){for(const node of document.querySelectorAll(selector)){if(seen.has(node))continue;seen.add(node);nodes.push(node);if(nodes.length>=40)break}if(nodes.length>=40)break}const fallback=documentFallbackCandidates();for(const entry of fallback){if(nodes.length>=40)break;if(entry.node&&!seen.has(entry.node)){seen.add(entry.node);nodes.push(entry.node)}}return nodes.slice(0,40).map((node,index)=>{const value=responseValue(node),userAuthored=isUserAuthored(node);return{index,node,value,visible:visible(node),userAuthored,containsPromptMarker:Boolean(job.promptMarker&&String(value).includes(job.promptMarker)),promptEcho:promptEcho(node,value,job),tag:String(node.tagName||'').toLowerCase()||'unknown',role:String(node.getAttribute&&node.getAttribute('role')||'')}})}
  function captureValues(job){const parser=globalThis.SmartHandoverRovoResponse,descriptors=candidateDescriptors(job),expected=[...(job.expectedCaseIds||[])],expectedSet=new Set(expected.map(id=>String(id).toUpperCase())),reports=[],eligible=[],promptEchoExcluded=descriptors.filter(item=>item.userAuthored||item.promptEcho).length;for(const descriptor of descriptors){const validation=parser?parser.extract(descriptor.value,expected,job.mode):{ok:false,validJson:false,missing:expected,duplicates:[],unknown:[],responseFormatDetected:'',rowsParsed:0},ids=[...new Set([...String(descriptor.value||'').toUpperCase().matchAll(/\b[A-Z][A-Z0-9_]*-\d+\b/g)].map(match=>match[0]).filter(id=>expectedSet.has(id)))],reason=rejectionReason(descriptor,validation);reports.push({index:descriptor.index,tag:descriptor.tag,role:descriptor.role,userAuthored:descriptor.userAuthored,containsPromptMarker:descriptor.containsPromptMarker,detectedFormat:validation.responseFormatDetected||'none',rowsParsed:Number(validation.rowsParsed||0),expectedIdsContained:ids,rejectionReason:reason||''});if(descriptor.visible&&!descriptor.userAuthored&&!descriptor.promptEcho)eligible.push({...descriptor,validation})}let selected=null;for(let index=eligible.length-1;index>=0;index--){if(eligible[index].validation.ok){selected={index:eligible[index].index,text:eligible[index].value,validation:eligible[index].validation,diagnostics:{}};break}}let best=selected;if(!best){for(let index=eligible.length-1;index>=0;index--){if(eligible[index].validation.validJson||eligible[index].validation.rowsParsed){best={index:eligible[index].index,text:eligible[index].value,validation:eligible[index].validation,diagnostics:{}};break}}}const validation=best&&best.validation;return{selected:best,diagnostics:{candidateCount:descriptors.length,validJsonSeen:eligible.some(item=>item.validation.validJson),expectedIds:expected,missingIds:validation&&validation.missing||expected,duplicateIds:validation&&validation.duplicates||[],unknownIds:validation&&validation.unknown||[],responseFormatDetected:validation&&validation.responseFormatDetected||'',rowsParsed:Number(validation&&validation.rowsParsed||0),promptEchoExcluded,candidateReport:reports}}}
  function payloadHash(value){let hash=2166136261;for(let index=0;index<value.length;index++){hash^=value.charCodeAt(index);hash=Math.imul(hash,16777619)}return`fnv1a-${(hash>>>0).toString(16).padStart(8,'0')}-${value.length}`}
  function createAutomaticCaptureProbe(job,{armed=false}={}){
    const quietMs=Number(globalThis.SmartHandoverProbeQuietMs||1750),pollMs=Number(globalThis.SmartHandoverProbePollMs||500),timeoutMs=Number(globalThis.SmartHandoverProbeTimeoutMs||180000);let stopped=false,isArmed=armed,accepted=null,quietResets=0,emitting=false,interval=0,timeout=0,quietTimer=0,observer=null,settle;
    const promise=new Promise(resolve=>{settle=resolve});
    const stop=(value)=>{if(stopped)return;stopped=true;if(observer)observer.disconnect();if(interval)clearInterval(interval);if(timeout)clearTimeout(timeout);if(quietTimer)clearTimeout(quietTimer);settle(value)};
    const acceptedDiagnostics=(extra={})=>({...accepted.diagnostics,validJsonSeen:true,missingIds:[],acceptedPayloadHash:accepted.hash,acceptedAt:new Date(accepted.acceptedAt).toISOString(),quietPeriodResets:quietResets,...extra});
    const emitAccepted=async(reason='quiet-period')=>{if(stopped||cancelled||!isArmed||!accepted||emitting)return;emitting=true;try{await emitEventReliably(job.requestId,{type:'PIPELINE_STAGE',stage:'valid-detected',diagnostics:acceptedDiagnostics({acceptanceReason:reason})});rememberCompletedRequest(job.requestId);await emitResultReliably(job.requestId,accepted.canonical,true,async attempt=>{await emitEventReliably(job.requestId,{type:'PIPELINE_STAGE',stage:'delivering-result',diagnostics:acceptedDiagnostics({acceptanceReason:reason,emissionAttempt:attempt})})});stop(accepted.canonical)}catch(error){emitting=false;emit(job.requestId,{type:'PIPELINE_STAGE',stage:'failure-delivering-result',detail:String(error&&error.message||error),diagnostics:acceptedDiagnostics()});emit(job.requestId,{type:'STATUS',phase:'waiting',recoverable:true,detail:String(error&&error.message||error)})}};
    const scheduleQuiet=()=>{if(quietTimer)clearTimeout(quietTimer);quietTimer=setTimeout(()=>{void emitAccepted('quiet-period')},quietMs)};
    const evaluate=async()=>{if(stopped||cancelled||!isArmed||emitting)return;const scan=captureValues(job),selected=scan.selected,valid=selected&&selected.validation&&selected.validation.ok,canonical=valid?String(selected.validation.value||selected.text||''):'';emit(job.requestId,{type:'PIPELINE_STAGE',stage:'waiting-response',diagnostics:accepted?acceptedDiagnostics(scan.diagnostics):scan.diagnostics});if(!valid)return;const hash=payloadHash(canonical);if(!accepted){accepted={canonical,hash,acceptedAt:Date.now(),diagnostics:scan.diagnostics};scheduleQuiet();return}if(hash!==accepted.hash||canonical!==accepted.canonical){quietResets++;accepted={canonical,hash,acceptedAt:Date.now(),diagnostics:scan.diagnostics};scheduleQuiet()}else accepted.diagnostics={...accepted.diagnostics,...scan.diagnostics}};
    try{observer=new MutationObserver(()=>{void evaluate()});observer.observe(document.documentElement,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['aria-busy','aria-hidden','style','class']})}catch{}
    if(typeof setInterval==='function')interval=setInterval(()=>{void evaluate()},pollMs);
    timeout=setTimeout(()=>{if(stopped)return;if(accepted){void emitAccepted('overall-timeout-valid-payload');return}const scan=captureValues(job),selected=scan.selected,valid=selected&&selected.validation&&selected.validation.ok;if(valid){const canonical=String(selected.validation.value||selected.text||'');accepted={canonical,hash:payloadHash(canonical),acceptedAt:Date.now(),diagnostics:scan.diagnostics};void emitAccepted('overall-timeout-valid-payload');return}const detail=`[automatic-capture-timeout] Request-owned DOM probe timed out. Candidate count: ${scan.diagnostics.candidateCount}. Valid JSON seen: ${scan.diagnostics.validJsonSeen?'yes':'no'}. Missing IDs: ${scan.diagnostics.missingIds.length?scan.diagnostics.missingIds.join(', '):'none'}.`;emit(job.requestId,{type:'PIPELINE_STAGE',stage:'failure-waiting-response',detail,diagnostics:scan.diagnostics});emit(job.requestId,{type:'STATUS',phase:'timeout',recoverable:true,detail});stop(null)},timeoutMs);
    void evaluate();
    return{requestId:job.requestId,promise,arm(){isArmed=true;void evaluate()},reset(nextJob){job=nextJob},cancel(){stop(null)},evaluate,getAccepted:()=>accepted&&{hash:accepted.hash,acceptedAt:accepted.acceptedAt,quietResets}};
  }
  function ensureAutomaticCaptureProbe(job,{armed=false}={}){if(captureProbe&&captureProbe.requestId!==job.requestId)captureProbe.cancel();if(!captureProbe||captureProbe.requestId!==job.requestId)captureProbe=createAutomaticCaptureProbe(job,{armed});else{captureProbe.reset(job);if(armed)captureProbe.arm()}return captureProbe}
  function activeStreamingIndicator(candidate) {
    const localScope = candidate && candidate.closest('[data-testid*="turn" i],[data-testid*="message" i],[role="article"],article');
    return Boolean(localScope && [...localScope.querySelectorAll('[aria-busy="true"],[role="progressbar"],[data-testid*="streaming" i],[data-testid*="generating" i],[data-testid*="loading" i]')].some(node => visible(node) && node.getAttribute('aria-hidden') !== 'true'));
  }
  function generationActive() { return false; }
  function rovoError() {
    return [...document.querySelectorAll('[role="alert"],[data-testid*="error" i]')]
      .map(text).find(value => /something went wrong|unable to respond|try again|rate limit|too many requests/i.test(value));
  }
  function latestValidatedResponse(job, before, candidates, readCandidate = responseValue, isStreaming = activeStreamingIndicator, fallbackCandidates = []) {
    const parser = globalThis.SmartHandoverRovoResponse;
    const normalize = (candidate, index, source) => candidate && candidate.source === 'document-fallback'
      ? { node: candidate.node || null, index, text: String(candidate.text || ''), source: 'document-fallback' }
      : { node: candidate, index, text: readCandidate(candidate), source };
    const usable = values => values.filter(item => item.text && !before.has(item.text) && !item.text.includes(job.prompt.slice(0, 120)));
    const structural = usable(candidates.map((node, index) => normalize(node, index, 'structural')));
    const fallback = usable(fallbackCandidates.map((node, index) => normalize(node, index, 'document-fallback')));
    const totalCount = candidates.length + fallbackCandidates.length;
    if (!parser) return { node: null, text: '', source: '', validation: { ok: false, validJson: false, missing: job.expectedCaseIds, duplicates: [], unknown: [], reason: 'The response parser was unavailable.' }, diagnostics: { candidateCount: totalCount, structuralCandidateCount: candidates.length, fallbackCandidateCount: fallbackCandidates.length, fallbackScanUsed: false, validJsonSeen: false, chosenCandidateIndex: -1, selectedCandidateStreaming: false, missing: [...job.expectedCaseIds], duplicates: [], unknown: [] } };
    const structuralSelection = parser.selectLatestValidCandidate(structural.map(item => item.text), job.expectedCaseIds, job.mode);
    const fallbackSelection = parser.selectLatestValidCandidate(fallback.map(item => item.text), job.expectedCaseIds, job.mode);
    const useFallback = !structuralSelection.validation.ok && fallbackSelection.validation.ok;
    const selection = useFallback ? fallbackSelection : structuralSelection.validation.ok || structuralSelection.validation.validJson ? structuralSelection : fallbackSelection;
    const pool = useFallback || selection === fallbackSelection ? fallback : structural;
    const selected = selection.index >= 0 ? pool[selection.index] : null;
    const selectedStreaming = Boolean(selected && selected.source !== 'document-fallback' && isStreaming(selected.node));
    const validJsonSeen = Boolean(structuralSelection.diagnostics.validJsonSeen || fallbackSelection.diagnostics.validJsonSeen);
    return { node: selected && selected.node, text: selected && selected.text || '', source: selected && selected.source || '', validation: selection.validation, diagnostics: { ...selection.diagnostics, candidateCount: totalCount, structuralCandidateCount: candidates.length, fallbackCandidateCount: fallbackCandidates.length, fallbackScanUsed: Boolean(selected && selected.source === 'document-fallback'), validJsonSeen, chosenCandidateIndex: selected ? selected.index : -1, selectedCandidateStreaming: selectedStreaming } };
  }
  function createResultDetector(options) {
    const { requestId, job, before, collectCandidates, collectFallbackCandidates = () => [], readCandidate, isCandidateStreaming, observerFactory, checkSignIn, getRovoError, quietPeriodMs, timeoutMs, now, setTimer, clearTimer } = options;
    let cancel = null;
    const promise = new Promise((resolve, reject) => {
      const startedAt = now();
      let settled = false, lastValue = '', stableSince = 0, boundNode = null, responseObserver = null, quietTimer = 0, timeoutTimer = 0;
       let latestDiagnostics = { candidateCount: 0, structuralCandidateCount: 0, fallbackCandidateCount: 0, fallbackScanUsed: false, validJsonSeen: false, chosenCandidateIndex: -1, selectedCandidateStreaming: false, missing: [...job.expectedCaseIds], duplicates: [], unknown: [] };
      function cancelWait(){finish(Object.assign(new Error('Rovo automation was cancelled.'),{phase:'cancelled'}))}
      const cleanup = () => { documentObserver.disconnect(); if (responseObserver) responseObserver.disconnect(); clearTimer(quietTimer); clearTimer(timeoutTimer); if(cancelActiveWait===cancelWait)cancelActiveWait=null; };
      const finish = (error, value) => { if (settled) return; settled = true; cleanup(); error ? reject(error) : resolve(value); };
      cancelActiveWait=cancelWait;
      const bindLatestNode = node => {
        if (node === boundNode) return;
        if (responseObserver) responseObserver.disconnect();
        boundNode = node;
        if (node) { responseObserver = observerFactory(evaluate); responseObserver.observe(node, { childList: true, subtree: true, characterData: true, attributes: true }); }
      };
       const timeoutDetail = () => `Rovo response capture timed out after ${Math.round((now()-startedAt)/1000)} seconds. Candidate containers: ${latestDiagnostics.candidateCount} (structural ${latestDiagnostics.structuralCandidateCount}, fallback ${latestDiagnostics.fallbackCandidateCount}). Document fallback used: ${latestDiagnostics.fallbackScanUsed?'yes':'no'}. Valid JSON seen: ${latestDiagnostics.validJsonSeen?'yes':'no'}. Chosen candidate index: ${latestDiagnostics.chosenCandidateIndex}. Selected candidate streaming: ${latestDiagnostics.selectedCandidateStreaming?'yes':'no'}. Missing expected Case IDs: ${latestDiagnostics.missing.length?latestDiagnostics.missing.join(', '):'none'}. Duplicate IDs: ${latestDiagnostics.duplicates.length?latestDiagnostics.duplicates.join(', '):'none'}. Unknown IDs: ${latestDiagnostics.unknown.length?latestDiagnostics.unknown.join(', '):'none'}.`;
      const evaluate = () => {
        if (settled) return;
        if (checkSignIn()) return finish(Object.assign(new Error('Atlassian requires sign-in before Rovo can continue.'), { phase: 'sign-in-required' }));
        const problem = getRovoError(); if (problem) return finish(new Error('Rovo reported an error: ' + problem.slice(0, 300)));
         const candidates = collectCandidates(), fallbackCandidates = collectFallbackCandidates();
         const latest = latestValidatedResponse(job, before, candidates, readCandidate, isCandidateStreaming, fallbackCandidates); latestDiagnostics = latest.diagnostics || latestDiagnostics; bindLatestNode(latest.node);
        const canonical = latest.validation && latest.validation.ok ? String(latest.validation.value || latest.text || '') : String(latest.text || '');
        if (canonical !== lastValue) { lastValue = canonical; stableSince = now(); }
        clearTimer(quietTimer);
        quietTimer = setTimer(() => {
          if (settled) return;
           const reboundCandidates = collectCandidates(), reboundFallback = collectFallbackCandidates();
           const rebound = latestValidatedResponse(job, before, reboundCandidates, readCandidate, isCandidateStreaming, reboundFallback); latestDiagnostics = rebound.diagnostics || latestDiagnostics; bindLatestNode(rebound.node);
          const unchanged = String(rebound.validation && rebound.validation.ok ? rebound.validation.value : rebound.text || '') === lastValue;
          const streamingInactive = rebound.source === 'document-fallback' || !isCandidateStreaming(rebound.node);
          if (rebound.validation && rebound.validation.ok && unchanged && now() - stableSince >= quietPeriodMs && streamingInactive) finish(null, String(rebound.validation.value));
          else evaluate();
        }, quietPeriodMs);
      };
      const documentObserver = observerFactory(evaluate);
      documentObserver.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['aria-busy', 'aria-hidden', 'disabled', 'style', 'class'] });
      timeoutTimer = setTimer(() => finish(Object.assign(new Error(timeoutDetail()), { phase: 'timeout' })), timeoutMs);
      cancel = cancelWait;
      evaluate();
    });
    return { promise, cancel: () => cancel && cancel() };
  }
  function waitForResponse(requestId, job, before) {
    if(job.mode!=='followup')return waitForProvenHandoverResponse(requestId,job,before);
    const detector = createResultDetector({ requestId, job, before, collectCandidates: candidateContainers, collectFallbackCandidates: documentFallbackCandidates, readCandidate: responseValue, isCandidateStreaming: activeStreamingIndicator, observerFactory: callback => new MutationObserver(callback), checkSignIn: signInRequired, getRovoError: rovoError, quietPeriodMs: 1750, timeoutMs: 180000, now: () => Date.now(), setTimer: (callback, delay) => setTimeout(callback, delay), clearTimer: id => clearTimeout(id) });
    cancelActiveWait = detector.cancel;
    return detector.promise;
  }
  async function waitForProvenHandoverResponse(requestId,job,before){
    const parser=globalThis.SmartHandoverRovoResponse,quietMs=Number(globalThis.SmartHandoverProvenQuietMs||1750),pollMs=Number(globalThis.SmartHandoverProvenPollMs||500);let last='',stableSince=0,lastDiagnostics={candidateCount:0,validJsonSeen:false,missing:[...(job.expectedCaseIds||[])],duplicates:[],unknown:[]};const deadline=Date.now()+180000;
    cancelActiveWait=()=>{cancelled=true};
    while(Date.now()<deadline&&!cancelled){
      if(signInRequired())throw Object.assign(new Error('Atlassian requires sign-in before Rovo can continue.'),{phase:'sign-in-required'});
      const problem=rovoError();if(problem)throw new Error('Rovo reported an error: '+problem.slice(0,300));
      const structural=candidateContainers().map(responseValue),fallback=documentFallbackCandidates().map(item=>item.text),values=[...structural,...fallback].filter(value=>value&&!before.has(value));
      const selected=parser&&parser.selectLatestValidCandidate(values,job.expectedCaseIds,'mine');lastDiagnostics=selected&&selected.diagnostics?selected.diagnostics:{...lastDiagnostics,candidateCount:values.length};
      if(selected&&selected.validation&&selected.validation.ok){const canonical=String(selected.validation.value||selected.text||'');if(canonical!==last){last=canonical;stableSince=Date.now()}else if(Date.now()-stableSince>=quietMs){emit(requestId,{type:'PIPELINE_STAGE',stage:'valid-detected',diagnostics:{candidateCount:values.length,validJsonSeen:true,expectedIds:[...(job.expectedCaseIds||[])],missingIds:[],duplicateIds:[],unknownIds:[]}});cancelActiveWait=null;return canonical}}
      await sleep(pollMs);
    }
    cancelActiveWait=null;if(cancelled)throw Object.assign(new Error('Rovo automation was cancelled.'),{phase:'cancelled'});
    const missingList=lastDiagnostics.missing||[],missing=missingList.length?missingList.join(', '):'none';emit(requestId,{type:'PIPELINE_STAGE',stage:'failure-waiting-response',detail:'The bounded response scan timed out.',diagnostics:{candidateCount:lastDiagnostics.candidateCount||0,validJsonSeen:lastDiagnostics.validJsonSeen===true,expectedIds:[...(job.expectedCaseIds||[])],missingIds:missingList}});throw Object.assign(new Error(`[waiting-response] Rovo result scan timed out. Candidate count: ${lastDiagnostics.candidateCount||0}. Valid JSON seen: ${lastDiagnostics.validJsonSeen?'yes':'no'}. Missing expected Case IDs: ${missing}.`),{phase:'timeout'});
  }
  const MORE_MENU_SELECTOR = 'button[data-testid="rovo-chat-header-more-menu-button"]';
  const DELETE_MENU_SELECTOR = 'button[data-testid="rovo-chat-header-delete-button"]';
  const DELETE_MODAL_SELECTOR = 'section[data-testid="deleteConversationModal"]';
  let cleanupRequestId = '';
  function cleanupFailure(stage, detail, phase = 'failed') { return { deleted: false, phase, stage, error: `[${stage}] ${detail}` }; }
  function mutationWait(check, timeoutMs) {
    return new Promise(resolve => {
      let settled = false;
      const finish = value => { if (settled) return; settled = true; observer.disconnect(); clearTimeout(timer); resolve(value); };
      const observer = new MutationObserver(() => { const value = check(); if (value) finish(value); });
      const timer = setTimeout(() => finish(null), timeoutMs);
      const initial = check(); if (initial) { finish(initial); return; }
      observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-hidden', 'hidden', 'disabled', 'style', 'class'] });
    });
  }
  async function waitForVisibleSelector(selector, timeoutMs) {
    return mutationWait(() => [...document.querySelectorAll(selector)].find(visible) || null, timeoutMs);
  }
  function modalGone(modal) {
    return modal.ownerDocument !== document || !modal.isConnected || !modal.matches(DELETE_MODAL_SELECTOR) || modal.getAttribute('aria-hidden') === 'true' || !visible(modal);
  }
  function visibleDeletionError(baseline) {
    const selectors = '[role="alert"],[data-testid*="error" i],[data-testid*="toast" i],[data-testid*="flag" i]';
    return [...document.querySelectorAll(selectors)].find(node => visible(node) && !baseline.has(text(node)) && /error|failed|unable|could not|try again|not deleted/i.test(text(node))) || null;
  }
  function deletionSuccessSignal(beforeUrl, modal, originalHeader, destructive, originalModalRole) {
    if (location.href !== beforeUrl) return 'conversation route changed';
    if (modalGone(modal)) return 'delete modal was removed or hidden';
    if (originalModalRole && modal.getAttribute('role') !== originalModalRole) return 'delete modal lost its original dialog role';
    if (destructive.ownerDocument !== document || !destructive.isConnected) return 'destructive control belongs to the replaced document';
    const currentModal = document.querySelector(DELETE_MODAL_SELECTOR);
    if (currentModal !== modal) return 'delete modal was replaced';
    if (!originalHeader.isConnected || !visible(originalHeader) || ![...document.querySelectorAll(MORE_MENU_SELECTOR)].some(visible)) return 'conversation header menu was removed';
    const stateSelectors = '[data-testid*="conversation-not-found" i],[data-testid*="empty" i],[data-testid*="new-chat" i],[data-testid*="new-conversation" i]';
    if ([...document.querySelectorAll(stateSelectors)].some(visible)) return 'empty, not-found, or new-chat state appeared';
    const body = text(document.body);
    if (/conversation (?:was )?not found|start a new (?:chat|conversation)|new chat|no conversation selected/i.test(body)) return 'conversation not-found or new-chat text appeared';
    return '';
  }
  function waitForDeletionOutcome(beforeUrl, modal, originalHeader, destructive, baselineErrors, timeoutMs) {
    return new Promise(resolve => {
      let settled = false, sawDisabled = destructive.disabled, historyChanged = false;
      const originalModalRole = modal.getAttribute('role');
      const originalPushState = history.pushState, originalReplaceState = history.replaceState;
      const cleanup = () => { observer.disconnect(); clearTimeout(timer); clearTimeout(grace); removeEventListener('pagehide', navigation); removeEventListener('beforeunload', navigation); removeEventListener('popstate', historyEvent); removeEventListener('hashchange', historyEvent); history.pushState = originalPushState; history.replaceState = originalReplaceState; };
      const finish = value => { if (settled) return; settled = true; cleanup(); resolve(value); };
      const navigation = () => finish({ deleted: true, phase: 'success', stage: 'deletion-confirmed', signal: 'workspace began navigation or unload' });
      const historyEvent = () => { historyChanged = true; check(); };
      history.pushState = function(...args) { const result = originalPushState.apply(this, args); historyChanged = true; queueMicrotask(check); return result; };
      history.replaceState = function(...args) { const result = originalReplaceState.apply(this, args); historyChanged = true; queueMicrotask(check); return result; };
      const check = () => {
        const signal = historyChanged ? 'History API changed the conversation route' : deletionSuccessSignal(beforeUrl, modal, originalHeader, destructive, originalModalRole);
        if (signal) return finish({ deleted: true, phase: 'success', stage: 'deletion-confirmed', signal });
        const error = visibleDeletionError(baselineErrors);
        if (error) return finish(cleanupFailure('delete-click-not-accepted', `Rovo reported an error after Delete was clicked: ${text(error).slice(0, 240)}`));
        if (destructive.disabled) sawDisabled = true;
        if (!modalGone(modal) && sawDisabled && !destructive.disabled) return finish(cleanupFailure('delete-click-not-accepted', 'The destructive Delete button became enabled again while the same visible confirmation modal remained open.'));
      };
      const observer = new MutationObserver(check);
      observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-hidden', 'hidden', 'disabled', 'style', 'class'] });
      addEventListener('pagehide', navigation, { once: true }); addEventListener('beforeunload', navigation, { once: true }); addEventListener('popstate', historyEvent); addEventListener('hashchange', historyEvent);
      const grace = setTimeout(check, 350);
      const timer = setTimeout(() => {
        const signal = historyChanged ? 'History API changed the conversation route' : deletionSuccessSignal(beforeUrl, modal, originalHeader, destructive, originalModalRole);
        if (signal) return finish({ deleted: true, phase: 'success', stage: 'deletion-confirmed', signal });
        const sameVisibleModal = modal.isConnected && modal.matches(DELETE_MODAL_SELECTOR) && modal.getAttribute('aria-hidden') !== 'true' && visible(modal) && document.querySelector(DELETE_MODAL_SELECTOR) === modal;
        const sameConversation = location.href === beforeUrl && originalHeader.isConnected && visible(originalHeader);
        if (sameVisibleModal && sameConversation) return finish(cleanupFailure('modal-did-not-close', 'The same visible, interactable delete modal and conversation remained loaded with no success signal.'));
        return finish(cleanupFailure('deletion-not-confirmed', 'No navigation, URL, header, modal, empty-state, tab, or window success signal was observed within the bounded wait.'));
      }, timeoutMs);
    });
  }
  async function deleteOwnedWorkspaceConversation(requestId) {
    if (!requestId) return cleanupFailure('workspace-ownership-lost', 'The cleanup request did not include its correlation ID.', 'unavailable');
    if (cleanupRequestId) return cleanupFailure('cleanup-already-running', 'Cleanup is already running for this workspace.');
    cleanupRequestId = requestId;
    try {
      const menuButton = await waitForVisibleSelector(MORE_MENU_SELECTOR, 8000);
      if (!menuButton) return cleanupFailure('more-menu-button-not-found', `The request-owned workspace did not render ${MORE_MENU_SELECTOR}.`, 'unavailable');
      menuButton.click();
      const deleteMenuButton = await waitForVisibleSelector(DELETE_MENU_SELECTOR, 6000);
      if (!deleteMenuButton) return cleanupFailure('delete-menu-item-not-found', `The visible Rovo menu did not render ${DELETE_MENU_SELECTOR}.`, 'unavailable');
      deleteMenuButton.click();
      const modal = await waitForVisibleSelector(DELETE_MODAL_SELECTOR, 6000);
      if (!modal) return cleanupFailure('delete-modal-not-open', `Rovo did not render ${DELETE_MODAL_SELECTOR} after the delete menu action.`);
      const footer = modal.querySelector('footer,[data-testid*="footer" i]') || modal;
      const destructive = [...footer.querySelectorAll('button')].find(button => visible(button) && /^delete$/i.test(text(button)) && !/cancel|close/i.test([text(button), button.getAttribute('aria-label'), button.getAttribute('title')].filter(Boolean).join(' ')));
      if (!destructive) return cleanupFailure('destructive-delete-not-found', 'The delete modal did not contain a visible footer Delete button distinct from Cancel and close controls.');
      if (destructive.disabled) return cleanupFailure('delete-click-not-accepted', 'The destructive Delete button was disabled before it could be clicked.');
      const beforeUrl = location.href, originalHeader = menuButton;
      const baselineErrors = new Set([...document.querySelectorAll('[role="alert"],[data-testid*="error" i],[data-testid*="toast" i],[data-testid*="flag" i]')].map(text).filter(Boolean));
      destructive.dataset.smartHandoverClicked = 'true';
      await chrome.runtime.sendMessage({ type: 'ROVO_CLEANUP_STARTED', requestId, beforeUrl }).catch(() => {});
      destructive.click();
      return await waitForDeletionOutcome(beforeUrl, modal, originalHeader, destructive, baselineErrors, 12000);
    } finally { cleanupRequestId = ''; }
  }
  async function run(job) {
    activeRequestId = job.requestId;
    cancelled = false;
    completedRequestIds.delete(job.requestId);
    try {
      if (signInRequired()) throw Object.assign(new Error('Sign in to Atlassian in this browser profile, then retry from Smart Handover.'), { phase: 'sign-in-required' });
       let composer = await ensureRovoChatOpen(job.requestId);
       composer = await waitForPageReady(job.requestId,45000,true);
      await prepareTemporaryConversation(job.requestId);
       await ensureRovoChatOpen(job.requestId,15000);
       composer = await waitForPageReady(job.requestId,45000,true);
      const initialCandidates = candidateContainers();
      const before = new Set(initialCandidates.map(responseValue));
      recoverableJob={requestId:job.requestId,mode:job.mode,expectedCaseIds:[...(job.expectedCaseIds||[])],prompt:'',promptMarker:job.promptMarker||'',promptHash:job.promptHash||''};recoverableBefore=before;
      const probe=ensureAutomaticCaptureProbe(recoverableJob,{armed:false});probe.reset(recoverableJob);probe.arm();
      await submitPromptReliably(composer,job.prompt,job.promptMarker,job.requestId,true);
      emit(job.requestId,{type:'PIPELINE_STAGE',stage:'prompt-submitted',diagnostics:{expectedIds:[...(job.expectedCaseIds||[])]}});
      emit(job.requestId, { type: 'STATUS', phase: 'waiting', detail: 'Prompt submitted. Waiting for Rovo to finish the response.' });
      emit(job.requestId,{type:'PIPELINE_STAGE',stage:'waiting-response',diagnostics:{expectedIds:[...(job.expectedCaseIds||[])]}});
      await probe.promise;
    } catch (error) {
      if(error.stage)emit(job.requestId,{type:'PIPELINE_STAGE',stage:error.stage,detail:String(error&&error.message||error)});
      emit(job.requestId, { type: 'STATUS', phase: error.phase || 'rovo-error', recoverable:error.recoverable===true, detail: String(error && error.message || error) });
    } finally {
      activeRequestId = '';
    }
  }
  globalThis.SmartHandoverRovoContentTest = { createResultDetector, latestValidatedResponse, candidateContainers, documentFallbackCandidates, responseValue, waitForProvenHandoverResponse,createAutomaticCaptureProbe,ensureAutomaticCaptureProbe,captureValues,ensureRovoChatOpen,findRovoLauncher,findRovoComposer,waitForPageReady,findComposer,setComposerValue,submitPromptReliably,markerInUserTurn, modalGone, deletionSuccessSignal, waitForDeletionOutcome };
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message) return;
    if(message.type==='ROVO_PING'){sendResponse({ready:true,version:CONTENT_VERSION,requestId:activeRequestId||recoverableJob&&recoverableJob.requestId||'',documentIdentity,url:location.href,submitState:activeRequestId?'active':completedRequestIds.has(recoverableJob&&recoverableJob.requestId)?'completed':recoverableJob?'initialized':'idle'});return}
    if(message.type==='ROVO_INITIALIZE'){
      const job=message.job||{};if(!job.requestId){sendResponse({accepted:false,error:'Missing request context.'});return}recoverableJob={requestId:job.requestId,mode:job.mode,expectedCaseIds:[...(job.expectedCaseIds||[])],prompt:'',promptMarker:job.promptMarker||'',promptHash:job.promptHash||''};recoverableBefore=new Set();ensureAutomaticCaptureProbe(recoverableJob,{armed:message.captureOnly===true||job.promptSubmitted===true});heartbeat();sendResponse({accepted:true,version:CONTENT_VERSION,requestId:job.requestId,documentIdentity,url:location.href,submitState:activeRequestId?'active':message.captureOnly?'capturing':'initialized'});return
    }
    if (message.type === 'ROVO_EXECUTE') {
      if (activeRequestId && activeRequestId !== message.job.requestId) {
        sendResponse({ accepted: false, error: 'Another Rovo request is already running in this tab.' });
        return;
      }
      sendResponse({ accepted: true });
      if (!activeRequestId){if(message.submitAllowed===false)ensureAutomaticCaptureProbe(message.job,{armed:true});else run(message.job)}
    } else if (message.type === 'ROVO_CANCEL' && message.requestId === activeRequestId) {
      cancelled = true;
      if(cancelActiveWait)cancelActiveWait();if(captureProbe)captureProbe.cancel();
      sendResponse({ accepted: true });
    } else if (message.type === 'ROVO_DELETE_CONVERSATION') {
      if (activeRequestId && activeRequestId !== message.requestId) { sendResponse({ deleted: false, phase: 'failed', error: 'A different Rovo request is active.' }); return; }
      deleteOwnedWorkspaceConversation(message.requestId).then(result => { chrome.runtime.sendMessage({ type: 'ROVO_CLEANUP_EVENT', requestId: message.requestId, result }).catch(() => {}); sendResponse(result); }).catch(error => { const result=cleanupFailure('cleanup-exception', String(error && error.message || error)); chrome.runtime.sendMessage({ type: 'ROVO_CLEANUP_EVENT', requestId: message.requestId, result }).catch(() => {}); sendResponse(result); });
      return true;
    }
  });
})();
