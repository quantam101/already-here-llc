import { getRevenueCommandAgents } from './revenue-command-agents';
import { canonicalId, canonicalSlug, normalizeDomain, normalizeEmail, normalizePhone } from './canonical-ids';
import type { DatabaseReadyWrite } from './canonical-store';

export type IntakeLane = 'Dispatch' | 'AutoWorks' | 'Hauling' | 'Procurement' | 'Product / Affiliate' | 'AI lead capture';
export type IntakePriority = 'P0' | 'P1' | 'P2';

export interface RevenueIntakeInput {
  source: string;
  sourceId?: string;
  channel?: 'web' | 'email' | 'sms' | 'voice' | 'photo' | 'unknown';
  fullName: string;
  company: string;
  domain?: string;
  email: string;
  phone?: string;
  title: string;
  body: string;
  location?: string;
  serviceType?: string;
  ticketNumber?: string;
  requestedDate?: string;
  requestedTime?: string;
  requestedWindow?: string;
  estimatedValueCents?: number;
  submittedAt?: string;
}

export type { DatabaseReadyWrite };

export interface RevenueIntakeProof {
  ok: true;
  service: 'already-here-revenue-command-intake';
  intakeId: string;
  lane: IntakeLane;
  priority: IntakePriority;
  score: number;
  persistedExternally: false;
  externalActions: 'blocked_by_default';
  assignedAgentId: string;
  assignedAgentOperation: string;
  databaseReadyWrites: DatabaseReadyWrite[];
  proofOfWorkSummary: string;
  blockedExternalActions: string[];
  nextLocalActions: string[];
}

const BLOCKED_EXTERNAL_ACTIONS = ['restricted_outbound_action', 'restricted_infrastructure_action', 'restricted_financial_action', 'restricted_credential_action'];

