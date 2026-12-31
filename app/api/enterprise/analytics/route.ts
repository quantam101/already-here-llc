import {NextResponse} from 'next/server';
import {getCanonicalStore,isCanonicalStoreDurable,isCanonicalStoreInstanceDurable} from '@/lib/canonical-store';
import {isOperatorAuthorized} from '@/lib/internal-auth';
import {isPreviewIsolation,hasIsolatedPreviewStore} from '@/lib/preview-isolation';
import {buildCanonicalAnalytics} from '@/lib/canonical-analytics';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow'};
export async function GET(request:Request){
  if(!isOperatorAuthorized(request))return NextResponse.json({ok:false,error:'Unauthorized'},{status:401,headers});
  const preview=isPreviewIsolation();
  if((preview&&!hasIsolatedPreviewStore())||!isCanonicalStoreDurable())return NextResponse.json({ok:false,error:'Durable analytics source unavailable'},{status:503,headers});
  try{
    const scope=preview?'isolated_preview':(process.env.VERCEL_ENV==='production'||process.env.NODE_ENV==='production')?'production':'nonproduction';
    const store=getCanonicalStore();if(!isCanonicalStoreInstanceDurable(store))return NextResponse.json({ok:false,error:'Durable analytics source unavailable'},{status:503,headers});
    const report=await buildCanonicalAnalytics(store,scope);
    if(report.coverage.every(c=>c.status==='unavailable'))return NextResponse.json({ok:false,error:'Durable analytics sources unavailable',report},{status:503,headers});
    return NextResponse.json({ok:true,report},{headers});
  }catch{return NextResponse.json({ok:false,error:'Analytics report unavailable'},{status:503,headers});}
}
