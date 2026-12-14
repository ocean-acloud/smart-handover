// Smart Handover by Ocean Nguyen <ocean.nguyen@acloud.asia>
(() => {
  const PAGE_SOURCE = 'smart-handover-app';
  const EXTENSION_SOURCE = 'smart-handover-extension';
  function sendToPage(payload) { window.postMessage({ source: EXTENSION_SOURCE, ...payload }, window.location.origin); }
  sendToPage({ type: 'READY', version: chrome.runtime.getManifest().version });
  window.addEventListener('message', async event => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const message = event.data;
    if (!message || message.source !== PAGE_SOURCE) return;
    if (message.type === 'PING') { sendToPage({ type: 'READY', version: chrome.runtime.getManifest().version });chrome.runtime.sendMessage({type:'RESUME_ROVO_DELIVERY'}).catch(()=>{}); return; }
    if (!['START_JIRA_SYNC', 'START_ROVO', 'CANCEL_ROVO', 'CLEANUP_ROVO', 'RELEASE_ROVO','ACK_ROVO_RESULT','GET_ROVO_DIAGNOSTICS','CLEAR_AREA_STATE'].includes(message.type)) return;
    try {
      const response = await chrome.runtime.sendMessage(message);
      if (message.type === 'START_JIRA_SYNC') {
        sendToPage({ type: response && response.ok ? 'JIRA_RESULT' : 'JIRA_ERROR', requestId: message.requestId, ...(response || { ok: false, error: 'Jira synchronization did not return a result.' }) });
      } else if ((message.type === 'CLEANUP_ROVO' || message.type === 'RELEASE_ROVO') && response && response.ok === false) {
        sendToPage({ type: 'CLEANUP_STATUS', requestId: message.requestId, phase: response.phase || 'failed', detail: response.error || 'Jira AI workspace closure did not complete.' });
      } else if (message.type === 'ACK_ROVO_RESULT') {
        sendToPage({type:'RESULT_ACK_STATUS',requestId:message.requestId,ok:Boolean(response&&response.ok),phase:String(response&&response.phase||''),detail:String(response&&response.error||'')});
      } else if(message.type==='GET_ROVO_DIAGNOSTICS'){
        sendToPage({type:'ROVO_DIAGNOSTICS',requestId:message.requestId,ok:Boolean(response&&response.ok),diagnostics:response&&response.diagnostics||null,detail:String(response&&response.error||'')});
      } else if(message.type==='CLEAR_AREA_STATE'){
        sendToPage({type:'CLEAR_STATE_STATUS',requestId:message.requestId,ok:Boolean(response&&response.ok),clearStage:String(response&&response.clearStage||''),stateVersion:Number(response&&response.stateVersion||0),detail:String(response&&response.error||'')});
      } else if (response && response.ok === false) {
        sendToPage({ type: 'STATUS', requestId: message.requestId, phase: response.phase || 'rovo-error', detail: response.error || 'The Jira Teams bridge could not start.' });
      }
    } catch (error) {
      const detail = String(error && error.message || error);
      if (message.type === 'START_JIRA_SYNC') sendToPage({ type: 'JIRA_ERROR', requestId: message.requestId, ok: false, error: detail });
       else if (message.type === 'CLEANUP_ROVO' || message.type === 'RELEASE_ROVO') sendToPage({ type: 'CLEANUP_STATUS', requestId: message.requestId, phase: 'failed', detail });
       else if(message.type==='ACK_ROVO_RESULT')sendToPage({type:'RESULT_ACK_STATUS',requestId:message.requestId,ok:false,phase:'bridge-error',detail});
        else if(message.type==='GET_ROVO_DIAGNOSTICS')sendToPage({type:'ROVO_DIAGNOSTICS',requestId:message.requestId,ok:false,detail});
        else if(message.type==='CLEAR_AREA_STATE')sendToPage({type:'CLEAR_STATE_STATUS',requestId:message.requestId,ok:false,detail});
      else sendToPage({ type: 'STATUS', requestId: message.requestId, phase: 'rovo-error', detail });
    }
  });
  chrome.runtime.onMessage.addListener((message,sender,sendResponse) => { if (message && message.type === 'APP_EVENT'){sendToPage(message.event || {});sendResponse({forwarded:true});} });
})();
