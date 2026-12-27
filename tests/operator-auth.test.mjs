import assert from 'node:assert/strict';

process.env.AHFOS_INTERNAL_API_KEY = 'operator-test-internal-key';
process.env.GINC_ADMIN_KEY = 'operator-test-admin-key';
process.env.OPS_PORTAL_PASSWORD = 'operator-test-password';
process.env.OPS_PORTAL_USER = 'ops';

const {
  extractInternalApiKey,
  isInternalAuthorized,
  isOperatorAuthorized
} = await import('../lib/internal-auth.ts');

const basic = `Basic ${Buffer.from('ops:operator-test-password').toString('base64')}`;

for (const [headerName, value] of [
  ['x-api-key', 'operator-test-internal-key'],
  ['x-internal-api-key', 'operator-test-internal-key'],
  ['authorization', 'Bearer operator-test-internal-key']
]) {
  const request = new Request('http://localhost/operator', { headers: { [headerName]: value } });
  assert.equal(extractInternalApiKey(request.headers), 'operator-test-internal-key');
  assert.equal(isInternalAuthorized(request), true);
  assert.equal(isOperatorAuthorized(request), true);
}

assert.equal(isOperatorAuthorized(new Request('http://localhost/operator', { headers: { authorization: basic } })), true);
assert.equal(isOperatorAuthorized(new Request('http://localhost/operator')), false);
assert.equal(isOperatorAuthorized(new Request('http://localhost/operator', { headers: { authorization: 'Bearer wrong' } })), false);

const sameOriginPost = new Request('http://localhost/operator', {
  method: 'POST',
  headers: {
    authorization: basic,
    origin: 'http://localhost',
    'content-type': 'application/json'
  },
  body: '{}'
});
assert.equal(isOperatorAuthorized(sameOriginPost), true);

for (const headers of [
  { authorization: basic, origin: 'https://evil.example', 'content-type': 'application/json' },
  { authorization: basic, 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' },
  { authorization: basic, 'content-type': 'application/x-www-form-urlencoded' }
]) {
  assert.equal(isOperatorAuthorized(new Request('http://localhost/operator', {
    method: 'POST',
    headers,
    body: '{}'
  })), false);
}

assert.equal(isOperatorAuthorized(new Request('http://localhost/operator', {
  method: 'GET',
  headers: { authorization: basic, origin: 'https://evil.example' }
})), true, 'read-only operator requests are not write CSRF blocked');

const { POST: smsPost } = await import('../app/api/sms/route.ts');
const smsPayload = JSON.stringify({ to: '6025550100', body: 'operator auth test' });
const anonymousSms = await smsPost(new Request('http://localhost/api/sms', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: smsPayload
}));
assert.equal(anonymousSms.status, 401);
const operatorSms = await smsPost(new Request('http://localhost/api/sms', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-api-key': 'operator-test-internal-key' },
  body: smsPayload
}));
assert.equal(operatorSms.status, 403, 'operator authentication alone cannot authorize paid SMS');
assert.equal((await operatorSms.json()).code, 'sms_action_approval_required');

// Provider credentials and a caller-provided approval flag must not permit a send.
const savedFetch = globalThis.fetch;
process.env.TWILIO_ACCOUNT_SID = 'synthetic-test-account';
process.env.TWILIO_AUTH_TOKEN = 'synthetic-test-token';
process.env.TWILIO_FROM_NUMBER = '+16025550101';
let providerCalls = 0;
globalThis.fetch = async () => { providerCalls += 1; throw new Error('No provider call permitted'); };
try {
  for (const payload of [
    { to: '6025550100', body: 'synthetic test', referenceId: 'request-1' },
    { to: '6025550100', body: 'synthetic test', referenceId: 'request-1', approved: true },
    { to: '6025550100', body: 'changed body', approvalId: 'request-1' }
  ]) {
    const response = await smsPost(new Request('http://localhost/api/sms', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': 'operator-test-internal-key' },
      body: JSON.stringify(payload)
    }));
    assert.equal(response.status, 403);
  }
  assert.equal(providerCalls, 0, 'never send paid SMS without action-bound proof');
} finally {
  globalThis.fetch = savedFetch;
  delete process.env.TWILIO_ACCOUNT_SID;
  delete process.env.TWILIO_AUTH_TOKEN;
  delete process.env.TWILIO_FROM_NUMBER;
}


const { GET: codexGet } = await import('../app/api/codex/route.ts');
const anonymousCodex = await codexGet(new Request('http://localhost/api/codex'));
assert.equal(anonymousCodex.status, 401);
assert.match(anonymousCodex.headers.get('www-authenticate') || '', /^Basic realm="Already Here Operations"/);

const { POST: technicianMatchPost } = await import('../app/api/technician-match/route.ts');
const anonymousMatch = await technicianMatchPost(new Request('http://localhost/api/technician-match', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ state: 'AZ' })
}));
assert.equal(anonymousMatch.status, 401);
const operatorMatch = await technicianMatchPost(new Request('http://localhost/api/technician-match', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-api-key': 'operator-test-internal-key' },
  body: JSON.stringify({})
}));
assert.equal(operatorMatch.status, 400, 'authorized technician match reaches input validation');

console.log('operator authorization tests passed');
