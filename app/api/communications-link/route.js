import { getCanonicalStore, isCanonicalStoreInstanceDurable } from '@/lib/canonical-store';
import { handleLink } from './bridge.mjs';
export const runtime='nodejs';
export async function POST(request){
 const secret=process.env.COMMUNICATIONS_LINK_SECRET,instanceId=process.env.COMMUNICATIONS_LINK_INSTANCE;
 if(!secret||secret.length<32||!instanceId)return Response.json({ok:false,error:'Bridge unavailable'},{status:503,headers:{'Cache-Control':'no-store'}});
 try{
  const store=getCanonicalStore();
  return handleLink(request,{store,durable:isCanonicalStoreInstanceDurable(store),secret,instanceId});
 }catch{return Response.json({ok:false,error:'Bridge unavailable'},{status:503,headers:{'Cache-Control':'no-store'}});}
}
