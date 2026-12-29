import { Client, Message } from 'discord.js-selfbot-v13';
import { messages } from '@/database/schema.js';
import { db } from '@/database/index.js';
import { logger } from '@/utils/logger.js';
import { requireGuild } from '../guildFilter.js';
import { emitMessageNew } from '@/dashboard/socket/broadcaster.js';
import { downloadAttachment, recordAttachmentMetadata } from '@/services/attachmentDownloader.js';
import {
  enrichUser,
  enrichChannel,
  enrichGuild,
  ensureGuild,
  syncMemberRoles,
} from '../../services/enricher.js';
import { getMemberRoleColor } from '@/database/queries/helpers.js';
import { recordMessageReceived } from '@/services/status.js';
import { config } from '@/config/loader.js';

export interface IngestOptions {
  emit?: boolean;
}

/**
 * Persist a Discord message (and schedule attachment downloads). Shared by the
 * live messageCreate handler and the reconnect catch-up service.
 */
export async function ingestMessage(
  _client: unknown,
  message: Message,
  options: IngestOptions = {}
): Promise<boolean> {
  const emit = options.emit !== false;
  try {
    const isDm = !message.guildId;
    const guildId = message.guildId ?? null;
    const channelId = message.channelId;
    const authorId = message.author?.id ?? 'unknown';

    if (message.author) {
      enrichUser({
        id: message.author.id,
        username: message.author.username,
        discriminator: message.author.discriminator,
        avatarURL: message.author.avatarURL.bind(message.author) as any,
        bot: message.author.bot,
      });
    }

    if (message.guildId) {
      if (message.guild) {
        enrichGuild({
          id: message.guild.id,
          name: message.guild.name,
          iconURL: message.guild.iconURL.bind(message.guild) as any,
          ownerId: message.guild.ownerId,
          memberCount: message.guild.memberCount,
          joinedAt: message.guild.joinedAt,
        });
      } else {
        ensureGuild(message.guildId);
      }
      const rolesSource = (message.member as any)?.roles;
      syncMemberRoles(message.guildId, authorId, rolesSource?.cache ?? rolesSource);
    }

    if (message.channel && message.guildId) {
      const ch = message.channel as any;
      enrichChannel({
        id: ch.id,
        name: ch.name,
        type: ch.type,
        guildId: message.guildId,
        topic: ch.topic,
        nsfw: ch.nsfw,
        parentId: ch.parentId,
      });
    }

    const stickerLinks: string[] = [];
    if (message.stickers && message.stickers.size > 0) {
      for (const sticker of message.stickers.values()) {
        const format = Number(sticker.format);
        let ext: string;
        if (format === 1) ext = 'png';
        else if (format === 2) ext = 'apng';
        else if (format === 3) ext = 'json';
        else if (format === 4) ext = 'gif';
        else ext = 'png';
        const url = `https://media.discordapp.net/stickers/${sticker.id}.${ext}?size=300`;
        stickerLinks.push(`[${sticker.name}](${url})`);
      }
    }

    let inserted = false;
    try {
      const result = db
        .insert(messages)
        .values({
          id: message.id,
          guildId,
          channelId,
          authorId,
          content: message.content ?? '',
          createdAt: message.createdTimestamp ? new Date(message.createdTimestamp) : new Date(),
          isDm,
          replyToId: message.reference?.messageId ?? null,
          stickerIds: JSON.stringify(message.stickers?.map((s) => s.id) ?? []),
          stickerLinks: stickerLinks.length > 0 ? JSON.stringify(stickerLinks) : null,
          embedsJson: message.embeds.length > 0 ? JSON.stringify(message.embeds) : null,
          componentsJson: message.components.length > 0 ? JSON.stringify(message.components) : null,
          flags: message.flags?.bitfield ?? 0,
        })
        .onConflictDoNothing()
        .run();
      inserted = result.changes > 0;
    } catch (err) {
      logger.error({ err }, 'Failed to insert message');
    }

    recordMessageReceived(message.createdTimestamp || Date.now());

    // Attachment metadata is recorded for every attachment; binaries are downloaded
    // by the queue (images + media when downloadMedia is enabled).
    if (message.attachments && message.attachments.size > 0) {
      for (const attachment of message.attachments.values()) {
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
          downloadAttachment(payloadAttachment, message.id, guildId ?? 'dm', channelId).catch((err) => {
            logger.error({ attachmentId: attachment.id, err }, 'Attachment download failed');
          });
        } else {
          recordAttachmentMetadata(payloadAttachment, message.id);
        }
      }
    }

    if (emit) {
      const attachmentList = message.attachments
        ? [...message.attachments.values()].map((a) => ({
            id: a.id,
            fileName: a.name ?? null,
            contentType: a.contentType ?? null,
            localPath: null,
            width: a.width ?? null,
            height: a.height ?? null,
          }))
        : [];

      const payload = {
        id: message.id,
        guildId,
        channelId,
        authorId,
        content: message.content,
        createdAt: message.createdTimestamp,
        isDm,
        replyToId: message.reference?.messageId ?? null,
        embedsJson: message.embeds.length > 0 ? JSON.stringify(message.embeds) : null,
        attachments: attachmentList,
        reactions: 0,
        editedAt: null,
        deletedAt: null,
        stickers: stickerLinks,
        author: message.author
          ? {
              id: message.author.id,
              username: message.author.username,
              avatarUrl: message.author.avatarURL({ size: 128 }),
              roleColor: getMemberRoleColor(guildId, message.author.id),
            }
          : null,
      };

      emitMessageNew(payload);
    }
    return inserted;
  } catch (err) {
    logger.error({ err }, 'Error in messageCreate handler');
    return false;
  }
}

async function onMessageCreate(client: Client, message: Message) {
  await ingestMessage(client, message, { emit: true });
}

export const handleMessageCreate = requireGuild(onMessageCreate);
