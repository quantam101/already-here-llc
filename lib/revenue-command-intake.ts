import { getRevenueCommandAgents } from './revenue-command-agents';
import { canonicalId, canonicalSlug, normalizeDomain, normalizeEmail, normalizePhone } from './canonical-ids';
import type { DatabaseReadyWrite } from './canonical-store';
import type { DispatchCampaignAttribution } from './dispatch-campaign-attribution';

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
  routingStatus: 'validated_selection' | 'needs_service_review';
  suggestedLane: IntakeLane | null;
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
  // Website dispatch titles prepend a generated receipt key, not user intent.
  // Random key substrings such as BID must not route an IT request to procurement.
  // Keep the actual title and IDs intact in all durable records.
  const title = input.source === 'website_dispatch_form'
    ? input.title.replace(/^\[AH-[A-Za-z0-9-]+\]\s*/, '')
    : input.title;
  return `${title} ${input.body} ${input.serviceType || ''}`.toLowerCase();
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

function hasUpsPowerContext(value: string): boolean {
  for (const match of value.matchAll(/\bups\b/g)) {
    const index = match.index || 0;
    const after = value.slice(index + match[0].length, index + match[0].length + 16);
    if (/^\s+store\b/.test(after)) continue;
    const context = value.slice(Math.max(0, index - 60), index + match[0].length + 80);
    if (/\b(?:battery|batteries|power|fault|faults|failure|failures|charging|down|offline|dead|jump[\s-]*start)\b/.test(context)) return true;
  }
  return false;
}

function hasServiceTargetIntent(value: string, equipmentPattern: string): boolean {
  const actionBeforeTarget = new RegExp(`\\b(?:repair|repairs|repairing|restart|restarting|replace|replacement|install|installation|configure|configuration|troubleshoot|troubleshooting|fix|fixing|service|servicing)\\s+(?:a|an|the|our|my)?\\s*${equipmentPattern}`);
  const targetBeforeAction = new RegExp(`${equipmentPattern}\\s+(?:repair|repairs|repairing|restart|restarting|replacement|installation|configuration|troubleshooting|fault|faults|failure|failures|problem|problems|issue|issues)\\b`);
  const targetState = new RegExp(`${equipmentPattern}\\s+(?:(?:is|are)\\s+)?(?:down|offline|dead|faulty|failing)\\b|${equipmentPattern}\\s+(?:(?:is|are)\\s+not|not|won't|wont|stopped|doesn't|doesnt|does\\s+not)\\s+(?:working|charging|charge|power\\s+on|turn\\s+on)\\b`);
  return actionBeforeTarget.test(value) || targetBeforeAction.test(value) || targetState.test(value);
}

function hasScannerEquipmentContext(value: string): boolean {
  for (const match of value.matchAll(/\bscanners?\b/g)) {
    const index = match.index || 0;
    const context = value.slice(Math.max(0, index - 48), index + match[0].length + 48);
    if (/\bobd\b/.test(context)) continue;
    const before = value.slice(Math.max(0, index - 32), index);
    if (/\b(?:using|with|via|through)\s+(?:(?:a|an|the|our|my)\s+)?(?:handheld\s+|barcode\s+|wireless\s+|portable\s+)?$/.test(before)) continue;
    if (/\b(?:car|vehicle|truck|automotive|mechanic)\b/.test(context) && /\b(?:diagnostic|diagnostics|report|scan)\b/.test(context)) continue;
    return true;
  }
  return false;
}

function hasAccessControlServiceTarget(value: string): boolean {
  return hasServiceTargetIntent(value, '(?:badge[\\s-]*readers?|access[\\s-]*controls?(?:\\s+(?:panels?|systems?))?)');
}

function hasTechnicalInitiativeContext(value: string): boolean {
  const technology = '(?:networks?|servers?|wireless|wifi|infrastructure|databases?|routers?|pos|printers?|computers?)';
  const initiative = '(?:deployment|deploying|deploy|rollout|project|migration|upgrade|implementation|install|installation|refresh)';
  return new RegExp(`\\b${technology}\\b[\\s\\S]{0,80}\\b${initiative}\\b|\\b${initiative}\\b[\\s\\S]{0,80}\\b${technology}\\b`).test(value);
}

