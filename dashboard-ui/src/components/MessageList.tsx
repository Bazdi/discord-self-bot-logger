import { Fragment } from 'react';
import { MessageCard } from './MessageCard';
import type { Message } from '../types/message';
import { formatDateKey, formatDayLabel, parseTimestamp, timestampMs } from '../utils/datetime';

export const GROUP_WINDOW_MS = 5 * 60 * 1000;

export function shouldGroupMessages(
  previous: Message,
  current: Message,
  windowMs: number = GROUP_WINDOW_MS
): boolean {
  if (!previous || !current) return false;
  if (previous.authorId !== current.authorId) return false;
  if (previous.channelId !== current.channelId) return false;
  if (current.replyToId) return false;
  if (previous.deletedAt || current.deletedAt) return false;

  const prevDate = parseTimestamp(previous.createdAt);
  const currDate = parseTimestamp(current.createdAt);
  if (!prevDate || !currDate) return false;
  if (formatDateKey(prevDate) !== formatDateKey(currDate)) return false;

  return Math.abs(prevDate.getTime() - currDate.getTime()) <= windowMs;
}

interface MessageListProps {
  messages: Message[];
  liveIds?: Set<string>;
  compact?: boolean;
  detailLink?: boolean;
  groupWindowMs?: number;
  className?: string;
}

export function MessageList({
  messages,
  liveIds,
  compact = false,
  detailLink = true,
  groupWindowMs = GROUP_WINDOW_MS,
  className,
}: MessageListProps) {
  if (messages.length === 0) return null;

  return (
    <div className={className}>
      {messages.map((message, index) => {
        const previous = index > 0 ? messages[index - 1] : null;
        const currentDate = parseTimestamp(message.createdAt);
        const previousDate = previous ? parseTimestamp(previous.createdAt) : null;
        const currentDay = currentDate ? formatDateKey(currentDate) : null;
        const previousDay = previousDate ? formatDateKey(previousDate) : null;
        const showDaySeparator = Boolean(currentDate) && (!previous || currentDay !== previousDay);
        const grouped =
          Boolean(previous) &&
          !showDaySeparator &&
          shouldGroupMessages(previous as Message, message, groupWindowMs);

        return (
          <Fragment key={message.id}>
            {showDaySeparator && currentDate ? <DaySeparator date={currentDate} /> : null}
            <MessageCard
              message={message}
              compact={compact}
              grouped={grouped}
              isLive={liveIds?.has(message.id) ?? false}
              detailLink={detailLink}
            />
          </Fragment>
        );
      })}
    </div>
  );
}

function DaySeparator({ date }: { date: Date }) {
  const label = formatDayLabel(date);
  return (
    <div className="relative my-3 flex items-center" role="separator" aria-label={label}>
      <div className="h-px flex-1 bg-border" />
      <span className="mx-3 rounded-full border bg-card px-3 py-0.5 text-[11px] font-medium text-muted-foreground shadow-sm">
        {label}
      </span>
      <div className="h-px flex-1 bg-border" />
    </div>
  );
}

export function lastMessageTimestamp(messages: Message[]): number {
  return messages.reduce((max, message) => Math.max(max, timestampMs(message.createdAt)), 0);
}
