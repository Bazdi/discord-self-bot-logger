import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export interface AppSecrets {
  discordToken?: string;
  discordBotToken?: string;
  dashboardPassword?: string;
  dashboardPasswordHash?: string;
  dashboardSessionSecret?: string;
  telegramBotToken?: string;
  telegramChatId?: string;
  resticPassword?: string;
  rcloneConfig?: string;
}

const ENV_MAP: Record<keyof AppSecrets, string[]> = {
  discordToken: ['DISCORD_LOGGER_TOKEN', 'DISCORD_TOKEN'],
  discordBotToken: ['DISCORD_LOGGER_BOT_TOKEN', 'DISCORD_BOT_TOKEN'],
  dashboardPassword: ['DISCORD_LOGGER_DASHBOARD_PASSWORD'],
  dashboardPasswordHash: ['DISCORD_LOGGER_DASHBOARD_PASSWORD_HASH'],
  dashboardSessionSecret: ['DISCORD_LOGGER_SESSION_SECRET'],
  telegramBotToken: ['DISCORD_LOGGER_TELEGRAM_BOT_TOKEN', 'TELEGRAM_BOT_TOKEN'],
  telegramChatId: ['DISCORD_LOGGER_TELEGRAM_CHAT_ID', 'TELEGRAM_CHAT_ID'],
  resticPassword: ['DISCORD_LOGGER_RESTIC_PASSWORD', 'RESTIC_PASSWORD'],
  rcloneConfig: ['DISCORD_LOGGER_RCLONE_CONFIG'],
};

export function getSecretsPath(): string {
  return path.resolve(
    process.cwd(),
    process.env.DISCORD_LOGGER_SECRETS_FILE || './storage/secrets.json'
  );
}

function readSecretsFile(): AppSecrets {
  const file = getSecretsPath();
  if (!fs.existsSync(file)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    const result: AppSecrets = {};
    for (const key of Object.keys(ENV_MAP) as (keyof AppSecrets)[]) {
      const value = parsed[key];
      if (typeof value === 'string' && value.length > 0) result[key] = value;
    }
    return result;
  } catch {
    return {};
  }
}

/** Returns secrets from storage/secrets.json with environment variables taking precedence. */
export function getSecrets(): AppSecrets {
  const fileSecrets = readSecretsFile();
  const result: AppSecrets = { ...fileSecrets };
  for (const key of Object.keys(ENV_MAP) as (keyof AppSecrets)[]) {
    for (const envName of ENV_MAP[key]) {
      const value = process.env[envName];
      if (value && value.length > 0) {
        result[key] = value;
        break;
      }
    }
  }
  return result;
}

export function getSecret<K extends keyof AppSecrets>(key: K): string | undefined {
  return getSecrets()[key];
}

/** Persist a secret into the secrets file (avoiding config.yaml for credentials). */
export function saveSecret(key: keyof AppSecrets, value: string | undefined): void {
  const file = getSecretsPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let current: Record<string, unknown> = {};
  if (fs.existsSync(file)) {
    try {
      current = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    } catch {
      current = {};
    }
  }
  if (value === undefined || value === '') delete current[key];
  else current[key] = value;
  fs.writeFileSync(file, JSON.stringify(current, null, 2), { mode: 0o600 });
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    // best effort on platforms without POSIX permissions
  }
}

export function ensureSessionSecret(): string {
  const existing = getSecret('dashboardSessionSecret');
  if (existing && existing.length >= 32) return existing;
  const secret = crypto.randomBytes(48).toString('base64url');
  saveSecret('dashboardSessionSecret', secret);
  return secret;
}