function hasNonAutomotiveJumpStartEvidence(value: string): boolean {
  return hasUpsPowerContext(value)
    || hasScannerEquipmentContext(value)
    || containsTerm(value, 'generator')
    || hasAccessControlServiceTarget(value)
    || hasServiceTargetIntent(value, '(?:networks?|servers?|routers?|computers?|printers?|pos\\s+systems?|databases?)')
    || hasTechnicalInitiativeContext(value);
}

function hasAutomotiveJumpStartIntent(value: string): boolean {
  const jumpPattern = /jump[\s-]*start(?:ing|ed)?/g;
  const upsPowerContext = hasUpsPowerContext(value);
  let sawStandaloneRequest = false;
  for (const match of value.matchAll(jumpPattern)) {
    const index = match.index || 0;
    const before = value.slice(Math.max(0, index - 80), index);
    const after = value.slice(index + match[0].length, index + match[0].length + 100);
    const objectClause = after.split(/[.!?,;:\n]/)[0] || '';
    const upsObject = /\bups\b/.test(objectClause) && !/\bups\s+store\b/.test(objectClause);
    const nonAutomotiveMatch = objectClause.match(/\b(?:network|server|router|wireless|wifi|rollout|computer|printer|infrastructure|pos|project|database|migration|upgrade|generator|scanners?|badge[\s-]*reader|access[\s-]*control|barcode\s+scanner)\b/);
    const vehicleMatch = objectClause.match(/\b(?:car|vehicle|truck|battery|engine)\b/);
    const ambiguousVehicleObject = vehicleMatch ? /^(?:battery|engine)$/.test(vehicleMatch[0]) : false;
    const nonAutomotiveObject = upsObject || Boolean(nonAutomotiveMatch && (!vehicleMatch || (nonAutomotiveMatch.index || 0) < (vehicleMatch.index || 0) || ambiguousVehicleObject));
    const vehicleContext = /\b(?:car|vehicle|truck)\b/.test(before) || (!upsPowerContext && /\b(?:dead\s+battery|battery)\b/.test(before));
    if (nonAutomotiveObject) continue;
    if (vehicleMatch || vehicleContext) return true;
    if (/\b(?:need|needs|needed|want|wants|wanted|request|requesting|for)\s+a\s+$/.test(before)) sawStandaloneRequest = true;
  }
  if (!sawStandaloneRequest) return false;
  const explicitVehicleContext = /\b(?:car|vehicle|truck|automotive|mechanic|vin|no-start|obd)\b/.test(value)
    || (!upsPowerContext && /\bdead\s+battery\b/.test(value));
  return !hasNonAutomotiveJumpStartEvidence(value) || explicitVehicleContext;
}

function hasHaulingTrailerIntent(value: string): boolean {
  const action = '(?:move|moving|tow|towing|transport|transporting|haul|hauling|pick\\s*up|pickup|deliver|delivering|remove|removing|relocat\\w*)';
  const trailer = '(?:utility\\s+|cargo\\s+|enclosed\\s+)?trailers?\\b';
  return new RegExp(`\\b${action}\\s+(?:a|an|the|my|our|this|that)?\\s*${trailer}`).test(value)
    || new RegExp(`\\b${trailer}\\s+(?:move|moving|transport|transportation|pickup|delivery|removal|relocation)\\b`).test(value);
}

function hasPhysicalPickupIntent(value: string): boolean {
  return /\b(?:pick\s*up|pickup)\s+(?:the\s+|some\s+|our\s+)?(?:products?|items?|equipment|furniture|debris|junk|trailer|cargo|materials?)\b/.test(value);
}

