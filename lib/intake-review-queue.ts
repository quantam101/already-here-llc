import { getCanonicalStore, isCanonicalStoreInstanceDurable } from './canonical-store';

export interface PendingServiceReview {
  reviewId: string;
  opportunityId: string;
  submittedAt: string;
  title: string;
  description: string;
  suggestion: string;
}

export const REVIEW_PAGE_SIZE = 20;
export interface ServiceReviewPage { items: PendingServiceReview[]; hasMore: boolean; offset: number; }

// Read-only, owner/operator use. Never interpret the model suggestion as an
// approval or convert it into a dispatch. The bounded view is not a total.
export async function listServiceReviewPage(offset=0): Promise<ServiceReviewPage> {
  const store = getCanonicalStore();
  if (!isCanonicalStoreInstanceDurable(store)) throw new Error('Durable service review queue unavailable');
  if (!Number.isSafeInteger(offset) || offset < 0 || offset % REVIEW_PAGE_SIZE !== 0 || !store.queryTablePage) throw new Error('Service review pagination unavailable');
  const page = await store.queryTablePage('reviews',offset,REVIEW_PAGE_SIZE+1);
  const rows=page.slice(0,REVIEW_PAGE_SIZE);
  const pending = rows.filter(row => row.decision === 'queued' && row.target_table === 'opportunities'
    && (row.routing_status === 'needs_service_review' || (row.routing_status === 'validated_selection' && typeof row.selected_lane === 'string' && row.selected_lane !== 'Dispatch')));
  const items = await Promise.all(pending.map(async row => {
    if (typeof row.id !== 'string' || typeof row.target_id !== 'string') throw new Error('Invalid service review reference');
    const opportunity = await store.getRecord('opportunities', row.target_id);
    if (!opportunity || opportunity.routing_status !== row.routing_status || typeof opportunity.lead_id !== 'string' || opportunity.lane === 'Dispatch') {
      throw new Error('Incomplete service review reference');
    }
    const lead = await store.getRecord('leads', opportunity.lead_id);
    if (!lead || typeof lead.title !== 'string' || typeof lead.body !== 'string') throw new Error('Incomplete service review lead');
    return {reviewId:row.id,opportunityId:row.target_id,submittedAt:String(row.created_at ?? ''),
      title:lead.title,description:lead.body,suggestion:typeof row.suggested_lane === 'string' ? row.suggested_lane : (typeof row.selected_lane === 'string' ? row.selected_lane : 'Uncertain')};
  }));
  return {items,hasMore:page.length>REVIEW_PAGE_SIZE,offset};
}

// Compatibility helper for callers explicitly requesting the first page only.
export async function listPendingServiceReviews(): Promise<PendingServiceReview[]> {
  return (await listServiceReviewPage()).items;
}
