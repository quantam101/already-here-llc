import { isPreviewIsolation, hasIsolatedPreviewStore } from './preview-isolation';
import type { Database } from 'better-sqlite3';
import { createRequire } from 'node:module';
import { getRedis } from './redis';
import { DurableEnterpriseStore } from './durable-enterprise-store';

const localRequire = createRequire(process.cwd() + '/lib/enterprise-store.js');
type Result<T> = T | Promise<T>;

function assertSame(a: EnterpriseItem, b: EnterpriseItem) {
  const fields = ['itemId','process','source','title','body','lane','priority','estimatedValue'] as const;
  if (fields.some(key => a[key] !== b[key])) throw new Error('Enterprise item ID conflict');
}
function nextStatus(patch: Partial<EnterpriseItem>) {
  if (Object.keys(patch).length !== 1 || !patch.status || !['approved','blocked','ranked'].includes(patch.status)) {
    throw new Error('Invalid approval transition');
  }
  return patch.status;
}
function decisionEvent(item: EnterpriseItem, actor: string): EnterpriseEvent {
  return { eventId: `decision:${item.itemId}:${item.status}`, agentId:actor,
    operation:'approval_decision', summary:`Item ${item.itemId} marked ${item.status}`,
    payload:{itemId:item.itemId,status:item.status,actor},timestamp:new Date().toISOString() };
}
import type { EnterpriseAgent, EnterpriseItem, EnterpriseOperation } from './global-enterprise-orchestrator';

type SqliteRow = Record<string, unknown>;

export interface EnterpriseEvent {
  eventId: string;
  agentId: string;
  operation: string;
  summary: string;
  payload: Record<string, unknown>;
  timestamp: string;
}

export interface EnterpriseStore {
  saveQueueItem(item: EnterpriseItem): Result<void>;
  getQueue(): Result<EnterpriseItem[]>;
  getQueueByPriority(): Result<EnterpriseItem[]>;
  updateQueueItem(itemId: string, patch: Partial<EnterpriseItem>, actor?: string): Result<EnterpriseItem | undefined>;
  appendEvent(event: EnterpriseEvent): Result<void>;
  getRecentEvents(limit?: number): Result<EnterpriseEvent[]>;
  getStats(): Result<{ queueCount: number; p0: number; p1: number; p2: number; eventCount: number }>;
  close(): void;
}

function shouldUseSqlite(): boolean {
  if (process.env.VERCEL) return false;
  if (process.env.ENTERPRISE_STORE_TYPE === 'sqlite') return true;
  if (process.env.ENTERPRISE_STORE_TYPE === 'memory') return false;
  if (process.env.ENTERPRISE_SQLITE_PATH) return true;
  return false;
}

function defaultSqlitePath(): string {
  return process.env.ENTERPRISE_SQLITE_PATH || 'data/enterprise-asios.db';
}

class MemoryEnterpriseStore implements EnterpriseStore {
  private queue: EnterpriseItem[] = [];
  private events: EnterpriseEvent[] = [];

  saveQueueItem(item: EnterpriseItem): void {
    const existing = this.queue.find((entry) => entry.itemId === item.itemId);
    if (existing) {
      assertSame(existing,item);
    } else {
      this.queue.push({...item,status:'new'});
    }
  }

  getQueue(): EnterpriseItem[] {
    return this.queue.map(item => ({...item}));
  }

  getQueueByPriority(): EnterpriseItem[] {
    return [...this.queue].sort((left, right) => {
      const rank = { P0: 0, P1: 1, P2: 2 } as const;
      return rank[left.priority] - rank[right.priority] || right.estimatedValue - left.estimatedValue;
    });
  }

  updateQueueItem(itemId: string, patch: Partial<EnterpriseItem>, actor='enterprise_store_internal'): EnterpriseItem | undefined {
    const index = this.queue.findIndex((entry) => entry.itemId === itemId);
    if (index === -1) return undefined;
    const prior = this.queue[index];
    const status = nextStatus(patch);
    if (prior.status === status) return {...prior};
    if (prior.status === 'approved' || prior.status === 'blocked') throw new Error('Approval already decided');
    const updated = {...prior, status};
    this.queue[index] = updated;
    this.appendEvent(decisionEvent(updated,actor));
    return {...updated};
  }

  appendEvent(event: EnterpriseEvent): void {
    this.events.unshift(event);
    if (this.events.length > 10_000) this.events.pop();
  }

  getRecentEvents(limit = 100): EnterpriseEvent[] {
    return this.events.slice(0, limit);
  }