function hasHaulingDumpIntent(value: string): boolean {
  for (const match of value.matchAll(/\bdumps?\b/g)) {
    const index = match.index || 0;
    const after = value.slice(index + match[0].length, index + match[0].length + 40);
    const before = value.slice(Math.max(0, index - 32), index);
    if (/^\s+(?:the\s+)?(?:server\s+)?(?:racks?|equipment|hardware|debris|junk)\b/.test(after)) return true;
    if (/^\s+truck\b/.test(after)) {
      const truckContext = value.slice(Math.max(0, index - 40), index + match[0].length + 80);
      if (/\bdump\s+trucks?\s+(?:repairs?|repairing|fix(?:ing)?|diagnostics?|mechanic|needs?\s+(?:repair|fix|service)|is\s+(?:broken|down))\b/.test(truckContext)
        || /\b(?:repair|repairing|fix|fixing|service|servicing|diagnose)\s+(?:a|an|the|our|my)?\s*dump\s+trucks?\b/.test(truckContext)) continue;
      if (!/\b(?:debris|junk|remove|removal|dispose|disposal|haul|hauling|cleanout|deliver|delivery|transport|drop\s+off)\b/.test(truckContext)) continue;
      return true;
    }
    if (/(?:database|data|memory|logs?|sql|backup|server|crash|core)\s+$/.test(before)) continue;
    if (/^\s+(?:the\s+)?(?:database|data|memory|logs?|sql|backup|server)\b/.test(after)) continue;
    return true;
  }
  return false;
}

function hasGovernmentPurchasingIntent(value: string): boolean {
  if (!/\bgovernment\b/.test(value)) return false;
  if (/\b(?:purchasing|procurement)\b/.test(value)) return true;
  return /\b(?:register|registered|registration|enroll|enrolled|enrollment|list|listed|apply|applied|onboard|onboarding)\b/.test(value) && /\bportal\b/.test(value);
}

function hasDigitalOutageContext(value: string): boolean {
  const digitalTarget = '(?:portals?|applications?|websites?|software|(?:software|web|online|cloud)\\s+platform|point[\\s-]of[\\s-]sale(?:\\s+system)?|pos\\s+system|(?:computer|server|network|it)\\s+system)';
  return new RegExp(`\\b${digitalTarget}\\b[\\s\\S]{0,40}\\b(?:down|outage|offline|not working)\\b`).test(value)
    || new RegExp(`\\b(?:down|outage|offline)\\b[\\s\\S]{0,40}\\b${digitalTarget}\\b`).test(value);
}

type ClassifiedLane = Exclude<IntakeLane, 'AI lead capture'>;

// Exact allow-listed labels only; free text remains advisory.
const SERVICE_SELECTIONS: ReadonlyArray<readonly [ClassifiedLane, readonly string[]]> = [
  ['Dispatch', ['managed it / recurring support','remote support / administration','onsite smart hands / break-fix','network / server / infrastructure','project / rollout / remediation','pos / retail store tech','healthcare / controlled environment','technical field operations','smart hands','dispatch','remote team support','smart-hands / remote team support','commercial cabling planning']],
  ['AutoWorks', ['autoworks diagnostic','autoworks','vehicle diagnostic','fleet maintenance','pre purchase inspection']],
  ['Hauling', ['hauling cleanout','hauling','junk removal']],
  ['Procurement', ['procurement / government contracting support','rfq procurement target','rfq target','procurement review','procurement']],
  ['Product / Affiliate', ['digital product proof','product / affiliate','digital product','affiliate']]
];
export function validatedServiceLane(serviceType: unknown): ClassifiedLane | null {
  if (typeof serviceType !== 'string') return null;
  return SERVICE_SELECTIONS.find(([, labels]) => labels.includes(serviceType.trim().toLowerCase()))?.[0] ?? null;
}

