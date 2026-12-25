import { getCanonicalStore,isCanonicalStoreInstanceDurable } from '@/lib/canonical-store';
import {handlePromote} from './promote.mjs';
export const runtime='nodejs';
export async function POST(request){
 const secret=process.env.COMMUNICATIONS_PROMOTE_SECRET,instanceId=process.env.COMMUNICATIONS_LINK_INSTANCE;
 if(process.env.COMMUNICATIONS_PROMOTE_ENABLED!=='true'||!secret||secret.length<32||!instanceId||secret===process.env.COMMUNICATIONS_LINK_SECRET||secret===process.env.COMMUNICATIONS_LOOKUP_SECRET)return Response.json({ok:false,error:'Promotion unavailable'},{status:503,headers:{'Cache-Control':'no-store'}});
 try{const store=getCanonicalStore();return handlePromote(request,{store,durable:isCanonicalStoreInstanceDurable(store),secret,instanceId})}catch{return Response.json({ok:false,error:'Promotion unavailable'},{status:503,headers:{'Cache-Control':'no-store'}})}
}
