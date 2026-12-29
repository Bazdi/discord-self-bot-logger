import { sql } from 'drizzle-orm';
import { db } from '@/database/index.js';
import { config } from '@/config/loader.js';
import { logger } from '@/utils/logger.js';
import { ingestMessage } from '@/bot/events/messageCreate.js';

const TEXT_CHANNEL_TYPES = new Set([0, 5, 10, 11, 12, 15]);

function resolveChannelType(type: unknown): number {
  if (typeof type === 'number') return type;
  if (typeof type === 'string') {
    const map: Record<string, number> = {
      GUILD_TEXT: 0,
      GUILD_NEWS: 5,
      GUILD_NEWS_THREAD: 10,
      GUILD_PUBLIC_THREAD: 11,
      GUILD_PRIVATE_THREAD: 12,
      GUILD_FORUM: 15,
    };
    return map[type] ?? -1;
  }
  return -1;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function canFetchMessages(ch: any): boolean {
  return typeof ch.messages?.fetch === 'function' || typeof ch.messages?._fetchMany === 'function';
}

async function fetchChannelMessages(ch: any, options: Record<string, unknown>): Promise<any> {
  if (typeof ch.messages?.fetch === 'function') return ch.messages.fetch(options);
  if (typeof ch.messages?._fetchMany === 'function') return ch.messages._fetchMany(options);
  throw new Error('Channel does not support fetching messages');
}

export interface CatchUpResult {
  channelsScanned: number;
  messagesRecovered: number;
}

/**
 * Fetch messages sent while the bot was offline (best effort, limited by
 * `logging.catchUp.perChannelLimit` and `logging.catchUp.maxAgeHours`).
 */
export async function runCatchUp(client: any): Promise<CatchUpResult> {
  const cfg = config.logging.catchUp;
  const result: CatchUpResult = { channelsScanned: 0, messagesRecovered: 0 };
  if (!cfg.enabled) return result;

  const guildIds = config.logging.guilds;
  if (guildIds.length === 0) return result;

  const minTimestamp = Date.now() - cfg.maxAgeHours * 3600 * 1000;
  logger.info({ guildIds: guildIds.length, maxAgeHours: cfg.maxAgeHours }, '[catchup] Starting missed-message recovery');

  for (const guildId of guildIds) {
    const guild = client.guilds?.cache?.get(guildId) as any;
    if (!guild) continue;
    if (!guild.channels?.cache?.size) {
      try {
        await guild.channels?.fetch?.();
      } catch (err) {
        logger.warn({ guildId, err }, '[catchup] Failed to fetch guild channels');
      }
    }
    const channels = guild.channels?.cache;
    if (!channels) continue;

    for (const [, channel] of channels) {
      const ch = channel as any;
      if (!canFetchMessages(ch)) continue;
      if (!TEXT_CHANNEL_TYPES.has(resolveChannelType(ch.type))) continue;

      const lastRow = db.get(
        sql`SELECT MAX(created_at) AS last FROM messages WHERE channel_id = ${ch.id}`
      ) as { last: number | null } | undefined;
      const lastMs = lastRow?.last ? Number(lastRow.last) * 1000 : null;
      const threshold = Math.max(minTimestamp, lastMs ? lastMs - 1000 : 0);

      try {
        let collected = 0;
        let before: string | undefined;
        const toIngest: any[] = [];

        while (collected < cfg.perChannelLimit) {
          const pageLimit = Math.min(100, cfg.perChannelLimit - collected);
          const opts: Record<string, unknown> = { limit: pageLimit };
          if (before) opts.before = before;
          const batch = await fetchChannelMessages(ch, opts);
          if (!batch || batch.size === 0) break;
          let oldestTs = Infinity;
          for (const [, msg] of batch) {
            collected++;
            oldestTs = Math.min(oldestTs, msg.createdTimestamp ?? 0);
            if ((msg.createdTimestamp ?? 0) > threshold) toIngest.push(msg);
            if (collected >= cfg.perChannelLimit) break;
          }
          if (batch.size < pageLimit || oldestTs <= threshold) break;
          before = batch.last()?.id;
          if (!before) break;
          await sleep(250);
        }

        toIngest.sort((a, b) => (a.createdTimestamp ?? 0) - (b.createdTimestamp ?? 0));
        for (const msg of toIngest) {
          // Skip anything that slipped in live while catch-up was fetching.
          const exists = db.get(sql`SELECT 1 AS ok FROM messages WHERE id = ${msg.id} LIMIT 1`);
          if (exists) continue;
          const stored = await ingestMessage(client, msg, { emit: true });
          if (stored) result.messagesRecovered++;
        }
        result.channelsScanned++;
      } catch (err: any) {
        if (err?.httpStatus !== 403) {
          logger.warn({ guildId, channelId: ch.id, err }, '[catchup] Failed to fetch missed messages');
        }
      }

      await sleep(600);
    }
  }

  logger.info(result, '[catchup] Finished missed-message recovery');
  return result;
}
