import assert from 'node:assert/strict';

// Stub browser storage before importing the queue module.
const store = new Map();
const locks = { request: async (_name, callback) => callback() };
globalThis.window = {
  navigator: { locks },
  localStorage: {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key)
  }
};

const {
  queueDispatchSubmission,
  replayDispatchQueue,
  getDispatchQueueDepth,
  getDispatchQueueStats,
  retryExhaustedDispatches,
  deferDispatchQueueForRateLimit
} = await import('../lib/dispatch-offline-queue.ts');

const queueKey = 'already_here_dispatch_offline_queue_v1';

const receipt = (key) => Response.json({ ok: true, dispatchId: `AH-${key}`, delivery: 'resend' });

function queuedRecords() {
  return JSON.parse(store.get(queueKey) ?? '[]');
}

const formData = new FormData();
formData.set('fullName', 'Offline Sender');
formData.set('company', 'Offline Co');
formData.set('email', 'offline@example.com');
formData.set('siteCity', 'Phoenix');
formData.set('serviceType', 'Smart Hands');
formData.set('message', 'Queued while offline.');

const record = (await queueDispatchSubmission(formData)).record;
assert.ok(record, 'record queued');
assert.equal(record.status, 'queued');
assert.equal(record.attempts, 0);
assert.equal(getDispatchQueueDepth(), 1);

// Failing endpoint: first replay attempts once, then backs off — a second
// immediate replay defers instead of hammering the endpoint.
let fetchCalls = 0;
const originalFetch = globalThis.fetch;
globalThis.fetch = async () => {
  fetchCalls += 1;
  return new Response('down', { status: 500 });
};

const first = await replayDispatchQueue();
assert.equal(first.attempted, 1);
assert.equal(first.replayed, 0);
assert.equal(fetchCalls, 1);

const afterFirst = queuedRecords()[0];
assert.equal(afterFirst.status, 'failed');
assert.equal(afterFirst.attempts, 1);
assert.ok(afterFirst.nextAttemptAt, 'backoff scheduled');
assert.ok(Date.parse(afterFirst.nextAttemptAt) > Date.now());

const second = await replayDispatchQueue();
assert.equal(second.attempted, 0, 'backoff defers immediate retry');
assert.equal(second.deferred, 1);
assert.equal(fetchCalls, 1, 'endpoint not hammered during backoff');

// Exhaustion: records at maxAttempts dead-letter and stop retrying.
const exhausted = {
  ...afterFirst,
  attempts: 5,
  maxAttempts: 6,
  nextAttemptAt: null
};
store.set(queueKey, JSON.stringify([exhausted]));

const third = await replayDispatchQueue();
assert.equal(third.attempted, 1);
assert.equal(third.dead, 1);
assert.equal(third.remaining, 0);
assert.equal(queuedRecords()[0].status, 'dead');

const fourth = await replayDispatchQueue();
assert.equal(fourth.attempted, 0, 'dead letters are never retried');
assert.equal(fetchCalls, 2);

const stats = getDispatchQueueStats();
assert.equal(stats.queued, 0);
assert.equal(stats.dead, 1);
assert.equal(getDispatchQueueDepth(), 0, 'dead letters do not count as pending');

// A fingerprint/key conflict is terminal for this intent. Preserve the exact
// offline payload, never retry it or remint a key before human reconciliation.
store.set(queueKey, JSON.stringify([{...record,status:'queued'}]));
let conflictCalls=0;
globalThis.fetch=async()=>{conflictCalls++;return Response.json({code:'submission_key_conflict'},{status:409});};
assert.equal((await replayDispatchQueue()).attempted,1);
const heldConflict=queuedRecords()[0];
assert.equal(heldConflict.status,'dead');
assert.equal(heldConflict.fields.idempotencyKey,record.fields.idempotencyKey);
assert.equal(getDispatchQueueStats().blockedConflicts.length,1);
assert.equal(getDispatchQueueStats().dead,0);
assert.equal((await replayDispatchQueue()).attempted,0);
assert.equal((await retryExhaustedDispatches()).attempted,0);
assert.equal(conflictCalls,1);
assert.deepEqual(queuedRecords()[0],heldConflict);

// Recovery: a healthy endpoint replays a due record.
store.set(queueKey, JSON.stringify([{ ...record, status: 'queued' }]));
globalThis.fetch = async () => receipt(record.fields.idempotencyKey);
const recovered = await replayDispatchQueue();
assert.equal(recovered.replayed, 1);
assert.equal(queuedRecords().length, 0);

