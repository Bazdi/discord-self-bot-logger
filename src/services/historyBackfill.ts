import type { Client } from 'djs-selfbot-v13';
import { db } from '@/database/index.js';
import { messages } from '@/database/schema.js';
import { logger } from '@/utils/logger.js';
import { config } from '@/config/loader.js';
import { enrichUser, enrichChannel, enrichGuild, syncMemberRoles } from '@/services/enricher.js';
import { downloadAttachment, recordAttachmentMetadata } from '@/services/attachmentDownloader.js';

const CHANNEL_TYPE_NUM: Record<string, number> = {
  GUILD_TEXT: 0, DM: 1, GUILD_VOICE: 2, GROUP_DM: 3, GUILD_CATEGORY: 4,
  GUILD_NEWS: 5, GUILD_NEWS_THREAD: 10, GUILD_PUBLIC_THREAD: 11,
  GUILD_PRIVATE_THREAD: 12, GUILD_STAGE_VOICE: 13, GUILD_FORUM: 15,
};

function resolveChannelType(type: unknown): number {
  if (typeof type === 'number') return type;
  if (typeof type === 'string') return CHANNEL_TYPE_NUM[type] ?? 0;
  return 0;
}

// Text channels that can have messages fetched via the messages API
// 0=GUILD_TEXT, 5=GUILD_NEWS, 10=GUILD_NEWS_THREAD, 11=GUILD_PUBLIC_THREAD, 15=GUILD_FORUM
const BACKFILLABLE_TYPES = new Set([0, 5, 10, 11, 15]);

function canFetchMessages(ch: any): boolean {
  return typeof ch.messages?.fetch === 'function' || typeof ch.messages?._fetchMany === 'function';
}

async function fetchChannelMessages(ch: any, options: Record<string, unknown>): Promise<any> {
  if (typeof ch.messages?.fetch === 'function') return ch.messages.fetch(options);
  if (typeof ch.messages?._fetchMany === 'function') return ch.messages._fetchMany(options);
  throw new Error('Channel does not support fetching messages');
}

function isBackfillable(ch: any): boolean {
  if (!canFetchMessages(ch)) return false;
  return BACKFILLABLE_TYPES.has(resolveChannelType(ch.type));
}

export interface ChannelProgress {
  channelId: string;
  channelName: string | null;
  fetched: number;
  done: boolean;
}

export interface GuildProgress {
  guildId: string;
  guildName: string;
  channels: ChannelProgress[];
  fetched: number;
  done: boolean;
  startedAt: number;
  completedAt?: number;
  elapsedMs: number;
}

export interface BackfillStatus {
  running: boolean;
  startedAt: number | null;
  elapsedMs: number | null;
  totalFetched: number;
  currentGuild: string | null;
  currentChannel: string | null;
  guilds: GuildProgress[];
  stoppedEarly: boolean;
}

let _running = false;
let _stop = false;
let _startedAt: number | null = null;
let _completedAt: number | null = null;
let _totalFetched = 0;
let _currentGuild: string | null = null;
let _currentChannel: string | null = null;
let _guildProgress: GuildProgress[] = [];
let _stoppedEarly = false;

export function getBackfillStatus(): BackfillStatus {
  const now = Date.now();
  return {
    running: _running,
    startedAt: _startedAt,
    elapsedMs: _startedAt
      ? _completedAt
        ? _completedAt - _startedAt
        : now - _startedAt
      : null,
    totalFetched: _totalFetched,
    currentGuild: _currentGuild,
    currentChannel: _currentChannel,
    guilds: _guildProgress.map((g) => ({
      ...g,
      elapsedMs: g.completedAt
        ? g.completedAt - g.startedAt
        : g.startedAt ? now - g.startedAt : 0,
    })),
    stoppedEarly: _stoppedEarly,
  };
}

