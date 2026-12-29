import { z } from 'zod';

/* ------------------------------------------------------------------ */
/*  Config Schema                                                     */
/* ------------------------------------------------------------------ */

const reconnectSchema = z.object({
  enabled: z.boolean().default(true),
  initialDelayMs: z.number().int().min(500).default(2000),
  maxDelayMs: z.number().int().min(1000).default(300000),
  multiplier: z.number().min(1).max(10).default(1.8),
  jitter: z.number().min(0).max(1).default(0.2),
}).default({});

export const configSchema = z.object({
  /** Discord user token (prefer secrets file / environment) */
  token: z.string().optional(),

  /** Pino log level */
  logLevel: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),

  logging: z.object({
    /** Guild IDs to monitor (empty = discovery mode, no logging) */
    guilds: z.array(z.coerce.string()).default([]),

    /** Opt-in to DM logging (default false for privacy) */
    logDirectMessages: z.boolean().default(false),

    /** Event categories to capture */
    events: z.object({
      messages: z.boolean().default(true),
      messageEdits: z.boolean().default(true),
      messageDeletes: z.boolean().default(true),
      reactions: z.boolean().default(true),
      members: z.boolean().default(true),
      voice: z.boolean().default(true),
      guildChanges: z.boolean().default(true),
      channelChanges: z.boolean().default(true),
      roleChanges: z.boolean().default(true),
      threads: z.boolean().default(true),
      attachments: z.boolean().default(true),
    }).default({}),

    /** Retention in days (0 disables purging) */
    retentionDays: z.number().int().min(0).default(365),

    /** History backfill — mass-fetch past messages */
    backfill: z.object({
      perRequest: z.number().int().min(1).max(100).default(100),
      delayMs: z.number().int().min(0).default(1500),
    }).default({}),

    /** Fetch messages missed while disconnected */
    catchUp: z.object({
      enabled: z.boolean().default(true),
      perChannelLimit: z.number().int().min(1).max(500).default(100),
      maxAgeHours: z.number().min(1).max(720).default(72),
    }).default({}),

    /** Presence subscription settings */
    presence: z.object({
      enabled: z.boolean().default(true),
      intervalSeconds: z.number().int().min(10).default(60),
      maxSubscriptionUsers: z.number().int().min(1).default(300),
    }).default({}),

    /** User IDs to watch for presence (empty = log all users in tracked guilds) */
    watchUsers: z.array(z.string()).default([]),

    /** Channel IDs to watch for changes (empty = log all channels in tracked guilds) */
    watchChannels: z.array(z.string()).default([]),

    /** Attachment download & compression */
    attachments: z.object({
      enabled: z.boolean().default(true),
      maxSizeMb: z.number().positive().default(25),
      path: z.string().default('./storage/attachments'),
      /** Also store non-image files (video, audio, documents) for preview/download */
      downloadMedia: z.boolean().default(true),
      compression: z.object({
        enabled: z.boolean().default(true),
        quality: z.number().int().min(0).max(100).default(80),
        maxWidth: z.number().int().positive().default(1920),
        maxHeight: z.number().int().positive().default(1080),
        format: z.enum(['webp', 'jpeg', 'png']).default('webp'),
        stripMetadata: z.boolean().default(true),
      }).default({}),
    }).default({}),
  }).default({}),

  /** Bot transport / reconnect behaviour */
  bot: z.object({
    mode: z.enum(['selfbot', 'official', 'both']).default('selfbot'),
    device: z.enum(['chrome', 'firefox', 'safari', 'opera', 'desktop', 'android', 'ios', 'ps5', 'xbox', 'vr']).default('chrome'),
    secureBuild: z.boolean().default(true),
    restartOnNewBuild: z.boolean().default(true),
    reconnect: reconnectSchema,
  }).default({}),

  /** Dashboard settings */
  dashboard: z.object({
    host: z.string().default('127.0.0.1'),
    port: z.number().int().positive().default(3333),
    /** Optional bearer token; when set, the dashboard API and WebSocket require it. */
    authToken: z.string().optional(),
    auth: z.object({
      enabled: z.boolean().default(false),
      username: z.string().default('admin'),
      passwordFile: z.string().optional(),
      sessionTtlHours: z.number().min(1).max(24 * 30).default(24),
      cookieSecure: z.boolean().default(false),
      require2fa: z.boolean().default(false),
    }).default({}),
    tls: z.object({
      enabled: z.boolean().default(false),
      certFile: z.string().optional(),
      keyFile: z.string().optional(),
    }).default({}),
  }).default({}),

  /** Telegram connection-failure notifications */
  notifications: z.object({
    telegram: z.object({
      enabled: z.boolean().default(false),
      chatId: z.string().optional(),
      minIntervalSeconds: z.number().int().min(0).default(60),
    }).default({}),
  }).default({}),

  /** Encrypted restic backups to Jottacloud (via rclone) */
  backup: z.object({
    enabled: z.boolean().default(false),
    repository: z.string().default('rclone:jotta:prohosting-discord-logger'),
    intervalHours: z.number().min(1).default(24),
    keepDaily: z.number().int().min(0).default(7),
    keepWeekly: z.number().int().min(0).default(4),
    keepMonthly: z.number().int().min(0).default(6),
    includeAttachments: z.boolean().default(true),
    rcloneConfig: z.string().optional(),
    resticBinary: z.string().default('restic'),
    rcloneBinary: z.string().default('rclone'),
  }).default({}),

  /** Database maintenance */
  maintenance: z.object({
    optimizeIntervalHours: z.number().min(1).default(24),
    /** Automatically run a full VACUUM on the scheduled maintenance run (blocks the event loop while running). */
    autoVacuum: z.boolean().default(false),
  }).default({}),

  /** Database settings */
  database: z.object({
    path: z.string().default('./storage/logs.db'),
    wal: z.boolean().default(true),
  }).default({}),
});

export type Config = z.infer<typeof configSchema>;