// Regression: a submission enqueued while a replay is awaiting the server must
// survive the replay's write-back (previously the stale snapshot overwrote it).
store.set(queueKey, JSON.stringify([{ ...record, id: 'offline-a', status: 'queued' }]));
let releaseFetch;
const fetchGate = new Promise((resolve) => { releaseFetch = resolve; });
let concurrentFetchCalls = 0;
globalThis.fetch = async () => {
  concurrentFetchCalls += 1;
  await fetchGate;
  return receipt(record.fields.idempotencyKey);
};

const pendingReplay = replayDispatchQueue();
await Promise.resolve();
const lateForm = new FormData();
lateForm.set('fullName', 'Late Sender');
lateForm.set('email', 'late@example.com');
lateForm.set('message', 'Enqueued mid-replay.');
const lateRecord = (await queueDispatchSubmission(lateForm)).record;
assert.ok(lateRecord, 'late record queued while replay pending');
assert.equal(queuedRecords().length, 2, 'both records present before replay commits');

// Overlapping callers share the in-flight pass instead of re-sending the batch.
const overlappingReplay = replayDispatchQueue();
assert.equal(overlappingReplay, pendingReplay, 'overlapping replay returns the in-flight promise');

releaseFetch();
const concurrentResult = await pendingReplay;
assert.equal(concurrentFetchCalls, 1, 'snapshot batch POSTed exactly once despite overlapping callers');
assert.equal(concurrentResult.replayed, 1);
assert.equal(concurrentResult.remaining, 1, 'late enqueue is reported as still pending');
const survivors = queuedRecords();
assert.equal(survivors.length, 1, 'late enqueue survived the replay write-back');
assert.equal(survivors[0].id, lateRecord.id);
assert.equal(survivors[0].status, 'queued');

// After the pass settles, a fresh replay picks up the late record.
globalThis.fetch = async (_url, { body }) => { concurrentFetchCalls += 1; return receipt(body.get('idempotencyKey')); };
const followUp = await replayDispatchQueue();
assert.equal(followUp.replayed, 1);
assert.equal(concurrentFetchCalls, 2);
assert.equal(queuedRecords().length, 0);

// Failure path: the in-flight guard clears even when fetch throws, so the
// next pass is not blocked forever.
store.set(queueKey, JSON.stringify([{ ...record, id: 'offline-b', status: 'queued' }]));
globalThis.fetch = async () => { throw new TypeError('network down'); };
const thrown = await replayDispatchQueue();
assert.equal(thrown.attempted, 1);
assert.equal(queuedRecords()[0].status, 'failed');
assert.equal(queuedRecords()[0].lastError, 'network down');
store.set(queueKey, JSON.stringify([{ ...record, id: 'offline-c', status: 'queued' }]));
globalThis.fetch = async () => receipt(record.fields.idempotencyKey);
const afterThrow = await replayDispatchQueue();
assert.equal(afterThrow.attempted, 1, 'guard released after a throwing pass');
assert.equal(afterThrow.replayed, 1);

// Idempotency: every queued record carries a ULID minted at enqueue and the
// replay POST resends it verbatim so the server can dedupe retries.
assert.match(record.fields.idempotencyKey, /^[0-9A-Z]{26}$/, 'enqueue mints a ULID idempotency key');
assert.match(lateRecord.fields.idempotencyKey, /^[0-9A-Z]{26}$/);
assert.notEqual(record.fields.idempotencyKey, lateRecord.fields.idempotencyKey, 'keys are unique per submission intent');

store.set(queueKey, JSON.stringify([{ ...record, id: 'offline-d', status: 'queued' }]));
let postedKey;
globalThis.fetch = async (input, init) => {
  postedKey = init.body.get('idempotencyKey');
  return receipt(record.fields.idempotencyKey);
};
const keyed = await replayDispatchQueue();
assert.equal(keyed.replayed, 1);
assert.equal(postedKey, record.fields.idempotencyKey, 'replay resends the same key verbatim');

// A login page and a receipt for a different request must both leave work pending.
for (const response of [
  new Response('<html>Sign in</html>', { status: 200 }),
  receipt('different-key')
]) {
  store.set(queueKey, JSON.stringify([{ ...record, status: 'queued' }]));
  globalThis.fetch = async () => response;
  const unconfirmed = await replayDispatchQueue();
  assert.equal(unconfirmed.replayed, 0);
  assert.equal(unconfirmed.remaining, 1);
  assert.equal(queuedRecords()[0].id, record.id);
}

// A full queue must never evict an unsent request.
store.delete(queueKey);
for (let i = 0; i < 50; i++) {
  assert.equal((await queueDispatchSubmission(formData)).status, 'saved');
}
const fullBefore = store.get(queueKey);
assert.equal((await queueDispatchSubmission(formData)).status, 'full');
assert.equal(store.get(queueKey), fullBefore);