  getStats(): { queueCount: number; p0: number; p1: number; p2: number; eventCount: number } {
    const queue = this.getQueue();
    return {
      queueCount: queue.length,
      p0: queue.filter((i) => i.priority === 'P0').length,
      p1: queue.filter((i) => i.priority === 'P1').length,
      p2: queue.filter((i) => i.priority === 'P2').length,
      eventCount: this.events.length,
    };
  }

  close(): void {
    this.queue = [];
    this.events = [];
  }
}

class SqliteEnterpriseStore implements EnterpriseStore {
  private db: Database;

  constructor(path: string) {
    const BetterSqlite3 = localRequire('better-sqlite3') as new (path: string) => Database;
    this.db = new BetterSqlite3(path);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('busy_timeout = 5000');
    this.db.pragma('synchronous = FULL');
    this.migrate();
  }

  checkReadiness(): void {
    // Verify the expected durable table with a bounded, indexed probe.
    this.db.prepare('SELECT itemId FROM enterprise_queue LIMIT 1').get();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS enterprise_queue (
        itemId TEXT PRIMARY KEY,
        process TEXT NOT NULL,
        source TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        lane TEXT NOT NULL,
        priority TEXT NOT NULL,
        estimatedValue INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_queue_priority ON enterprise_queue(priority);
      CREATE INDEX IF NOT EXISTS idx_queue_status ON enterprise_queue(status);

      CREATE TABLE IF NOT EXISTS enterprise_events (
        eventId TEXT PRIMARY KEY,
        agentId TEXT NOT NULL,
        operation TEXT NOT NULL,
        summary TEXT NOT NULL,
        payload TEXT NOT NULL,
        timestamp TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_events_timestamp ON enterprise_events(timestamp DESC);
    `);
  }

  saveQueueItem(item: EnterpriseItem): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `
      INSERT INTO enterprise_queue (itemId, process, source, title, body, lane, priority, estimatedValue, status, createdAt, updatedAt)
      VALUES (@itemId, @process, @source, @title, @body, @lane, @priority, @estimatedValue, @status, @createdAt, @updatedAt)
      ON CONFLICT(itemId) DO NOTHING
    `
      )
      .run({
        itemId: item.itemId,
        process: item.process,
        source: item.source,
        title: item.title,
        body: item.body,
        lane: item.lane,
        priority: item.priority,
        estimatedValue: item.estimatedValue,
        status: "new",
        createdAt: item.itemId.split('-').pop() || now,
        updatedAt: now,
      });
    const saved = this.db.prepare('SELECT * FROM enterprise_queue WHERE itemId=?').get(item.itemId) as SqliteRow;
    assertSame(this.rowToItem(saved), item);
  }

  getQueue(): EnterpriseItem[] {
    const rows = this.db.prepare('SELECT * FROM enterprise_queue ORDER BY createdAt DESC').all() as SqliteRow[];
    return rows.map(this.rowToItem);
  }

  getQueueByPriority(): EnterpriseItem[] {
    const rows = this.db
      .prepare(
        `
      SELECT * FROM enterprise_queue
      ORDER BY CASE priority
        WHEN 'P0' THEN 0
        WHEN 'P1' THEN 1
        WHEN 'P2' THEN 2
        ELSE 3
      END, estimatedValue DESC
    `
      )
      .all() as SqliteRow[];
    return rows.map(this.rowToItem);
  }

  updateQueueItem(itemId: string, patch: Partial<EnterpriseItem>, actor='enterprise_store_internal'): EnterpriseItem | undefined {
    const status = nextStatus(patch);
    return this.db.transaction(() => {
      const existing = this.db.prepare('SELECT * FROM enterprise_queue WHERE itemId=?').get(itemId) as SqliteRow | undefined;
      if (!existing) return undefined;
      const prior = this.rowToItem(existing);
      if (prior.status === status) return prior;
      if (prior.status === 'approved' || prior.status === 'blocked') throw new Error('Approval already decided');
      const result = this.db.prepare('UPDATE enterprise_queue SET status=?, updatedAt=? WHERE itemId=? AND status=?')
        .run(status,new Date().toISOString(),itemId,prior.status);
      if (result.changes !== 1) throw new Error('Approval changed concurrently');
      const updated = {...prior, status};
      this.appendEvent(decisionEvent(updated,actor));
      return updated;
    }).immediate();
  }

  appendEvent(event: EnterpriseEvent): void {
    this.db
      .prepare(
        `
      INSERT INTO enterprise_events (eventId, agentId, operation, summary, payload, timestamp)
      VALUES (@eventId, @agentId, @operation, @summary, @payload, @timestamp) ON CONFLICT(eventId) DO NOTHING
    `
      )
      .run({
        eventId: event.eventId,
        agentId: event.agentId,
        operation: event.operation,
        summary: event.summary,
        payload: JSON.stringify(event.payload),
        timestamp: event.timestamp,
      });
  }

  getRecentEvents(limit = 100): EnterpriseEvent[] {
    const rows = this.db.prepare('SELECT * FROM enterprise_events ORDER BY timestamp DESC LIMIT ?').all(limit) as SqliteRow[];
    return rows.map((row) => ({
      eventId: String(row.eventId),
      agentId: String(row.agentId),
      operation: String(row.operation),
      summary: String(row.summary),
      payload: JSON.parse(String(row.payload)) as Record<string, unknown>,
      timestamp: String(row.timestamp),
    }));
  }

  getStats(): { queueCount: number; p0: number; p1: number; p2: number; eventCount: number } {
    const row = this.db
      .prepare(
        `
      SELECT
        COUNT(*) as queueCount,
        SUM(CASE WHEN priority = 'P0' THEN 1 ELSE 0 END) as p0,
        SUM(CASE WHEN priority = 'P1' THEN 1 ELSE 0 END) as p1,
        SUM(CASE WHEN priority = 'P2' THEN 1 ELSE 0 END) as p2,
        (SELECT COUNT(*) FROM enterprise_events) as eventCount
      FROM enterprise_queue
    `
      )
      .get() as SqliteRow | undefined;
    if (!row) {
      return { queueCount: 0, p0: 0, p1: 0, p2: 0, eventCount: 0 };
    }
    return {
      queueCount: Number(row.queueCount) || 0,
      p0: Number(row.p0) || 0,
      p1: Number(row.p1) || 0,
      p2: Number(row.p2) || 0,
      eventCount: Number(row.eventCount) || 0,
    };
  }

  close(): void {
    this.db.close();
  }

  private rowToItem(row: SqliteRow): EnterpriseItem {
    return {
      itemId: String(row.itemId),
      process: String(row.process) as EnterpriseItem['process'],
      source: String(row.source),
      title: String(row.title),
      body: String(row.body),
      lane: String(row.lane),
      priority: String(row.priority) as EnterpriseItem['priority'],
      estimatedValue: Number(row.estimatedValue),
      status: String(row.status) as EnterpriseItem['status'],
    };
  }
}

let sharedStore: EnterpriseStore | undefined;

export function getEnterpriseStore(): EnterpriseStore {
  if (isPreviewIsolation() && !hasIsolatedPreviewStore()) throw new Error('Isolated preview store unavailable');
  if (sharedStore) return sharedStore;
  const explicit = process.env.ENTERPRISE_STORE_TYPE?.trim().toLowerCase();
  const redis = getRedis();
  const remote = Boolean(process.env.OCI_CANONICAL_URL?.trim() && process.env.OCI_CANONICAL_API_KEY?.trim());
  const canonicalMode = process.env.CANONICAL_STORE_TYPE?.trim().toLowerCase();
  if ((explicit === 'upstash' || (!explicit && !remote && redis && canonicalMode !== 'memory' && canonicalMode !== 'sqlite')) && redis) {
    sharedStore = new DurableEnterpriseStore(redis, process.env.CANONICAL_REDIS_PREFIX?.trim() || 'canonical');
    return sharedStore;
  }
  if (explicit === 'upstash' || process.env.VERCEL || (process.env.NODE_ENV === 'production' && !shouldUseSqlite())) {
    throw new Error('Durable enterprise store unavailable');
  }
  if (shouldUseSqlite()) {
    sharedStore = new SqliteEnterpriseStore(defaultSqlitePath());
    return sharedStore;
  }
  sharedStore = new MemoryEnterpriseStore();
  return sharedStore;
}

export async function checkEnterpriseStoreReadiness(): Promise<void> {
  const store = getEnterpriseStore();
  if (!(store instanceof DurableEnterpriseStore || store instanceof SqliteEnterpriseStore)) {
    throw new Error('Durable enterprise store unavailable');
  }
  await store.checkReadiness();
}

export function resetEnterpriseStore(): void {
  if (sharedStore) {
    sharedStore.close();
    sharedStore = undefined;
  }
}

export function createEnterpriseEvent(agent: EnterpriseAgent, operation: EnterpriseOperation, summary: string, payload: Record<string, unknown>): EnterpriseEvent {
  return {
    eventId: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    agentId: agent.id,
    operation,
    summary,
    payload,
    timestamp: new Date().toISOString(),
  };
}
