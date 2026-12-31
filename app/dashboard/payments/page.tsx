import type { Metadata } from 'next';
import CanonicalAnalyticsReport from '@/components/CanonicalAnalyticsReport';
export const metadata:Metadata={title:'Payments evidence | Already Here Dashboard',description:'Read-only canonical revenue and conversion evidence; unknown when unreconciled.',robots:{index:false,follow:false}};
export const dynamic='force-dynamic';
export default function PaymentsPage(){return <CanonicalAnalyticsReport/>;}
