export type OfflineDispatchRecord = {
  id: string;
  createdAt: string;
  updatedAt: string;
  attempts: number;
  maxAttempts: number;
  status: 'queued' | 'replayed' | 'failed' | 'dead';
  endpoint: '/api/dispatch';
  fields: Record<string, string>;
  fileNotice: string | null;
  nextAttemptAt: string | null;
  lastError: string | null;
};

const queueKey = 'already_here_dispatch_offline_queue_v1';
const rateLimitKey = queueKey + '-rate-limit-until';
export const dispatchQueueChangeEvent = 'already-here-dispatch-queue-change';
const defaultRateLimitDelayMs = 60_000;
const maxStoredRecords = 50;
const storageLock = 'already-here-dispatch-queue-storage';
const replayLock = 'already-here-dispatch-queue-replay';
const defaultMaxAttempts = 6;
const keyConflictError = 'Submission key conflicts with a prior request. Manual reconciliation required.';
const baseBackoffMs = 30_000;
const maxBackoffMs = 30 * 60_000;

const ulidAlphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function encodeUlidTime(time: number): string {
  let out = '';
  for (let i = 0; i < 10; i += 1) {
    out = ulidAlphabet[time % 32] + out;
    time = Math.floor(time / 32);
  }
  return out;
}

function encodeUlidRandom(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const byte of bytes) out += ulidAlphabet[byte % 32];
  return out;
}

// ULID minted once per user submission intent and resent verbatim on every
// replay, so the server can dedupe retries / double-submits to one dispatch.
export function newDispatchIdempotencyKey(): string {
  return encodeUlidTime(Date.now()) + encodeUlidRandom();
}

function nextAttemptDelayMs(attempts: number): number {
  return Math.min(maxBackoffMs, baseBackoffMs * 2 ** Math.max(0, attempts - 1));
}

function nowIso(): string {
  return new Date().toISOString();
}

function readQueue(): OfflineDispatchRecord[] {
  const raw = window.localStorage.getItem(queueKey);
  if (raw === null) return [];
  const records: unknown = JSON.parse(raw);
  if (!Array.isArray(records) || records.some((r) => !r || typeof r.id !== 'string' || !r.fields)) {
    throw new Error('Offline dispatch storage could not be read safely.');
  }
  return records as OfflineDispatchRecord[];
}

// For display only. Mutations never treat an unreadable queue as empty.
function readQueueForDisplay(): OfflineDispatchRecord[] {
  try { return readQueue(); } catch { return []; }
}

function withQueueLock<T>(name: string, task: () => T | Promise<T>): Promise<T> {
  const locks = typeof window === 'undefined' ? undefined : window.navigator?.locks;
  if (!locks) return Promise.reject(new Error('This browser cannot safely coordinate offline dispatches.'));
  return locks.request(name, () => task());
}

function announceQueueChange(): void {
  window.dispatchEvent?.(new Event(dispatchQueueChangeEvent));
}

function writeQueue(records: OfflineDispatchRecord[]): void {
  window.localStorage.setItem(queueKey, JSON.stringify(records));
  announceQueueChange();
}

function rateLimitUntil(): number {
  const raw = window.localStorage.getItem(rateLimitKey);
  if (raw === null) return 0;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 0 || value > 8.64e15) {
    throw new Error('Stored dispatch rate-limit deadline could not be read safely.');
  }
  return value;
}

// A 429 is an endpoint-wide pause, not a failed delivery attempt. Store a
// single deadline for the origin, including across tabs, reloads and enqueues.
export async function deferDispatchQueueForRateLimit(response: Response): Promise<void> {
  if (response.status !== 429) return;
  const now = Date.now();
  const retryAfter = response.headers.get('Retry-After')?.trim();
  const suppliedDeadline = retryAfter && /^\d+$/.test(retryAfter)
    ? now + Number(retryAfter) * 1000
    : retryAfter ? Date.parse(retryAfter) : NaN;
  const deadline = Number.isFinite(suppliedDeadline) && suppliedDeadline <= 8.64e15
    ? Math.max(now + 1000, suppliedDeadline)
    : now + defaultRateLimitDelayMs;
  await withQueueLock(storageLock, () => {
    const until = Math.max(deadline, rateLimitUntil());
    window.localStorage.setItem(rateLimitKey, String(until));
    announceQueueChange();
  });
}

export type QueueDispatchResult =
  | { status: 'saved'; record: OfflineDispatchRecord }
  | { status: 'full' | 'unavailable' | 'attachment-required' };