// A corrupt queue is preserved rather than treated as empty.
store.set(queueKey, 'unreadable');
assert.equal((await queueDispatchSubmission(formData)).status, 'unavailable');
assert.equal(store.get(queueKey), 'unreadable');
store.delete(queueKey);
window.navigator.locks = undefined;
assert.equal((await queueDispatchSubmission(formData)).status, 'unavailable');
window.navigator.locks = locks;

// A pre-minted key on the incoming FormData is preserved, not overwritten.
const preKeyedForm = new FormData();
preKeyedForm.set('fullName', 'Pre Keyed');
preKeyedForm.set('idempotencyKey', '0123456789ABCDEFGHJKMNPQRS');
const preKeyed = (await queueDispatchSubmission(preKeyedForm)).record;
assert.equal(preKeyed.fields.idempotencyKey, '0123456789ABCDEFGHJKMNPQRS', 'existing intent key is preserved');


// Regression: attachment intent is never reduced to a text-only queue record.
store.delete(queueKey);
const attached = new FormData();
attached.set('idempotencyKey', preKeyed.fields.idempotencyKey);
attached.set('message','Attachment required');
attached.set('attachment', new File(['original bytes'], 'scope.pdf', {type:'application/pdf'}));
assert.equal((await queueDispatchSubmission(attached)).status, 'attachment-required');
assert.equal(queuedRecords().length, 0);
assert.equal(attached.get('attachment').name,'scope.pdf');
assert.equal(await attached.get('attachment').text(),'original bytes');
assert.equal(attached.get('idempotencyKey'),preKeyed.fields.idempotencyKey);

// Older rows with a file-loss notice are permanently blocked from automation,
// even if an older version had attempted to send the text before upgrade.
const unsafeLegacy = ['queued','failed','dead'].map((status,i)=>({
 ...record,id:'legacy-'+i,status,fields:{...record.fields,idempotencyKey:'legacy-key-'+i},
 attempts:status==='dead'?6:0,nextAttemptAt:null,fileNotice:'Attachment lost.pdf was not stored offline.'
}));
store.set(queueKey,JSON.stringify(unsafeLegacy));
let blockedCalls=0;
globalThis.fetch=async(_url,{body})=>{blockedCalls++;return receipt(body.get('idempotencyKey'))};
assert.equal((await replayDispatchQueue()).blockedAttachments,3);
assert.equal((await retryExhaustedDispatches()).blockedAttachments,3);
assert.equal(blockedCalls,0);
assert.deepEqual(queuedRecords(),unsafeLegacy,'legacy records retained byte-for-byte logically');
assert.equal(getDispatchQueueStats().blockedAttachments.length,3);
assert.equal(getDispatchQueueStats().dead,0);
assert.equal(getDispatchQueueDepth(),0);
const oldIntent=new FormData();oldIntent.set('idempotencyKey','legacy-key-0');
assert.equal((await queueDispatchSubmission(oldIntent)).status,'attachment-required');

// Exhausted text-only queue: explicit online retry, original keys and fields,
// no deletion until each exact matching receipt. Once recovered, capacity opens.
store.delete(queueKey);
for(let i=0;i<50;i++){
 const f=new FormData();f.set('idempotencyKey','exhausted-key-'+i);f.set('message','Saved scope '+i);
 assert.equal((await queueDispatchSubmission(f)).status,'saved');
}
const deadRecords=queuedRecords().map(r=>({...r,status:'dead',attempts:6,nextAttemptAt:null}));
store.set(queueKey,JSON.stringify(deadRecords));
assert.equal((await queueDispatchSubmission(formData)).status,'full');
window.navigator.onLine=false;
await assert.rejects(()=>retryExhaustedDispatches(),/Reconnect/);
assert.deepEqual(queuedRecords(),deadRecords);
window.navigator.onLine=true;
assert.equal((await replayDispatchQueue()).attempted,0);
const posted=[];
globalThis.fetch=async(_url,{body})=>{
 posted.push([body.get('idempotencyKey'),body.get('message')]);
 return receipt(body.get('idempotencyKey'));
};
const retried=await retryExhaustedDispatches();
assert.equal(retried.replayed,50);
assert.deepEqual(posted,deadRecords.map(r=>[r.fields.idempotencyKey,r.fields.message]));
assert.equal(queuedRecords().length,0);
assert.equal((await queueDispatchSubmission(formData)).status,'saved');
// An unsuccessful manual retry keeps the same idempotency key and restarts bounded backoff.
const firstDead={...deadRecords[0]};store.set(queueKey,JSON.stringify([firstDead]));
globalThis.fetch=async()=>new Response('down',{status:503});
assert.equal((await retryExhaustedDispatches()).remaining,1);
assert.equal(queuedRecords()[0].fields.idempotencyKey,firstDead.fields.idempotencyKey);
assert.equal(queuedRecords()[0].status,'failed');
assert.equal(queuedRecords()[0].attempts,1);
assert.ok(queuedRecords()[0].nextAttemptAt);

