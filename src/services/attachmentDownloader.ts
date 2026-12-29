import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { createWriteStream } from 'node:fs';
import type { Readable } from 'node:stream';
import http from 'node:http';
import https from 'node:https';
import { URL } from 'node:url';
import sharp from 'sharp';
import PQueue from 'p-queue';
import { db } from '@/database/index.js';
import { sql } from 'drizzle-orm';
import { logger } from '@/utils/logger.js';
import { config } from '@/config/loader.js';

function request(
  urlStr: string,
  options: http.RequestOptions,
  maxRedirects: number
): Promise<{ response: http.IncomingMessage; url: string }> {
  return new Promise((resolve, reject) => {
    const url = new URL(urlStr);
    const client = url.protocol === 'https:' ? https : http;
    const req = client.request(url, options, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        if (maxRedirects <= 0) {
          res.resume();
          reject(new Error('Too many redirects'));
          return;
        }
        const redirectUrl = new URL(res.headers.location, url).toString();
        res.resume();
        resolve(request(redirectUrl, options, maxRedirects - 1));
        return;
      }
      resolve({ response: res, url: urlStr });
    });
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Request timeout'));
    });
    if (options.timeout) {
      req.setTimeout(options.timeout);
    }
    req.end();
  });
}

async function httpHead(
  url: string,
  options: { timeout?: number; maxRedirects?: number; headers?: http.OutgoingHttpHeaders } = {}
): Promise<{ headers: http.IncomingHttpHeaders }> {
  const { response } = await request(url, { method: 'HEAD', headers: options.headers, timeout: options.timeout }, options.maxRedirects ?? 5);
  if (!response.statusCode || response.statusCode < 200 || response.statusCode >= 300) {
    response.resume();
    throw new Error(`HEAD request failed with status ${response.statusCode ?? 'unknown'}`);
  }
  return { headers: response.headers };
}

async function httpGetStream(
  url: string,
  options: { timeout?: number; maxRedirects?: number; headers?: http.OutgoingHttpHeaders } = {}
): Promise<{ data: Readable }> {
  const { response } = await request(url, { method: 'GET', headers: options.headers, timeout: options.timeout }, options.maxRedirects ?? 5);
  if (!response.statusCode || response.statusCode < 200 || response.statusCode >= 300) {
    response.resume();
    throw new Error(`GET request failed with status ${response.statusCode ?? 'unknown'}`);
  }
  return { data: response as Readable };
}

async function hashFile(filePath: string): Promise<string> {
  const hash = crypto.createHash('sha256');
  await new Promise<void>((resolve, reject) => {
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve());
    stream.on('error', reject);
  });
  return hash.digest('hex');
}

function safeExtension(attachment: Attachment, contentType: string | null | undefined): string {
  const fromName = attachment.name ? path.extname(attachment.name).replace(/^\./, '') : '';
  if (fromName && /^[a-zA-Z0-9]{1,8}$/.test(fromName)) return fromName.toLowerCase();
  const map: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'video/quicktime': 'mov',
    'audio/mpeg': 'mp3',
    'audio/ogg': 'ogg',
    'audio/wav': 'wav',
    'audio/webm': 'weba',
    'application/pdf': 'pdf',
  };
  if (contentType && map[contentType]) return map[contentType];
  const sub = contentType?.split('/')[1];
  if (sub && /^[a-zA-Z0-9]{1,8}$/.test(sub)) return sub;
  return 'bin';
}

export interface Attachment {
  id: string;
  url: string;
  proxyURL?: string | null;
  size: number;
  contentType?: string | null;
  width?: number | null;
  height?: number | null;
  name?: string | null;
}

export const queue = new PQueue({ concurrency: 3 });

/** Always persists attachment metadata, even if the binary is not downloaded. */
export function recordAttachmentMetadata(
  attachment: Attachment,
  messageId: string
): void {
  try {
    db.run(sql`
      INSERT INTO attachments (id, message_id, file_name, original_url, original_size_bytes, content_type, local_path, compressed_size_bytes, width, height, created_at)
      VALUES (
        ${attachment.id}, ${messageId}, ${attachment.name ?? null}, ${attachment.url},
        ${attachment.size ?? null}, ${attachment.contentType ?? null}, NULL, NULL,
        ${attachment.width ?? null}, ${attachment.height ?? null}, ${Math.floor(Date.now() / 1000)}
      )
      ON CONFLICT(id) DO UPDATE SET
        original_url = excluded.original_url,
        file_name = excluded.file_name,
        original_size_bytes = excluded.original_size_bytes,
        content_type = excluded.content_type,
        width = COALESCE(excluded.width, attachments.width),
        height = COALESCE(excluded.height, attachments.height)
    `);
  } catch (err) {
    logger.warn({ attachmentId: attachment.id, err }, 'Failed to record attachment metadata');
  }
}