function text(input: RevenueIntakeInput): string {
  return `${input.title} ${input.body} ${input.serviceType || ''}`.toLowerCase();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function termPattern(term: string): string {
  if (!/^[a-z]+(?: [a-z]+)*$/.test(term)) return escapeRegExp(term);
  const words = term.split(' ');
  const last = words.pop() || term;
  const pluralInflection = /[^aeiou]y$/.test(last)
    ? `${escapeRegExp(last.slice(0, -1))}(?:y|ies)`
    : /(?:s|x|z|ch|sh)$/.test(last)
      ? `${escapeRegExp(last)}(?:es)?`
      : `${escapeRegExp(last)}(?:s)?`;
  return [...words.map(escapeRegExp), pluralInflection].join('\\s+');
}

function containsTerm(value: string, term: string): boolean {
  return new RegExp(`(^|[^a-z0-9])${termPattern(term)}([^a-z0-9]|$)`).test(value);
}

function hasCurrencyAmountAtLeast(value: string, minimum: number): boolean {
  for (const match of value.matchAll(/\$\s*(\d[\d,]*(?:\.\d+)?)/g)) {
    const amount = Number(match[1].replace(/,/g, ''));
    if (amount >= minimum) return true;
  }
  return false;
}

function containsAnyTerm(value: string, terms: string[]): boolean {
  return terms.some((term) => containsTerm(value, term));
}

function hasAutomotiveJumpStartIntent(value: string): boolean {
  const jumpPattern = /jump[\s-]*start(?:ing|ed)?/g;
  let sawStandaloneRequest = false;
  for (const match of value.matchAll(jumpPattern)) {
    const index = match.index || 0;
    const before = value.slice(Math.max(0, index - 80), index);
    const after = value.slice(index + match[0].length, index + match[0].length + 100);
    const objectClause = after.split(/[.!?,;:\n]/)[0] || '';
    const nonAutomotiveObject = /\b(?:network|server|router|wireless|wifi|rollout|computer|printer|infrastructure|pos|project|database|migration|upgrade|generator|badge[\s-]*reader|access[\s-]*control|barcode\s+scanner)\b/.test(objectClause);
    const vehicleObject = /\b(?:car|vehicle|truck|battery|engine)\b/.test(objectClause);
    const vehicleContext = /\b(?:car|vehicle|truck|dead\s+battery|battery)\b/.test(before);
    if (nonAutomotiveObject) continue;
    if (vehicleObject || vehicleContext) return true;
    if (/\b(?:need|needs|needed|want|wants|wanted|request|requesting|for)\s+a\s+$/.test(before)) sawStandaloneRequest = true;
  }
  if (!sawStandaloneRequest) return false;
  const nonAutomotiveContext = /\b(?:network|server|router|wireless|wifi|computer|printer|infrastructure|pos|database|ups|generator|badge[\s-]*reader|access[\s-]*control|barcode\s+scanner)\b/.test(value);
  const explicitVehicleContext = /\b(?:car|vehicle|truck|automotive|mechanic|vin|no-start|dead\s+battery|obd)\b/.test(value);
  return !nonAutomotiveContext || explicitVehicleContext;
}

type ClassifiedLane = Exclude<IntakeLane, 'AI lead capture'>;

const CONTROLLED_DISPATCH_SERVICE_TYPES = new Set([
  'managed it / recurring support',
  'remote support / administration',
  'onsite smart hands / break-fix',
  'network / server / infrastructure',
  'project / rollout / remediation',
  'pos / retail store tech',
  'healthcare / controlled environment'
]);

function explicitServiceLane(serviceType: string): ClassifiedLane | null {
  serviceType = serviceType.replace(/_/g, ' ');
  if (!serviceType || containsTerm(serviceType, 'not sure')) return null;
  if (containsAnyTerm(serviceType, ['autoworks', 'mechanic', 'vehicle diagnostic', 'fleet maintenance', 'pre purchase inspection'])) return 'AutoWorks';
  if (containsAnyTerm(serviceType, ['hauling', 'junk removal', 'cleanout'])) return 'Hauling';
  if (containsAnyTerm(serviceType, ['procurement', 'government contracting', 'rfq', 'bid'])) return 'Procurement';
  if (containsAnyTerm(serviceType, ['affiliate', 'digital product', 'digital download', 'product proof'])) return 'Product / Affiliate';
  const normalized = serviceType.replace(/\s+/g, ' ').trim();
  if (CONTROLLED_DISPATCH_SERVICE_TYPES.has(normalized)) return 'Dispatch';
  if (containsAnyTerm(serviceType, ['smart hands', 'technical field operations', 'network', 'server', 'infrastructure', 'onsite', 'break-fix', 'managed it', 'remote support', 'rollout', 'retail store tech', 'healthcare'])) return 'Dispatch';
  return null;
}

export function classifyRevenueIntake(input: RevenueIntakeInput): IntakeLane {
  const serviceLane = explicitServiceLane((input.serviceType || '').toLowerCase());
  if (serviceLane) return serviceLane;

  const content = `${input.title} ${input.body}`.toLowerCase();
  if (containsAnyTerm(content, ['rfq', 'procurement', 'bid', 'government contracting', 'vendor setup', 'vendor registration', 'vendor application', 'vendor onboarding'])) return 'Procurement';
  const strongVehicleContext = containsAnyTerm(content, ['autoworks', 'vin', 'vehicle', 'car', 'truck', 'automotive', 'mechanic', 'no-start', 'obd', 'obd scanner']);
  const dispatchContext = containsAnyTerm(content, ['dispatch', 'network', 'networking', 'server', 'infrastructure', 'printer', 'barcode scanner', 'wireless', 'router', 'routing', 'pos', 'ups battery', 'badge reader', 'badge-reader', 'access control', 'access-control', 'smart hands', 'field', 'rollout', 'site', 'onsite', 'break-fix', 'managed it', 'it support', 'remote support', 'project', 'remediation', 'retail', 'healthcare', 'controlled environment', 'database', 'migration', 'upgrade']);
  if (hasAutomotiveJumpStartIntent(content)) return 'AutoWorks';
  if (containsAnyTerm(content, ['haul', 'hauling', 'junk', 'cleanout', 'dump', 'storage cleanout', 'storage unit'])) return 'Hauling';
  if (containsAnyTerm(content, ['affiliate', 'digital download', 'gumroad', 'payhip', 'fly design'])) return 'Product / Affiliate';
  if (strongVehicleContext) return 'AutoWorks';
  if (dispatchContext) return 'Dispatch';
  if (containsAnyTerm(content, ['vendor', 'portal', 'government'])) return 'Procurement';
  if (containsAnyTerm(content, ['brake', 'starter', 'alternator', 'suspension', 'cooling', 'charging system'])) return 'AutoWorks';
  if (containsAnyTerm(content, ['pickup', 'storage'])) return 'Hauling';
  if (containsAnyTerm(content, ['product', 'products'])) return 'Product / Affiliate';
  return 'AI lead capture';
}

export function scoreRevenueIntake(input: RevenueIntakeInput, lane: IntakeLane): { priority: IntakePriority; score: number } {
  const value = `${text(input)} ${(input.requestedWindow || '').toLowerCase()}`;
  let score = 20;
  if (lane === 'Dispatch') score += 25;
  if (lane === 'AutoWorks' || lane === 'Hauling') score += 20;
  if (lane === 'Procurement') score += 15;
  const urgent = containsAnyTerm(value, ['urgent', 'today', 'same-day', 'by noon', 'asap']);
  if (urgent) score += 30;
  if (containsAnyTerm(value, ['revenue', 'paid', 'quote', 'rfq', 'client', 'dispatch']) || hasCurrencyAmountAtLeast(value, 500)) score += 20;
  if ((input.estimatedValueCents || 0) >= 50000 || hasCurrencyAmountAtLeast(value, 500)) score += 25;
  if (urgent && score >= 85) return { priority: 'P0', score };
  if (score >= 55) return { priority: 'P1', score };
  return { priority: 'P2', score };
}

function assignedAgentFor(lane: IntakeLane) {
  const agents = getRevenueCommandAgents();
  return agents.find((agent) => agent.lane === lane) || agents.find((agent) => agent.recordId === 'rcs-002-ai-receptionist') || agents[0];
}

function moduleWrite(lane: IntakeLane, opportunityId: string, contactId: string, submittedAt: string, input: RevenueIntakeInput): DatabaseReadyWrite | null {
  if (lane === 'Dispatch') {
    const id = canonicalId('dispatch', opportunityId);
    return { table: 'dispatches', id, action: 'insert', record: { id, job_id: canonicalId('job', opportunityId), dispatch_status: 'queued_for_review', skill_match_score: 0, route_fit_score: 0, created_at: submittedAt, updated_at: submittedAt } };
  }
  if (lane === 'AutoWorks') {
    const id = canonicalId('vehicle', contactId, input.body);
    return { table: 'vehicles', id, action: 'insert', record: { id, contact_id: contactId, fuel_scope: 'gas_light_duty', photos_json: '[]', created_at: submittedAt, updated_at: submittedAt } };
  }
  if (lane === 'Hauling') {
    const id = canonicalId('hauling', opportunityId);
    return { table: 'hauling_jobs', id, action: 'insert', record: { id, opportunity_id: opportunityId, pickup_address: input.location || 'needs_review', load_type: 'needs_review', estimated_value_cents: input.estimatedValueCents || 0, status: 'queued_for_review', created_at: submittedAt, updated_at: submittedAt } };
  }
  if (lane === 'Procurement') {
    const id = canonicalId('procurement', opportunityId);
    return { table: 'procurement_targets', id, action: 'insert', record: { id, organization_id: canonicalId('org', input.company), target_type: input.serviceType || 'procurement_target', compliance_status: 'needs_review', submission_status: 'blocked_pending_owner_approval', created_at: submittedAt, updated_at: submittedAt } };
  }
  if (lane === 'Product / Affiliate') {
    const id = canonicalId('product', input.company, input.title);
    return { table: 'products', id, action: 'insert', record: { id, product_name: input.title, product_type: 'proof_lane', proof_status: 'not_proven', price_cents: input.estimatedValueCents || 0, status: 'draft', created_at: submittedAt, updated_at: submittedAt } };
  }
  return null;
}

export function buildRevenueIntakeProof(input: RevenueIntakeInput, dedupeKey?: string): RevenueIntakeProof {
  const submittedAt = input.submittedAt || new Date().toISOString();
  const lane = classifyRevenueIntake(input);
  const { priority, score } = scoreRevenueIntake(input, lane);
  const normalizedEmail = normalizeEmail(input.email);
  const normalizedPhone = normalizePhone(input.phone);
  const normalizedDomain = normalizeDomain(input.domain, input.company, input.email);
  const orgKey = normalizedDomain || canonicalSlug(input.company || 'unknown');
  const organizationId = canonicalId('org', orgKey);
  const contactKey = normalizedEmail || normalizedPhone || canonicalSlug(input.fullName || 'unknown');
  const contactId = canonicalId('contact', organizationId, contactKey);

  const sourceKey = input.sourceId || input.source;
  const intakeId = canonicalId('intake', sourceKey, input.title, dedupeKey ?? submittedAt);
  const leadId = canonicalId('lead', intakeId, 'lead');
  const opportunityId = canonicalId('opp', leadId, lane);
  const conversationId = canonicalId('conversation', leadId);
  const reviewId = canonicalId('review', opportunityId);
  const agent = assignedAgentFor(lane);
  const aiActionId = canonicalId('ai_action', agent.id, opportunityId);
  const proofId = canonicalId('proof', opportunityId);
  const analyticsId = canonicalId('analytics', intakeId);
  const auditId = canonicalId('audit', intakeId);

  const writes: DatabaseReadyWrite[] = [
    { table: 'organizations', id: organizationId, action: 'insert', record: { id: organizationId, name: input.company || 'Unknown Organization', domain: normalizedDomain || null, organization_type: 'lead_source', source: input.source, source_id: input.sourceId || null, aliases: [input.company, normalizedDomain].filter(Boolean), service_area: input.location || null, created_at: submittedAt, updated_at: submittedAt } },
    { table: 'contacts', id: contactId, action: 'insert', record: { id: contactId, organization_id: organizationId, full_name: input.fullName || 'Unknown Contact', email: normalizedEmail || null, phone: normalizedPhone || null, source: input.source, source_id: input.sourceId || null, channel: input.channel || 'unknown', aliases: [input.fullName, normalizedEmail, normalizedPhone].filter(Boolean), consent_status: 'unknown', created_at: submittedAt, updated_at: submittedAt } },
    { table: 'leads', id: leadId, action: 'insert', record: { id: leadId, contact_id: contactId, organization_id: organizationId, source_channel: input.source, lane, title: input.title, body: input.body, raw_payload_json: JSON.stringify(input), status: 'new', created_at: submittedAt, updated_at: submittedAt } },
    { table: 'opportunities', id: opportunityId, action: 'insert', record: { id: opportunityId, lead_id: leadId, lane, revenue_lane_supported: lane, estimated_value_cents: input.estimatedValueCents || 0, priority, score, blocker: 'Owner review required before external action.', next_action: 'Review, pass, reply draft, quote draft, schedule draft, or prove locally.', status: 'queued_for_review', recommended_follow_up_date: '2026-06-19', created_at: submittedAt, updated_at: submittedAt } },
    { table: 'conversations', id: conversationId, action: 'insert', record: { id: conversationId, lead_id: leadId, contact_id: contactId, channel: input.source, transcript: input.body, summary: input.title, created_at: submittedAt, updated_at: submittedAt } },
    { table: 'reviews', id: reviewId, action: 'insert', record: { id: reviewId, target_table: 'opportunities', target_id: opportunityId, action: 'review', decision: 'queued', persisted_externally: 0, approval_required: 1, created_at: submittedAt } },
    { table: 'ai_actions', id: aiActionId, action: 'insert', record: { id: aiActionId, agent_id: agent.id, target_table: 'opportunities', target_id: opportunityId, action: agent.operation, result_json: JSON.stringify({ lane, priority, score }), persisted_externally: 0, approval_required: 1, created_at: submittedAt } },
    { table: 'analytics_events', id: analyticsId, action: 'insert', record: { id: analyticsId, source: input.source, module: lane, action: 'intake_captured', target_table: 'opportunities', target_id: opportunityId, conversion_value_cents: input.estimatedValueCents || 0, created_at: submittedAt } },
    { table: 'audit_logs', id: auditId, action: 'insert', record: { id: auditId, actor: 'revenue_command_intake_agent', action: 'capture_intake_local_proof', target_table: 'opportunities', target_id: opportunityId, risk_level: 'medium', allowed: 1, reason: 'Local database-ready proof only. External actions blocked.', created_at: submittedAt } },
    { table: 'proof_of_work', id: proofId, action: 'insert', record: { id: proofId, opportunity_id: opportunityId, module: lane, proof_type: 'intake_to_database_ready_records', evidence_json: JSON.stringify([{ table: 'leads', id: leadId }, { table: 'opportunities', id: opportunityId }, { table: 'ai_actions', id: aiActionId }]), outcome_summary: 'Inbound intake normalized into owned database-ready records and assigned to a one-operation agent.', reusable_product_candidate: 1, created_at: submittedAt, updated_at: submittedAt } }
  ];

  const laneWrite = moduleWrite(lane, opportunityId, contactId, submittedAt, input);
  if (laneWrite) writes.push(laneWrite);

  return { ok: true, service: 'already-here-revenue-command-intake', intakeId, lane, priority, score, persistedExternally: false, externalActions: 'blocked_by_default', assignedAgentId: agent.id, assignedAgentOperation: agent.operation, databaseReadyWrites: writes, proofOfWorkSummary: `${lane} intake normalized into ${writes.length} database-ready write(s), assigned to ${agent.name}, priority ${priority}.`, blockedExternalActions: BLOCKED_EXTERNAL_ACTIONS, nextLocalActions: ['review', 'pass', 'reply_draft_only', 'quote_draft_only', 'schedule_draft_only', 'prove_local_only'] };
}

export function buildRevenueCommandProofDemos(): RevenueIntakeProof[] {
  const submittedAt = '2026-06-18T12:00:00.000Z';
  return [
    buildRevenueIntakeProof({ source: 'demo_dispatch', fullName: 'Demo Operator', company: 'Already Here LLC', email: 'dispatch-demo@alreadyherellc.com', title: 'Urgent same-day dispatch revenue opportunity by noon $500', body: 'Network smart hands dispatch, Phoenix area, same-day revenue target.', location: 'Phoenix, AZ', serviceType: 'Technical field operations', estimatedValueCents: 50000, submittedAt }),
    buildRevenueIntakeProof({ source: 'demo_autoworks', fullName: 'Demo Customer', company: 'Already Here AutoWorks', email: 'autoworks-demo@alreadyherellc.com', title: 'No-start gas light-duty vehicle diagnostic with battery test', body: 'Gas passenger vehicle only. VIN and photos required at intake. Excludes diesel and heavy-duty work.', location: 'Mesa, AZ', serviceType: 'AutoWorks diagnostic', estimatedValueCents: 15000, submittedAt }),
    buildRevenueIntakeProof({ source: 'demo_hauling', fullName: 'Demo Hauling Customer', company: 'Local Storage Facility', email: 'hauling-demo@alreadyherellc.com', title: 'Storage cleanout haul and route stack opportunity', body: 'Pickup, trailer load, route-fit scoring, same-day cleanout candidate.', location: 'Glendale, AZ', serviceType: 'Hauling cleanout', estimatedValueCents: 25000, submittedAt }),
    buildRevenueIntakeProof({ source: 'demo_procurement', fullName: 'Demo Coordinator', company: 'Enterprise Procurement Target', email: 'procurement-demo@alreadyherellc.com', title: 'RFQ vendor registration and project bid review', body: 'Procurement portal review only. No submission without owner approval.', location: 'Arizona', serviceType: 'RFQ procurement target', estimatedValueCents: 100000, submittedAt }),
    buildRevenueIntakeProof({ source: 'demo_product_affiliate', fullName: 'Demo Product Owner', company: 'Digital Product Proof Lane', email: 'product-demo@alreadyherellc.com', title: 'Digital download product proof lane', body: 'Product and affiliate attribution proof before external sale automation.', serviceType: 'Digital product proof', estimatedValueCents: 1500000, submittedAt })
  ];
}
