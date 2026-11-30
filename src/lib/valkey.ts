// Shared Valkey connection (Redis protocol).
// See docs/proposals/valkey-cache-and-queue.md for the reasoning and ground rules.

import { Redis } from 'ioredis';
import { config } from '../config.js';

let client: Redis | undefined;

export function getValkey(): Redis {
  if (!client) {
    client = new Redis(config.REDIS_URL, { maxRetriesPerRequest: 1 }); // fail fast if Valkey is down
    client.on('error', (err) => console.error('Valkey error:', err.message));
  }
  return client;
}

export async function closeValkey(): Promise<void> {
  await client?.quit();
  client = undefined;
}
