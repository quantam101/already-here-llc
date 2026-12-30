import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

if (!process.env.RECOVERY_DIR) {
  const dir = mkdtempSync(join(tmpdir(), 'dispatch-recovery-'));
  try {
    for (const stage of ['queue', 'interrupt', 'offline', 'reconnect']) {
      const result = spawnSync(process.execPath, [...process.execArgv, import.meta.filename], {
        env: { ...process.env, RECOVERY_DIR: dir, RECOVERY_STAGE: stage, NODE_ENV: 'test', CANONICAL_STORE_TYPE: 'sqlite', CANONICAL_SQLITE_PATH: join(dir, 'records.db') }, encoding: 'utf8'
      });
      if (stage === 'interrupt') assert.equal(result.signal, 'SIGKILL', result.stderr);
      else assert.equal(result.status, 0, result.stderr);
    }
    console.log('Recovery passed: 20 completed, 0 pending, 20 unique dispatches after SIGKILL and offline restart');
  } finally { rmSync(dir, { recursive: true, force: true }); }
} else {
  const file = join(process.env.RECOVERY_DIR, 'queue.json');
  globalThis.window = { navigator: { locks: { request: async (_name, callback) => callback() } }, localStorage: {
    getItem: (key) => { try { return readFileSync(key.endsWith('-rate-limit-until') ? file + '.cooldown' : file, 'utf8'); } catch { return null; } },
    setItem: (key, value) => writeFileSync(key.endsWith('-rate-limit-until') ? file + '.cooldown' : file, value)
  } };
  const queue = await import('../lib/dispatch-offline-queue.ts');
  const stage = process.env.RECOVERY_STAGE;
  if (stage === 'queue') {
    for (let i = 0; i < 20; i++) {
      const fields = { fullName: 'Recovery Test', company: 'Test', email: 'recovery@example.com', phone: '602-555-0100', siteCity: 'Phoenix', siteZip: '85007', serviceType: 'Smart Hands', requestedDate: '2026-12-12', requestedTime: '09:00', requestedWindow: 'Morning', ticketNumber: `REC-${i}`, message: 'Isolated recovery verification.', utm_source: 'facebook', utm_medium: 'organic_social', utm_campaign: 'ah-organic-pilot-v1', utm_content: 'ah-organic-pilot-v1-2026-12-24-' + (i % 2 ? '7-3' : '2-3') };
      const form = new FormData();
      for (const [key, value] of Object.entries(fields)) form.set(key, value);
      assert.equal((await queue.queueDispatchSubmission(form)).status, 'saved');
    }
  } else if (stage === 'offline') {
    // At the kill point: six receipts committed; seventh accepted by the server but not returned.
    assert.equal(queue.getDispatchQueueDepth(), 14);
  } else {
    const { POST } = await import('../app/api/dispatch/route.ts');
    let calls = 0;
    globalThis.fetch = async (_url, options) => {
      const response = await POST(new Request('http://localhost/api/dispatch', { ...options, headers: { 'x-ah-local-proof': 'true', 'x-real-ip': `192.0.2.${++calls}` } }));
      assert.equal(response.status, 200, await response.clone().text());
      if (stage === 'interrupt' && calls === 7) process.kill(process.pid, 'SIGKILL');
      return response;
    };
    await queue.replayDispatchQueue();
    assert.equal(calls, 14, 'only the uncertain receipt and unsent requests retry');
    assert.equal(queue.getDispatchQueueDepth(), 0);
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(process.env.CANONICAL_SQLITE_PATH);
    const rows = db.prepare('SELECT * FROM canonical_records').all();
    const completed = rows.filter(r => r.table_name === 'dispatch_submission').map(r => JSON.parse(r.payload));
    assert.equal(completed.length, 20);
    assert.ok(completed.every(r => r.status === 'done'));
    const hints=completed.map(r=>r.campaign_attribution);
    assert.ok(hints.every(h=>h?.evidence==='unverified_client_campaign_hint'));
    assert.equal(hints.filter(h=>h.utm_content.endsWith('7-3')).length,10);
    assert.equal(hints.filter(h=>h.utm_content.endsWith('2-3')).length,10);
    assert.equal(rows.filter(r=>r.table_name==='leads').map(r=>JSON.parse(JSON.parse(r.payload).raw_payload_json).campaignAttribution).filter(h=>h?.evidence==='unverified_client_campaign_hint').length,20);
    assert.equal(new Set(completed.map(r => r.dispatch_id)).size, 20);
    assert.equal(rows.filter(r => r.table_name === 'dispatches').length, 20);
    db.close();
  }
  if (stage === 'queue') assert.equal(queue.getDispatchQueueDepth(), 20);
}
