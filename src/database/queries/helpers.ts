import {
  eq,
  and,
  or,
  sql,
  inArray,
  isNull,
  isNotNull,
  ne,
  gt,
  lt,
  desc,
  type SQL,
} from 'drizzle-orm';
import { db } from '../index.js';
import * as schema from '../schema.js';
import type { MessageFilters, MessageWithAuthor } from './types.js';

/* ------------------------------------------------------------------ */
/*  Channel name hydration                                             */
/* ------------------------------------------------------------------ */

export function attachChannelNames<T extends { channelId: string }>(
  messages: T[]
): (T & { channelName: string | null })[] {
  if (messages.length === 0) return [];

  const channelIds = [...new Set(messages.map((m) => m.channelId))];
  if (channelIds.length === 0) return messages.map((m) => ({ ...m, channelName: null }));

  const rows = db
    .select({ id: schema.channels.id, name: schema.channels.name })
    .from(schema.channels)
    .where(inArray(schema.channels.id, channelIds))
    .all();

  const channelMap = new Map(rows.map((c) => [c.id, c.name]));
  return messages.map((m) => ({
    ...m,
    channelName: channelMap.get(m.channelId) ?? null,
  }));
}

/* ------------------------------------------------------------------ */
/*  Like helpers                                                       */
/* ------------------------------------------------------------------ */

function escapeLikeValue(value: string): string {
  return value.replace(/[%_\\]/g, '\\$&');
}

export function likeContains(column: any, value: string): SQL {
  return sql`${column} LIKE ${'%' + escapeLikeValue(value) + '%'} ESCAPE '\\'`;
}

export function likeStartsWith(column: any, value: string): SQL {
  return sql`${column} LIKE ${escapeLikeValue(value) + '%'} ESCAPE '\\'`;
}

export function likeEndsWith(column: any, value: string): SQL {
  return sql`${column} LIKE ${'%' + escapeLikeValue(value)} ESCAPE '\\'`;
}

/* ------------------------------------------------------------------ */
/*  Message conditions builder                                         */
/* ------------------------------------------------------------------ */

export function buildMessageConditions(filters: MessageFilters) {
  const conditions = [];

  if (filters.guildId) conditions.push(eq(schema.messages.guildId, filters.guildId));
  if (filters.channelId) conditions.push(eq(schema.messages.channelId, filters.channelId));
  if (filters.authorId) conditions.push(eq(schema.messages.authorId, filters.authorId));
  if (filters.before) conditions.push(lt(schema.messages.createdAt, filters.before));
  if (filters.after) conditions.push(gt(schema.messages.createdAt, filters.after));
  if (filters.isDeleted === true) conditions.push(isNotNull(schema.messages.deletedAt));
  if (filters.isDeleted === false) conditions.push(isNull(schema.messages.deletedAt));
  if (filters.isEdited === true) conditions.push(isNotNull(schema.messages.editedAt));
  if (filters.isEdited === false) conditions.push(isNull(schema.messages.editedAt));
  if (filters.isDm === true) conditions.push(eq(schema.messages.isDm, true));
  if (filters.isDm === false) conditions.push(eq(schema.messages.isDm, false));
  if (filters.hasAttachment === true)
    conditions.push(
      sql`EXISTS (SELECT 1 FROM ${schema.attachments} WHERE ${schema.attachments.messageId} = ${schema.messages.id})`
    );
  if (filters.hasAttachment === false)
    conditions.push(
      sql`NOT EXISTS (SELECT 1 FROM ${schema.attachments} WHERE ${schema.attachments.messageId} = ${schema.messages.id})`
    );
  if (filters.hasEmbed === true)
    conditions.push(and(isNotNull(schema.messages.embedsJson), ne(schema.messages.embedsJson, '[]')));
  if (filters.hasEmbed === false)
    conditions.push(or(isNull(schema.messages.embedsJson), eq(schema.messages.embedsJson, '[]')));
  if (filters.hasReaction === true)
    conditions.push(
      sql`EXISTS (SELECT 1 FROM ${schema.reactions} WHERE ${schema.reactions.messageId} = ${schema.messages.id})`
    );
  if (filters.hasReaction === false)
    conditions.push(
      sql`NOT EXISTS (SELECT 1 FROM ${schema.reactions} WHERE ${schema.reactions.messageId} = ${schema.messages.id})`
    );
  if (filters.search) {
    conditions.push(likeContains(schema.messages.content, filters.search));
  }

  return conditions;
}

/* ------------------------------------------------------------------ */
/*  Author hydration                                                   */
/* ------------------------------------------------------------------ */

function toHexColor(color: number | null | undefined): string | null {
  if (!color || color <= 0) return null;
  return `#${color.toString(16).padStart(6, '0')}`;
}