export function classifyRevenueIntake(input: RevenueIntakeInput): IntakeLane {
  const serviceLane = validatedServiceLane(input.serviceType);
  if (serviceLane) return serviceLane;

  const content = `${input.title} ${input.body}`.toLowerCase();
  const digitalOutage = hasDigitalOutageContext(content);
  if (!digitalOutage && (containsAnyTerm(content, ['rfq', 'procurement', 'bid', 'government contracting', 'vendor setup', 'vendor registration', 'vendor application', 'vendor onboarding']) || hasGovernmentPurchasingIntent(content))) return 'Procurement';

  const strongVehicleEvidence = containsAnyTerm(content, ['autoworks', 'vin', 'vehicle', 'car', 'truck', 'automotive', 'mechanic', 'no-start', 'obd']);
  const poweredEquipmentEvidence = hasUpsPowerContext(content) || hasScannerEquipmentContext(content) || containsTerm(content, 'generator');
  const vehicleComponentEvidence = containsAnyTerm(content, ['brake', 'starter', 'alternator', 'suspension', 'cooling', 'charging system']) && (!poweredEquipmentEvidence || strongVehicleEvidence);
  const automotiveJumpStart = hasAutomotiveJumpStartIntent(content);
  let autoWorksScore = 0;
  if (strongVehicleEvidence) autoWorksScore += 6;
  if (automotiveJumpStart) autoWorksScore += 8;
  if (vehicleComponentEvidence) autoWorksScore += 3;

  let dispatchScore = 0;
  if (containsAnyTerm(content, ['network', 'networking', 'server', 'infrastructure', 'printer', 'wireless', 'router', 'routing', 'pos', 'database', 'smart hands', 'break-fix', 'managed it', 'it support', 'remote support'])) dispatchScore += 5;
  if (hasUpsPowerContext(content)) dispatchScore += 5;
  if (hasScannerEquipmentContext(content)) dispatchScore += 5;
  if (hasAccessControlServiceTarget(content)) dispatchScore += 5;
  if (digitalOutage) dispatchScore += 5;
  if (containsAnyTerm(content, ['dispatch', 'field', 'rollout', 'site', 'onsite', 'project', 'remediation', 'retail', 'healthcare', 'controlled environment', 'migration', 'upgrade', 'deployment'])) dispatchScore += 2;

  let haulingScore = 0;
  if (containsAnyTerm(content, ['haul', 'hauling', 'junk', 'cleanout', 'storage cleanout', 'dumpster']) || hasHaulingDumpIntent(content)) haulingScore += 8;
  if (hasHaulingTrailerIntent(content)) haulingScore += 5;
  if (hasPhysicalPickupIntent(content)) haulingScore += 4;
  else if (containsAnyTerm(content, ['pickup', 'pick up'])) haulingScore += 3;
  if (containsTerm(content, 'storage unit')) haulingScore += 3;
  else if (containsTerm(content, 'storage')) haulingScore += 2;

  let productScore = 0;
  if (containsAnyTerm(content, ['affiliate', 'digital download', 'gumroad', 'payhip', 'fly design'])) productScore += 6;
  if (containsAnyTerm(content, ['product', 'products'])) productScore += 3;

  const laneScores: Array<[ClassifiedLane, number]> = [
    ['Dispatch', dispatchScore],
    ['AutoWorks', autoWorksScore],
    ['Hauling', haulingScore],
    ['Product / Affiliate', productScore]
  ];
  const bestScore = Math.max(...laneScores.map(([, score]) => score));
  if (bestScore > 0) {
    const winners = laneScores.filter(([, score]) => score === bestScore).map(([lane]) => lane);
    if (winners.length === 1) return winners[0];
    return 'AI lead capture';
  }
  if (containsAnyTerm(content, ['vendor', 'portal', 'government'])) return 'Procurement';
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

export function buildRevenueIntakeProof(input: RevenueIntakeInput, dedupeKey?: string, campaignAttribution?: DispatchCampaignAttribution): RevenueIntakeProof {
  const submittedAt = input.submittedAt || new Date().toISOString();
  const selectedLane = validatedServiceLane(input.serviceType);
  const lane = selectedLane ?? 'AI lead capture';
  const routingStatus = selectedLane ? 'validated_selection' : 'needs_service_review';
  const suggestedLane = selectedLane ? null : classifyRevenueIntake(input);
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
    { table: 'leads', id: leadId, action: 'insert', record: { id: leadId, contact_id: contactId, organization_id: organizationId, source_channel: input.source, lane, routing_status: routingStatus, selected_lane: selectedLane, suggested_lane: suggestedLane, title: input.title, body: input.body, raw_payload_json: JSON.stringify(campaignAttribution ? { ...input, campaignAttribution } : input), status: 'new', created_at: submittedAt, updated_at: submittedAt } },
    { table: 'opportunities', id: opportunityId, action: 'insert', record: { id: opportunityId, lead_id: leadId, lane, routing_status: routingStatus, selected_lane: selectedLane, suggested_lane: suggestedLane, revenue_lane_supported: lane, estimated_value_cents: input.estimatedValueCents || 0, priority, score, blocker: selectedLane ? 'Owner review required before external action.' : 'Service selection needs human review; suggestion is not authorization.', next_action: selectedLane ? 'Review, pass, reply draft, quote draft, schedule draft, or prove locally.' : 'Confirm service lane before module work or communications.', status: 'queued_for_review', recommended_follow_up_date: '2026-06-19', created_at: submittedAt, updated_at: submittedAt } },
    { table: 'conversations', id: conversationId, action: 'insert', record: { id: conversationId, lead_id: leadId, contact_id: contactId, channel: input.source, transcript: input.body, summary: input.title, created_at: submittedAt, updated_at: submittedAt } },
    { table: 'reviews', id: reviewId, action: 'insert', record: { id: reviewId, target_table: 'opportunities', target_id: opportunityId, action: 'review', decision: 'queued', routing_status: routingStatus, selected_lane: selectedLane, suggested_lane: suggestedLane, persisted_externally: 0, approval_required: 1, created_at: submittedAt } },
    { table: 'ai_actions', id: aiActionId, action: 'insert', record: { id: aiActionId, agent_id: agent.id, target_table: 'opportunities', target_id: opportunityId, action: agent.operation, result_json: JSON.stringify({ lane, priority, score, routingStatus, suggestedLane }), persisted_externally: 0, approval_required: 1, created_at: submittedAt } },
    { table: 'analytics_events', id: analyticsId, action: 'insert', record: { id: analyticsId, source: input.source, module: lane, action: 'intake_captured', target_table: 'opportunities', target_id: opportunityId, conversion_value_cents: input.estimatedValueCents || 0, created_at: submittedAt } },
    { table: 'audit_logs', id: auditId, action: 'insert', record: { id: auditId, actor: 'revenue_command_intake_agent', action: 'capture_intake_local_proof', target_table: 'opportunities', target_id: opportunityId, risk_level: 'medium', allowed: 1, reason: 'Local database-ready proof only. External actions blocked.', created_at: submittedAt } },
    { table: 'proof_of_work', id: proofId, action: 'insert', record: { id: proofId, opportunity_id: opportunityId, module: lane, proof_type: 'intake_to_database_ready_records', evidence_json: JSON.stringify([{ table: 'leads', id: leadId }, { table: 'opportunities', id: opportunityId }, { table: 'ai_actions', id: aiActionId }]), outcome_summary: 'Inbound intake normalized into owned database-ready records and assigned to a one-operation agent.', reusable_product_candidate: selectedLane ? 1 : 0, created_at: submittedAt, updated_at: submittedAt } }
  ];

  const laneWrite = moduleWrite(lane, opportunityId, contactId, submittedAt, input);
  if (laneWrite) writes.push(laneWrite);

  return { ok: true, service: 'already-here-revenue-command-intake', intakeId, lane, priority, routingStatus, suggestedLane, score, persistedExternally: false, externalActions: 'blocked_by_default', assignedAgentId: agent.id, assignedAgentOperation: agent.operation, databaseReadyWrites: writes, proofOfWorkSummary: `${lane} intake normalized into ${writes.length} database-ready write(s), assigned to ${agent.name}, priority ${priority}.`, blockedExternalActions: BLOCKED_EXTERNAL_ACTIONS, nextLocalActions: ['review', 'pass', 'reply_draft_only', 'quote_draft_only', 'schedule_draft_only', 'prove_local_only'] };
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
