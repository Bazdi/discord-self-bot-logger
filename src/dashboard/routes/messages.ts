import { Router } from 'express';
import z from 'zod';
import { eq, sql } from 'drizzle-orm';
import { getMemberRoleColor } from '@/database/queries/helpers.js';
import {
  getMessages,
  searchMessages,
  getMessageEdits,
  getMessageReactions,
  getSurroundingMessages,
} from '@/database/queries.js';
import { db } from '@/database/index.js';
import { attachments, messages, users } from '@/database/schema.js';
import { logger } from '@/utils/logger.js';
import type { Filter } from '@/shared/filters.js';

const router = Router();

const boolParam = z
  .string()
  .optional()
  .transform((v) => (v === 'true' ? true : v === 'false' ? false : undefined));

const querySchema = z.object({
  guild: z.string().optional(),
  channel: z.string().optional(),
  author: z.string().optional(),
  before: z.coerce.number().optional(),
  after: z.coerce.number().optional(),
  search: z.string().optional(),
  limit: z.coerce.number().min(1).max(100).default(50),
  cursor: z.string().optional(),
  deleted: boolParam,
  edited: boolParam,
  hasAttachment: boolParam,
  hasEmbed: boolParam,
  hasReaction: boolParam,
});

router.get('/', async (req, res, next) => {
  try {
    const query = querySchema.parse(req.query);
    const filters = {
      guildId: query.guild,
      channelId: query.channel,
      authorId: query.author,
      before: query.before ? new Date(query.before) : undefined,
      after: query.after ? new Date(query.after) : undefined,
      isDeleted: query.deleted,
      isEdited: query.edited,
      hasAttachment: query.hasAttachment,
      hasEmbed: query.hasEmbed,
      hasReaction: query.hasReaction,
    };
    const pagination = { limit: query.limit, cursor: query.cursor };

    if (query.search) {
      const searchFilters: Filter = {
        combinator: 'and',
        filters: [],
      };
      if (filters.guildId) {
        searchFilters.filters.push({ field: 'guildId', op: 'eq', value: filters.guildId });
      }
      if (filters.channelId) {
        searchFilters.filters.push({ field: 'channelId', op: 'eq', value: filters.channelId });
      }
      if (filters.authorId) {
        searchFilters.filters.push({ field: 'authorId', op: 'eq', value: filters.authorId });
      }
      if (filters.before) {
        searchFilters.filters.push({ field: 'createdAt', op: 'lt', value: filters.before });
      }
      if (filters.after) {
        searchFilters.filters.push({ field: 'createdAt', op: 'gt', value: filters.after });
      }

      const { data, nextCursor } = searchMessages(
        query.search,
        searchFilters.filters.length > 0 ? searchFilters : undefined,
        pagination
      );
      res.json({ data, nextCursor });
    } else {
      const { data, nextCursor } = getMessages(filters, pagination);
      res.json({ data, nextCursor });
    }
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: err.errors });
      return;
    }
    logger.error(err, 'Failed to fetch messages');
    next(err);
  }
});

function parseDateBoundary(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const num = Number(value);
  if (Number.isFinite(num)) {
    return num > 1e12 ? num : num * 1000;
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

// Calendar day counts (must be declared before /:id so "calendar" is not treated as an id)
router.get('/calendar', (req, res, next) => {
  try {
    const q = req.query as Record<string, string | undefined>;
    const guildId = q.guildId ?? q.guild;
    const channelId = q.channelId ?? q.channel;
    const from = parseDateBoundary(q.dateFrom ?? q.from);
    const to = parseDateBoundary(q.dateTo ?? q.to);
    const now = Date.now();
    const fromMs = from ?? now - 365 * 24 * 3600 * 1000;
    const toMs = to ?? now;
    const maxRangeMs = 370 * 24 * 3600 * 1000;
    const clampedFrom = Math.max(fromMs, toMs - maxRangeMs);

    const conditions = [sql`created_at >= ${Math.floor(clampedFrom / 1000)}`, sql`created_at <= ${Math.floor(toMs / 1000)}`];
    if (guildId) conditions.push(sql`guild_id = ${guildId}`);
    if (channelId) conditions.push(sql`channel_id = ${channelId}`);
    const whereClause = sql.join(conditions, sql` AND `);
    const rows = db.all(sql`
      SELECT strftime('%Y-%m-%d', created_at, 'unixepoch') AS day, COUNT(*) AS count
      FROM messages
      WHERE ${whereClause}
      GROUP BY day
      ORDER BY day ASC
    `) as Array<{ day: string; count: number }>;
    res.json({ data: rows.map((r) => ({ day: r.day, count: Number(r.count) })) });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const message = db
      .select()
      .from(messages)
      .where(eq(messages.id, req.params.id))
      .get();
    if (!message) {
      res.status(404).json({ error: 'Message not found' });
      return;
    }

    const author =
      message.authorId && message.authorId !== 'unknown'
        ? db
            .select({
              id: users.id,
              username: users.username,
              avatarUrl: users.avatarUrl,
            })
            .from(users)
            .where(eq(users.id, message.authorId))
            .get()
        : null;

    res.json({
      ...message,
      author: author
        ? { ...author, roleColor: getMemberRoleColor(message.guildId, message.authorId) }
        : null,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/surrounding', async (req, res, next) => {
  try {
    const rawBefore = Number(req.query.beforeCount);
    const beforeCount = Number.isFinite(rawBefore) ? Math.max(0, Math.min(rawBefore, 100)) : 20;
    const rawAfter = Number(req.query.afterCount);
    const afterCount = Number.isFinite(rawAfter) ? Math.max(0, Math.min(rawAfter, 100)) : 20;

    const result = getSurroundingMessages(req.params.id, beforeCount, afterCount);
    if (!result) {
      res.status(404).json({ error: 'Message not found' });
      return;
    }

    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.get('/:id/edits', async (req, res, next) => {
  try {
    const edits = await getMessageEdits(req.params.id);
    res.json(edits);
  } catch (err) {
    next(err);
  }
});

router.get('/:id/reactions', async (req, res, next) => {
  try {
    const reactions = await getMessageReactions(req.params.id);
    res.json(reactions);
  } catch (err) {
    next(err);
  }
});

router.get('/:id/attachments', async (req, res, next) => {
  try {
    const rows = db
      .select()
      .from(attachments)
      .where(eq(attachments.messageId, req.params.id))
      .all();
    res.json(rows);
  } catch (err) {
    logger.error(err, 'Failed to fetch attachments');
    next(err);
  }
});

export default router;
