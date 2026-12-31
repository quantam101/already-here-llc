import { getCanonicalStore,isCanonicalStoreDurable,isCanonicalStoreInstanceDurable,type CanonicalStore } from './canonical-store';
import { readBoundedCanonicalTable,type Coverage } from './canonical-analytics';

const TRACKED_TABLES=['organizations','contacts','leads','opportunities','jobs','dispatches','technicians','vendors','vehicles','repair_orders','hauling_jobs','routes','products','affiliate_links','revenue_events','reviews','proof_of_work','followups','outreach','partners','referral_codes','referral_conversions'] as const;

export interface DashboardMetrics {
  generatedAt:string;
  counts:Record<string,number|null>;
  coverage:Coverage[];
  sourceAvailable:boolean;
  coverageComplete:false;
  readLimitPerTable:number;
  dispatchReadyTechnicians:number|null;
  totalRevenueCents:null;
  totalRevenueUsd:null;
  revenueEvidenceStatus:'unreconciled';
  openFollowUps:number|null;
  overdueFollowUps:number|null;
  // Kept for client compatibility. Arbitrary row IDs/sources may be personal.
  recentRecords:Array<{table:string;id:string;source:string;created_at:string}>;
}
export async function buildDashboardMetrics(store:Pick<CanonicalStore,'queryTablePage'>,cap=200):Promise<DashboardMetrics>{
  const counts:Record<string,number|null>={};
  const coverage:Coverage[]=[];
  let dispatchReadyTechnicians:number|null=null,openFollowUps:number|null=null,overdueFollowUps:number|null=null;
  const now=new Date().toISOString();
  for(let i=0;i<TRACKED_TABLES.length;i+=3){
    const results=await Promise.all(TRACKED_TABLES.slice(i,i+3).map(table=>readBoundedCanonicalTable(store,table,cap)));
    for(const {rows,coverage:c} of results){
      coverage.push(c);counts[c.table]=c.distinctRows;
      if(c.status==='unavailable')continue;
      if(c.table==='technicians')dispatchReadyTechnicians=rows.filter(t=>typeof t.dispatch_readiness_score==='number'&&t.dispatch_readiness_score>=70).length;
      if(c.table==='followups'){openFollowUps=rows.filter(f=>f.status==='open'||f.status==='in_progress').length;overdueFollowUps=rows.filter(f=>(f.status==='open'||f.status==='in_progress')&&typeof f.due_at==='string'&&Number.isFinite(Date.parse(f.due_at))&&Date.parse(f.due_at)<Date.parse(now)).length;}
    }
  }
  return {generatedAt:new Date().toISOString(),counts,coverage,sourceAvailable:coverage.some(c=>c.status!=='unavailable'),coverageComplete:false,readLimitPerTable:cap,dispatchReadyTechnicians,totalRevenueCents:null,totalRevenueUsd:null,revenueEvidenceStatus:'unreconciled',openFollowUps,overdueFollowUps,recentRecords:[]};
}
export async function getDashboardMetrics():Promise<DashboardMetrics>{
  // An empty ephemeral store is not evidence of zero operating activity.
  if(!isCanonicalStoreDurable())return buildDashboardMetrics({});
  try{const store=getCanonicalStore();return await buildDashboardMetrics(isCanonicalStoreInstanceDurable(store)?store:{});}
  catch{return buildDashboardMetrics({});}
}