export interface RetryAttachmentsResult {
  attempted: number;
  stored: number;
  failed: number;
  remaining: number;
}

/**
 * Retry downloads for attachments whose metadata exists but no local file was stored
 * (e.g. older backfill runs that failed with a CDN error).
 */
export async function retryMissingAttachments(limit = 50): Promise<RetryAttachmentsResult> {
  const capped = Math.max(1, Math.min(Math.floor(Number(limit) || 50), 500));
  const maxBytes = config.logging.attachments.maxSizeMb * 1024 * 1024;
  const rows = db.all(sql`
    SELECT a.id, a.message_id, a.file_name, a.original_url, a.content_type,
           a.original_size_bytes, a.width, a.height, m.guild_id, m.channel_id
    FROM attachments a
    JOIN messages m ON m.id = a.message_id
    WHERE a.local_path IS NULL
      AND a.original_url IS NOT NULL
      AND m.guild_id IS NOT NULL
      AND (a.original_size_bytes IS NULL OR a.original_size_bytes <= ${maxBytes})
    ORDER BY a.created_at DESC
    LIMIT ${capped}
  `) as Array<Record<string, any>>;

  let stored = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      await downloadAttachment(
        {
          id: row.id,
          url: row.original_url,
          size: row.original_size_bytes ?? 0,
          contentType: row.content_type ?? null,
          width: row.width ?? null,
          height: row.height ?? null,
          name: row.file_name ?? null,
        },
        row.message_id,
        row.guild_id,
        row.channel_id
      );
    } catch (err) {
      logger.warn({ attachmentId: row.id, err }, 'Retry attachment download failed');
    }
    const after = db.get(sql`SELECT local_path FROM attachments WHERE id = ${row.id}`) as
      | { local_path: string | null }
      | undefined;
    if (after?.local_path) stored++;
    else failed++;
  }
  const remainingRow = db.get(sql`
    SELECT COUNT(*) AS c FROM attachments
    WHERE local_path IS NULL AND original_url IS NOT NULL
  `) as { c: number };
  return { attempted: rows.length, stored, failed, remaining: remainingRow?.c ?? 0 };
}

export async function downloadAttachment(
  attachment: Attachment,
  messageId: string,
  guildId: string,
  channelId: string
): Promise<void> {
  recordAttachmentMetadata(attachment, messageId);
  const cfg = config.logging.attachments;
  if (!cfg.enabled) return;

  const isImage = typeof attachment.contentType === 'string' && attachment.contentType.startsWith('image/');
  if (!isImage && !cfg.downloadMedia) {
    logger.debug({ attachmentId: attachment.id, contentType: attachment.contentType }, 'Skipping non-image attachment');
    return;
  }

  await queue.add(() => _downloadAttachment(attachment, messageId, guildId, channelId, isImage));
}

async function _downloadAttachment(
  attachment: Attachment,
  messageId: string,
  guildId: string,
  channelId: string,
  isImage: boolean
): Promise<void> {
  const maxRetries = 2;
  let lastError: Error | undefined;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      await attemptDownload(attachment, messageId, guildId, channelId, isImage);
      return;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      logger.warn(
        { attachmentId: attachment.id, attempt: attempt + 1, error: lastError.message },
        'Attachment download failed, retrying...'
      );
    }
  }

  logger.error(
    { attachmentId: attachment.id, error: lastError?.message },
    'Attachment download failed after all retries'
  );
  // Metadata row already exists so the original URL is preserved as a fallback.
}

