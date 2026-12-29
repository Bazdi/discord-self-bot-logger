import { Router } from 'express';
import z from 'zod';
import {
  getDailyMessageCounts,
  getTopChannels,
  getTopUsers,
  getGuildStats,
} from '@/database/queries.js';
import { sql } from 'drizzle-orm';
import { db } from '@/database/index.js';
import { logger } from '@/utils/logger.js';

const router = Router();

const overviewQuery = z.object({
  range: z.string().optional(),
  days: z.coerce.number().min(1).max(365).default(30),
});

router.get('/overview', async (req, res, next) => {
  try {
    const query = overviewQuery.parse(req.query);
    const parsedRange = query.range !== undefined ? parseInt(query.range, 10) : NaN;
    const days = !Number.isNaN(parsedRange)
      ? Math.min(Math.max(parsedRange, 1), 365)
      : query.days;

    const [dailyCounts, topChannels, topUsers] = await Promise.all([
      Promise.resolve(getDailyMessageCounts(days)),
      Promise.resolve(getTopChannels(days)),
      Promise.resolve(getTopUsers(days)),
    ]);

    res.json({
      dailyCounts,
      topChannels,
      topUsers,
      periodDays: days,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: err.errors });
      return;
    }
    logger.error(err, 'Failed to fetch overview stats');
    next(err);
  }
});

const STOP_WORDS = new Set([
  'der', 'die', 'das', 'und', 'ist', 'nicht', 'ein', 'eine', 'einen', 'einem', 'einer', 'dem', 'den',
  'des', 'mit', 'von', 'zu', 'zur', 'zum', 'auf', 'für', 'fuer', 'im', 'in', 'am', 'an', 'als', 'auch',
  'es', 'er', 'sie', 'wir', 'ihr', 'ich', 'du', 'man', 'sich', 'noch', 'nur', 'aber', 'oder', 'wenn',
  'wie', 'was', 'wer', 'wo', 'dass', 'daß', 'dass', 'bei', 'aus', 'nach', 'über', 'ueber', 'unter',
  'vor', 'durch', 'gegen', 'ohne', 'um', 'bis', 'seit', 'wird', 'werden', 'wurde', 'wurden', 'hat',
  'haben', 'hatte', 'hatten', 'kann', 'können', 'konnte', 'muss', 'müssen', 'soll', 'sollen', 'will',
  'wollen', 'darf', 'dürfen', 'hier', 'dort', 'dann', 'denn', 'weil', 'schon', 'mal', 'mehr', 'sehr',
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'your', 'with', 'that', 'this', 'from', 'have',
  'has', 'had', 'was', 'were', 'will', 'would', 'can', 'could', 'should', 'they', 'them', 'their',
  'there', 'here', 'what', 'when', 'where', 'which', 'who', 'how', 'why', 'all', 'any', 'some', 'just',
  'like', 'into', 'about', 'than', 'then', 'also', 'been', 'being', 'more', 'most', 'very', 'too',
  'ich', 'bin', 'bist', 'sind', 'war', 'waren', 'gewesen', 'habe', 'hast', 'habt', 'mein', 'meine',
  'dein', 'deine', 'uns', 'euch', 'mir', 'mich', 'dich', 'dir', 'ihm', 'ihn', 'ihnen', 'ihre', 'ihren',
  'deinem', 'deinen', 'deiner', 'meinem', 'meinen', 'meiner', 'dieser', 'diese', 'dieses', 'diesen',
  'jeder', 'jede', 'jedes', 'alle', 'allem', 'allen', 'aller', 'viel', 'viele', 'vielen', 'gerade',
  'jetzt', 'immer', 'wieder', 'doch', 'wohl', 'eben', 'halt', 'echt', 'ganz', 'schon', 'selbst',
  'http', 'https', 'www', 'com', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'tenor',
]);

