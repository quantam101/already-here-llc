import type { Redis } from '@upstash/redis';
import type { EnterpriseStore, EnterpriseEvent } from './enterprise-store';
import type { EnterpriseItem } from './global-enterprise-orchestrator';

const INSERT = `
local old=redis.call('HGET',KEYS[1],ARGV[1])
if not old then
  redis.call('HSET',KEYS[1],ARGV[1],ARGV[2])
  return 1
end
local a=cjson.decode(old)
local b=cjson.decode(ARGV[2])
for k,v in pairs(b) do
  if k~='status' and a[k]~=v then return -1 end
end
return 0`;

const DECIDE = `
local old=redis.call('HGET',KEYS[1],ARGV[1])
if not old then return false end
local a=cjson.decode(old)
local s=ARGV[2]
if a.status==s then return old end
if a.status~='new' and a.status~='ranked' then return 'conflict' end
a.status=s
local row=cjson.encode(a)
redis.call('HSET',KEYS[1],ARGV[1],row,ARGV[3],ARGV[4])
return row`;

const rank = { P0: 0, P1: 1, P2: 2 } as const;
function decode<T>(value: unknown): T { return (typeof value === 'string' ? JSON.parse(value) : value) as T; }

export class DurableEnterpriseStore implements EnterpriseStore {
  private readonly records: string;
  private readonly redis: Pick<Redis, 'eval' | 'hgetall' | 'hsetnx'>;
  constructor(redis: Pick<Redis, 'eval' | 'hgetall' | 'hsetnx'>, prefix = 'canonical') {
    this.redis = redis;
    // Same existing Redis database, isolated namespace. Never expire/delete approval records.
    this.records = `${prefix}:enterprise:v1:records`;
  }

  async saveQueueItem(item: EnterpriseItem) {
    const row = { ...item, status: 'new' };
    const result = await this.redis.eval(INSERT, [this.records], [`item:${item.itemId}`, JSON.stringify(row)]);
    if (result !== 0 && result !== 1) throw new Error('Enterprise item ID conflict or storage failure');
  }

  // Constant-size command: confirm the configured durable Redis namespace is
  // reachable without retrieving any approval or audit payload.
  async checkReadiness(): Promise<void> {
    const size = await this.redis.eval("return redis.call('HLEN', KEYS[1])", [this.records], []);
    if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) {
      throw new Error('Invalid enterprise storage readiness response');
    }
  }

  async getQueue(): Promise<EnterpriseItem[]> {
    const rows = await this.redis.hgetall<Record<string, unknown>>(this.records);
    return Object.entries(rows ?? {}).filter(([field])=>field.startsWith('item:')).map(([field, value]) => {
      const id = field.slice(5);
      const row = decode<EnterpriseItem>(value);
      if (!row || row.itemId !== id || !Object.hasOwn(rank, row.priority)
          || !['new','ranked','approved','blocked'].includes(row.status)
          || typeof row.title !== 'string' || typeof row.body !== 'string'
          || typeof row.process !== 'string' || typeof row.source !== 'string'
          || typeof row.lane !== 'string' || !Number.isFinite(row.estimatedValue)) {
        throw new Error('Invalid durable approval row');
      }
      return row;
    });
  }

  async getQueueByPriority() {
    return (await this.getQueue()).sort((a,b) => rank[a.priority] - rank[b.priority] || b.estimatedValue-a.estimatedValue);
  }

  async updateQueueItem(itemId: string, patch: Partial<EnterpriseItem>, actor='enterprise_store_internal') {
    const status = patch.status;
    if (!status || !['approved','blocked','ranked'].includes(status) || Object.keys(patch).length!==1) throw new Error('Invalid approval transition');
    const timestamp = new Date().toISOString();
    const eventId = `decision:${itemId}:${status}`;
    const event = {eventId, agentId:actor, operation:'approval_decision', summary:`Item ${itemId} marked ${status}`, payload:{itemId,status,actor}, timestamp};
    const result = await this.redis.eval(DECIDE, [this.records], [`item:${itemId}`,status,`event:${eventId}`,JSON.stringify(event)]);
    if (result === null || result === false) return undefined;
    if (result === 'conflict') throw new Error('Approval already decided');
    const row = decode<EnterpriseItem>(result);
    if (!row || row.itemId !== itemId || row.status !== status) throw new Error('Invalid decision response');
    return row;
  }

  async appendEvent(event: EnterpriseEvent) {
    await this.redis.hsetnx(this.records,`event:${event.eventId}`,JSON.stringify(event));
  }

  async getRecentEvents(limit = 100) {
    const rows = await this.redis.hgetall<Record<string, unknown>>(this.records);
    return Object.entries(rows ?? {}).filter(([field])=>field.startsWith('event:')).map(([,value])=>decode<EnterpriseEvent>(value)).sort((a,b)=>b.timestamp.localeCompare(a.timestamp)).slice(0,limit);
  }

  async getStats() {
    const queue = await this.getQueue();
    const eventCount = await this.getRecentEvents(Number.MAX_SAFE_INTEGER).then(rows=>rows.length);
    return { queueCount:queue.length, p0:queue.filter(i=>i.priority==='P0').length,
      p1:queue.filter(i=>i.priority==='P1').length, p2:queue.filter(i=>i.priority==='P2').length, eventCount };
  }

  close() {}
}
