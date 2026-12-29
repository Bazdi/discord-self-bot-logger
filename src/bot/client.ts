import { Client } from 'djs-selfbot-v13';
import { config } from '@/config/loader.js';
import { logger } from '@/utils/logger.js';
import { registerEvents } from './events/index.js';
import { enrichGuild } from '@/services/enricher.js';

/**
 * Create a fresh selfbot client with guild-enrichment on ready. A new instance
 * is created for every reconnect attempt so the underlying WebSocket state is
 * always clean.
 */
export function createSelfbotClient(): Client {
  const botCfg = config?.bot;
  const c = new Client({
    intents: [],
    device: botCfg?.device ?? 'chrome',
    secure: botCfg?.secureBuild ?? true,
    restart: botCfg?.restartOnNewBuild ?? true,
  } as ConstructorParameters<typeof Client>[0]);

  c.once('ready', () => {
    logger.info(`Bot logged in as ${c.user?.tag}`);
    logger.info(`Guild count: ${c.guilds.cache.size}`);

    const guildList = c.guilds.cache.map((g) => ({
      id: g.id,
      name: g.name,
      icon: g.iconURL(),
      memberCount: g.memberCount,
    }));
    logger.info({ guilds: guildList }, 'Guild discovery list');

    const allowedGuilds = config.logging.guilds;
    for (const g of c.guilds.cache.values()) {
      if (allowedGuilds.length > 0 && !allowedGuilds.includes(g.id)) {
        continue;
      }
      enrichGuild({
        id: g.id,
        name: g.name,
        iconURL: g.iconURL.bind(g) as any,
        ownerId: g.ownerId,
        memberCount: g.memberCount,
        joinedAt: g.joinedAt,
      });
    }
  });

  return c;
}

/** Live singleton used by history backfill and presence polling. */
export let client: Client = createSelfbotClient();

export function setSelfbotClient(next: Client): void {
  client = next;
}

export function registerClientEvents(c: Client): void {
  registerEvents(c);
}
