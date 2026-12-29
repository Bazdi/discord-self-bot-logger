import type { MessageAttachment } from '../types/message';

export type AttachmentKind = 'image' | 'video' | 'audio' | 'file';

const IMAGE_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'avif', 'ico', 'tif', 'tiff',
]);
const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'mov', 'm4v', 'ogv', 'mkv', 'avi', 'mpeg', 'mpg']);
const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'ogg', 'oga', 'm4a', 'flac', 'aac', 'opus', 'weba', 'wma']);

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function normalizeAttachment(raw: unknown): MessageAttachment | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const idValue = r.id ?? r.attachmentId ?? r.attachment_id;
  if (idValue == null) return null;
  const id = String(idValue);
  if (!id) return null;

  return {
    id,
    fileName: stringOrNull(r.fileName ?? r.filename ?? r.file_name ?? r.name),
    contentType: stringOrNull(r.contentType ?? r.content_type ?? r.mimeType ?? r.mime_type ?? r.type),
    localPath: stringOrNull(r.localPath ?? r.local_path),
    originalUrl: stringOrNull(r.originalUrl ?? r.original_url ?? r.url),
    width: numberOrNull(r.width),
    height: numberOrNull(r.height),
    compressedSizeBytes: numberOrNull(r.compressedSizeBytes ?? r.compressed_size_bytes ?? r.size),
    originalSizeBytes: numberOrNull(r.originalSizeBytes ?? r.original_size_bytes ?? r.size),
    sha256: stringOrNull(r.sha256),
  };
}

export function normalizeAttachments(value: unknown): MessageAttachment[] {
  if (!Array.isArray(value)) return [];
  const result: MessageAttachment[] = [];
  for (const item of value) {
    const normalized = normalizeAttachment(item);
    if (normalized) result.push(normalized);
  }
  return result;
}

function getExtension(attachment: MessageAttachment): string {
  const name = attachment.fileName ?? '';
  const clean = name.split(/[?#]/)[0];
  const dot = clean.lastIndexOf('.');
  if (dot >= 0 && dot < clean.length - 1) {
    return clean.slice(dot + 1).toLowerCase();
  }
  if (attachment.originalUrl) {
    try {
      const url = new URL(attachment.originalUrl, window.location.origin);
      const pathname = url.pathname;
      const urlDot = pathname.lastIndexOf('.');
      if (urlDot >= 0) return pathname.slice(urlDot + 1).toLowerCase();
    } catch {
      // ignore malformed URL
    }
  }
  return '';
}

export function getAttachmentKind(attachment: MessageAttachment): AttachmentKind {
  const contentType = (attachment.contentType ?? '').toLowerCase();
  if (contentType.startsWith('image/')) return 'image';
  if (contentType.startsWith('video/')) return 'video';
  if (contentType.startsWith('audio/')) return 'audio';

  const ext = getExtension(attachment);
  if (IMAGE_EXTENSIONS.has(ext)) return 'image';
  if (VIDEO_EXTENSIONS.has(ext)) return 'video';
  if (AUDIO_EXTENSIONS.has(ext)) return 'audio';
  return 'file';
}

function withAuthToken(url: string): string {
  try {
    const token = localStorage.getItem('dsbl_auth_token');
    if (!token) return url;
    const separator = url.includes('?') ? '&' : '?';
    return `${url}${separator}token=${encodeURIComponent(token)}`;
  } catch {
    return url;
  }
}

/** Same-origin preview endpoint; adds the bearer token as a query param when token auth is in use. */
export function getAttachmentPreviewUrl(attachment: MessageAttachment): string {
  return withAuthToken(`/api/v1/attachments/${encodeURIComponent(attachment.id)}/preview`);
}

export function getAttachmentDownloadUrl(attachment: MessageAttachment): string {
  const original = attachment.originalUrl?.trim();
  if (original && /^https?:\/\//i.test(original)) return original;
  if (original && original.startsWith('/')) return withAuthToken(original);
  return getAttachmentPreviewUrl(attachment);
}

export function getAttachmentName(attachment: MessageAttachment): string {
  return attachment.fileName?.trim() || `attachment-${attachment.id}`;
}

export function formatFileSize(bytes?: number | null): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