export function attachAuthors<T extends { authorId: string; guildId?: string | null }>(
  messages: T[]
): (T & MessageWithAuthor)[] {
  if (messages.length === 0) return [];

  const authorIds = [...new Set(messages.map((m) => m.authorId))].filter(
    (id) => id && id !== 'unknown'
  );
  if (authorIds.length === 0) {
    return messages.map((m) => ({ ...m, author: null })) as (T & MessageWithAuthor)[];
  }

  const users = db
    .select({
      id: schema.users.id,
      username: schema.users.username,
      avatarUrl: schema.users.avatarUrl,
    })
    .from(schema.users)
    .where(inArray(schema.users.id, authorIds))
    .all();

  // Resolve highest positioned coloured role per (guild, user) for chat-like name colors.
  const roleColorMap = new Map<string, { color: number; rank: number }>();
  try {
    const roleRows = db
      .select({
        guildId: schema.memberRoles.guildId,
        userId: schema.memberRoles.userId,
        color: schema.roles.color,
        position: schema.roles.position,
      })
      .from(schema.memberRoles)
      .innerJoin(schema.roles, eq(schema.memberRoles.roleId, schema.roles.id))
      .where(inArray(schema.memberRoles.userId, authorIds))
      .all();
    for (const row of roleRows) {
      if (!row.color || row.color <= 0) continue;
      const key = `${row.guildId}:${row.userId}`;
      const rank = row.position ?? 0;
      const existing = roleColorMap.get(key);
      if (!existing || rank >= existing.rank) {
        roleColorMap.set(key, { color: row.color, rank });
      }
    }
  } catch {
    // role tables may not exist yet on very old databases
  }

  const userMap = new Map(users.map((u) => [u.id, u]));
  return messages.map((m) => {
    const user = userMap.get(m.authorId) ?? null;
    const roleEntry = m.guildId ? roleColorMap.get(`${m.guildId}:${m.authorId}`) : undefined;
    return {
      ...m,
      author: user
        ? {
            ...user,
            roleColor: toHexColor(roleEntry?.color),
          }
        : null,
    };
  }) as (T & MessageWithAuthor)[];
}

/** Resolve the highest positioned coloured role hex for a guild member. */
export function getMemberRoleColor(guildId: string | null | undefined, userId: string | null | undefined): string | null {
  if (!guildId || !userId) return null;
  try {
    const row = db
      .select({ color: schema.roles.color })
      .from(schema.memberRoles)
      .innerJoin(schema.roles, eq(schema.memberRoles.roleId, schema.roles.id))
      .where(
        and(
          eq(schema.memberRoles.guildId, guildId),
          eq(schema.memberRoles.userId, userId),
          gt(schema.roles.color, 0)
        )
      )
      .orderBy(desc(schema.roles.position))
      .limit(1)
      .get();
    return toHexColor(row?.color);
  } catch {
    return null;
  }
}

export interface AttachmentSummary {
  id: string;
  fileName: string | null;
  contentType: string | null;
  localPath: string | null;
  originalSizeBytes: number | null;
  compressedSizeBytes: number | null;
  width: number | null;
  height: number | null;
  sha256: string | null;
}

/** Hydrate the attachment metadata list for a page of messages. */
export function attachMessageAttachments<T extends { id: string }>(
  messages: T[]
): (T & { attachments: AttachmentSummary[] })[] {
  if (messages.length === 0) return [];
  const ids = [...new Set(messages.map((m) => m.id))];
  if (ids.length === 0) return messages.map((m) => ({ ...m, attachments: [] }));
  let rows: (AttachmentSummary & { messageId: string })[] = [];
  try {
    rows = db
      .select({
        id: schema.attachments.id,
        messageId: schema.attachments.messageId,
        fileName: schema.attachments.fileName,
        contentType: schema.attachments.contentType,
        localPath: schema.attachments.localPath,
        originalSizeBytes: schema.attachments.originalSizeBytes,
        compressedSizeBytes: schema.attachments.compressedSizeBytes,
        width: schema.attachments.width,
        height: schema.attachments.height,
        sha256: schema.attachments.sha256,
      })
      .from(schema.attachments)
      .where(inArray(schema.attachments.messageId, ids))
      .all();
  } catch {
    rows = [];
  }
  const byMessage = new Map<string, AttachmentSummary[]>();
  for (const row of rows) {
    const { messageId, ...rest } = row;
    const list = byMessage.get(messageId) ?? [];
    list.push(rest);
    byMessage.set(messageId, list);
  }
  return messages.map((m) => ({ ...m, attachments: byMessage.get(m.id) ?? [] }));
}

/* ------------------------------------------------------------------ */
/*  Pagination                                                         */
/* ------------------------------------------------------------------ */

export function paginateMessages<T extends { createdAt: Date | null | undefined; id: string }>(
  rows: T[],
  limit: number
): { data: T[]; nextCursor: string | null } {
  const hasMore = rows.length > limit;
  const data = hasMore ? rows.slice(0, -1) : rows;
  const nextCursor =
    hasMore && data.length > 0
      ? `${data[data.length - 1].createdAt?.getTime()}:${data[data.length - 1].id}`
      : null;
  return { data, nextCursor };
}