// Actual dispatch route applies five requests per IP per minute. Verify a
// bulk retry with fixed server clock, no real provider or production writes.
const { POST } = await import('../app/api/dispatch/route.ts');
const { getCanonicalStore, resetCanonicalStore } = await import('../lib/canonical-store.ts');
const originalNow = Date.now;
const oldEnv = { NODE_ENV: process.env.NODE_ENV, CANONICAL_STORE_TYPE: process.env.CANONICAL_STORE_TYPE, UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN };
Object.assign(process.env, { NODE_ENV: 'test', CANONICAL_STORE_TYPE: 'memory', UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: '' });
resetCanonicalStore();
let fakeNow = originalNow();
Date.now = () => fakeNow;
store.delete(queueKey);
try {
  for (let i = 0; i < 8; i += 1) {
    const fields = new FormData();
    for (const [key, value] of formData.entries()) fields.set(key, value);
    fields.set('message', 'Isolated rate limit case ' + i);
    assert.equal((await queueDispatchSubmission(fields)).status, 'saved');
  }
  const originals = queuedRecords().map(r => ({ ...r, status: 'dead', attempts: 6 }));
  store.set(queueKey, JSON.stringify(originals));
  const ratePosts = [];
  globalThis.fetch = async (_url, options) => {
    const response = await POST(new Request('http://localhost/api/dispatch', {
      ...options, headers: { 'x-ah-local-proof': 'true', 'x-real-ip': '203.0.113.199' }
    }));
    ratePosts.push({ key: options.body.get('idempotencyKey'), status: response.status });
    if (response.status === 429) assert.equal(response.headers.get('retry-after'), '60');
    return response;
  };
  const limited = await retryExhaustedDispatches();
  assert.equal(limited.replayed, 5);
  assert.equal(limited.attempted, 6, 'stop at first 429 rather than pounding limiter');
  assert.equal(limited.remaining, 3);
  assert.equal(limited.dead, 0);
  assert.ok(queuedRecords().every(r => r.status === 'queued' && r.attempts === 0));
  assert.equal(Date.parse(getDispatchQueueStats().nextRetryAt), fakeNow + 60_000);
  assert.equal((await replayDispatchQueue()).attempted, 0);
  assert.equal((await retryExhaustedDispatches()).attempted, 0, 'manual retry cannot bypass server cooldown');
  // A newly enqueued row must also respect the shared cooldown.
  const queuedLate = await queueDispatchSubmission(formData);
  assert.equal(queuedLate.status, 'saved');
  fakeNow += 59_999;
  assert.equal((await replayDispatchQueue()).attempted, 0);
  fakeNow += 1;
  assert.equal((await replayDispatchQueue()).replayed, 4);
  const done = await getCanonicalStore().queryTable('dispatch_submission', 100);
  assert.equal(done.filter(r => r.status === 'done').length, 9);
  assert.equal(new Set(done.map(r => r.dispatch_id)).size, 9);
  assert.equal(getDispatchQueueDepth(), 0);
  assert.deepEqual(ratePosts.filter(r => r.status === 200).map(r => r.key), [...originals.map(r => r.fields.idempotencyKey), queuedLate.record.fields.idempotencyKey]);
  assert.equal(ratePosts.filter(r => r.status === 429).length, 1);
  // Retry-After HTTP-date, malformed/absent fallback, and ignoring a shorter
  // concurrently observed cooldown. Clock is exact to whole seconds here.
  const cooldownKey = queueKey + '-rate-limit-until';
  store.delete(cooldownKey);
  fakeNow = Math.floor(fakeNow / 1000) * 1000;
  const later = new Date(fakeNow + 120_000).toUTCString();
  await deferDispatchQueueForRateLimit(new Response('', { status: 429, headers: { 'Retry-After': later } }));
  assert.equal(Number(store.get(cooldownKey)), fakeNow + 120_000);
  await deferDispatchQueueForRateLimit(new Response('', { status: 429, headers: { 'Retry-After': '1' } }));
  assert.equal(Number(store.get(cooldownKey)), fakeNow + 120_000);
  for (const retryAfter of [undefined, 'not-a-date']) {
    store.delete(cooldownKey);
    await deferDispatchQueueForRateLimit(new Response('', { status: 429, headers: retryAfter ? { 'Retry-After': retryAfter } : {} }));
    assert.equal(Number(store.get(cooldownKey)), fakeNow + 60_000);
  }
  store.delete(cooldownKey);
} finally {
  Date.now = originalNow;
  resetCanonicalStore();
  for (const [key, value] of Object.entries(oldEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

globalThis.fetch = originalFetch;
console.log('dispatch offline queue tests passed');