export async function queueDispatchSubmission(formData: FormData): Promise<QueueDispatchResult> {

  const fields: Record<string, string> = {};

  for (const [key, value] of formData.entries()) {
    if (value instanceof File) {
      if (value.size > 0) {
        // Never turn an attachment-bearing intent into a text-only replay.
        // The caller retains the original form and file for an explicit retry.
        return { status: 'attachment-required' };
      }
    } else {
      fields[key] = value;
    }
  }

  if (!fields.idempotencyKey) fields.idempotencyKey = newDispatchIdempotencyKey();

  const timestamp = nowIso();
  const record: OfflineDispatchRecord = {
    id: `offline-${timestamp.replace(/[^0-9]/g, '')}-${Math.random().toString(16).slice(2, 10)}`,
    createdAt: timestamp,
    updatedAt: timestamp,
    attempts: 0,
    maxAttempts: defaultMaxAttempts,
    status: 'queued',
    endpoint: '/api/dispatch',
    fields,
    fileNotice: null,
    nextAttemptAt: null,
    lastError: null
  };

  try {
    return await withQueueLock<QueueDispatchResult>(storageLock, () => {
      const existing = readQueue().filter((row) => row.status !== 'replayed' || hasBlockedAttachment(row));
      const same = existing.find((row) => row.fields.idempotencyKey === fields.idempotencyKey);
      if (same) return hasBlockedAttachment(same) ? { status: 'attachment-required' } : same.status === 'dead' ? { status: 'unavailable' } : { status: 'saved', record: same };
      if (existing.length >= maxStoredRecords) return { status: 'full' };
      writeQueue([...existing, record]);
      return { status: 'saved', record };
    });
  } catch {
    return { status: 'unavailable' };
  }
}

// Legacy builds retained only metadata about files. Such rows can never
// be automatically replayed safely, even when the network is healthy.
function hasBlockedAttachment(record: OfflineDispatchRecord): boolean {
  return Boolean(record.fileNotice);
}
function hasKeyConflict(record: OfflineDispatchRecord): boolean { return record.status === 'dead' && record.lastError === keyConflictError; }
function pendingRecord(record: OfflineDispatchRecord): boolean {
  return !hasBlockedAttachment(record) && (record.status === 'queued' || record.status === 'failed');
}

export type ReplayDispatchQueueResult = { attempted: number; replayed: number; remaining: number; deferred: number; dead: number; blockedAttachments: number };

let inFlightReplay: Promise<ReplayDispatchQueueResult> | null = null;

function summarizeQueue(records: OfflineDispatchRecord[], attempted: number, replayed: number, deferred: number): ReplayDispatchQueueResult {
  return {
    attempted,
    replayed,
    remaining: records.filter(pendingRecord).length,
    deferred,
    dead: records.filter((r) => r.status === 'dead' && !hasBlockedAttachment(r) && !hasKeyConflict(r)).length,
    blockedAttachments: records.filter(hasBlockedAttachment).length
  };
}

export function confirmsDispatchReceipt(response: Response, body: unknown, key: string): boolean {
  if (!response.ok || response.redirected || !body || typeof body !== 'object') return false;
  const receipt = body as { ok?: unknown; dispatchId?: unknown; delivery?:unknown; previewOnly?:unknown; persistedExternally?:unknown; reviewRequired?:unknown };
  if (receipt.ok === true && receipt.dispatchId === `AH-${key}` && receipt.delivery === 'preview_canonical_only') return receipt.previewOnly === true && receipt.persistedExternally === false && receipt.reviewRequired === true;
  return receipt.ok === true && receipt.dispatchId === `AH-${key}` && ['resend','formspree','canonical_review_only',...(process.env.NODE_ENV!=='production'?['local_proof_only']:[])].includes(String(receipt.delivery));
}

// One short storage transaction per result. Enqueue can proceed while replay
// waits on the network; it never competes with stale batch write-back.
function commitRecord(id: string, outcome: OfflineDispatchRecord | null): Promise<void> {
  return withQueueLock(storageLock, () => {
    const current = readQueue();
    if (!current.some((r) => r.id === id)) return;
    writeQueue(current.flatMap((r) => r.id !== id ? [r] : outcome ? [outcome] : []));
  });
}

