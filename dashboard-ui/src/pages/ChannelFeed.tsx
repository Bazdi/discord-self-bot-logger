import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  FileText,
  LayoutList,
  Loader2,
  Paperclip,
  Pencil,
  RefreshCw,
  Smile,
  Trash2,
} from 'lucide-react';
import apiClient, { getApiErrorMessage } from '../api/client';
import { DayCalendar } from '../components/DayCalendar';
import { MessageList } from '../components/MessageList';
import { TypingIndicator } from '../components/TypingIndicator';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useChannelSocket, type LiveMessage, type LiveMessagePatch } from '../socket/hooks';
import { formatDateKeyLabel, localDayBounds, timestampMs } from '../utils/datetime';
import type { Message, PaginatedMessagesResponse } from '../types/message';

type FilterState = {
  deleted: boolean;
  edited: boolean;
  hasAttachment: boolean;
  hasEmbed: boolean;
  hasReaction: boolean;
};

const FILTER_DEFAULTS: FilterState = {
  deleted: false,
  edited: false,
  hasAttachment: false,
  hasEmbed: false,
  hasReaction: false,
};

const FILTER_OPTIONS = [
  { key: 'deleted', label: 'Deleted', Icon: Trash2 },
  { key: 'edited', label: 'Edited', Icon: Pencil },
  { key: 'hasAttachment', label: 'Attachment', Icon: Paperclip },
  { key: 'hasEmbed', label: 'Embed', Icon: FileText },
  { key: 'hasReaction', label: 'Reaction', Icon: Smile },
] as const;

function mergeLiveMessage(existing: Message | undefined, incoming: LiveMessage): Message {
  const incomingAttachments = Array.isArray(incoming.attachments)
    ? (incoming.attachments as Message['attachments'])
    : undefined;
  const mergedAuthor = incoming.author
    ? {
        ...(existing?.author ?? { id: incoming.author.id, username: incoming.author.username ?? null }),
        ...incoming.author,
      }
    : existing?.author ?? null;

  return {
    ...(existing ?? {}),
    ...incoming,
    author: mergedAuthor,
    attachments:
      incomingAttachments && incomingAttachments.length > 0
        ? incomingAttachments
        : existing?.attachments,
  } as Message;
}

function applyPatch(message: Message, patch: LiveMessagePatch): Message {
  const next: Message = { ...message };
  if (patch.content !== undefined) next.content = patch.content;
  if (patch.editedAt !== undefined) next.editedAt = patch.editedAt;
  if (patch.deletedAt !== undefined) next.deletedAt = patch.deletedAt;
  return next;
}

