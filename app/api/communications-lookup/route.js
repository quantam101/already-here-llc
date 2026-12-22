import { getCanonicalStore,isCanonicalStoreInstanceDurable } from '@/lib/canonical-store';
import { handleLookup } from './lookup.mjs';
export const runtime='nodejs';
export async function POST(request){
 const secret=process.env.COMMUNICATIONS_LOOKUP_SECRET,instanceId=process.env.COMMUNICATIONS_LINK_INSTANCE;
 if(!secret||secret.length<32||secret===process.env.COMMUNICATIONS_LINK_SECRET||!instanceId)return Response.json({ok:false,error:'Lookup unavailable'},{status:503,headers:{'Cache-Control':'no-store'}});
 try{const store=getCanonicalStore();return handleLookup(request,{store,durable:isCanonicalStoreInstanceDurable(store),secret,instanceId});}catch{return Response.json({ok:false,error:'Lookup unavailable'},{status:503,headers:{'Cache-Control':'no-store'}});}
}
