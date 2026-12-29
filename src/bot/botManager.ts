import type { Client as SelfbotClient } from 'discord.js-selfbot-v13';
import { config } from '@/config/loader.js';
import { getSecret } from '@/config/secrets.js';
import { logger } from '@/utils/logger.js';
import {
  createSelfbotClient,
  setSelfbotClient,
  registerClientEvents,
} from '@/bot/client.js';
import { startPresencePoller } from '@/services/presencePoller.js';
import { runCatchUp } from '@/services/catchUp.js';
import { updateStatus } from '@/services/status.js';
import { notifyTelegram } from '@/services/telegram.js';

type BotKind = 'selfbot' | 'official';

const activeClients = new Set<any>();
const stopFns = new Set<() => void>();
let managerStopped = false;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function computeBackoffDelay(attempt: number): number {
  const cfg = config.bot.reconnect;
  const base = Math.min(cfg.maxDelayMs, cfg.initialDelayMs * Math.pow(cfg.multiplier, Math.max(0, attempt - 1)));
  const jitter = base * cfg.jitter * (Math.random() * 2 - 1);
  return Math.max(250, Math.round(base + jitter));
}

function getTokenFor(kind: BotKind): string | undefined {
  if (kind === 'official') {
    return getSecret('discordBotToken');
  }
  return config.token || getSecret('discordToken');
}

async function createOfficialClient(): Promise<any> {
  let mod: any;
  try {
    const moduleName = 'discord.js';
    mod = await import(moduleName);
  } catch (err) {
    throw new Error(
      'Official Discord bot mode requires the "discord.js" package. Install it with: npm install discord.js'
    );
  }
  const { Client, GatewayIntentBits, Partials } = mod;
  const intents = [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildPresences,
    GatewayIntentBits.GuildModeration,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.DirectMessageReactions,
  ].filter((value) => value !== undefined);
  const partials = [
    Partials.Message,
    Partials.Channel,
    Partials.Reaction,
    Partials.GuildMember,
    Partials.User,
  ].filter((value) => value !== undefined);
  const c = new Client({ intents, partials });
  registerClientEvents(c as any);
  return c;
}

function createClientWithEvents(kind: BotKind): any {
  if (kind === 'selfbot') {
    const c: SelfbotClient = createSelfbotClient();
    setSelfbotClient(c);
    registerClientEvents(c);
    return c;
  }
  return createOfficialClient();
}