export default function ChannelFeed() {
  const { id: guildId, channelId } = useParams<{ id: string; channelId: string }>();
  const [messages, setMessages] = useState<Message[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState<FilterState>(FILTER_DEFAULTS);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  const loadingRef = useRef(false);
  const requestSeqRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const { liveMessages, typingUsers, patches } = useChannelSocket(channelId);

  const liveIds = useMemo(() => new Set(liveMessages.map((m) => m.id)), [liveMessages]);

  const fetchMessages = useCallback(
    async (afterCursor?: string | null) => {
      if (!channelId) return;
      const isLoadMore = Boolean(afterCursor);
      if (isLoadMore && loadingRef.current) return;

      const seq = ++requestSeqRef.current;
      loadingRef.current = true;
      setLoading(true);
      setError(null);
      const f = filtersRef.current;

      try {
        const params = new URLSearchParams();
        params.set('channel', channelId);
        params.set('limit', '50');
        if (afterCursor) params.set('cursor', afterCursor);

        if (selectedDay) {
          const bounds = localDayBounds(selectedDay);
          if (bounds) {
            // API bounds are strict (after >, before <), so pad by 1ms.
            params.set('after', String(bounds.startMs - 1));
            params.set('before', String(bounds.endMs + 1));
          }
        }

        if (f.deleted) params.set('deleted', 'true');
        if (f.edited) params.set('edited', 'true');
        if (f.hasAttachment) params.set('hasAttachment', 'true');
        if (f.hasEmbed) params.set('hasEmbed', 'true');
        if (f.hasReaction) params.set('hasReaction', 'true');

        const res = await apiClient.get<PaginatedMessagesResponse>(
          `/messages?${params.toString()}`
        );
        if (seq !== requestSeqRef.current) return;

        const list = Array.isArray(res.data?.data) ? res.data.data : [];
        const nextCursor = res.data?.nextCursor ?? null;

        if (!afterCursor) {
          setMessages(list);
        } else {
          setMessages((prev) => {
            const seen = new Set(prev.map((m) => m.id));
            return [...prev, ...list.filter((m) => !seen.has(m.id))];
          });
        }
        setCursor(nextCursor);
        setHasMore(Boolean(nextCursor));
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        setError(getApiErrorMessage(err, 'Failed to load messages'));
        if (!afterCursor) {
          setMessages([]);
          setCursor(null);
          setHasMore(false);
        }
      } finally {
        if (seq === requestSeqRef.current) {
          loadingRef.current = false;
          setLoading(false);
        }
      }
    },
    [channelId, selectedDay]
  );

  useEffect(() => {
    requestSeqRef.current++;
    loadingRef.current = false;
    setLoading(false);
    setMessages([]);
    setCursor(null);
    setHasMore(false);
    setError(null);
    scrollRef.current?.scrollTo({ top: 0 });
    void fetchMessages(null);
  }, [channelId, selectedDay, filters, fetchMessages]);

  // Merge live messages (filtered to the selected day when one is active) and live edit/delete patches.
  useEffect(() => {
    if (liveMessages.length === 0 && Object.keys(patches).length === 0) return;

    setMessages((prev) => {
      const map = new Map(prev.map((m) => [m.id, m]));
      const bounds = selectedDay ? localDayBounds(selectedDay) : null;

      for (const lm of liveMessages) {
        const ts = timestampMs(lm.createdAt);
        if (bounds && ts > 0 && (ts < bounds.startMs || ts >= bounds.endMs)) continue;
        map.set(lm.id, mergeLiveMessage(map.get(lm.id), lm));
      }

      for (const [id, patch] of Object.entries(patches)) {
        const existing = map.get(id);
        if (existing) map.set(id, applyPatch(existing, patch));
      }

      return Array.from(map.values()).sort(
        (a, b) => timestampMs(b.createdAt) - timestampMs(a.createdAt)
      );
    });
  }, [liveMessages, patches, selectedDay]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 200) {
      if (hasMore && cursor && !loadingRef.current) {
        void fetchMessages(cursor);
      }
    }
  }, [cursor, fetchMessages, hasMore]);

  const toggleFilter = (key: keyof FilterState) => {
    setFilters((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const activeFilterCount = Object.values(filters).filter(Boolean).length;
  const backTo = guildId ? `/guilds/${guildId}` : '/guilds';

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <div className="border-b bg-card/80 px-3 py-3 backdrop-blur sm:px-5">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-2 sm:gap-3">
          <Button variant="outline" size="icon" asChild className="size-9 shrink-0">
            <Link to={backTo} aria-label="Back to guild">
              <ArrowLeft className="size-4" />
            </Link>
          </Button>

          <div className="min-w-0 flex-1">
            <h1 className="truncate text-base font-semibold sm:text-lg">Channel Feed</h1>
            <p className="truncate text-xs text-muted-foreground">
              {messages.length} messages
              {activeFilterCount > 0
                ? ` · ${activeFilterCount} filter${activeFilterCount > 1 ? 's' : ''} active`
                : ''}
              {selectedDay ? ` · ${formatDateKeyLabel(selectedDay)}` : ''}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {channelId ? (
              <DayCalendar
                channelId={channelId}
                guildId={guildId}
                selectedDay={selectedDay}
                onSelectDay={(day) => {
                  setSelectedDay(day);
                  scrollRef.current?.scrollTo({ top: 0 });
                }}
              />
            ) : null}
            <Button
              type="button"
              variant={activeFilterCount > 0 ? 'default' : 'outline'}
              size="icon"
              className="size-9 shrink-0"
              onClick={() => setFilters(FILTER_DEFAULTS)}
              disabled={activeFilterCount === 0}
              title="Clear filters"
              aria-label="Clear filters"
            >
              <LayoutList className="size-4" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-9 shrink-0"
              onClick={() => void fetchMessages(null)}
              disabled={loading && messages.length === 0}
              title="Refresh"
              aria-label="Refresh messages"
            >
              <RefreshCw className={cn('size-4', loading && 'animate-spin')} />
            </Button>
          </div>
        </div>

        {selectedDay ? (
          <div className="mx-auto mt-2 flex max-w-5xl flex-wrap items-center gap-2">
            <Badge variant="secondary" className="gap-1.5 rounded-md px-2 py-1 text-xs font-medium">
              Showing {formatDateKeyLabel(selectedDay)}
            </Badge>
            <button
              type="button"
              onClick={() => setSelectedDay(null)}
              className="text-xs text-primary hover:underline"
            >
              Back to latest
            </button>
          </div>
        ) : null}

        <div className="mx-auto mt-3 flex max-w-5xl flex-wrap gap-2">
          {FILTER_OPTIONS.map(({ key, label, Icon }) => (
            <button
              key={key}
              type="button"
              onClick={() => toggleFilter(key)}
              aria-pressed={filters[key]}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                filters[key]
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted text-muted-foreground hover:bg-accent hover:text-foreground'
              )}
            >
              <Icon className="size-3.5" />
              {label}
            </button>
          ))}
        </div>
      </div>

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="min-h-0 flex-1 overflow-y-auto px-1.5 py-3 sm:px-4"
      >
        <div className="mx-auto w-full max-w-4xl">
          {error ? (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <span className="min-w-0 break-words">{error}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => void fetchMessages(null)}
              >
                Retry
              </Button>
            </div>
          ) : null}

          {loading && messages.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              Loading messages...
            </div>
          ) : null}

          {!loading && !error && messages.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-12 text-center text-sm text-muted-foreground">
              <p>
                {selectedDay
                  ? `No messages found on ${formatDateKeyLabel(selectedDay)}.`
                  : 'No messages in this channel yet.'}
              </p>
              {selectedDay ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setSelectedDay(null)}
                >
                  Back to latest
                </Button>
              ) : null}
            </div>
          ) : null}

          {messages.length > 0 ? (
            <MessageList messages={messages} liveIds={liveIds} detailLink />
          ) : null}

          {loading && messages.length > 0 ? (
            <div className="flex items-center justify-center gap-2 py-4 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              Loading more...
            </div>
          ) : null}

          {!loading && !hasMore && messages.length > 0 ? (
            <div className="py-4 text-center text-xs text-muted-foreground">
              Reached the beginning of time
            </div>
          ) : null}
        </div>
      </div>

      {typingUsers.size > 0 ? (
        <div className="flex shrink-0 items-center gap-2 border-t bg-card/80 px-3 py-2 sm:px-5">
          <TypingIndicator />
          <span className="text-xs text-muted-foreground">
            {typingUsers.size} user{typingUsers.size === 1 ? '' : 's'} typing
          </span>
        </div>
      ) : null}
    </div>
  );
}
