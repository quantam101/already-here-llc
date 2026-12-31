// Public business-page telemetry is deliberately separate from signed business evidence.
// No arbitrary paths, URLs, referrers, IPs, raw UA, form fields or customer data.
export const ANALYTICS_KINDS=['page_view','form_start','form_submit','form_invalid','form_queued','form_confirmed'] as const;
export type AnalyticsKind=typeof ANALYTICS_KINDS[number];
export const BUSINESS_ANALYTICS_PATHS=['/','/dispatch','/emergency-dispatch','/services','/who-we-serve','/rfq','/coverage','/project-gallery','/capability-statement','/field-operations-template-library','/content/posts/best-it-ticketing-systems-for-small-msps','/content/posts/five-minutes-before-an-it-outage-small-business-checklist','/content/posts/guest-wifi-network-business-security','/content/posts/arizona-field-coverage-retainer-pricing-2026','/content/posts/document-it-infrastructure-technician-support','/content/posts/it-support-pricing-guide-on-site-service'] as const;
export function analyticsBusinessPath(path:string):boolean{return (BUSINESS_ANALYTICS_PATHS as readonly string[]).includes(path.length>1?path.replace(/\/$/,''):path);}
export const ANALYTICS_REGISTRY_VERSION='publishing-register-2026-12-30';
const pilot='ah-organic-pilot-v1';
type Placement={source:'facebook'|'instagram'|'youtube';campaign:string;content:string;path:string;status:'published'|'held'|'external'};
export const ANALYTICS_PLACEMENTS:readonly Placement[]=[
 ...['1-3','2-3','5-3','7-3'].map(slot=>({source:'facebook' as const,campaign:pilot,content:pilot+'-2026-12-24-'+slot,path:['1-3','5-3'].includes(slot)?'/field-operations-template-library':'/dispatch',status:'published' as const})),
 {source:'facebook',campaign:'ah-format-test-v1',content:'FT02',path:'/',status:'published'},
 ...(['FT01','FT03','FT04','FT05','FT06','FT07'] as const).map(content=>({source:(['FT01','FT03','FT06'].includes(content)?'instagram':content==='FT07'?'youtube':'facebook') as Placement['source'],campaign:'ah-format-test-v1',content,path:'/',status:'held' as const})),
 ...['3-3','4-3','6-3'].map(slot=>({source:'facebook' as const,campaign:pilot,content:pilot+'-2026-12-24-'+slot,path:'external_gumroad',status:slot==='6-3'?'held' as const:'external' as const}))
];
export type AnalyticsCampaignHint={utm_source:Placement['source'];utm_medium:'organic_social';utm_campaign:string;utm_content:string;evidence:'unverified_client_campaign_hint';registry_version:string};
export function readAnalyticsCampaign(params:URLSearchParams,path?:string):AnalyticsCampaignHint|undefined{
 const k=['utm_source','utm_medium','utm_campaign','utm_content'];
 if(k.some(x=>params.getAll(x).length!==1))return undefined;
 const p=ANALYTICS_PLACEMENTS.find(x=>x.status==='published'&&x.source===params.get(k[0])&&x.campaign===params.get(k[2])&&x.content===params.get(k[3])&&(!path||(path.length>1?path.replace(/\/$/,''):path)===x.path));
 if(!p||params.get(k[1])!=='organic_social')return undefined;
 return {utm_source:p.source,utm_medium:'organic_social',utm_campaign:p.campaign,utm_content:p.content,evidence:'unverified_client_campaign_hint',registry_version:ANALYTICS_REGISTRY_VERSION};
}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const digest=/^[a-f0-9]{64}$/;
const allowedKeys=new Set(['event_id','session_id','kind','page','device','observed_at','dispatch_key_digest','campaign_attribution']);
export type AnalyticsInput={event_id:string;session_id:string;kind:AnalyticsKind;page:string;device:'mobile'|'tablet'|'desktop'|'unknown';observed_at:string;dispatch_key_digest:string|null;campaign_attribution:AnalyticsCampaignHint|null};
export function parseAnalyticsInput(value:unknown):AnalyticsInput|null{
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const v=value as Record<string,unknown>;
 if(Object.keys(v).some(k=>!allowedKeys.has(k))||typeof v.event_id!=='string'||!uuid.test(v.event_id)||typeof v.session_id!=='string'||!uuid.test(v.session_id)||typeof v.kind!=='string'||!(ANALYTICS_KINDS as readonly string[]).includes(v.kind)||typeof v.page!=='string'||!analyticsBusinessPath(v.page)||!['mobile','tablet','desktop','unknown'].includes(String(v.device))||typeof v.observed_at!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v.observed_at)||!Number.isFinite(Date.parse(v.observed_at)))return null;
 const page=v.page.length>1?v.page.replace(/\/$/,''):v.page;
 if(v.kind!=='page_view'&&!['/dispatch','/emergency-dispatch'].includes(page))return null;
 if(v.dispatch_key_digest!==null&&(typeof v.dispatch_key_digest!=='string'||!digest.test(v.dispatch_key_digest)))return null;
 if((v.kind==='page_view'||v.kind==='form_start'||v.kind==='form_invalid')&&v.dispatch_key_digest!==null)return null;
 if(['form_submit','form_queued','form_confirmed'].includes(v.kind)&&!v.dispatch_key_digest)return null;
 let campaign_attribution:AnalyticsCampaignHint|null=null;
 if(v.campaign_attribution!==null){
   if(!v.campaign_attribution||typeof v.campaign_attribution!=='object'||Array.isArray(v.campaign_attribution))return null;
   const c=v.campaign_attribution as Record<string,unknown>,p=new URLSearchParams();
   for(const x of ['utm_source','utm_medium','utm_campaign','utm_content']){if(typeof c[x]!=='string')return null;p.set(x,c[x] as string);}
   campaign_attribution=readAnalyticsCampaign(p)??null;if(!campaign_attribution)return null;
 }
 return {event_id:v.event_id,session_id:v.session_id,kind:v.kind as AnalyticsKind,page,device:v.device as AnalyticsInput['device'],observed_at:new Date(v.observed_at).toISOString(),dispatch_key_digest:v.dispatch_key_digest as string|null,campaign_attribution};
}