async function attemptDownload(
  attachment: Attachment,
  messageId: string,
  guildId: string,
  channelId: string,
  isImage: boolean
): Promise<void> {
  const cfg = config.logging.attachments;
  const url = attachment.proxyURL || attachment.url;
  const maxBytes = cfg.maxSizeMb * 1024 * 1024;

  // HEAD may be unsupported by the CDN; treat failures as unknown size.
  try {
    const headResp = await httpHead(url, { timeout: 15000, maxRedirects: 5 });
    const contentLength = headResp.headers['content-length'];
    if (contentLength && parseInt(String(contentLength), 10) > maxBytes) {
      logger.warn({ attachmentId: attachment.id, contentLength, maxBytes }, 'Attachment exceeds max size, skipping');
      return;
    }
  } catch {
    // continue and rely on streaming size guard
  }

  const tmpDir = path.join(process.cwd(), 'storage', '.tmp');
  fs.mkdirSync(tmpDir, { recursive: true });
  const tempPath = path.join(tmpDir, `${attachment.id}.tmp`);

  const response = await httpGetStream(url, {
    timeout: 60000,
    maxRedirects: 5,
    // Some content types (e.g. application/x-msdos-program) make the Discord CDN
    // reject the request with 415 when echoed back as Accept; always accept anything.
    headers: { Accept: '*/*' },
  });

  let received = 0;
  response.data.on('data', (chunk: Buffer) => {
    received += chunk.length;
    if (received > maxBytes) {
      response.data.destroy(new Error('Attachment exceeds max size during download'));
    }
  });

  await pipeline(response.data, createWriteStream(tempPath));

  const outDir = path.join(process.cwd(), cfg.path, guildId, channelId, messageId);
  fs.mkdirSync(outDir, { recursive: true });

  let finalPath: string;
  let width: number | null = attachment.width ?? null;
  let height: number | null = attachment.height ?? null;
  let finalSize = 0;

  if (isImage) {
    const comp = cfg.compression;
    const ext = comp.format === 'jpeg' ? 'jpg' : comp.format;
    finalPath = path.join(outDir, `${attachment.id}.${ext}`);
    let transformed = false;
    if (comp.enabled) {
      try {
        let transformer = sharp(tempPath, { failOnError: false }).resize({
          width: comp.maxWidth,
          height: comp.maxHeight,
          fit: 'inside',
          withoutEnlargement: true,
        });
        if (comp.format === 'jpeg') transformer = transformer.jpeg({ quality: comp.quality, force: true });
        else if (comp.format === 'webp') transformer = transformer.webp({ quality: comp.quality, force: true });
        else transformer = transformer.png({ force: true });
        if (!comp.stripMetadata) transformer = transformer.withMetadata();
        await transformer.toFile(finalPath);
        transformed = true;
      } catch (err) {
        logger.warn({ attachmentId: attachment.id, err }, 'Image compression failed, storing original');
      }
    }
    if (!transformed) {
      finalPath = path.join(outDir, `${attachment.id}.${safeExtension(attachment, attachment.contentType)}`);
      fs.copyFileSync(tempPath, finalPath);
    }
    try {
      const meta = await sharp(finalPath).metadata();
      width = meta.width ?? width;
      height = meta.height ?? height;
    } catch {
      // ignore metadata read failure
    }
    try { fs.unlinkSync(tempPath); } catch { /* ignore */ }
  } else {
    const ext = safeExtension(attachment, attachment.contentType);
    finalPath = path.join(outDir, `${attachment.id}.${ext}`);
    try {
      fs.renameSync(tempPath, finalPath);
    } catch {
      fs.copyFileSync(tempPath, finalPath);
      try { fs.unlinkSync(tempPath); } catch { /* ignore */ }
    }
  }

  finalSize = fs.statSync(finalPath).size;
  const sha256 = await hashFile(finalPath);

  // Content-addressed deduplication: reuse an existing stored file with the same checksum.
  let storedPath = finalPath;
  let storedSize = finalSize;
  try {
    const existing = db.get(sql`
      SELECT local_path, compressed_size_bytes FROM attachments
      WHERE sha256 = ${sha256} AND local_path IS NOT NULL AND id != ${attachment.id}
      LIMIT 1
    `) as { local_path: string; compressed_size_bytes: number | null } | undefined;
    if (existing?.local_path && existing.local_path !== finalPath && fs.existsSync(existing.local_path)) {
      storedPath = existing.local_path;
      storedSize = existing.compressed_size_bytes ?? finalSize;
      try { fs.unlinkSync(finalPath); } catch { /* ignore */ }
      logger.debug({ attachmentId: attachment.id, sha256, existingPath: storedPath }, 'Deduplicated attachment by sha256');
    }
  } catch {
    // dedup lookup is best-effort
  }

  db.run(sql`
    INSERT INTO attachments (id, message_id, file_name, original_url, original_size_bytes, content_type, local_path, compressed_size_bytes, width, height, sha256, created_at)
    VALUES (
      ${attachment.id}, ${messageId}, ${attachment.name ?? null}, ${attachment.url},
      ${attachment.size ?? null}, ${attachment.contentType ?? null}, ${storedPath},
      ${storedSize}, ${width}, ${height}, ${sha256}, ${Math.floor(Date.now() / 1000)}
    )
    ON CONFLICT(id) DO UPDATE SET
      message_id = excluded.message_id,
      file_name = excluded.file_name,
      original_url = excluded.original_url,
      original_size_bytes = excluded.original_size_bytes,
      content_type = excluded.content_type,
      local_path = excluded.local_path,
      compressed_size_bytes = excluded.compressed_size_bytes,
      width = excluded.width,
      height = excluded.height,
      sha256 = excluded.sha256
  `);

  logger.info(
    { attachmentId: attachment.id, messageId, finalPath: storedPath, compressedSize: storedSize, sha256 },
    'Attachment stored'
  );
}