async function runClientLoop(kind: BotKind): Promise<void> {
  let attempt = 0;
  let hadError = false;
  let stopPresence: (() => void) | undefined;

  while (!managerStopped) {
    const token = getTokenFor(kind);
    if (!token) {
      const message =
        kind === 'official'
          ? 'Official Discord bot token is not configured (set discordBotToken in storage/secrets.json or DISCORD_BOT_TOKEN).'
          : 'Discord token is not configured (set discordToken in storage/secrets.json or DISCORD_TOKEN).';
      updateStatus({ state: 'error', mode: config.bot.mode, lastError: message });
      logger.error(message);
      await notifyTelegram(`⚠️ Discord (${kind}) Fehler: ${message}`);
      if (!config.bot.reconnect.enabled) return;
      attempt++;
      const delay = computeBackoffDelay(attempt);
      updateStatus({ state: 'reconnecting', mode: config.bot.mode, attempt, nextRetryAt: Date.now() + delay, lastError: message });
      await sleep(delay);
      continue;
    }

    attempt++;
    updateStatus({
      state: attempt === 1 ? 'connecting' : 'reconnecting',
      mode: config.bot.mode,
      attempt,
      nextRetryAt: null,
    });

    let c: any;
    let disconnectResolve: (() => void) | undefined;
    let disconnectReject: ((err: Error) => void) | undefined;
    let watchdog: NodeJS.Timeout | undefined;

    try {
      c = await createClientWithEvents(kind);
      activeClients.add(c);
      c.on('error', (err: Error) => {
        logger.error({ err, kind }, 'Discord client error');
      });

      let readyTimer: NodeJS.Timeout | undefined;
      const readyPromise = new Promise<void>((resolve, reject) => {
        readyTimer = setTimeout(() => reject(new Error('Timed out waiting for ready event')), 60000);
        readyTimer.unref?.();
        c.once('ready', () => {
          if (readyTimer) clearTimeout(readyTimer);
          resolve();
        });
        c.once('invalidated', () => {
          if (readyTimer) clearTimeout(readyTimer);
          reject(new Error('Client was invalidated before ready'));
        });
      });

      try {
        await Promise.all([c.login(token), readyPromise]);
      } finally {
        if (readyTimer) clearTimeout(readyTimer);
      }

      if (managerStopped) break;

      attempt = 0;
      updateStatus({
        state: 'connected',
        mode: config.bot.mode,
        connectedAt: Date.now(),
        lastError: null,
        attempt: 0,
        nextRetryAt: null,
      });
      logger.info({ kind, user: c.user?.tag }, 'Discord client connected');

      if (hadError) {
        await notifyTelegram(`✅ Discord (${kind}) wieder verbunden als ${c.user?.tag ?? 'unbekannt'}.`, {
          force: true,
        });
        hadError = false;
      }

      if (kind === 'selfbot' && config.logging.presence.enabled) {
        try {
          stopPresence = startPresencePoller(c, { immediate: true });
        } catch (err) {
          logger.warn({ err }, 'Failed to start presence poller');
        }
      }

      runCatchUp(c).catch((err) => logger.warn({ err }, '[catchup] Failed'));

      const disconnected = new Promise<never>((_resolve, reject) => {
        disconnectReject = reject;
        let handled = false;
        const onDisconnect = (reason: string) => {
          if (handled) return;
          handled = true;
          reject(new Error(reason));
        };
        c.once('shardDisconnect', (event: { code?: number; reason?: string } | undefined, id: number) => {
          const detail = event ? ` (code ${event.code ?? '?'}${event.reason ? `: ${event.reason}` : ''})` : '';
          onDisconnect(`Shard ${id} disconnected${detail}`);
        });
        c.once('invalidated', () => onDisconnect('Session invalidated'));
        c.once('disconnect', () => onDisconnect('Disconnected'));
        disconnectResolve = () => onDisconnect('Disconnected by manager');
        // Safety net in case the underlying library does not emit a disconnect event.
        watchdog = setInterval(() => {
          try {
            if (typeof c.isReady === 'function' && !c.isReady()) {
              onDisconnect('Client is no longer ready');
            }
          } catch {
            // ignore
          }
        }, 15000);
        watchdog.unref?.();
      });

      await disconnected;
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      const isAuthFailure = /token|401|login|unauthorized/i.test(error.message);
      logger.error({ kind, attempt, err: error, isAuthFailure }, 'Discord connection failed');

      updateStatus({
        state: 'disconnected',
        mode: config.bot.mode,
        connectedAt: null,
        lastError: error.message,
        attempt,
      });
      hadError = true;
      await notifyTelegram(`⚠️ Discord (${kind}) Verbindungsfehler: ${error.message}`);

      if (managerStopped || !config.bot.reconnect.enabled) break;
      const delay = computeBackoffDelay(attempt);
      updateStatus({
        state: 'reconnecting',
        mode: config.bot.mode,
        attempt,
        nextRetryAt: Date.now() + delay,
        lastError: error.message,
      });
      logger.info({ kind, attempt, delayMs: delay }, 'Reconnecting to Discord after backoff');
      await sleep(delay);
    } finally {
      if (watchdog) clearInterval(watchdog);
      if (stopPresence) {
        try {
          stopPresence();
        } catch {
          // ignore
        }
        stopPresence = undefined;
      }
      if (c) {
        activeClients.delete(c);
        try {
          c.removeAllListeners();
          c.destroy();
        } catch {
          // ignore
        }
      }
    }
  }
}

export function startBotManager(): () => void {
  managerStopped = false;
  const mode = config.bot.mode;
  updateStatus({ state: 'starting', mode, startedAt: Date.now() });

  const kinds: BotKind[] = mode === 'both' ? ['selfbot', 'official'] : [mode];
  for (const kind of kinds) {
    runClientLoop(kind).catch((err) => {
      logger.error({ err, kind }, 'Bot manager loop crashed');
      updateStatus({ state: 'error', mode, lastError: err instanceof Error ? err.message : String(err) });
    });
  }

  const stop = () => {
    managerStopped = true;
    for (const fn of stopFns) {
      try {
        fn();
      } catch {
        // ignore
      }
    }
    stopFns.clear();
    for (const c of activeClients) {
      try {
        c.destroy();
      } catch {
        // ignore
      }
    }
    activeClients.clear();
    updateStatus({ state: 'disabled', mode, connectedAt: null }, false);
  };
  stopFns.add(stop);
  return stop;
}

export function stopBotManager(): void {
  managerStopped = true;
  for (const fn of stopFns) {
    try {
      fn();
    } catch {
      // ignore
    }
  }
  stopFns.clear();
  for (const c of activeClients) {
    try {
      c.destroy();
    } catch {
      // ignore
    }
  }
  activeClients.clear();
}
