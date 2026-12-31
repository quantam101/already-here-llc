'use client';
import {usePathname,useSearchParams} from 'next/navigation';
import {useEffect,useRef,useState} from 'react';
import {analyticsBusinessPath,readAnalyticsCampaign} from '@/lib/first-party-analytics';
import {analyticsConsentChange,flushAnalyticsQueue,getAnalyticsConsent,recordFirstPartyAnalytics,setAnalyticsConsent,type AnalyticsConsent} from '@/lib/analytics-client';
export function TrafficTracker({enabled}:{enabled:boolean}){
 const pathname=usePathname(),query=useSearchParams(),last=useRef(''),[choice,setChoice]=useState<AnalyticsConsent>('unset'),[ready,setReady]=useState(false),[preferences,setPreferences]=useState(false);
 const path=pathname??'',queryString=query?.toString()??'';
 const allowed=enabled&&analyticsBusinessPath(path);
 useEffect(()=>{const sync=()=>{const c=getAnalyticsConsent();setChoice(c);if(c!=='allow')last.current='';setReady(true);};sync();window.addEventListener(analyticsConsentChange,sync);window.addEventListener('storage',sync);return()=>{window.removeEventListener(analyticsConsentChange,sync);window.removeEventListener('storage',sync);};},[]);
 useEffect(()=>{
  if(!ready||!allowed||choice!=='allow'){last.current='';return;}
  const hint=readAnalyticsCampaign(new URLSearchParams(queryString),path);
  const signature=path+':'+(hint?.utm_content??'');
  if(signature!==last.current){last.current=signature;void recordFirstPartyAnalytics('page_view');}
  const replay=()=>void flushAnalyticsQueue();replay();window.addEventListener('online',replay);const timer=window.setInterval(replay,60000);
  return()=>{window.removeEventListener('online',replay);window.clearInterval(timer);};
 },[ready,allowed,choice,path,queryString]);
 if(!ready||!allowed)return null;
 const select=(value:'allow'|'decline')=>{setAnalyticsConsent(value);setPreferences(false);};
 if(choice!=='unset'&&!preferences)return <button type="button" className="fixed bottom-1 left-2 z-20 rounded border bg-white px-2 py-1 text-xs text-slate-700" onClick={()=>setPreferences(true)}>Analytics preferences</button>;
 return <aside aria-label="Optional website analytics" className="fixed bottom-3 left-3 z-40 max-w-sm rounded-xl border border-slate-300 bg-white p-4 text-sm leading-5 text-slate-800 shadow-lg">
  <p className="font-semibold">Optional website analytics</p>
  <p className="mt-1">Help us improve business services by sharing anonymous page and request progress. No form contents or advertising profiles. Your service request works either way.</p>
  <div className="mt-3 flex flex-wrap gap-2"><button type="button" className="rounded bg-navy px-3 py-2 text-white" onClick={()=>select('allow')}>Allow analytics</button><button type="button" className="rounded border px-3 py-2" onClick={()=>select('decline')}>No thanks</button></div>
 </aside>;
}
