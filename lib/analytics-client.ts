'use client';
import {analyticsBusinessPath,readAnalyticsCampaign,type AnalyticsKind,type AnalyticsInput,type AnalyticsCampaignHint} from './first-party-analytics';
const CONSENT='ah_optional_analytics_v1',SESSION='ah_analytics_session_v1',TOUCH='ah_analytics_first_touch_v1',QUEUE='ah_analytics_event_v1:';
const CAP=40,MAX_AGE=7*86400000;
export const analyticsConsentChange='ah-analytics-consent-change';
export type AnalyticsConsent='allow'|'decline'|'unset';
export function getAnalyticsConsent():AnalyticsConsent {try{const c=localStorage.getItem(CONSENT);return c==='allow'||c==='decline'?c:'unset';}catch{return 'decline';}}
function queueKeys(){return Object.keys(localStorage).filter(k=>k.startsWith(QUEUE));}
export function setAnalyticsConsent(choice:'allow'|'decline'){
 try{localStorage.setItem(CONSENT,choice);if(choice==='decline'){for(const key of queueKeys())localStorage.removeItem(key);sessionStorage.removeItem(SESSION);sessionStorage.removeItem(TOUCH);}}catch{/* optional analytics never blocks business actions */}
 window.dispatchEvent(new Event(analyticsConsentChange));
}
function session(){
 try{let id=sessionStorage.getItem(SESSION);if(!id){id=crypto.randomUUID();sessionStorage.setItem(SESSION,id);}return id;}catch{return null;}
}
function currentHint(page:string):AnalyticsCampaignHint|null {
 try{
 const hint=readAnalyticsCampaign(new URLSearchParams(window.location.search),page);
 const saved=sessionStorage.getItem(TOUCH);
 if(hint){if(!saved)sessionStorage.setItem(TOUCH,JSON.stringify(hint));return hint;}
 if(saved){const s=JSON.parse(saved);return readAnalyticsCampaign(new URLSearchParams({utm_source:s.utm_source,utm_medium:s.utm_medium,utm_campaign:s.utm_campaign,utm_content:s.utm_content}))??null;}
 }catch{/* no attribution if invalid or unavailable */}
 return null;
}
function device():AnalyticsInput['device']{
 try{return matchMedia('(max-width: 767px)').matches?'mobile':matchMedia('(max-width: 1023px)').matches?'tablet':'desktop';}catch{return 'unknown';}
}
async function digestKey(key?:string){
 if(!key||!crypto.subtle)return null;
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key)))).map(b=>b.toString(16).padStart(2,'0')).join('');
}
let running=false;let nextAttempt=0;
// Separate per-event localStorage keys avoid lost updates across tabs; duplicate
// network sends are safe because the server atomically claims the same event ID.
export async function flushAnalyticsQueue(){
 if(typeof window==='undefined'||running||getAnalyticsConsent()!=='allow'||!navigator.onLine||!analyticsBusinessPath(location.pathname)||Date.now()<nextAttempt)return;
 running=true;
 try{
  for(const key of queueKeys().slice(0,CAP)){
   if(getAnalyticsConsent()!=='allow'||!analyticsBusinessPath(location.pathname))break;
   const value=localStorage.getItem(key);if(!value)continue;
   let event:AnalyticsInput;try{event=JSON.parse(value);}catch{localStorage.removeItem(key);continue;}
   if(!event.observed_at||Date.now()-Date.parse(event.observed_at)>MAX_AGE){localStorage.removeItem(key);continue;}
   try{
    const response=await fetch('/api/analytics/events',{method:'POST',headers:{'Content-Type':'application/json'},body:value,keepalive:true,credentials:'same-origin',redirect:'error'});
    const data=await response.json().catch(()=>null);
    if(response.ok&&data?.ok===true&&data.event_id===event.event_id)localStorage.removeItem(key);
    else if([400,409,413].includes(response.status))localStorage.removeItem(key); // invalid telemetry is not a business request
    else {nextAttempt=Date.now()+60000;break;}
   }catch{nextAttempt=Date.now()+60000;break;}
  }
 }catch{/* unavailable telemetry is never a service failure */}
 finally{running=false;}
}
export async function recordFirstPartyAnalytics(kind:AnalyticsKind,submissionKey?:string){
 if(typeof window==='undefined'||getAnalyticsConsent()!=='allow')return;
 const path=location.pathname;const page=path.length>1?path.replace(/\/$/,''):path;if(!analyticsBusinessPath(page))return;
 const id=session();if(!id)return;
 try{
  const dispatch_key_digest=await digestKey(submissionKey);
  if(['form_submit','form_queued','form_confirmed'].includes(kind)&&!dispatch_key_digest)return;
  if(getAnalyticsConsent()!=='allow')return;
  const event:AnalyticsInput={event_id:crypto.randomUUID(),session_id:id,kind,page,device:device(),observed_at:new Date().toISOString(),dispatch_key_digest,campaign_attribution:currentHint(page)};
  let keys=queueKeys();
  for(const k of keys){const raw=localStorage.getItem(k);try{if(!raw||Date.now()-Date.parse(JSON.parse(raw).observed_at)>MAX_AGE)localStorage.removeItem(k);}catch{localStorage.removeItem(k);}}
  keys=queueKeys();if(keys.length>=CAP)return; // capped/unknown, do not evict pending telemetry or business submissions
  localStorage.setItem(QUEUE+event.event_id,JSON.stringify(event));void flushAnalyticsQueue();
 }catch{/* service workflow remains available when analytics storage is denied */}
}
