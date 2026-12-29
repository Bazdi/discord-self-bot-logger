import https from 'node:https';
import { config } from '@/config/loader.js';
import { getSecret } from '@/config/secrets.js';
import { logger } from '@/utils/logger.js';

let lastSentAt = 0;

function postTelegram(token: string, chatId: string, text: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      chat_id: chatId,
      text,
      disable_web_page_preview: true,
    });
    const req = https.request(
      {
        hostname: 'api.telegram.org',
        path: `/bot${token}/sendMessage`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
        },
        timeout: 10000,
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
            resolve();
          } else {
            reject(new Error(`Telegram API responded ${res.statusCode}: ${data.slice(0, 200)}`));
          }
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error('Telegram request timed out'));
    });
    req.write(body);
    req.end();
  });
}

/**
 * Send a Telegram notification about bot/backup failures. Notifications are
 * throttled by `notifications.telegram.minIntervalSeconds` to avoid spam during
 * repeated reconnect attempts.
 */
export async function notifyTelegram(message: string, options: { force?: boolean } = {}): Promise<boolean> {
  const cfg = config.notifications.telegram;
  if (!cfg.enabled) return false;

  const token = getSecret('telegramBotToken');
  const chatId = cfg.chatId || getSecret('telegramChatId');
  if (!token || !chatId) {
    logger.warn('Telegram notifications enabled but bot token or chat id is missing');
    return false;
  }

  const now = Date.now();
  const minIntervalMs = Math.max(0, cfg.minIntervalSeconds) * 1000;
  if (!options.force && lastSentAt && now - lastSentAt < minIntervalMs) {
    return false;
  }

  try {
    await postTelegram(token, chatId, message);
    lastSentAt = now;
    return true;
  } catch (err) {
    logger.warn({ err }, 'Failed to send Telegram notification');
    return false;
  }
}
