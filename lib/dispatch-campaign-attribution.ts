// First-party campaign hints only. A user-controlled URL is not proof of attribution.
// New campaign/placement values require a reviewed allowlist, not arbitrary text.
const fields = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'] as const;
const campaign = 'ah-organic-pilot-v1';
const dispatchContent = new Set(['2-3', '7-3'].map(slot => campaign + '-2026-12-24-' + slot));
const templateContent = new Set(['1-3', '5-3'].map(slot => campaign + '-2026-12-24-' + slot));

export type DispatchCampaignAttribution = {
  utm_source: 'facebook';
  utm_medium: 'organic_social';
  utm_campaign: 'ah-organic-pilot-v1';
  utm_content: string;
  evidence: 'unverified_client_campaign_hint';
};

type QueryInput = URLSearchParams | FormData | Record<string, string | string[] | undefined>;

function one(input: QueryInput, field: string): string | null {
  const values = input instanceof URLSearchParams || input instanceof FormData
    ? input.getAll(field)
    : input[field] === undefined ? [] : Array.isArray(input[field]) ? input[field] : [input[field]];
  return values.length === 1 && typeof values[0] === 'string' ? values[0] : null;
}

function readCampaign(input: QueryInput, approvedContent: ReadonlySet<string>): DispatchCampaignAttribution | undefined {
  const source = one(input, 'utm_source');
  const medium = one(input, 'utm_medium');
  const selectedCampaign = one(input, 'utm_campaign');
  const content = one(input, 'utm_content');
  if (source !== 'facebook' || medium !== 'organic_social' || selectedCampaign !== campaign ||
      content === null || !approvedContent.has(content)) return undefined;
  return { utm_source: source, utm_medium: medium, utm_campaign: selectedCampaign,
    utm_content: content, evidence: 'unverified_client_campaign_hint' };
}

export function readDispatchCampaign(input: QueryInput): DispatchCampaignAttribution | undefined {
  return readCampaign(input, dispatchContent);
}

export function readTemplateCampaign(input: QueryInput): DispatchCampaignAttribution | undefined {
  return readCampaign(input, templateContent);
}

export function templateCampaignMetadata(input: QueryInput): Record<string, string> {
  const attribution = readTemplateCampaign(input);
  if (!attribution) return {};
  return Object.fromEntries(fields.map(field => [field, attribution[field]]));
}

export function writeDispatchCampaign(form: FormData, attribution: DispatchCampaignAttribution | undefined): void {
  for (const field of fields) {
    form.delete(field);
    if (attribution) form.set(field, attribution[field]);
  }
}

export function sameDayDispatchHref(input: QueryInput): string {
  const params = new URLSearchParams({ intent: 'same-day' });
  const attribution = readDispatchCampaign(input);
  if (attribution) for (const field of fields) params.set(field, attribution[field]);
  return '/dispatch?' + params.toString() + '#request-form';
}
