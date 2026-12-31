import assert from 'node:assert/strict';
class Storage {
 getItem(k){return Object.hasOwn(this,k)?this[k]:null}
 setItem(k,v){Object.defineProperty(this,k,{value:String(v),enumerable:true,writable:true,configurable:true});}
 removeItem(k){delete this[k]}
}
globalThis.localStorage=new Storage();globalThis.sessionStorage=new Storage();
globalThis.location={pathname:'/',search:'?utm_source=facebook&utm_medium=organic_social&utm_campaign=ah-format-test-v1&utm_content=FT02'};
globalThis.window={location,dispatchEvent:()=>true};
Object.defineProperty(globalThis,'navigator',{value:{onLine:false},configurable:true});
globalThis.matchMedia=(q)=>({matches:q.includes('767')});
const {getAnalyticsConsent,setAnalyticsConsent,recordFirstPartyAnalytics,flushAnalyticsQueue}=await import('../lib/analytics-client.ts');
const keys=()=>Object.keys(localStorage).filter(k=>k.startsWith('ah_analytics_event_v1:'));
await recordFirstPartyAnalytics('page_view');assert.equal(keys().length,0);
setAnalyticsConsent('allow');assert.equal(getAnalyticsConsent(),'allow');
for(let i=0;i<20;i++)await recordFirstPartyAnalytics('page_view');
assert.equal(keys().length,20);
const queued=keys().map(k=>JSON.parse(localStorage.getItem(k)));
assert.equal(new Set(queued.map(x=>x.event_id)).size,20);assert.equal(new Set(queued.map(x=>x.session_id)).size,1);
assert.ok(queued.every(x=>x.campaign_attribution.utm_content==='FT02'));
location.pathname='/content/learning/';await recordFirstPartyAnalytics('page_view');assert.equal(keys().length,20);
location.pathname='/command-center/analytics';await recordFirstPartyAnalytics('page_view');assert.equal(keys().length,20);
location.pathname='/dispatch';location.search='';
const key='QA333ANALYTICSKEY20261230A123';await recordFirstPartyAnalytics('form_submit',key);
assert.equal(keys().length,21);const submitted=keys().map(k=>JSON.parse(localStorage.getItem(k))).find(x=>x.kind==='form_submit');
assert.ok(submitted.dispatch_key_digest);assert.ok(!JSON.stringify(submitted).includes(key));
let delivered=0;globalThis.fetch=async(url,opts)=>{assert.equal(url,'/api/analytics/events');const event=JSON.parse(opts.body);delivered++;return new Response(JSON.stringify({ok:true,event_id:event.event_id}),{status:200});};
navigator.onLine=true;await flushAnalyticsQueue();assert.equal(delivered,21);assert.equal(keys().length,0);
navigator.onLine=false;await recordFirstPartyAnalytics('form_start');assert.equal(keys().length,1);
setAnalyticsConsent('decline');assert.equal(keys().length,0);assert.equal(Object.keys(sessionStorage).length,0);
await recordFirstPartyAnalytics('page_view');assert.equal(keys().length,0);
console.log('PASS: refusal/no tracking, 20 offline events replay exactly, child/operator paths excluded, consent withdrawal clears pending telemetry, no raw request key');