router.get('/insights', async (req, res, next) => {
  try {
    const query = overviewQuery.parse(req.query);
    const parsedRange = query.range !== undefined ? parseInt(query.range, 10) : NaN;
    const days = !Number.isNaN(parsedRange)
      ? Math.min(Math.max(parsedRange, 1), 365)
      : query.days;
    const startSec = Math.floor((Date.now() - days * 24 * 3600 * 1000) / 1000);

    const hourlyRows = db.all(sql`
      SELECT CAST(strftime('%H', created_at, 'unixepoch') AS INTEGER) AS hour, COUNT(*) AS count
      FROM messages WHERE created_at >= ${startSec}
      GROUP BY hour ORDER BY hour
    `) as Array<{ hour: number; count: number }>;
    const hourlyMap = new Map(hourlyRows.map((r) => [Number(r.hour), Number(r.count)]));
    const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, count: hourlyMap.get(hour) ?? 0 }));

    const dailyRows = db.all(sql`
      SELECT strftime('%Y-%m-%d', created_at, 'unixepoch') AS day, COUNT(*) AS count
      FROM messages WHERE created_at >= ${startSec}
      GROUP BY day ORDER BY day ASC
    `) as Array<{ day: string; count: number }>;
    const daily = dailyRows.map((r) => ({ day: r.day, count: Number(r.count) }));

    const monthlyRows = db.all(sql`
      SELECT strftime('%Y-%m', created_at, 'unixepoch') AS month, COUNT(*) AS count
      FROM messages WHERE created_at >= ${startSec}
      GROUP BY month ORDER BY month ASC
    `) as Array<{ month: string; count: number }>;
    const monthly = monthlyRows.map((r) => ({ month: r.month, count: Number(r.count) }));

    const heatRows = db.all(sql`
      SELECT CAST(strftime('%w', created_at, 'unixepoch') AS INTEGER) AS weekday,
             CAST(strftime('%H', created_at, 'unixepoch') AS INTEGER) AS hour,
             COUNT(*) AS count
      FROM messages WHERE created_at >= ${startSec}
      GROUP BY weekday, hour
    `) as Array<{ weekday: number; hour: number; count: number }>;
    const heatMap = new Map(heatRows.map((r) => [`${r.weekday}:${r.hour}`, Number(r.count)]));
    const heatmap: Array<{ weekday: number; hour: number; count: number }> = [];
    for (let weekday = 0; weekday < 7; weekday++) {
      for (let hour = 0; hour < 24; hour++) {
        heatmap.push({ weekday, hour, count: heatMap.get(`${weekday}:${hour}`) ?? 0 });
      }
    }

    const wordCounts = new Map<string, number>();
    const emojiCounts = new Map<string, number>();
    const contentRows = db.all(sql`
      SELECT content FROM messages
      WHERE created_at >= ${startSec} AND content IS NOT NULL AND length(content) > 0
      LIMIT 50000
    `) as Array<{ content: string }>;
    const emojiRegex = /\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*/gu;
    for (const row of contentRows) {
      const text = String(row.content ?? '');
      const withoutUrls = text.replace(/https?:\/\/\S+/gi, ' ');
      for (const match of withoutUrls.matchAll(emojiRegex)) {
        const emoji = match[0];
        emojiCounts.set(emoji, (emojiCounts.get(emoji) ?? 0) + 1);
      }
      const words = withoutUrls.toLowerCase().match(/[\p{L}\p{N}_]{3,}/gu) ?? [];
      for (const word of words) {
        if (STOP_WORDS.has(word)) continue;
        if (/^\d+$/.test(word)) continue;
        wordCounts.set(word, (wordCounts.get(word) ?? 0) + 1);
      }
    }
    const topWords = [...wordCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 50)
      .map(([word, count]) => ({ word, count }));
    const topEmojis = [...emojiCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 30)
      .map(([emoji, count]) => ({ emoji, count }));

    const guildRows = db.all(sql`
      SELECT m.guild_id AS guildId, COALESCE(g.name, 'Unbekannt') AS name, COUNT(*) AS count
      FROM messages m LEFT JOIN guilds g ON g.id = m.guild_id
      WHERE m.created_at >= ${startSec} AND m.guild_id IS NOT NULL
      GROUP BY m.guild_id ORDER BY count DESC
    `) as Array<{ guildId: string; name: string; count: number }>;
    const guilds = guildRows.map((r) => ({ guildId: r.guildId, name: r.name, count: Number(r.count) }));

    res.json({
      data: {
        periodDays: days,
        hourly,
        daily,
        monthly,
        heatmap,
        topWords,
        topEmojis,
        guilds,
      },
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: err.errors });
      return;
    }
    logger.error(err, 'Failed to fetch insights stats');
    next(err);
  }
});

router.get('/guild/:id', async (req, res, next) => {
  try {
    const stats = getGuildStats(req.params.id);
    res.json(stats);
  } catch (err) {
    next(err);
  }
});

export default router;
