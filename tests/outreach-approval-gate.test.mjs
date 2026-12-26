import assert from 'node:assert/strict';

process.env.AHFOS_INTERNAL_API_KEY = 'test-internal-key';
process.env.OPS_PORTAL_PASSWORD = 'ops-test-password';
process.env.OPS_PORTAL_USER = 'ops';
process.env.CANONICAL_STORE_TYPE = 'memory';

const { POST } = await import('../app/api/outreach/route.ts');

const basic = `Basic ${Buffer.from('ops:ops-test-password').toString('base64')}`;

function outreachBody(overrides = {}) {
  return {
    source: 'test_outreach',
    channel: 'email',
    fullName: 'Gate Test',
    company: 'Gate Co',
    email: 'gate@example.com',
    messageType: 'intro_email',
    offer: 'Smart Hands',
    ...overrides
  };
}

function post(body, headers = {}) {
  return new Request('http://localhost/api/outreach', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.50', ...headers },
    body: JSON.stringify(body)
  });
}

{
  const response = await POST(post(outreachBody({ status: 'draft' })));
  assert.equal(response.status, 401, 'anonymous callers cannot write CRM outreach records');
}

// approvals/policy.yaml: client_outreach/email_send always require approval.
// Operators may stage drafts, but cannot assert outbound actions without the internal key.
{
  const response = await POST(post(outreachBody({ status: 'sent' }), { authorization: basic }));
  assert.equal(response.status, 403);
  const json = await response.json();
  assert.equal(json.ok, false);
  assert.match(json.error, /approval/i);
}

for (const gated of ['sent', 'responded', 'meeting', 'proposal', 'won', 'lost', 'no_response', 'do_not_contact']) {
  const response = await POST(post(outreachBody({ status: gated }), { authorization: basic }));
  assert.equal(response.status, 403, `${gated} requires approval`);
}

{
  const response = await POST(post(outreachBody({ status: 'sent' }), { authorization: basic, 'x-internal-api-key': 'wrong-key' }));
  assert.equal(response.status, 403, 'wrong internal key rejected');
}

{
  const response = await POST(post(outreachBody({ status: 'sent' }), { 'x-internal-api-key': 'test-internal-key' }));
  assert.equal(response.status, 200, 'approved internal caller may record sent');
  const json = await response.json();
  assert.equal(json.ok, true);
}

{
  const response = await POST(post(outreachBody({ status: 'draft' }), { authorization: basic }));
  assert.equal(response.status, 200, 'operator may stage drafts');
}

{
  const response = await POST(post(outreachBody({ status: 'ready' }), { 'x-api-key': 'test-internal-key' }));
  assert.equal(response.status, 200, 'internal API key may stage ready records');
}

console.log('outreach approval gate tests passed');
