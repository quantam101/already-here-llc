import { isPreviewIsolation, hasIsolatedPreviewStore } from './preview-isolation';
import { Redis } from '@upstash/redis';

export function getRedis(): Redis | null {
  if (isPreviewIsolation() && !hasIsolatedPreviewStore()) return null;
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  return new Redis({ url, token });
}
