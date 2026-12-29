import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Edit3, Paperclip, Reply, Sticker } from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { cn, normalizeHexColor } from '@/lib/utils';
import {
  formatDateAndTime,
  formatTime,
  parseTimestamp,
} from '../utils/datetime';
import { AttachmentPreview } from './AttachmentPreview';
import type { Message, MessageAttachment } from '../types/message';

interface MessageCardProps {
  message: Message;
  compact?: boolean;
  isLive?: boolean;
  grouped?: boolean;
  detailLink?: boolean;
  className?: string;
}

function parseStickerLinks(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function parseEmbeds(value: string | null | undefined): unknown[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function getAttachments(message: Message): MessageAttachment[] {
  if (Array.isArray(message.attachments)) return message.attachments;
  return [];
}

export function MessageCard({
  message,
  compact = false,
  isLive = false,
  grouped = false,
  detailLink = true,
  className,
}: MessageCardProps) {
  const createdDate = parseTimestamp(message.createdAt);
  const timestampLabel = formatDateAndTime(message.createdAt);
  const edited = !!message.editedAt;
  const deleted = !!message.deletedAt;
  const roleColor = normalizeHexColor(message.author?.roleColor);
  const authorName = message.author?.username ?? message.authorId;
  const attachments = getAttachments(message);

  const stickerLinks = useMemo(() => parseStickerLinks(message.stickerLinks), [message.stickerLinks]);
  const embeds = useMemo(() => parseEmbeds(message.embedsJson), [message.embedsJson]);

  const hasContent = typeof message.content === 'string' && message.content.length > 0;
  const showEmptyPlaceholder = !hasContent && attachments.length === 0 && stickerLinks.length === 0;

  const badges = (
    <>
      {edited && (
        <Badge variant="secondary" className="gap-1 rounded-md px-1.5 py-0 text-[10px]">
          <Edit3 className="size-3" />
          edited
        </Badge>
      )}
      {deleted && (
        <Badge variant="destructive" className="rounded-md px-1.5 py-0 text-[10px]">
          deleted
        </Badge>
      )}
      {message.replyToId && (
        <Badge variant="outline" className="gap-1 rounded-md px-1.5 py-0 text-[10px]">
          <Reply className="size-3" />
          reply
        </Badge>
      )}
    </>
  );

  const avatar = (
    <Link to={`/users/${message.authorId}`} className="shrink-0" aria-label={`View ${authorName}`}>
      <Avatar className={compact ? 'size-8' : 'size-10'}>
        <AvatarImage src={message.author?.avatarUrl ?? undefined} alt={authorName} />
        <AvatarFallback
          className="bg-primary/10 text-sm font-semibold text-primary"
          style={
            roleColor
              ? { backgroundColor: `${roleColor}22`, color: roleColor }
              : undefined
          }
        >
          {authorName.charAt(0).toUpperCase()}
        </AvatarFallback>
      </Avatar>
    </Link>
  );

  return (
    <div
      data-message-id={message.id}
      className={cn(
        'group relative min-w-0 transition-colors',
        grouped ? 'rounded-lg hover:bg-accent/25' : 'rounded-xl border bg-card/70 hover:bg-accent/20',
        isLive && 'animate-slide-up border-primary/30 bg-primary/5',
        deleted && 'opacity-60',
        compact && !grouped && 'rounded-lg',
        className
      )}
    >
      {grouped && createdDate ? (
        <span
          className="pointer-events-none absolute left-2 top-1 hidden text-[10px] leading-5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 sm:block"
          title={timestampLabel}
        >
          {formatTime(message.createdAt)}
        </span>
      ) : null}

      <div
        className={cn(
          'flex min-w-0 gap-3',
          compact ? 'px-3 py-2' : grouped ? 'px-3 py-1 sm:px-4' : 'px-3 py-3 sm:px-4 sm:py-3.5'
        )}
      >
        {grouped ? (
          <div className="hidden w-10 shrink-0 sm:block" aria-hidden="true" />
        ) : (
          avatar
        )}

        <div className="min-w-0 flex-1">
          {!grouped ? (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Link
                to={`/users/${message.authorId}`}
                className="max-w-full truncate text-sm font-semibold text-foreground hover:underline"
                style={roleColor ? { color: roleColor } : undefined}
              >
                {authorName}
              </Link>
              <span
                className="text-[11px] text-muted-foreground"
                title={timestampLabel}
              >
                {compact ? timestampLabel : formatTime(message.createdAt)}
              </span>
              {badges}
            </div>
          ) : null}

          {hasContent ? (
            <div
              className={cn(
                'whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground',
                !grouped && 'mt-0.5'
              )}
            >
              {message.content}
            </div>
          ) : null}

          {showEmptyPlaceholder ? (
            <div className={cn('text-sm italic text-muted-foreground', !grouped && 'mt-0.5')}>
              No content
            </div>
          ) : null}

          {attachments.length > 0 ? (
            <AttachmentPreview attachments={attachments} variant="message" />
          ) : null}

          {stickerLinks.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2">
              {stickerLinks.map((link, index) => (
                <a
                  key={`${link}-${index}`}
                  href={link.match(/\(([^)]+)\)/)?.[1] ?? '#'}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                >
                  <Sticker className="size-3" />
                  {link.match(/\[([^\]]+)\]/)?.[1] ?? 'Sticker'}
                </a>
              ))}
            </div>
          )}

          {embeds.length > 0 && (
            <div className="mt-2 inline-flex items-center gap-1 rounded-md border bg-muted/40 px-2 py-1 text-[10px] text-muted-foreground">
              <Paperclip className="size-3" />
              {embeds.length} embed{embeds.length > 1 ? 's' : ''}
            </div>
          )}

          {grouped && (edited || deleted || message.replyToId) ? (
            <div className="mt-1 flex flex-wrap items-center gap-1.5">{badges}</div>
          ) : null}

          {detailLink ? (
            <div
              className={cn(
                'mt-1 flex items-center gap-3',
                grouped &&
                  'opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100'
              )}
            >
              <Link
                to={`/messages/${message.id}`}
                className="text-[10px] text-muted-foreground transition-colors hover:text-primary"
              >
                View detail
              </Link>
              {message.channelName ? (
                <span className="truncate text-[10px] text-muted-foreground">
                  #{message.channelName}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export default MessageCard;
