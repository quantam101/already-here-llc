import {getEnterpriseStore,resetEnterpriseStore} from '../lib/enterprise-store.ts';
import {getCanonicalStore,resetCanonicalStore} from '../lib/canonical-store.ts';
const s=getEnterpriseStore(), c=getCanonicalStore();
for (const [id,label] of [['m330-approve','Mobile approval fixture'],['m330-block','Mobile block fixture']]) await s.saveQueueItem({itemId:id,process:'global_enterprise',source:'fixture',title:label,body:'Synthetic approval record. No external execution.',lane:'review',priority:'P1',estimatedValue:0,status:'new'});
const rows=[
{table:'reviews',id:'m330-review',action:'insert',record:{id:'m330-review',decision:'queued',target_table:'opportunities',target_id:'m330-opportunity',routing_status:'needs_service_review',selected_lane:null,suggested_lane:'Dispatch',created_at:'2020-01-01T00:00:00Z'}},
{table:'opportunities',id:'m330-opportunity',action:'insert',record:{id:'m330-opportunity',lane:'AI lead capture',routing_status:'needs_service_review',lead_id:'m330-lead'}},
{table:'leads',id:'m330-lead',action:'insert',record:{id:'m330-lead',title:'Uncertain service fixture',body:'Request unclear; do not dispatch.'}}
];
for(let i=0;i<21;i++)rows.push({table:'reviews',id:'m330-new-'+i,action:'insert',record:{id:'m330-new-'+i,decision:'reviewed',target_table:'opportunities',target_id:'ignore-'+i,created_at:'2025-01-01T00:00:00Z'}});
const r=await c.executeWrites(rows);if(!r.ok)throw new Error('seed failure');resetEnterpriseStore();resetCanonicalStore();console.log('synthetic local fixtures seeded: two enterprise decisions, one paginated uncertain review');