async function runReplay(): Promise<ReplayDispatchQueueResult> {
  const records = readQueue();
  const now = Date.now();
  let attempted = 0;
  let replayed = 0;
  let deferred = 0;

  if (rateLimitUntil() > now) return summarizeQueue(records, 0, 0, records.filter(pendingRecord).length);
  for (const record of records) {
    if (hasBlockedAttachment(record) || record.status === 'replayed') continue;
    if (record.status === 'dead') continue;
    // A concurrent direct form submission can observe a 429 while this pass
    // is running. Do not send the remainder of the snapshot in that case.
    if (rateLimitUntil() > Date.now()) {
      const remaining = readQueue();
      return summarizeQueue(remaining, attempted, replayed, remaining.filter(pendingRecord).length);
    }

    if (record.nextAttemptAt && Date.parse(record.nextAttemptAt) > now) {
      deferred += 1;
      continue;
    }

    attempted += 1;

    const formData = new FormData();
    for (const [key, value] of Object.entries(record.fields)) formData.set(key, value);

    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 30_000);
    let outcome: OfflineDispatchRecord | null = null;
    let rateLimited: Response | null = null;
    try {
      const response = await fetch(record.endpoint, { method: 'POST', body: formData, signal: controller.signal, redirect: 'error' });
      if (response.status === 429) rateLimited = response;
      else {
        const body: unknown = await response.json().catch(() => null);
        if (response.status === 409 && body && typeof body === 'object' && 'code' in body && body.code === 'submission_key_conflict') {
          outcome = { ...record, attempts: record.attempts + 1, status: 'dead', updatedAt: nowIso(),
            lastError: keyConflictError, nextAttemptAt: null };
        } else if (!confirmsDispatchReceipt(response, body, record.fields.idempotencyKey)) {
          throw new Error(response.ok ? 'Dispatch receipt missing or mismatched' : `Replay failed with status ${response.status}`);
        }
      }
    } catch (error) {
      const attempts = record.attempts + 1;
      const maxAttempts = record.maxAttempts ?? defaultMaxAttempts;
      const exhausted = attempts >= maxAttempts;
      outcome = {
        ...record,
        attempts,
        status: exhausted ? 'dead' : 'failed',
        updatedAt: nowIso(),
        lastError: error instanceof Error ? error.message : 'Replay failed',
        nextAttemptAt: exhausted ? null : new Date(Date.now() + nextAttemptDelayMs(attempts)).toISOString()
      };
    } finally {
      clearTimeout(deadline);
    }
    if (rateLimited) {
      await deferDispatchQueueForRateLimit(rateLimited);
      // Original request and attempt budget remain exactly as stored.
      // Stop on the first 429, including when storage throws.
      const remaining = readQueue();
      return summarizeQueue(remaining, attempted, replayed, remaining.filter(pendingRecord).length);
    }
    // Stop if the browser cannot checkpoint. The same key remains retryable.
    await commitRecord(record.id, outcome);
    if (!outcome) replayed += 1;
  }

  return summarizeQueue(readQueue(), attempted, replayed, deferred);
}

// Same-page callers share a promise; separate tabs wait for the same origin-
// scoped lock and read the queue only after acquiring it.
export function replayDispatchQueue(): Promise<ReplayDispatchQueueResult> {
  if (inFlightReplay) return inFlightReplay;
  const pending = withQueueLock(replayLock, runReplay).finally(() => {
    if (inFlightReplay === pending) inFlightReplay = null;
  });
  inFlightReplay = pending;
  return pending;
}

// Explicit operator action. A dead row keeps its original key and fields;
// reset its attempt budget atomically, then checkpoint only a valid receipt.
// Holding the replay lock across reset+send avoids stale writes across tabs.
export async function retryExhaustedDispatches(): Promise<ReplayDispatchQueueResult> {
  if (typeof window === 'undefined' || window.navigator?.onLine === false) {
    throw new Error('Reconnect before retrying exhausted dispatches.');
  }
  return withQueueLock(replayLock, async () => {
    if (window.navigator?.onLine === false) throw new Error('Reconnect before retrying exhausted dispatches.');
    await withQueueLock(storageLock, () => {
      const existing = readQueue();
      writeQueue(existing.map((row) => row.status === 'dead' && !hasBlockedAttachment(row) && !hasKeyConflict(row)
        ? { ...row, attempts: 0, status: 'queued', updatedAt: nowIso(), nextAttemptAt: null, lastError: null }
        : row));
    });
    return runReplay();
  });
}

export function getDispatchQueueDepth(): number {
  return readQueueForDisplay().filter(pendingRecord).length;
}

export function getDispatchQueueStats(): { queued: number; dead: number; blockedAttachments: Array<{ dispatchId: string; fileNotice: string }>; blockedConflicts: Array<{ dispatchId: string }>; nextRetryAt: string | null; unavailable: boolean } {
  let records: OfflineDispatchRecord[];
  let cooldown: number;
  try { records = readQueue(); cooldown = rateLimitUntil(); } catch {
    return { queued: 0, dead: 0, blockedAttachments: [], blockedConflicts: [], nextRetryAt: null, unavailable: true };
  }
  const pending = records.filter(pendingRecord);
  // A queued record without an explicit retry date is due now. Rate-limited
  // records cannot become eligible before the shared cooldown.
  const earliest = Math.min(...pending.map((record) => {
    const at = record.nextAttemptAt ? Date.parse(record.nextAttemptAt) : 0;
    return Number.isFinite(at) ? at : 0;
  }));
  const next = Math.max(earliest, cooldown);
  const nextRetryAt = pending.length && next > Date.now() ? new Date(next).toISOString() : null;
  return {
    queued: pending.length,
    dead: records.filter((record) => record.status === 'dead' && !hasBlockedAttachment(record) && !hasKeyConflict(record)).length,
    blockedAttachments: records.filter(hasBlockedAttachment).map((record) => ({
      dispatchId: `AH-${record.fields.idempotencyKey}`,
      fileNotice: record.fileNotice ?? 'Attachment bytes were not stored.'
    })),
    blockedConflicts: records.filter(hasKeyConflict).map(record=>({dispatchId:`AH-${record.fields.idempotencyKey}`})),
    nextRetryAt,
    unavailable: false
  };
}