export function stopBackfill(): void {
  _stop = true;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function startBackfill(client: Client, guildIds?: string[]): Promise<void> {
  if (_running) throw new Error('Backfill already running');

  _running = true;
  _stop = false;
  _startedAt = Date.now();
  _completedAt = null;
  _totalFetched = 0;
  _currentGuild = null;
  _currentChannel = null;
  _guildProgress = [];
  _stoppedEarly = false;

  const { perRequest = 100, delayMs = 1500 } = config.logging.backfill;

  const trackedGuilds = config.logging.guilds;
  const targetIds =
    guildIds && guildIds.length > 0
      ? guildIds.filter((id) => trackedGuilds.length === 0 || trackedGuilds.includes(id))
      : trackedGuilds;

  logger.info({ targetIds, perRequest, delayMs }, '[backfill] Starting');

  try {
    for (const guildId of targetIds) {
      if (_stop) { _stoppedEarly = true; break; }

      const guild = client.guilds.cache.get(guildId);
      if (!guild) {
        logger.warn({ guildId }, '[backfill] Guild not in cache, skipping');
        continue;
      }

      enrichGuild({
        id: guild.id,
        name: guild.name,
        iconURL: guild.iconURL.bind(guild) as any,
        ownerId: guild.ownerId,
        memberCount: guild.memberCount,
        joinedAt: guild.joinedAt,
      });

      _currentGuild = guild.name;
      const guildEntry: GuildProgress = {
        guildId,
        guildName: guild.name,
        channels: [],
        fetched: 0,
        done: false,
        startedAt: Date.now(),
        elapsedMs: 0,
      };
      _guildProgress.push(guildEntry);

      const guildStart = Date.now();
      // Some selfbot forks/events do not populate the guild channel cache reliably;
      // fetch the channel list via REST so backfill always sees text channels.
      try {
        if (!guild.channels.cache.size) {
          await guild.channels.fetch();
          logger.info({ guildId, channelCount: guild.channels.cache.size }, '[backfill] Fetched channels via REST');
        }
      } catch (err) {
        logger.warn({ guildId, err }, '[backfill] Failed to fetch guild channels');
      }
      const allChannels = [...guild.channels.cache.values()] as any[];
      const typeCounts: Record<string, number> = {};
      let withMessages = 0;
      for (const ch of allChannels) {
        const key = String(ch?.type);
        typeCounts[key] = (typeCounts[key] ?? 0) + 1;
        if (canFetchMessages(ch)) withMessages++;
      }
      const textChannels = guild.channels.cache.filter((ch: any) => isBackfillable(ch));
      if (textChannels.size === 0) {
        logger.info(
          {
            guildId,
            cacheSize: allChannels.length,
            withMessages,
            typeCounts,
            samples: allChannels.slice(0, 8).map((ch) => ({
              id: ch?.id,
              name: ch?.name,
              type: ch?.type,
              hasMessages: canFetchMessages(ch),
              constructor: ch?.constructor?.name,
            })),
          },
          '[backfill] No backfillable text channels found in guild cache',
        );
      }

      logger.info(
        { guildId, guildName: guild.name, channelCount: textChannels.size },
        '[backfill] Starting guild',
      );

      for (const [, channel] of textChannels) {
        if (_stop) { _stoppedEarly = true; break; }

        const ch = channel as any;
        _currentChannel = ch.name ?? ch.id;

        enrichChannel({
          id: ch.id,
          name: ch.name ?? null,
          type: resolveChannelType(ch.type),
          guildId,
          topic: ch.topic ?? null,
          nsfw: ch.nsfw ?? false,
          parentId: ch.parentId ?? null,
        });

        const chanEntry: ChannelProgress = {
          channelId: ch.id,
          channelName: ch.name ?? null,
          fetched: 0,
          done: false,
        };
        guildEntry.channels.push(chanEntry);

        const chanStart = Date.now();
        let before: string | undefined = undefined;
        let channelFetched = 0;

        while (true) {
          if (_stop) { _stoppedEarly = true; break; }

          let batch: any;
          try {
            const opts: Record<string, unknown> = { limit: perRequest };
            if (before) opts.before = before;
            batch = await fetchChannelMessages(ch, opts);
          } catch (err: any) {
            if (err?.httpStatus === 403 || err?.code === 50013) {
              logger.warn({ guildId, channelId: ch.id, channelName: ch.name }, '[backfill] No permission, skipping');
            } else {
              logger.error({ err, guildId, channelId: ch.id }, '[backfill] Fetch error');
            }
            break;
          }

          if (!batch || batch.size === 0) break;

          let batchStored = 0;
          for (const [, msg] of batch) {
            if (msg.author) {
              enrichUser({
                id: msg.author.id,
                username: msg.author.username,
                discriminator: msg.author.discriminator,
                avatarURL: msg.author.avatarURL.bind(msg.author) as any,
                bot: msg.author.bot,
              });
            }

            const stickerLinks: string[] = [];
            if (msg.stickers && msg.stickers.size > 0) {
              for (const sticker of msg.stickers.values()) {
                const format = Number(sticker.format);
                const ext = format === 2 ? 'apng' : format === 3 ? 'json' : format === 4 ? 'gif' : 'png';
                stickerLinks.push(`[${sticker.name}](https://media.discordapp.net/stickers/${sticker.id}.${ext}?size=300)`);
              }
            }

            let inserted = false;
            try {
              const result = db.insert(messages).values({
                id: msg.id,
                guildId,
                channelId: ch.id,
                authorId: msg.author?.id ?? 'unknown',
                content: msg.content ?? '',
                createdAt: new Date(msg.createdTimestamp),
                isDm: false,
                replyToId: msg.reference?.messageId ?? null,
                stickerIds: JSON.stringify(msg.stickers?.map((s: any) => s.id) ?? []),
                stickerLinks: stickerLinks.length > 0 ? JSON.stringify(stickerLinks) : null,
                embedsJson: msg.embeds?.length > 0 ? JSON.stringify(msg.embeds) : null,
                componentsJson: msg.components?.length > 0 ? JSON.stringify(msg.components) : null,
                flags: msg.flags?.bitfield ?? 0,
              }).onConflictDoNothing().run();
              if (result.changes > 0) {
                inserted = true;
                batchStored++;
              }
            } catch (err) {
              logger.error({ err, msgId: msg.id }, '[backfill] Insert failed');
            }

            // Persist role colours and attachments only for newly stored messages
            // (existing messages are already handled and may reuse deduplicated files).
            if (inserted) {
              const rolesSource = msg.member?.roles;
              if (rolesSource) {
                syncMemberRoles(guildId, msg.author?.id ?? 'unknown', rolesSource.cache ?? rolesSource);
              }
              if (msg.attachments && msg.attachments.size > 0) {
                for (const attachment of msg.attachments.values()) {
                  const payloadAttachment = {
                    id: attachment.id,
                    url: attachment.url,
                    proxyURL: attachment.proxyURL,
                    size: attachment.size,
                    contentType: attachment.contentType,
                    width: attachment.width,
                    height: attachment.height,
                    name: attachment.name,
                  };
                  if (config.logging.events.attachments) {
                    downloadAttachment(payloadAttachment, msg.id, guildId, ch.id).catch(() => {
                      // logged by downloader
                    });
                  } else {
                    recordAttachmentMetadata(payloadAttachment, msg.id);
                  }
                }
              }
            }
          }

          // Incremental stop: a full batch that stored nothing means we reached
          // history that is already in the DB â€” no need to page further back.
          if (batchStored === 0 && batch.size > 0) {
            logger.info({ guildId, channelId: ch.id }, '[backfill] reached already-stored history, stopping channel');
            break;
          }

          channelFetched += batchStored;
          chanEntry.fetched += batchStored;
          guildEntry.fetched += batchStored;
          _totalFetched += batchStored;

          // Oldest message in batch = next pagination cursor
          before = batch.last()?.id;

          logger.debug({
            guildId,
            channelId: ch.id,
            batchSize: batch.size,
            batchStored,
            channelTotal: channelFetched,
            grandTotal: _totalFetched,
          }, '[backfill] Batch stored');

          // Stop paging if all messages in this batch already existed
          if (batchStored === 0) {
            logger.info({ guildId, channelId: ch.id }, '[backfill] Channel already up to date, stopping');
            break;
          }

          if (batch.size < perRequest) break;

          // Jitter: keep the request pattern human-ish and avoid hammering
          // a bucket right after a 429 backoff.
          await sleep(delayMs + Math.floor(Math.random() * Math.ceil(delayMs * 0.5)));
        }

        chanEntry.done = true;
        logger.info({
          guildId,
          channelId: ch.id,
          channelName: ch.name,
          fetched: channelFetched,
          elapsedMs: Date.now() - chanStart,
        }, '[backfill] Channel done');
      }

      guildEntry.done = true;
      guildEntry.completedAt = Date.now();
      logger.info({
        guildId,
        guildName: guild.name,
        fetched: guildEntry.fetched,
        channels: guildEntry.channels.length,
        elapsedMs: guildEntry.completedAt - guildStart,
      }, '[backfill] Guild done');
    }

    _completedAt = Date.now();
    logger.info({
      totalFetched: _totalFetched,
      guilds: _guildProgress.length,
      elapsedMs: _completedAt - (_startedAt ?? 0),
      stoppedEarly: _stoppedEarly,
    }, '[backfill] Complete');

  } catch (err) {
    _completedAt = Date.now();
    logger.error({ err }, '[backfill] Fatal error');
  } finally {
    _running = false;
    _currentGuild = null;
    _currentChannel = null;
  }
}
