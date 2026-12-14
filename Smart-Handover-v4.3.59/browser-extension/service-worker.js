// Smart Handover by Ocean Nguyen <ocean.nguyen@acloud.asia>
const ACTIVE_KEY = 'smartHandoverActiveJob';
const ROVO_TAB_KEY = 'smartHandoverRovoTabId';
const ROVO_WINDOW_KEY = 'smartHandoverRovoWindowId';
const JIRA_SITE_KEY = 'smartHandoverJiraSite';
const ALARM_PREFIX = 'smart-handover-timeout:';
const CLEANUP_RESULT_PREFIX = 'smart-handover-cleanup-result:';
const CLOSING_WORKSPACE_KEY = 'smartHandoverClosingWorkspace';
const LOCAL_RESULT_ENDPOINT = 'http://127.0.0.1:4317/api/rovo/result';
const ROVO_CONTENT_VERSION='4.3.59';
const SMART_HANDOVER_AUTHOR='Ocean Nguyen <ocean.nguyen@acloud.asia>';
const TERMINAL_PHASES = new Set(['complete', 'timeout', 'sign-in-required', 'rovo-error', 'validation-error', 'cancelled']);
const resultDeliveryRuns = new Map();
const volatileJobs = new Map();
const jiraSyncRuns = new Map();
const identityCache = new Map();
const IDENTITY_CACHE_TTL_MS = 5 * 60 * 1000;
const IDENTITY_CACHE_MAX = 32;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function readSession(key) { const value = await chrome.storage.session.get(key); return value[key]; }
async function writeSession(key, value) { if (value === undefined || value === null) await chrome.storage.session.remove(key); else await chrome.storage.session.set({ [key]: value }); }
async function readLocal(key) { const value = await chrome.storage.local.get(key); return value[key]; }
async function writeLocal(key, value) { if (value === undefined || value === null) await chrome.storage.local.remove(key); else await chrome.storage.local.set({ [key]: value }); }
function sessionJob(job) {
  if (!job) return job;
  const { prompt, ...safe } = job;
  return safe;
}
async function persistJob(job) { await writeSession(ACTIVE_KEY, sessionJob(job)); }
function siteOrigin(value) {
  try { const url = new URL(String(value || '')); return /^https:$/.test(url.protocol) && /^[a-z0-9-]+\.atlassian\.net$/i.test(url.hostname) ? url.origin : ''; } catch { return ''; }
}
async function discoverJiraSite(message) {
  const requested = siteOrigin(message.siteUrl);
  if (requested) return requested;
  for (const value of Array.isArray(message.ticketUrls) ? message.ticketUrls : []) { const origin = siteOrigin(value); if (origin) return origin; }
  const saved = siteOrigin(await readLocal(JIRA_SITE_KEY));
  if (saved) return saved;
  const tabs = await chrome.tabs.query({ url: 'https://*.atlassian.net/*' });
  const found = tabs.map(tab => siteOrigin(tab.url)).find(Boolean);
  if (found) return found;
  throw new Error('Open your signed-in Jira Cloud site once, or enter its URL under Configure.');
}
function cleanText(value) { return String(value == null ? '' : value).replace(/\u0000/g, '').trim(); }
function mapIssue(issue, origin) {
  const fields = issue && issue.fields || {};
  return {
    id: cleanText(issue && issue.key).toUpperCase(),
    url: origin + '/browse/' + encodeURIComponent(cleanText(issue && issue.key)),
    summary: fields.summary || '', description: fields.description || '',
    status: fields.status && fields.status.name || '',
    updated: fields.updated || '',
    priority: fields.priority && fields.priority.name || '',
    resolution: fields.resolution && fields.resolution.name || '',
    assignee: fields.assignee && fields.assignee.displayName || '',
    reporter: fields.reporter && fields.reporter.displayName || '',
    assigneeAccountId: fields.assignee && fields.assignee.accountId || '',
    reporterAccountId: fields.reporter && fields.reporter.accountId || '',
    comments: ((fields.comment && fields.comment.comments) || []).map(comment => ({
      body: comment.body || '', author: comment.author && comment.author.displayName || '', created: comment.created || ''
    })), activity: [], followupEligible: false, followupStatus: ''
  };
}
function syncAborted(context){if(context&&context.signal&&context.signal.aborted)throw Object.assign(new Error('Operation cancelled.'),{phase:'cancelled',cancelled:true})}
async function jiraFetch(url,context={}){
  syncAborted(context);if(context.metrics)context.metrics.jiraRequests++;
  const options={method:'GET',credentials:'include',headers:{Accept:'application/json'},redirect:'follow'};if(context.signal)options.signal=context.signal;
  return fetch(url,options);
}
async function jiraJson(url,context={}) {
  const response = await jiraFetch(url,context);
  if (/id\.atlassian\.com/i.test(response.url || '') || response.status === 401) throw Object.assign(new Error('Sign in to Jira in this browser, then try again.'), { phase: 'sign-in-required' });
  if (!response.ok) { let detail = ''; try { const problem = await response.json(); detail = (problem.errorMessages || []).join(' ') || problem.message || ''; } catch {} throw new Error(detail || `Jira evidence retrieval failed (${response.status}).`); }
  return response.json();
}
async function jiraOptionalJson(url,context={}){const response=await jiraFetch(url,context);if(/id\.atlassian\.com/i.test(response.url||'')||response.status===401)throw Object.assign(new Error('Sign in to Jira in this browser, then try again.'),{phase:'sign-in-required'});if(response.status===403||response.status===404)return null;if(!response.ok)throw new Error(`Jira evidence retrieval failed (${response.status}).`);return response.json()}
function identityText(value) { return String(value || '').trim().toLowerCase(); }
function resolvedJiraUser(value) {
   const identity={accountId:cleanText(value&&value.accountId),displayName:cleanText(value&&value.displayName),emailAddress:cleanText(value&&value.emailAddress),timeZone:cleanText(value&&value.timeZone)};
  if(!identity.accountId&&!identity.displayName&&!identity.emailAddress)throw Object.assign(new Error('[current-user-unresolved] The signed-in Jira user could not be resolved from the authenticated Jira session. Follow-up generation stopped before eligibility was evaluated.'),{phase:'current-user-unresolved'});
  return identity;
}
function sameJiraUser(actor, currentUser) { return Boolean(jiraUserMatchType(actor,currentUser)); }
function jiraUserMatchType(actor,currentUser){
  if(!actor||!currentUser)return'';
  const actorAccount=identityText(actor.accountId),currentAccount=identityText(currentUser.accountId);
  if(currentAccount&&actorAccount)return actorAccount===currentAccount?'accountId':'';
  const actorName=identityText(actor.displayName),currentName=identityText(currentUser.displayName);
  if(actorName&&currentName&&actorName===currentName)return'displayName';
  const actorEmail=identityText(actor.emailAddress),currentEmail=identityText(currentUser.emailAddress);
  return actorEmail&&currentEmail&&actorEmail===currentEmail?'email':'';
}
function inHandoverPeriod(value, sinceMs, untilMs=Date.now()+60000) { const parsed = Date.parse(String(value || '')); return Number.isFinite(parsed) && parsed >= sinceMs && parsed <= untilMs; }
function resolveFollowupWindow(message){const requested=message&&message.followupWindow||{},mode=requested.mode==='custom'?'custom':'rolling24h',now=Date.now();if(mode==='rolling24h')return{mode,start:new Date(now-24*60*60*1000).toISOString(),end:new Date(now).toISOString(),timeZone:'Asia/Ho_Chi_Minh'};const startMs=Date.parse(String(requested.start||'')),endMs=Date.parse(String(requested.end||''));if(!Number.isFinite(startMs)||!Number.isFinite(endMs))throw new Error('Choose a valid custom contribution start and end date and time.');if(startMs>=endMs)throw new Error('The contribution range start must be before its end.');if(startMs>now||endMs>now)throw new Error('The contribution range cannot be in the future.');return{mode,start:new Date(startMs).toISOString(),end:new Date(endMs).toISOString(),timeZone:'Asia/Ho_Chi_Minh'}}
const JQL_SAFE_MARGIN_MS=36*60*60*1000;
function jiraDateTime(value,timeZone){
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:timeZone||'UTC',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(value)),get=type=>parts.find(part=>part.type===type)?.value||'';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
}
function zonedDiagnostic(value,timeZone){
  const date=new Date(value),parts=new Intl.DateTimeFormat('en-CA',{timeZone:timeZone||'UTC',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23',timeZoneName:'longOffset'}).formatToParts(date),get=type=>parts.find(part=>part.type===type)?.value||'',rawOffset=get('timeZoneName').replace('GMT','UTC'),offset=/^UTC[+-]\d{2}:\d{2}$/.test(rawOffset)?rawOffset:rawOffset==='UTC'?'UTC+00:00':rawOffset;
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')} ${offset} [${timeZone||'UTC'}]`;
}
function activityText(value) { if (value == null) return ''; if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value); if (Array.isArray(value)) return value.map(activityText).filter(Boolean).join('\n'); if (typeof value === 'object') { if (value.type === 'hardBreak') return '\n'; if (typeof value.text === 'string') return value.text; if (Array.isArray(value.content)) return value.content.map(activityText).filter(Boolean).join(['doc','blockquote','bulletList','orderedList'].includes(String(value.type || '')) ? '\n' : ' '); } return ''; }
function commentVisibility(comment){
  if(comment&&comment.public===false)return'internal-note';if(comment&&comment.public===true)return'public-reply';
  const property=(Array.isArray(comment&&comment.properties)?comment.properties:[]).find(item=>String(item&&item.key||'').toLowerCase()==='sd.public.comment'),value=property&&property.value;
  return value&&value.internal===true?'internal-note':'public-reply';
}
function normalizedComment(comment){const created=comment&&comment.createdDate&&comment.createdDate.iso8601||comment&&comment.created||comment&&comment.updated||'';return{id:cleanText(comment&&comment.id),body:comment&&comment.body||'',author:comment&&comment.author||{},created,updated:comment&&comment.updated||created,visibility:commentVisibility(comment),properties:Array.isArray(comment&&comment.properties)?comment.properties:[]}}
async function jiraRecentIssueComments(origin,key,sinceMs,context={}){
  const comments=[];let startAt=0;
  while(true){syncAborted(context);const data=await jiraJson(`${origin}/rest/api/3/issue/${key}/comment?startAt=${startAt}&maxResults=100&orderBy=-created&expand=properties`,context),items=Array.isArray(data.comments)?data.comments:[],normalized=items.map(normalizedComment);comments.push(...normalized);const total=Number(data.total==null?comments.length:data.total);if(!items.length||comments.length>=total||data.isLast===true)break;startAt+=items.length}
  comments.sort((a,b)=>Date.parse(a.created)-Date.parse(b.created));return comments;
}
async function jiraRecentWorklogs(origin,key,sinceMs,context={}){
  const values=[];let startAt=0;
  while(true){syncAborted(context);const data=await jiraJson(`${origin}/rest/api/3/issue/${key}/worklog?startAt=${startAt}&maxResults=100&startedAfter=${Math.floor(sinceMs)}`,context),items=Array.isArray(data.worklogs)?data.worklogs:[];values.push(...items);const total=Number(data.total==null?values.length:data.total);if(!items.length||values.length>=total||data.isLast===true)break;startAt+=items.length}
  return values;
}
async function jiraRecentChangelog(origin,key,sinceMs,untilMs,context={}){
  const histories=[];let startAt=0;
  while(true){syncAborted(context);const data=await jiraJson(`${origin}/rest/api/3/issue/${key}/changelog?startAt=${startAt}&maxResults=100`,context),items=Array.isArray(data.values)?data.values:Array.isArray(data.histories)?data.histories:[];histories.push(...items);const total=Number(data.total==null?histories.length:data.total);if(!items.length||histories.length>=total||data.isLast===true)break;startAt+=items.length}
  return histories;
}
async function enrichFollowupTicket(ticket, origin, currentUser, periodStart, periodEnd, colleague, context={}) {
  const key = encodeURIComponent(ticket.id), sinceMs = Date.parse(periodStart),untilMs=Date.parse(periodEnd);
  const [comments, worklogs, histories] = await Promise.all([
    jiraRecentIssueComments(origin,key,sinceMs,context),jiraRecentWorklogs(origin,key,sinceMs,context),jiraRecentChangelog(origin,key,sinceMs,untilMs,context)
  ]);
  const activity = [],scan={commentsScanned:comments.length,commentScanStoppedEarly:false,commentsByCurrentUser:{accountId:0,displayName:0,email:0},commentsByCurrentUserInsideWindow:0,worklogsByCurrentUser:0,transitionsByCurrentUser:0,changelogByCurrentUser:0,hasAuthoredContributionAny:false,hasAuthoredContributionInsideWindow:false,lastCurrentUserActivityAt:''};
  for(const comment of comments){const match=jiraUserMatchType(comment.author,currentUser),at=comment.created||comment.updated;if(match){scan.hasAuthoredContributionAny=true;scan.commentsByCurrentUser[match]++;if(!scan.lastCurrentUserActivityAt||Date.parse(at)>Date.parse(scan.lastCurrentUserActivityAt))scan.lastCurrentUserActivityAt=at;if(inHandoverPeriod(at,sinceMs,untilMs)){scan.hasAuthoredContributionInsideWindow=true;scan.commentsByCurrentUserInsideWindow++}}if(match&&inHandoverPeriod(at,sinceMs,untilMs)){const internal=comment.visibility==='internal-note';activity.push({type:internal?'comment-internal':'comment-public',at,author:currentUser.displayName||currentUser.emailAddress||currentUser.accountId||'',fact:internal?'Added an internal Jira Service Management note.':'Replied to the customer in Jira Service Management.',summary:activityText(comment.body)})}}
  for(const worklog of worklogs)if(sameJiraUser(worklog.author,currentUser)){const at=worklog.started||worklog.created||worklog.updated;scan.hasAuthoredContributionAny=true;if(!scan.lastCurrentUserActivityAt||Date.parse(at)>Date.parse(scan.lastCurrentUserActivityAt))scan.lastCurrentUserActivityAt=at;if(!inHandoverPeriod(at,sinceMs,untilMs))continue;scan.hasAuthoredContributionInsideWindow=true;scan.worklogsByCurrentUser++;activity.push({type:'worklog',at,author:currentUser.displayName||'',fact:`Logged support work${worklog.timeSpent?` (${worklog.timeSpent})`:''} on this ticket.`,summary:`${worklog.timeSpent||'Work logged'}${worklog.comment?': '+activityText(worklog.comment):''}`})}
  for (const history of histories) {if (!sameJiraUser(history.author, currentUser)) continue;const meaningful = (Array.isArray(history.items) ? history.items : []).filter(item => !/^(assignee|reporter|watchers?|votes?)$/i.test(String(item.fieldId || item.field || '')));if (!meaningful.length) continue;const summary = meaningful.map(item => `${item.field || item.fieldId || 'field'}: ${item.fromString || '(empty)'} -> ${item.toString || '(empty)'}`).join('; '),statusItem=meaningful.find(item=>/status/i.test(String(item.fieldId||item.field||'')));scan.hasAuthoredContributionAny=true;if(!scan.lastCurrentUserActivityAt||Date.parse(history.created)>Date.parse(scan.lastCurrentUserActivityAt))scan.lastCurrentUserActivityAt=history.created;if(!inHandoverPeriod(history.created,sinceMs,untilMs))continue;scan.hasAuthoredContributionInsideWindow=true;if(statusItem)scan.transitionsByCurrentUser++;else scan.changelogByCurrentUser++;const fact=statusItem?`Changed Jira status from ${statusItem.fromString||'Not confirmed'} to ${statusItem.toString||'Not confirmed'}.`:`Updated Jira ticket fields: ${meaningful.map(item=>String(item.field||item.fieldId||'field')).join(', ')}.`;activity.push({ type: statusItem ? 'transition' : 'change', at: history.created, author: currentUser.displayName || '', fact, summary })}
  activity.sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));const relationship=ticket.followupRelationship||ticketRelationship(ticket,colleague),eligible=activity.length>0&&Boolean(relationship),recipientId=cleanText(colleague&&colleague.accountId)||cleanText(colleague&&colleague.emailAddress),recipientName=cleanText(colleague&&colleague.displayName)||cleanText(colleague&&colleague.emailAddress)||'Colleague';
  return {...ticket,comments:comments.filter(comment=>inHandoverPeriod(comment.created||comment.updated,sinceMs,untilMs)).map(comment=>({body:comment.body||'',author:comment.author&&comment.author.displayName||'',created:comment.created||comment.updated||'',isCurrentUser:sameJiraUser(comment.author,currentUser),visibility:comment.visibility})),activity,followupEligible:eligible,followupStatus:eligible?'Eligible - contribution found for colleague follow-up':'Skipped - no action by current user',followupRelationship:relationship,activityPeriodStart:periodStart,activityPeriodEnd:periodEnd,currentUser:currentUser&&(currentUser.displayName||currentUser.emailAddress||currentUser.accountId)||'',currentUserAccountId:currentUser&&currentUser.accountId||'',currentUserEmail:currentUser&&currentUser.emailAddress||'',selfAssigned:false,customerIsCurrentUser:false,followupRecipientId:recipientId,followupRecipientName:recipientName,testSelfIncluded:false,followupScan:scan};
}
async function mapWithConcurrency(items, limit, mapper) {const result=new Array(items.length);let cursor=0;await Promise.all(Array.from({length:Math.min(limit,items.length)},async()=>{while(true){const index=cursor++;if(index>=items.length)return;result[index]=await mapper(items[index],index)}}));return result}
function escapeJql(value) { return String(value || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"'); }
async function jiraSearchIssues(origin,jql,context={},fields='summary,status,updated,priority,resolution,assignee,reporter'){
  const tickets=[];let nextPageToken='';const seenTokens=new Set();
  while(true){syncAborted(context);const query=new URLSearchParams({jql,maxResults:'100',fields});if(nextPageToken)query.set('nextPageToken',nextPageToken);const response=await jiraFetch(origin+'/rest/api/3/search/jql?'+query.toString(),context);if(/id\.atlassian\.com/i.test(response.url||'')||response.status===401)throw Object.assign(new Error('Sign in to Jira in this browser, then try again.'),{phase:'sign-in-required'});if(!response.ok){let detail='';try{const problem=await response.json();detail=(problem.errorMessages||[]).join(' ')||problem.message||''}catch{}throw new Error(detail||`Jira synchronization failed (${response.status}).`)}const data=await response.json();for(const issue of Array.isArray(data.issues)?data.issues:[])tickets.push(mapIssue(issue,origin));const next=String(data.nextPageToken||'');if(data.isLast===true||!next)break;if(seenTokens.has(next))throw new Error('Jira search paging returned a repeated continuation token. Synchronization stopped instead of silently truncating results.');seenTokens.add(next);nextPageToken=next}
  return{tickets,truncated:false};
}
function cacheKey(kind,origin,value=''){return `smartHandoverIdentity:${kind}:${origin}:${identityText(value)}`}
function cachedIdentity(key){const entry=identityCache.get(key);if(!entry)return null;if(entry.expiresAt<=Date.now()){identityCache.delete(key);return null}identityCache.delete(key);identityCache.set(key,entry);return entry.value}
function rememberIdentity(key,value){identityCache.delete(key);identityCache.set(key,{value,expiresAt:Date.now()+IDENTITY_CACHE_TTL_MS});while(identityCache.size>IDENTITY_CACHE_MAX)identityCache.delete(identityCache.keys().next().value);return value}
async function resolveCurrentUserCached(origin,context={}){const key=cacheKey('current-user',origin),cached=cachedIdentity(key);if(cached&&cached.timeZone)return resolvedJiraUser(cached);const value=await jiraJson(origin+'/rest/api/3/myself',context),identity=resolvedJiraUser(value);return rememberIdentity(key,identity)}
async function resolveColleagueAccount(origin,email,context={}){const key=cacheKey('colleague',origin,email),cached=cachedIdentity(key);if(cached)return cached;try{const users=await jiraJson(`${origin}/rest/api/3/user/search?query=${encodeURIComponent(email)}&maxResults=50`,context),active=(Array.isArray(users)?users:[]).filter(user=>user&&user.active!==false),exact=active.find(user=>identityText(user.emailAddress)===identityText(email)),selected=exact||(active.length===1?active[0]:null),result={resolved:Boolean(selected&&selected.accountId),accountId:cleanText(selected&&selected.accountId),displayName:cleanText(selected&&selected.displayName),emailAddress:cleanText(selected&&selected.emailAddress)||email};return rememberIdentity(key,result)}catch(error){if(error&&error.phase)throw error;return rememberIdentity(key,{resolved:false,accountId:'',displayName:'',emailAddress:email})}}
function ticketRelationship(ticket,colleague){const account=identityText(colleague&&colleague.accountId),name=identityText(colleague&&colleague.displayName),assignee=Boolean(account&&identityText(ticket.assigneeAccountId)===account)||Boolean(name&&identityText(ticket.assignee)===name),reporter=Boolean(account&&identityText(ticket.reporterAccountId)===account)||Boolean(name&&identityText(ticket.reporter)===name);return assignee&&reporter?'assignee and reporter':assignee?'assignee':reporter?'reporter':''}
function mergeTickets(...lists){const byId=new Map();for(const list of lists)for(const ticket of list||[]){const key=cleanText(ticket&&ticket.id).toUpperCase();if(key&&!byId.has(key))byId.set(key,ticket)}return[...byId.values()]}
function diagnoseFollowupEmpty(diagnostics,eligible){const causes=[],authored=Object.values(diagnostics.commentsByCurrentUser||{}).reduce((sum,value)=>sum+Number(value||0),0),excluded=diagnostics.ticketsExcludedByStage||{};if(!diagnostics.colleagueAccountResolved)causes.push('Colleague email was not resolved to a Jira account.');if(!diagnostics.ticketsFound)causes.push('No related tickets were found after the Jira updated lower bound.');if((excluded.noAuthoredContribution!=null?diagnostics.ticketsScanned&&Number(excluded.noAuthoredContribution||0)===diagnostics.ticketsScanned:diagnostics.commentsScanned&&!authored&&!diagnostics.worklogsByCurrentUser&&!diagnostics.transitionsByCurrentUser&&!diagnostics.changelogByCurrentUser))causes.push('Activity exists, but none was authored by the signed-in user.');if(Number(excluded.outsideExactRange||0)>0&&!eligible)causes.push('Signed-in-user activity was found, but it was outside the exact selected contribution range.');if(diagnostics.currentUserIdentityStatus!=='resolved')causes.push('The signed-in Jira user identity could not be resolved.');if(!eligible&&diagnostics.ticketsScanned)causes.push('Related tickets were checked, but none contained a signed-in-user contribution inside the exact selected contribution range.');return causes}
async function syncJira(message,options={}) {
  const startedAt=Date.now(),metrics={jiraRequests:0},context={signal:options.signal,metrics},progress=typeof options.onProgress==='function'?options.onProgress:()=>{};
  const origin=await discoverJiraSite(message),mode=String(message.mode||'mine'),email=String(message.assigneeEmail||'').trim();
  if((mode==='user'||mode==='followup')&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw new Error(`Enter a valid assignee email in ${mode==='followup'?'Colleague follow-up':"User's tickets"}.`);
  let assignee;if(mode==='user'||mode==='followup')assignee=`assignee = "${escapeJql(email)}"`;else assignee='assignee = currentUser()';
  if(mode!=='followup'){const result=await jiraSearchIssues(origin,`${assignee} AND statusCategory != Done ORDER BY updated DESC`,context,'summary,description,status,updated,priority,resolution,assignee,reporter,comment');await writeLocal(JIRA_SITE_KEY,origin);return{ok:true,tickets:result.tickets,siteUrl:origin,count:result.tickets.length,truncated:result.truncated,cap:0}}
  const contributionWindow=resolveFollowupWindow(message),periodStart=contributionWindow.start,periodEnd=contributionWindow.end,[colleague,currentUser]=await Promise.all([resolveColleagueAccount(origin,email,context),resolveCurrentUserCached(origin,context)]),jiraZone=currentUser.timeZone||'UTC',queryStartMs=Date.parse(periodStart)-JQL_SAFE_MARGIN_MS,jiraSince=jiraDateTime(queryStartMs,jiraZone),principal=colleague.resolved?colleague.accountId:email,updatedLowerBound=`updated >= "${escapeJql(jiraSince)}"`,relationJql=`(assignee = "${escapeJql(principal)}" OR reporter = "${escapeJql(principal)}") AND ${updatedLowerBound}`;
  const contributionJqls=[`commentedBy = currentUser() AND ${updatedLowerBound}`,`worklogAuthor = currentUser() AND ${updatedLowerBound}`,`status CHANGED BY currentUser() AFTER "${escapeJql(jiraSince)}" AND ${updatedLowerBound}`];
  const [primaryResult,...contributionResults]=await Promise.allSettled([jiraSearchIssues(origin,`${relationJql} ORDER BY updated DESC`,context),...contributionJqls.map(jql=>jiraSearchIssues(origin,`${jql} ORDER BY updated DESC`,context))]);
  if(primaryResult.status==='rejected')throw primaryResult.reason;const primary=primaryResult.value,successfulContribution=contributionResults.filter(result=>result.status==='fulfilled').map(result=>result.value),allLists=[primary.tickets,...successfulContribution.map(result=>result.tickets)],merged=mergeTickets(...allLists),tickets=merged.map(ticket=>({...ticket,followupRelationship:ticketRelationship(ticket,colleague)})).filter(ticket=>ticket.followupRelationship),ticketsFound=tickets.length,ticketsUpdatedInsideWindow=tickets.filter(ticket=>inHandoverPeriod(ticket.updated,Date.parse(periodStart),Date.parse(periodEnd))).length;let checked=0;
  progress({checked,total:tickets.length,detail:`Checking 0 of ${tickets.length} tickets`});
  const synchronized=await mapWithConcurrency(tickets,4,async ticket=>{syncAborted(context);const result=await enrichFollowupTicket(ticket,origin,currentUser,periodStart,periodEnd,colleague,context);checked++;progress({checked,total:tickets.length,detail:`Checking ${checked} of ${tickets.length} tickets`});return result});
  const selectedRange={start:periodStart,end:periodEnd,timeZone:contributionWindow.timeZone},effectiveRange=selectedRange,diagnostics={colleagueEmail:email,colleagueAccountResolved:colleague.resolved,colleagueAccountId:colleague.accountId?'resolved':'',windowMode:contributionWindow.mode,timeZone:contributionWindow.timeZone,selectedRange,effectiveRange,rangesMatch:selectedRange.start===effectiveRange.start&&selectedRange.end===effectiveRange.end&&selectedRange.timeZone===effectiveRange.timeZone,windowStart:effectiveRange.start,windowEnd:effectiveRange.end,queryTimeZone:jiraZone,queryWindowStart:new Date(queryStartMs).toISOString(),queryWindowEnd:'',queryWindowDisplay:`${zonedDiagnostic(queryStartMs,jiraZone)} → no upper bound`,ticketsFound,ticketsUpdatedInsideWindow,ticketsDiscoveredUpdatedAfterRangeEnd:tickets.filter(ticket=>Date.parse(ticket.updated)>Date.parse(periodEnd)).length,ticketsScanned:synchronized.length,ticketsExcludedByStage:{discoveryQueryBound:0,commentScanStoppedEarly:0,noAuthoredContribution:0,outsideExactRange:0},commentsScanned:0,commentsByCurrentUser:{accountId:0,displayName:0,email:0},commentsByCurrentUserInsideWindow:0,worklogsByCurrentUser:0,transitionsByCurrentUser:0,changelogByCurrentUser:0,currentUserIdentityStatus:'resolved',contributionQueriesSucceeded:successfulContribution.length,contributionQueriesAttempted:contributionJqls.length,lastCurrentUserActivityAt:'',jiraRequests:0,elapsedMs:0,likelyCauses:[]};
  for(const ticket of synchronized){const scan=ticket.followupScan||{};diagnostics.commentsScanned+=Number(scan.commentsScanned||0);if(scan.commentScanStoppedEarly)diagnostics.ticketsExcludedByStage.commentScanStoppedEarly++;if(!scan.hasAuthoredContributionAny)diagnostics.ticketsExcludedByStage.noAuthoredContribution++;else if(!scan.hasAuthoredContributionInsideWindow)diagnostics.ticketsExcludedByStage.outsideExactRange++;for(const type of['accountId','displayName','email'])diagnostics.commentsByCurrentUser[type]+=Number(scan.commentsByCurrentUser&&scan.commentsByCurrentUser[type]||0);diagnostics.commentsByCurrentUserInsideWindow+=Number(scan.commentsByCurrentUserInsideWindow||0);diagnostics.worklogsByCurrentUser+=Number(scan.worklogsByCurrentUser||0);diagnostics.transitionsByCurrentUser+=Number(scan.transitionsByCurrentUser||0);diagnostics.changelogByCurrentUser+=Number(scan.changelogByCurrentUser||0);const at=String(scan.lastCurrentUserActivityAt||'');if(at&&(!diagnostics.lastCurrentUserActivityAt||Date.parse(at)>Date.parse(diagnostics.lastCurrentUserActivityAt)))diagnostics.lastCurrentUserActivityAt=at;delete ticket.followupScan}
  const eligible=synchronized.filter(ticket=>ticket.followupEligible);diagnostics.jiraRequests=metrics.jiraRequests;diagnostics.elapsedMs=Date.now()-startedAt;diagnostics.likelyCauses=diagnoseFollowupEmpty(diagnostics,eligible.length);await writeLocal(JIRA_SITE_KEY,origin);
  return{ok:true,tickets:eligible,siteUrl:origin,count:eligible.length,truncated:primary.truncated||successfulContribution.some(result=>result.truncated),cap:0,diagnostics};
}
async function sendAppEvent(job, event) {
  if (!job || !job.appTabId) return false;
  try { const response=await chrome.tabs.sendMessage(job.appTabId, { type: 'APP_EVENT', event: { requestId: job.requestId, ...event } });return Boolean(response&&response.forwarded); } catch { return false; }
}
async function postResultToLocalhost(job) {
  const pending=job&&job.pendingResult;if(!pending)return{ok:false,error:'No captured result is pending.'};
  try{const response=await fetch(LOCAL_RESULT_ENDPOINT,{method:'POST',headers:{'Content-Type':'application/json; charset=utf-8'},body:JSON.stringify({requestId:job.requestId,mode:job.mode,scopeKey:job.scopeKey||'',stateVersion:Number(job.stateVersion||0),response:pending.response})});let body={};try{body=await response.json()}catch{}if(!response.ok||!body.ok||body.requestId!==job.requestId)return{ok:false,error:String(body.error||`Local result endpoint returned ${response.status}.`)};return{ok:true,duplicate:body.duplicate===true,idempotencyDecision:String(body.idempotencyDecision||''),acknowledgmentStage:String(body.acknowledgmentStage||'')}}catch(error){return{ok:false,error:String(error&&error.message||error)}}
}
async function deliverPendingResult(job,force=false) {
  if(!job||!job.requestId)return{ok:false,error:'Missing result request.'};
  if(resultDeliveryRuns.has(job.requestId)&&!force)return resultDeliveryRuns.get(job.requestId);
  const run=(async()=>{
    const delays=Array.isArray(globalThis.SmartHandoverResultDeliveryDelays)?globalThis.SmartHandoverResultDeliveryDelays:[0,250,750,1500,3000,5000];let localError='',forwarded=false;
    for(let attempt=0;attempt<delays.length;attempt++){
      if(delays[attempt])await sleep(delays[attempt]);
      const current=await readSession(ACTIVE_KEY);
      if(!current||current.requestId!==job.requestId)return{ok:false,stale:true,error:'The correlated Jira AI request is no longer active.'};
      if(current.cancelled)return{ok:false,cancelled:true,error:'The correlated Jira AI request was cancelled.'};
      if(current.appAcknowledged)return{ok:true,acknowledged:true};
      if(!current.pendingResult)return{ok:false,error:'The captured result is no longer retained.'};
      current.deliveryAttempt=(current.deliveryAttempt||0)+1;current.deliveryStage='localhost-post';current.pipelineStage='delivering-result';current.pipelineDiagnostics={...(current.pipelineDiagnostics||{}),serviceWorkerReceipt:true,localhostAttempts:current.deliveryAttempt,localhostStatus:'attempting',uiAcknowledged:false,cleanupGating:'blocked'};await persistJob(current);await sendAppEvent(current,{type:'PIPELINE_STAGE',stage:'delivering-result',diagnostics:current.pipelineDiagnostics});
      const local=await postResultToLocalhost(current);
      if(local.ok){
        current.localResultAccepted=true;current.deliveryStage='app-forward';current.lastDeliveryError='';current.pipelineDiagnostics={...(current.pipelineDiagnostics||{}),localhostStatus:local.idempotencyDecision||(local.duplicate?'accepted-duplicate':'accepted')};await persistJob(current);
        forwarded=await sendAppEvent(current,{type:'RESULT',response:current.pendingResult.response,mode:current.mode,expectedCaseIds:current.expectedCaseIds||[],cleanupAvailable:current.workspaceConversationOwned===true,deliveryAttempt:current.deliveryAttempt});
        const afterForward=await readSession(ACTIVE_KEY);if(!afterForward||afterForward.requestId!==job.requestId)return{ok:false,stale:true,error:'The request ended during app forwarding.'};afterForward.appEventForwarded=forwarded;if(!afterForward.appAcknowledged)afterForward.deliveryStage=forwarded?'awaiting-app-ack':'app-forward-failed';await persistJob(afterForward);
        if(forwarded){await sendAppEvent(afterForward,{type:'DELIVERY_STATUS',detail:'[awaiting-ui-ack] The completed Jira AI result reached Smart Handover and is awaiting validation and persistence acknowledgment.'});await sleep(Array.isArray(globalThis.SmartHandoverResultDeliveryDelays)?1:750);const acknowledged=await readSession(ACTIVE_KEY);if(acknowledged&&acknowledged.requestId===job.requestId&&acknowledged.appAcknowledged)return{ok:true,forwarded:true,acknowledged:true}}
      }else{localError=local.error;current.lastDeliveryError=localError;current.deliveryStage='localhost-unavailable';current.pipelineDiagnostics={...(current.pipelineDiagnostics||{}),localhostStatus:'failed'};await persistJob(current)}
    }
    const retained=await readSession(ACTIVE_KEY);
    if(retained&&retained.requestId===job.requestId){const detail=retained.localResultAccepted?'[app-delivery-failed] The completed result is safely retained and automatic app delivery retries remain active.':`[localhost-result-delivery] The completed result is safely retained while automatic localhost delivery retries continue: ${localError||'no response'}.`;retained.deliveryStage='recoverable';retained.pipelineStage='failure-delivering-result';retained.lastDeliveryError=detail;await persistJob(retained);await sendAppEvent(retained,{type:'PIPELINE_STAGE',stage:'failure-delivering-result',detail,diagnostics:retained.pipelineDiagnostics});await sendAppEvent(retained,{type:'STATUS',phase:'waiting',detail,recoverable:true})}
    return{ok:false,forwarded,error:localError||'The app did not acknowledge result forwarding.'};
  })();
  resultDeliveryRuns.set(job.requestId,run);try{return await run}finally{if(resultDeliveryRuns.get(job.requestId)===run)resultDeliveryRuns.delete(job.requestId)}
}
async function acknowledgeResult(message) {
  const active=await readSession(ACTIVE_KEY);if(!active||active.requestId!==message.requestId)return{ok:false,phase:'stale',error:'The result acknowledgment correlation ID is not active.'};if(active.cancelled)return{ok:false,phase:'cancelled',error:'The result belongs to a cancelled request.'};if(active.appAcknowledged)return{ok:true,duplicate:true};if(!active.pendingResult)return{ok:false,phase:'missing',error:'No retained completed result exists for this request.'};active.appAcknowledged=true;active.acknowledgedAt=Date.now();active.deliveryStage='app-acknowledged';active.pipelineStage='preview-updated';active.pipelineDiagnostics={...(active.pipelineDiagnostics||{}),uiAcknowledged:true,cleanupGating:'allowed'};delete active.pendingResult;delete active.lastDeliveryError;await persistJob(active);await sendAppEvent(active,{type:'PIPELINE_STAGE',stage:'preview-updated',diagnostics:active.pipelineDiagnostics});return{ok:true,requestId:active.requestId}
}
function safeLauncherDiagnostics(value){const counts=value&&value.selectorCounts||{};return{selectorCounts:{spotlightExact:Number(counts.spotlightExact||0),spotlightAny:Number(counts.spotlightAny||0),dataTestId:Number(counts.dataTestId||0),aria:Number(counts.aria||0),logo:Number(counts.logo||0)},buttonFound:value&&value.buttonFound===true,buttonClicked:value&&value.buttonClicked===true,composerAppeared:value&&value.composerAppeared===true,strategy:String(value&&value.strategy||'none')}}
function diagnosticSnapshot(active){const d=active&&active.pipelineDiagnostics||{};return{extensionVersion:ROVO_CONTENT_VERSION,author:SMART_HANDOVER_AUTHOR,requestId:String(active&&active.requestId||''),currentStage:String(active&&active.pipelineStage||''),candidateCount:Number(d.candidateCount||0),validJsonSeen:d.validJsonSeen===true,responseFormatDetected:String(d.responseFormatDetected||''),rowsParsed:Number(d.rowsParsed||0),promptEchoExcluded:Number(d.promptEchoExcluded||0),candidateReport:Array.isArray(d.candidateReport)?d.candidateReport.slice(0,40):[],expectedIds:Array.isArray(d.expectedIds)?d.expectedIds:[],missingIds:Array.isArray(d.missingIds)?d.missingIds:[],launcherDiagnostics:safeLauncherDiagnostics(d.launcherDiagnostics),serviceWorkerReceipt:d.serviceWorkerReceipt===true,localhostAttempts:Number(d.localhostAttempts||0),localhostStatus:String(d.localhostStatus||'not-started'),uiAcknowledged:d.uiAcknowledged===true,cleanupGating:String(d.cleanupGating||'blocked'),acceptedPayloadHash:String(d.acceptedPayloadHash||''),acceptedAt:String(d.acceptedAt||''),quietPeriodResets:Number(d.quietPeriodResets||0),emissionAttempt:Number(d.emissionAttempt||0),contentScript:{heartbeatReceived:Boolean(active&&active.contentHeartbeatAt),version:String(active&&active.contentVersion||''),tabId:Number(active&&active.rovoTabId||0),windowId:Number(active&&active.rovoWindowId||0),documentIdentity:String(active&&active.contentDocumentIdentity||''),lastHeartbeatAt:active&&active.contentHeartbeatAt?new Date(active.contentHeartbeatAt).toISOString():'',url:String(active&&active.trackedUrl||'')},lastFailure:String(active&&active.lastDeliveryError||'')}}

async function closeOwnedWorkspace(job) {
  if (!job || job.workspaceOwnerRequestId !== job.requestId || !job.rovoTabId || !job.rovoWindowId) return { closed: false, error: 'Workspace ownership metadata is incomplete.' };
  const storedTabId=await readSession(ROVO_TAB_KEY),storedWindowId=await readSession(ROVO_WINDOW_KEY);
  if (storedTabId!==job.rovoTabId||storedWindowId!==job.rovoWindowId)return{closed:false,error:'Stored workspace IDs no longer match this request.'};
  try{const tab=await chrome.tabs.get(job.rovoTabId),win=await chrome.windows.get(job.rovoWindowId);if(!tab||!win||tab.windowId!==job.rovoWindowId)return{closed:false,error:'Tracked tab is no longer inside the request-owned window.'}}catch{await writeSession(ROVO_TAB_KEY,null);await writeSession(ROVO_WINDOW_KEY,null);return{closed:true,alreadyClosed:true}}
  await writeSession(CLOSING_WORKSPACE_KEY,job.requestId);
  let lastError='';for(let attempt=0;attempt<3;attempt++){try{await chrome.windows.remove(job.rovoWindowId)}catch(error){lastError=String(error&&error.message||error)}for(let check=0;check<20;check++){let windowGone=false,tabGone=false;try{await chrome.windows.get(job.rovoWindowId)}catch{windowGone=true}try{await chrome.tabs.get(job.rovoTabId)}catch{tabGone=true}if(windowGone&&tabGone){await writeSession(ROVO_TAB_KEY,null);await writeSession(ROVO_WINDOW_KEY,null);await writeSession(CLOSING_WORKSPACE_KEY,null);return{closed:true}}await sleep(150)}}
  await writeSession(CLOSING_WORKSPACE_KEY,null);return{closed:false,error:lastError||'The request-owned popup/tab remained open after bounded closure retries.'}
}
async function finishJob(job, event) {
  await chrome.alarms.clear(ALARM_PREFIX + job.requestId);
  const closure=await closeOwnedWorkspace(job);
  await sendAppEvent(job,closure.closed?event:{...event,detail:String(event.detail||'')+' Workspace close warning: '+closure.error});
  const active = await readSession(ACTIVE_KEY);
  if (active && active.requestId === job.requestId) await writeSession(ACTIVE_KEY, null);
}
async function releaseJob(job) {
  await chrome.alarms.clear(ALARM_PREFIX + job.requestId); await writeSession(CLEANUP_RESULT_PREFIX + job.requestId, null);
  const closure=await closeOwnedWorkspace(job);if(!closure.closed)return closure;const active=await readSession(ACTIVE_KEY);if(active&&active.requestId===job.requestId)await writeSession(ACTIVE_KEY,null);return closure;
}
async function obtainHiddenRovoTab() {
  const created = await chrome.windows.create({ url: 'https://teams.microsoft.com/v2/', type: 'popup', focused: false, state: 'minimized' });
  const tab = created && created.tabs && created.tabs[0];
  if (!created || !created.id || !tab || !tab.id) throw new Error('The minimized Jira AI workspace could not be created.');
  await writeSession(ROVO_WINDOW_KEY, created.id); await writeSession(ROVO_TAB_KEY, tab.id);
  return { tabId: tab.id, windowId: created.id };
}
async function waitForTab(tabId) {
  for (let attempt = 0; attempt < 60; attempt++) {
    try { const tab = await chrome.tabs.get(tabId); if (tab.status === 'complete') return; } catch { throw new Error('The background Jira AI workspace closed before it loaded.'); }
    await sleep(500);
  }
  throw new Error('The background Atlassian page did not finish loading within 30 seconds.');
}
function rovoInjectableUrl(value){try{const url=new URL(String(value||''));return url.protocol==='https:'&&(url.hostname==='teams.microsoft.com'||/\.teams\.microsoft\.com$/i.test(url.hostname)||url.hostname==='teams.cloud.microsoft'||/\.cloud\.microsoft$/i.test(url.hostname))}catch{return false}}
async function pingRovoContent(tabId){try{return await chrome.tabs.sendMessage(tabId,{type:'ROVO_PING'})}catch(error){return{ready:false,error:String(error&&error.message||error)}}}
async function injectPackagedRovoContent(tabId){
  let tab;try{tab=await chrome.tabs.get(tabId)}catch(error){throw Object.assign(new Error('[wrong-tab] The tracked request-owned Rovo tab no longer exists.'),{stage:'failure-workspace'})}
  if(!rovoInjectableUrl(tab.url))throw Object.assign(new Error(`[restricted-url] Content script injection is not allowed for the tracked URL: ${String(tab.url||'(blank)').slice(0,240)}`),{stage:'failure-workspace'});
  try{await chrome.scripting.executeScript({target:{tabId},files:['jira-ai-response-parser.js']});await chrome.scripting.executeScript({target:{tabId},files:['jira-teams-content.js']})}catch(error){throw Object.assign(new Error('[injection-failed] Packaged Rovo content-script injection failed. Check host permission and tracked-tab ownership: '+String(error&&error.message||error)),{stage:'failure-workspace'})}
}
async function ensureRovoContent(job,{captureOnly=false}={}){
  if(!job||!job.rovoTabId)throw Object.assign(new Error('[wrong-tab] Request-owned Rovo tab ID is missing.'),{stage:'failure-workspace'});
  let tab;try{tab=await chrome.tabs.get(job.rovoTabId)}catch{throw Object.assign(new Error('[wrong-tab] The tracked request-owned Rovo tab is unavailable.'),{stage:'failure-workspace'})}
  if(tab.windowId!==job.rovoWindowId)throw Object.assign(new Error('[wrong-tab] The tracked Rovo tab is not inside the request-owned window.'),{stage:'failure-workspace'});
  if(tab.status!=='complete')await waitForTab(job.rovoTabId);
  let ping=await pingRovoContent(job.rovoTabId),injected=false;
  if(!ping.ready||ping.version!==ROVO_CONTENT_VERSION){await injectPackagedRovoContent(job.rovoTabId);injected=true;for(let attempt=0;attempt<20;attempt++){ping=await pingRovoContent(job.rovoTabId);if(ping.ready&&ping.version===ROVO_CONTENT_VERSION)break;await sleep(150)}}
  if(!ping.ready)throw Object.assign(new Error('[missing-receiver] The packaged Jira Teams content script did not acknowledge after injection.'),{stage:'failure-workspace'});
  if(ping.version!==ROVO_CONTENT_VERSION)throw Object.assign(new Error(`[stale-content-script] Expected Jira Teams bridge ${ROVO_CONTENT_VERSION}, but found ${String(ping.version||'unknown')}.`),{stage:'failure-workspace'});
  const context={requestId:job.requestId,mode:job.mode,expectedCaseIds:job.expectedCaseIds||[],prompt:'',promptMarker:job.promptMarker||'',promptHash:job.promptHash||'',promptSubmitted:job.promptSubmitted===true};let initialized;
  try{initialized=await chrome.tabs.sendMessage(job.rovoTabId,{type:'ROVO_INITIALIZE',job:context,captureOnly})}catch(error){throw Object.assign(new Error('[initialization-failed] Injected Jira Teams bridge could not be initialized: '+String(error&&error.message||error)),{stage:'failure-workspace'})}
  if(!initialized||!initialized.accepted||initialized.requestId!==job.requestId)throw Object.assign(new Error('[initialization-mismatch] Jira Teams bridge did not acknowledge the current request context.'),{stage:'failure-workspace'});
  job.contentVersion=ping.version;job.contentDocumentIdentity=initialized.documentIdentity||ping.documentIdentity||'';job.contentHeartbeatAt=Date.now();job.trackedUrl=initialized.url||ping.url||tab.url||'';job.contentInjected=injected;await persistJob(job);return{...initialized,injected}
}
async function deliverToRovo(tabId, job) {
  await ensureRovoContent(job,{captureOnly:false});
  try{const response=await chrome.tabs.sendMessage(tabId,{type:'ROVO_EXECUTE',job,submitAllowed:job.promptSubmitted!==true});if(response&&response.accepted)return response;throw new Error(response&&response.error||'The Jira Teams bridge rejected execution.')}catch(error){throw Object.assign(new Error('[execute-failed] The verified Jira Teams content script could not start submit/capture: '+String(error&&error.message||error)),{stage:'failure-prompt'})}
}
async function sendRovoCommand(tabId, message, attempts = 30) {
  let lastError = '';
  for (let attempt = 0; attempt < attempts; attempt++) {
    try { const response = await chrome.tabs.sendMessage(tabId, message); if (response) return response; }
    catch (error) { lastError = String(error && error.message || error); }
    await sleep(300);
  }
  throw new Error(lastError || 'The Jira Teams page bridge did not become ready.');
}
async function waitForCleanupResult(requestId, timeoutMs = 5000) {
  const key = CLEANUP_RESULT_PREFIX + requestId, deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) { const result = await readSession(key); if (result) { await writeSession(key, null); return result; } await sleep(250); }
  return null;
}
async function recordExternalCleanupSuccess(requestId, signal) {
  const active=await readSession(ACTIVE_KEY);if(!active||active.requestId!==requestId||!active.cleanupAwaiting)return;
  active.deletionConfirmed=true;active.cleanupExternalSignal=String(signal||'external workspace success signal');await persistJob(active);
  await writeSession(CLEANUP_RESULT_PREFIX+requestId,{deleted:true,phase:'success',stage:'deletion-confirmed',error:'',signal:active.cleanupExternalSignal});
}
async function reconcileCleanupResult(active, response) {
  if (response && response.deleted) return response;
  const external=await readSession(CLEANUP_RESULT_PREFIX+active.requestId);if(external&&external.deleted)return external;
  if(active.deletionConfirmed||active.cleanupExternalSignal)return{deleted:true,phase:'success',stage:'deletion-confirmed',signal:active.cleanupExternalSignal||'deletion was already confirmed'};
  let tab=null,workspace=null,tabGone=false,windowGone=false;
  try{tab=await chrome.tabs.get(active.rovoTabId)}catch{tabGone=true}
  try{workspace=await chrome.windows.get(active.rovoWindowId)}catch{windowGone=true}
  if(tabGone||windowGone)return{deleted:true,phase:'success',stage:'deletion-confirmed',signal:tabGone?'request-owned tab is gone':'request-owned popup is gone'};
  if(active.cleanupAwaiting&&(tab.status==='loading'||(active.cleanupBeforeUrl&&tab.url&&tab.url!==active.cleanupBeforeUrl)))return{deleted:true,phase:'success',stage:'deletion-confirmed',signal:tab.status==='loading'?'request-owned tab began navigation':'request-owned tab URL changed'};
  if(!tab||!workspace||tab.windowId!==active.rovoWindowId)return{deleted:true,phase:'success',stage:'deletion-confirmed',signal:'request-owned workspace was replaced or removed'};
  return response;
}
async function startJob(message, sender) {
  if (!sender.tab || !sender.tab.id) return { ok: false, phase: 'rovo-error', error: 'Smart Handover tab identity was unavailable.' };
  const clearVersions=await readLocal('smartHandoverClearVersions')||{},scopeKey=String(message.scopeKey||message.mode||''),minimumVersion=Math.max(Number(clearVersions['*']||0),Number(clearVersions[scopeKey]||0));
  if(Number(message.stateVersion||0)<minimumVersion)return{ok:false,phase:'stale-cleared-state',error:'This request belongs to state that was cleared and cannot be started or redelivered.'};
  const active = await readSession(ACTIVE_KEY);
  if (active) { if (active.requestId === message.requestId) return { ok: true, duplicate: true }; return { ok: false, phase: 'rovo-error', error: 'Another Jira AI request is already running.' }; }
  const origin = siteOrigin(message.siteUrl);
  if (!message.requestId || !message.prompt || !origin) return { ok: false, phase: 'rovo-error', error: 'The automation request was incomplete.' };
  const job = { requestId: message.requestId, prompt: message.prompt,promptMarker:String(message.promptMarker||''),promptHash:String(message.promptHash||''),scopeKey:String(message.scopeKey||message.mode||''),stateVersion:Number(message.stateVersion||0), siteUrl: origin, mode: message.mode, expectedCaseIds: Array.isArray(message.expectedCaseIds) ? message.expectedCaseIds : [], appTabId: sender.tab.id, startedAt: Date.now(),pipelineStage:'workspace-opened',pipelineDiagnostics:{candidateCount:0,validJsonSeen:false,expectedIds:Array.isArray(message.expectedCaseIds)?message.expectedCaseIds:[],missingIds:Array.isArray(message.expectedCaseIds)?message.expectedCaseIds:[],serviceWorkerReceipt:false,localhostAttempts:0,localhostStatus:'not-started',uiAcknowledged:false,cleanupGating:'blocked',promptEchoExcluded:0,candidateReport:[]} };
  volatileJobs.set(job.requestId,job);await persistJob(job); await chrome.alarms.create(ALARM_PREFIX + job.requestId, { delayInMinutes: 3.5 });
  await sendAppEvent(job, { type: 'STATUS', phase: 'launching', detail: 'Starting a minimized Jira AI workspace in the background.' });
  try {
    const hidden = await obtainHiddenRovoTab(); job.rovoTabId = hidden.tabId; job.rovoWindowId = hidden.windowId; job.workspaceOwnerRequestId = job.requestId; job.workspaceConversationOwned = false; await persistJob(job);await sendAppEvent(job,{type:'PIPELINE_STAGE',stage:'workspace-opened',diagnostics:job.pipelineDiagnostics});
    await waitForTab(job.rovoTabId);
    await deliverToRovo(job.rovoTabId, job); return { ok: true };
  } catch (error) {job.pipelineStage=error.stage||'failure-workspace';job.lastDeliveryError=String(error&&error.message||error);await persistJob(job);await sendAppEvent(job,{type:'PIPELINE_STAGE',stage:job.pipelineStage,detail:job.lastDeliveryError,diagnostics:job.pipelineDiagnostics});await sendAppEvent(job,{type:'STATUS',phase:'rovo-error',recoverable:Boolean(job.rovoTabId),detail:job.lastDeliveryError});return { ok: false, phase: 'rovo-error', error: job.lastDeliveryError }; }
}
async function cancelJob(message) {
  const active = await readSession(ACTIVE_KEY); if (!active || active.requestId !== message.requestId) return { ok: true };
  active.cancelled=true;await persistJob(active);await chrome.alarms.clear(ALARM_PREFIX+active.requestId);
  if (active.rovoTabId) { try { await chrome.tabs.sendMessage(active.rovoTabId, { type: 'ROVO_CANCEL', requestId: active.requestId }); } catch {} }
  if(active.workspaceConversationOwned&&active.rovoTabId){try{await chrome.tabs.sendMessage(active.rovoTabId,{type:'ROVO_DELETE_CONVERSATION',requestId:active.requestId})}catch{}}
  const closure=active.rovoTabId&&active.rovoWindowId?await closeOwnedWorkspace(active):{closed:true};await writeSession(ACTIVE_KEY,null);await writeSession(CLEANUP_RESULT_PREFIX+active.requestId,null);await sendAppEvent(active,{type:'STATUS',phase:'cancelled',detail:closure.closed?'Jira AI generation was cancelled and its request-owned workspace was closed.':'Jira AI generation was cancelled; workspace closure could not be confirmed: '+closure.error});return{ok:true,workspaceClosed:closure.closed};
}
async function cleanupJob(message) {
  const active = await readSession(ACTIVE_KEY);
  if (!active || active.requestId !== message.requestId) return { ok: false, phase: 'unavailable', error: '[workspace-ownership-lost] The active cleanup request is no longer tracked.' };
  if(!active.appAcknowledged)return{ok:false,phase:'unavailable',error:'[result-not-acknowledged] Cleanup is blocked until Smart Handover acknowledges validation, persistence, and UI acceptance for this exact request.'};
  const storedTabId = await readSession(ROVO_TAB_KEY), storedWindowId = await readSession(ROVO_WINDOW_KEY);
  if (!active.rovoTabId || !active.rovoWindowId || active.workspaceOwnerRequestId !== active.requestId || !active.workspaceConversationOwned || storedTabId !== active.rovoTabId || storedWindowId !== active.rovoWindowId) {
    const detail = '[workspace-ownership-lost] The tracked tab/window is no longer the extension-created workspace owned by this request. Nothing was deleted.';
    active.cleanupDiagnostic = { phase: 'unavailable', stage: 'workspace-ownership-lost', detail, at: Date.now() }; await persistJob(active);
    await sendAppEvent(active, { type: 'CLEANUP_STATUS', phase: 'unavailable', detail });
    return { ok: false, phase: 'unavailable', error: detail };
  }
  if(active.deletionConfirmed){const closure=await releaseJob(active);if(closure.closed){await sendAppEvent(active,{type:'CLEANUP_STATUS',phase:'success',detail:'Cleanup deletion was already confirmed; the request-owned workspace is now closed.'});return{ok:true}}const detail='[workspace-close-failed] Deletion was confirmed, but the request-owned popup/tab could not be confirmed closed: '+closure.error;active.cleanupDiagnostic={phase:'failed',stage:'workspace-close-failed',detail,at:Date.now()};await persistJob(active);await sendAppEvent(active,{type:'CLEANUP_STATUS',phase:'failed',detail});return{ok:false,phase:'failed',error:detail}}
  if(active.deletionSkipped){const closure=await releaseJob(active);if(closure.closed){await sendAppEvent(active,{type:'CLEANUP_STATUS',phase:'skipped',detail:'Chat deletion remains disabled; the request-owned workspace is now closed.'});return{ok:true}}const detail='[workspace-close-failed] Chat deletion is disabled, but the request-owned popup/tab could not be confirmed closed: '+closure.error;active.cleanupDiagnostic={phase:'failed',stage:'workspace-close-failed',detail,at:Date.now()};await persistJob(active);await sendAppEvent(active,{type:'CLEANUP_STATUS',phase:'failed',detail});return{ok:false,phase:'failed',error:detail}}
  try {
    const tab = await chrome.tabs.get(active.rovoTabId), workspace = await chrome.windows.get(active.rovoWindowId);
    if (!tab || !workspace || tab.windowId !== active.rovoWindowId) throw new Error('Tracked tab and window no longer match.');
  } catch (error) {
    const detail = '[workspace-ownership-lost] The request-owned background workspace could not be verified: ' + String(error && error.message || error);
    active.cleanupDiagnostic = { phase: 'unavailable', stage: 'workspace-ownership-lost', detail, at: Date.now() }; await persistJob(active);
    await sendAppEvent(active, { type: 'CLEANUP_STATUS', phase: 'unavailable', detail });
    return { ok: false, phase: 'unavailable', error: detail };
  }
  await sendAppEvent(active, { type: 'CLEANUP_STATUS', phase: 'pending', detail: 'Deleting the active conversation only inside this request-owned Jira AI workspace.' });
  try {
    const cleanupResultKey = CLEANUP_RESULT_PREFIX + active.requestId;
    await writeSession(cleanupResultKey, null);
    let response;
    try { response = await chrome.tabs.sendMessage(active.rovoTabId, { type: 'ROVO_DELETE_CONVERSATION', requestId: active.requestId }); }
    catch (error) { response = await waitForCleanupResult(active.requestId,12000); if (!response) throw error; }
    response=await reconcileCleanupResult(active,response);
    await writeSession(cleanupResultKey, null);
    if (!response || !response.deleted) {
      const phase = response && response.phase === 'unavailable' ? 'unavailable' : 'failed';
      const stage = String(response && response.stage || 'delete'), detail = String(response && response.error || `[${stage}] The Jira chat delete control was not available. The conversation was not deleted.`);
      active.cleanupDiagnostic = { phase, stage, detail, at: Date.now() }; await persistJob(active);
      await sendAppEvent(active, { type: 'CLEANUP_STATUS', phase, detail });
      return { ok: false, phase, error: detail };
    }
    active.deletionConfirmed=true;await persistJob(active);const closure=await releaseJob(active);if(!closure.closed){const detail='[workspace-close-failed] Deletion was confirmed, but the request-owned popup/tab could not be confirmed closed: '+closure.error;active.cleanupDiagnostic={phase:'failed',stage:'workspace-close-failed',detail,at:Date.now()};await persistJob(active);await sendAppEvent(active,{type:'CLEANUP_STATUS',phase:'failed',detail});return{ok:false,phase:'failed',error:detail}}
    await sendAppEvent(active, { type: 'CLEANUP_STATUS', phase: 'success', detail: 'Cleanup complete: deletion and closure of the request-owned Jira AI workspace were confirmed.' });return { ok: true };
  } catch (error) {
    const detail = '[workspace-bridge] Cleanup could not communicate with the same request-owned workspace. Nothing was deleted: ' + String(error && error.message || error);
    active.cleanupDiagnostic = { phase: 'failed', stage: 'workspace-bridge', detail, at: Date.now() }; await persistJob(active);
    await sendAppEvent(active, { type: 'CLEANUP_STATUS', phase: 'failed', detail });
    return { ok: false, phase: 'failed', error: detail };
  }
}
async function releaseWithoutCleanup(message) {
  const active = await readSession(ACTIVE_KEY);
  if (!active || active.requestId !== message.requestId) return { ok: true };
  if(!active.appAcknowledged)return{ok:false,phase:'unavailable',error:'[result-not-acknowledged] Workspace closure is blocked until Smart Handover acknowledges the accepted result.'};
  active.deletionSkipped=true;await persistJob(active);const closure=await releaseJob(active);if(!closure.closed){const detail='[workspace-close-failed] Chat deletion is disabled, but the request-owned popup/tab could not be confirmed closed: '+closure.error;active.cleanupDiagnostic={phase:'failed',stage:'workspace-close-failed',detail,at:Date.now()};await persistJob(active);await sendAppEvent(active,{type:'CLEANUP_STATUS',phase:'failed',detail});return{ok:false,phase:'failed',error:detail}}
  await sendAppEvent(active, { type: 'CLEANUP_STATUS', phase: 'skipped', detail: 'Chat deletion is disabled; closure of the request-owned Jira AI workspace was confirmed.' });return { ok: true };
}
async function clearAreaState(message){
  const scopeKey=String(message.scopeKey||''),all=message.area==='all',version=Number(message.stateVersion||Date.now()),versions=await readLocal('smartHandoverClearVersions')||{},key=all?'*':scopeKey;versions[key]=Math.max(Number(versions[key]||0),version);await writeLocal('smartHandoverClearVersions',versions);
  const active=await readSession(ACTIVE_KEY),matches=Boolean(active&&(all||active.scopeKey===scopeKey));
  if(matches){active.cancelled=true;delete active.pendingResult;delete active.lastDeliveryError;await persistJob(active);await chrome.alarms.clear(ALARM_PREFIX+active.requestId);volatileJobs.delete(active.requestId);resultDeliveryRuns.delete(active.requestId);const sync=jiraSyncRuns.get(active.requestId);if(sync)sync.abort();jiraSyncRuns.delete(active.requestId);if(active.rovoTabId){try{await chrome.tabs.sendMessage(active.rovoTabId,{type:'ROVO_CANCEL',requestId:active.requestId})}catch{}}if(active.rovoTabId&&active.rovoWindowId)await closeOwnedWorkspace(active);await writeSession(CLEANUP_RESULT_PREFIX+active.requestId,null);await writeSession(ACTIVE_KEY,null)}
  if(all){for(const controller of jiraSyncRuns.values())controller.abort();jiraSyncRuns.clear();let sessionKeys=[ACTIVE_KEY,ROVO_TAB_KEY,ROVO_WINDOW_KEY,CLOSING_WORKSPACE_KEY];try{const stored=await chrome.storage.session.get(null);sessionKeys.push(...Object.keys(stored||{}).filter(key=>/^smart[-]?handover/i.test(key)))}catch{}await chrome.storage.session.remove([...new Set(sessionKeys)]);volatileJobs.clear();resultDeliveryRuns.clear();identityCache.clear()}
  try{const stored=await chrome.storage.local.get(null),scopeEmail=scopeKey.startsWith('followup:')?scopeKey.slice('followup:'.length):'',removable=Object.keys(stored||{}).filter(key=>key!==JIRA_SITE_KEY&&key!=='smartHandoverClearVersions'&&/^smart[-]?handover/i.test(key)&&(all||key.includes(scopeKey)||Boolean(scopeEmail&&key.includes(scopeEmail))));if(removable.length)await chrome.storage.local.remove(removable)}catch{}
  return{ok:true,cleared:true,stateVersion:version,requestInvalidated:matches,clearStage:'tombstone-written'};
}
globalThis.SmartHandoverServiceWorkerTest = { jiraRecentIssueComments,resolveCurrentUserCached,resolveColleagueAccount,mapWithConcurrency,reconcileCleanupResult, recordExternalCleanupSuccess,postResultToLocalhost,deliverPendingResult,acknowledgeResult,cleanupJob,releaseWithoutCleanup,clearAreaState,syncJira,enrichFollowupTicket,resolveFollowupWindow,sameJiraUser,jiraUserMatchType,diagnoseFollowupEmpty,commentVisibility,resolvedJiraUser,pingRovoContent,injectPackagedRovoContent,ensureRovoContent,deliverToRovo,startJob };
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message) return;
  if (message.type === 'START_JIRA_SYNC') { const controller=new AbortController();jiraSyncRuns.set(message.requestId,controller);const onProgress=event=>{if(sender.tab&&sender.tab.id)chrome.tabs.sendMessage(sender.tab.id,{type:'APP_EVENT',event:{type:'JIRA_PROGRESS',requestId:message.requestId,...event}}).catch(()=>{})};syncJira(message,{signal:controller.signal,onProgress}).then(sendResponse).catch(error=>sendResponse({ok:false,phase:error.phase||'jira-error',error:String(error&&error.message||error)})).finally(()=>jiraSyncRuns.delete(message.requestId));return true; }
  if (message.type === 'START_ROVO') { startJob(message, sender).then(sendResponse); return true; }
  if (message.type === 'CANCEL_ROVO') { const sync=jiraSyncRuns.get(message.requestId);if(sync)sync.abort();jiraSyncRuns.delete(message.requestId);volatileJobs.delete(message.requestId);cancelJob(message).then(sendResponse);return true; }
  if (message.type === 'ACK_ROVO_RESULT') { acknowledgeResult(message).then(sendResponse); return true; }
  if (message.type === 'GET_ROVO_DIAGNOSTICS') { (async()=>{const active=await readSession(ACTIVE_KEY);if(!active||active.requestId!==message.requestId)return{ok:false,phase:'stale',error:'No active diagnostics match this request ID.'};return{ok:true,diagnostics:diagnosticSnapshot(active)}})().then(sendResponse);return true; }
  if (message.type === 'RESUME_ROVO_DELIVERY') { (async()=>{const active=await readSession(ACTIVE_KEY);if(active&&active.pendingResult&&!active.cancelled&&!active.appAcknowledged)return deliverPendingResult(active,true);return{ok:true,nothingPending:true}})().then(sendResponse);return true; }
  if (message.type === 'CLEANUP_ROVO') { cleanupJob(message).then(sendResponse); return true; }
  if (message.type === 'RELEASE_ROVO') { releaseWithoutCleanup(message).then(sendResponse); return true; }
  if (message.type === 'CLEAR_AREA_STATE') { clearAreaState(message).then(sendResponse).catch(error=>sendResponse({ok:false,error:String(error&&error.message||error)})); return true; }
  if (message.type === 'ROVO_CLEANUP_STARTED' && message.requestId) { (async()=>{const active=await readSession(ACTIVE_KEY);if(!active||active.requestId!==message.requestId||!sender.tab||sender.tab.id!==active.rovoTabId||sender.tab.windowId!==active.rovoWindowId)return;active.cleanupAwaiting=true;active.cleanupBeforeUrl=String(message.beforeUrl||sender.tab.url||'');await persistJob(active)})();return; }
  if (message.type === 'ROVO_CLEANUP_EVENT' && message.requestId) { const result=message.result||{};writeSession(CLEANUP_RESULT_PREFIX+message.requestId,{deleted:result.deleted===true,phase:String(result.phase||'failed'),stage:String(result.stage||''),error:String(result.error||''),signal:String(result.signal||'')});return; }
  if(message.type==='ROVO_HEARTBEAT'&&sender.tab){(async()=>{const active=await readSession(ACTIVE_KEY);if(!active||sender.tab.id!==active.rovoTabId||sender.tab.windowId!==active.rovoWindowId)return;active.contentVersion=String(message.version||'');active.contentDocumentIdentity=String(message.documentIdentity||'');active.contentHeartbeatAt=Date.now();active.trackedUrl=String(message.url||sender.tab.url||'');active.contentSubmitState=String(message.submitState||'');await persistJob(active)})();return}
  if (message.type === 'ROVO_EVENT') { (async () => { const active = await readSession(ACTIVE_KEY); if (!active || active.cancelled || active.requestId !== message.requestId)return{accepted:false,phase:active&&active.cancelled?'cancelled':'stale'};if(!sender.tab||sender.tab.id!==active.rovoTabId||sender.tab.windowId!==active.rovoWindowId)return{accepted:false,phase:'workspace-mismatch'}; const event = message.event || {};if(event.type==='PIPELINE_STAGE'){const incoming=event.diagnostics||{};active.pipelineStage=String(event.stage||active.pipelineStage||'');if(active.pipelineStage==='prompt-submitted'||active.pipelineStage==='waiting-response'){active.promptSubmitted=true;volatileJobs.delete(active.requestId);}active.pipelineDiagnostics={...(active.pipelineDiagnostics||{}),candidateCount:Number(incoming.candidateCount??active.pipelineDiagnostics?.candidateCount??0),validJsonSeen:incoming.validJsonSeen===true||active.pipelineDiagnostics?.validJsonSeen===true,expectedIds:Array.isArray(incoming.expectedIds)?incoming.expectedIds:(active.pipelineDiagnostics?.expectedIds||active.expectedCaseIds||[]),missingIds:Array.isArray(incoming.missingIds)?incoming.missingIds:(active.pipelineDiagnostics?.missingIds||active.expectedCaseIds||[]),acceptedPayloadHash:String(incoming.acceptedPayloadHash??active.pipelineDiagnostics?.acceptedPayloadHash??''),acceptedAt:String(incoming.acceptedAt??active.pipelineDiagnostics?.acceptedAt??''),quietPeriodResets:Number(incoming.quietPeriodResets??active.pipelineDiagnostics?.quietPeriodResets??0),emissionAttempt:Number(incoming.emissionAttempt??active.pipelineDiagnostics?.emissionAttempt??0),responseFormatDetected:String(incoming.responseFormatDetected??active.pipelineDiagnostics?.responseFormatDetected??''),rowsParsed:Number(incoming.rowsParsed??active.pipelineDiagnostics?.rowsParsed??0),promptEchoExcluded:Number(incoming.promptEchoExcluded??active.pipelineDiagnostics?.promptEchoExcluded??0),candidateReport:Array.isArray(incoming.candidateReport)?incoming.candidateReport.slice(0,40):(active.pipelineDiagnostics?.candidateReport||[]),launcherDiagnostics:incoming.launcherDiagnostics?safeLauncherDiagnostics(incoming.launcherDiagnostics):safeLauncherDiagnostics(active.pipelineDiagnostics?.launcherDiagnostics)};await persistJob(active);await sendAppEvent(active,{type:'PIPELINE_STAGE',stage:active.pipelineStage,detail:String(event.detail||''),diagnostics:active.pipelineDiagnostics});return{accepted:true}}if (event.type === 'RESULT') {const response=String(event.response||'');if(!response)return{accepted:false,phase:'empty-result'};if(active.pendingResult&&active.pendingResult.response!==response){await sendAppEvent(active,{type:'STATUS',phase:'rovo-error',detail:'[result-conflict] A different result was received for the same request correlation ID; the first retained result was preserved.'});return{accepted:false,phase:'result-conflict'}}active.pendingResult=active.pendingResult||{response,capturedAt:Date.now()};active.workspaceConversationOwned=event.workspaceOwned===true;active.cleanupDiagnostic=null;active.capturedAt=active.pendingResult.capturedAt;active.deliveryStage='service-worker-received';active.pipelineStage='delivering-result';active.pipelineDiagnostics={...(active.pipelineDiagnostics||{}),serviceWorkerReceipt:true};await chrome.alarms.clear(ALARM_PREFIX + active.requestId);await persistJob(active);await sendAppEvent(active,{type:'PIPELINE_STAGE',stage:'delivering-result',diagnostics:active.pipelineDiagnostics});deliverPendingResult(active).catch(()=>{});return{accepted:true,requestId:active.requestId,duplicate:Boolean(active.pendingResult&&active.pendingResult.response===response)} } else if (TERMINAL_PHASES.has(event.phase)) {if(event.recoverable===true||active.pendingResult&&!active.appAcknowledged){active.lastDeliveryError='['+String(event.phase)+'] '+String(event.detail||'Automatic capture/delivery remains active in the request-owned workspace.');active.pipelineStage=active.pipelineStage.startsWith('failure-')?active.pipelineStage:'failure-waiting-response';await persistJob(active);await sendAppEvent(active,{...event,recoverable:false,detail:active.lastDeliveryError})}else await finishJob(active, event)} else await sendAppEvent(active, event);return{accepted:true} })().then(sendResponse).catch(error=>sendResponse({accepted:false,phase:'service-worker-error',error:String(error&&error.message||error)}));return true; }
});
chrome.alarms.onAlarm.addListener(async alarm => { if (!alarm.name.startsWith(ALARM_PREFIX)) return; const requestId = alarm.name.slice(ALARM_PREFIX.length); const active = await readSession(ACTIVE_KEY); if (active && active.requestId === requestId){if(active.pendingResult&&!active.appAcknowledged){await persistJob(active);await sendAppEvent(active,{type:'STATUS',phase:'waiting',detail:'[delivery-timeout] A completed Jira AI result is retained and automatic delivery retries remain active.'})}else{active.pipelineStage='failure-waiting-response';active.lastDeliveryError='[automatic-capture-timeout] No schema-valid payload was captured before the service-worker deadline. The request-owned workspace remains open.';await persistJob(active);await sendAppEvent(active,{type:'PIPELINE_STAGE',stage:'failure-waiting-response',detail:active.lastDeliveryError,diagnostics:active.pipelineDiagnostics});await sendAppEvent(active,{type:'STATUS',phase:'timeout',detail:active.lastDeliveryError})}} });
chrome.tabs.onUpdated.addListener(async(tabId,changeInfo,tab)=>{const active=await readSession(ACTIVE_KEY);if(!active||active.rovoTabId!==tabId||tab.windowId!==active.rovoWindowId)return;if(active.cleanupAwaiting){const changedUrl=changeInfo.url&&changeInfo.url!==active.cleanupBeforeUrl;if(changedUrl||changeInfo.status==='loading')await recordExternalCleanupSuccess(active.requestId,changedUrl?'tracked tab URL changed away from the deleted conversation':'tracked workspace began navigation');return}if(changeInfo.status==='loading'||changeInfo.url){active.trackedUrl=String(changeInfo.url||tab.url||'');active.contentDocumentIdentity='';active.contentHeartbeatAt=0;active.pipelineStage=active.promptSubmitted?'waiting-response':'workspace-opened';await persistJob(active)}if(changeInfo.status==='complete'){try{const refreshed=await readSession(ACTIVE_KEY);if(!refreshed||refreshed.requestId!==active.requestId||refreshed.cancelled||refreshed.appAcknowledged)return;const execution=volatileJobs.get(refreshed.requestId)||refreshed;await ensureRovoContent(execution,{captureOnly:refreshed.promptSubmitted===true});if(refreshed.promptSubmitted)await sendAppEvent(refreshed,{type:'PIPELINE_STAGE',stage:'waiting-response',detail:'Teams document changed; capture was reinitialized without resubmitting the prompt.',diagnostics:refreshed.pipelineDiagnostics});else if(execution.prompt){await chrome.tabs.sendMessage(refreshed.rovoTabId,{type:'ROVO_EXECUTE',job:execution,submitAllowed:true})}else{throw Object.assign(new Error('[prompt-context-lost] Prompt submission context was lost before confirmation. The workspace remains open.'),{stage:'failure-prompt'})}}catch(error){const current=await readSession(ACTIVE_KEY);if(current&&current.requestId===active.requestId){current.pipelineStage=error.stage||'failure-workspace';current.lastDeliveryError=String(error&&error.message||error);await persistJob(current);await sendAppEvent(current,{type:'PIPELINE_STAGE',stage:current.pipelineStage,detail:current.lastDeliveryError,diagnostics:current.pipelineDiagnostics});await sendAppEvent(current,{type:'STATUS',phase:'rovo-error',recoverable:true,detail:current.lastDeliveryError})}}}});
chrome.tabs.onRemoved.addListener(async(tabId,removeInfo)=>{const active=await readSession(ACTIVE_KEY);if(!active||!active.cleanupAwaiting||active.rovoTabId!==tabId||removeInfo.windowId!==active.rovoWindowId)return;await recordExternalCleanupSuccess(active.requestId,'request-owned tab closed')});
chrome.windows.onRemoved.addListener(async windowId => { const rovoWindowId = await readSession(ROVO_WINDOW_KEY); if (rovoWindowId !== windowId) return; const active=await readSession(ACTIVE_KEY),closingRequest=await readSession(CLOSING_WORKSPACE_KEY);if(active&&active.cleanupAwaiting&&active.rovoWindowId===windowId){await recordExternalCleanupSuccess(active.requestId,'request-owned popup closed');return}if(active&&closingRequest===active.requestId&&active.rovoWindowId===windowId)return;await writeSession(ROVO_WINDOW_KEY,null);await writeSession(ROVO_TAB_KEY,null);if(active&&active.rovoWindowId===windowId&&!active.cancelled){if(active.pendingResult&&!active.appAcknowledged){active.deliveryStage='workspace-closed-result-retained';await persistJob(active);await sendAppEvent(active,{type:'STATUS',phase:'waiting',recoverable:true,detail:'[workspace-closed] The completed result remains retained for delivery, but conversation cleanup is no longer available.'});await deliverPendingResult(active,true)}else await finishJob(active,{type:'STATUS',phase:'rovo-error',detail:'The background Jira AI workspace closed before the response was captured.'})} });
(async()=>{try{const active=await readSession(ACTIVE_KEY);if(!active||active.cancelled||active.appAcknowledged)return;if(active.rovoTabId)await ensureRovoContent(active,{captureOnly:active.promptSubmitted===true});const refreshed=await readSession(ACTIVE_KEY);if(refreshed&&refreshed.pendingResult)await deliverPendingResult(refreshed,true)}catch(error){const active=await readSession(ACTIVE_KEY);if(active&&!active.cancelled&&!active.appAcknowledged){active.pipelineStage=error.stage||'failure-workspace';active.lastDeliveryError=String(error&&error.message||error);await persistJob(active);await sendAppEvent(active,{type:'PIPELINE_STAGE',stage:active.pipelineStage,detail:active.lastDeliveryError,diagnostics:active.pipelineDiagnostics})}}})();
