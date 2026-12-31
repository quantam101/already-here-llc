import {NextResponse} from 'next/server';
// Retired anonymous raw-URL, UA and referrer transport. Do not proxy legacy
// telemetry to another system. Deploy only after reporting migration review.
export async function POST(){
 return NextResponse.json({ok:false,error:'legacy_tracking_retired',replacement:'/api/analytics/events'},{status:410,headers:{'Cache-Control':'no-store'}});
}
