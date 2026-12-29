import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Edit3,
  Loader2,
  MessageSquare,
  Paperclip,
  Smile,
  Trash2,
} from 'lucide-react';
import apiClient from '../api/client';
import { AttachmentPreview } from '../components/AttachmentPreview';
import { MessageCard } from '../components/MessageCard';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn, normalizeHexColor } from '@/lib/utils';
import { diffWords } from '../lib/diff';
import { normalizeAttachments } from '../lib/attachments';
import {
  formatDateTime,
  timestampMs,
  type TimestampValue,
} from '../utils/datetime';
import type { Message, MessageAttachment } from '../types/message';

interface ReactionRow {
  id: number;
  messageId?: string;
  userId: string;
  emojiId?: string | null;
  emojiName?: string | null;
  added?: boolean | null;
  createdAt?: TimestampValue;
  username?: string | null;
  avatarUrl?: string | null;
}

interface EditRow {
  id: number;
  messageId?: string;
  oldContent?: string | null;
  newContent?: string | null;
  editedAt: TimestampValue;
}

interface MessageDetailData extends Message {
  attachments?: MessageAttachment[] | null;
}

interface ReactionGroup {
  key: string;
  emojiId: string | null;
  emojiName: string | null;
  users: ReactionRow[];
}

function groupReactions(reactions: ReactionRow[]): ReactionGroup[] {
  const sorted = [...reactions].sort(
    (a, b) => timestampMs(b.createdAt) - timestampMs(a.createdAt)
  );
  const groups = new Map<
    string,
    { key: string; emojiId: string | null; emojiName: string | null; users: ReactionRow[]; seen: Set<string> }
  >();

  for (const reaction of sorted) {
    const key = reaction.emojiId
      ? `id:${reaction.emojiId}`
      : `name:${reaction.emojiName ?? 'unknown'}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        emojiId: reaction.emojiId ?? null,
        emojiName: reaction.emojiName ?? null,
        users: [],
        seen: new Set<string>(),
      };
      groups.set(key, group);
    }
    // Events are ordered newest first: only the latest event per user counts.
    if (group.seen.has(reaction.userId)) continue;
    group.seen.add(reaction.userId);
    if (reaction.added === false) continue;
    group.users.push(reaction);
  }

  return Array.from(groups.values())
    .filter((group) => group.users.length > 0)
    .sort((a, b) => b.users.length - a.users.length || a.key.localeCompare(b.key));
}

export default function MessageDetail() {
  const { id } = useParams<{ id: string }>();
  const [message, setMessage] = useState<MessageDetailData | null>(null);
  const [edits, setEdits] = useState<EditRow[]>([]);
  const [reactions, setReactions] = useState<ReactionRow[]>([]);
  const [attachments, setAttachments] = useState<MessageAttachment[]>([]);
  const [loading, setLoading] = useState(true);

  const [showSurrounding, setShowSurrounding] = useState(false);
  const [beforeCount, setBeforeCount] = useState(20);
  const [afterCount, setAfterCount] = useState(20);
  const [surroundingBefore, setSurroundingBefore] = useState<Message[]>([]);
  const [surroundingAfter, setSurroundingAfter] = useState<Message[]>([]);
  const [loadingSurrounding, setLoadingSurrounding] = useState(false);
  const [expandedReactions, setExpandedReactions] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    setLoading(true);

    async function fetchData() {
      try {
        const encodedId = encodeURIComponent(id as string);
        const [mRes, eRes, rRes, aRes] = await Promise.all([
          apiClient.get<MessageDetailData>(`/messages/${encodedId}`),
          apiClient.get<EditRow[]>(`/messages/${encodedId}/edits`).catch(() => ({ data: [] as EditRow[] })),
          apiClient.get<ReactionRow[]>(`/messages/${encodedId}/reactions`).catch(() => ({ data: [] as ReactionRow[] })),
          apiClient.get<unknown>(`/messages/${encodedId}/attachments`).catch(() => ({ data: [] as unknown })),
        ]);
        if (cancelled) return;

        const messageData = mRes.data ?? null;
        setMessage(messageData);
        setEdits(Array.isArray(eRes.data) ? eRes.data : []);
        setReactions(Array.isArray(rRes.data) ? rRes.data : []);

        const merged = new Map<string, MessageAttachment>();
        for (const att of normalizeAttachments(messageData?.attachments)) {
          merged.set(att.id, att);
        }
        for (const att of normalizeAttachments(aRes.data)) {
          merged.set(att.id, { ...(merged.get(att.id) ?? { id: att.id }), ...att });
        }
        setAttachments(Array.from(merged.values()));
      } catch (err) {
        if (!cancelled) {
          console.error(err);
          setMessage(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void fetchData();
    return () => {
      cancelled = true;
    };
  }, [id]);

  const reactionGroups = useMemo(() => groupReactions(reactions), [reactions]);

  if (loading) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-6">
        <div className="mx-auto flex max-w-4xl items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          Loading message...
        </div>
      </div>
    );
  }

  if (!message) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-6">
        <div className="mx-auto max-w-4xl space-y-4">
          <div className="text-sm text-muted-foreground">Message not found.</div>
          <Button variant="outline" size="sm" onClick={() => history.back()}>
            <ArrowLeft className="size-4" />
            Go back
          </Button>
        </div>
      </div>
    );
  }

  const stickerLinks: string[] = (() => {
    try {
      if (message.stickerLinks) {
        const parsed = JSON.parse(message.stickerLinks) as unknown;
        return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
      }
    } catch {
      // ignore malformed JSON
    }
    return [];
  })();

  const embeds: unknown[] = (() => {
    try {
      if (message.embedsJson) {
        const parsed = JSON.parse(message.embedsJson) as unknown;
        return Array.isArray(parsed) ? parsed : [];
      }
    } catch {
      // ignore malformed JSON
    }
    return [];
  })();

  const roleColor = normalizeHexColor(message.author?.roleColor);
  const authorName = message.author?.username ?? message.authorId;

  const fetchSurrounding = async () => {
    if (!id) return;
    setLoadingSurrounding(true);
    try {
      const res = await apiClient.get<{ before?: Message[]; after?: Message[] }>(
        `/messages/${encodeURIComponent(id)}/surrounding`,
        {
          params: {
            beforeCount: String(beforeCount),
            afterCount: String(afterCount),
          },
        }
      );
      setSurroundingBefore(Array.isArray(res.data?.before) ? res.data.before : []);
      setSurroundingAfter(Array.isArray(res.data?.after) ? res.data.after : []);
    } catch (err) {
      console.error(err);
    } finally {
      setLoadingSurrounding(false);
    }
  };

  const handleToggleSurrounding = () => {
    if (!showSurrounding) {
      setShowSurrounding(true);
      void fetchSurrounding();
    } else {
      setShowSurrounding(false);
    }
  };

  const toggleReactionGroup = (key: string) => {
    setExpandedReactions((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-6">
      <div className="mx-auto w-full max-w-4xl space-y-4 sm:space-y-6">
        <div className="flex items-center gap-3">
          <Button variant="outline" size="icon" onClick={() => history.back()} aria-label="Go back">
            <ArrowLeft className="size-4" />
          </Button>
          <h1 className="text-lg font-bold sm:text-xl">Message Detail</h1>
        </div>

        {/* Message header */}
        <div className="space-y-4 rounded-xl border bg-card/70 p-4 sm:p-5">
          <div className="flex items-start gap-3 sm:gap-4">
            <Link to={`/users/${message.authorId}`} className="shrink-0">
              <Avatar className="size-11 sm:size-14">
                <AvatarImage src={message.author?.avatarUrl ?? undefined} alt={authorName} />
                <AvatarFallback
                  className="bg-primary/10 text-base text-primary sm:text-lg"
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
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  to={`/users/${message.authorId}`}
                  className="max-w-full truncate text-base font-semibold text-foreground hover:underline"
                  style={roleColor ? { color: roleColor } : undefined}
                >
                  {authorName}
                </Link>
                <span className="text-xs text-muted-foreground">
                  {formatDateTime(message.createdAt)}
                </span>
                {message.editedAt ? (
                  <Badge variant="secondary" className="gap-1 rounded-md px-1.5 py-0 text-[10px]">
                    <Edit3 className="size-3" />
                    edited
                  </Badge>
                ) : null}
                {message.deletedAt ? (
                  <Badge variant="destructive" className="rounded-md px-1.5 py-0 text-[10px]">
                    deleted
                  </Badge>
                ) : null}
                {message.replyToId ? (
                  <Badge variant="outline" className="rounded-md px-1.5 py-0 text-[10px]">
                    reply
                  </Badge>
                ) : null}
              </div>

              <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
                {message.content ?? <span className="italic text-muted-foreground">No content</span>}
              </div>

              {stickerLinks.length > 0 ? (
                <div className="flex flex-wrap gap-2 pt-1">
                  {stickerLinks.map((link, index) => (
                    <a
                      key={`${link}-${index}`}
                      href={link.match(/\(([^)]+)\)/)?.[1] ?? '#'}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                    >
                      <Smile className="size-3" />
                      {link.match(/\[([^\]]+)\]/)?.[1] ?? 'Sticker'}
                    </a>
                  ))}
                </div>
              ) : null}

              {embeds.length > 0 ? (
                <div className="inline-flex items-center gap-1 rounded-md border bg-muted/40 px-2 py-1 text-[10px] text-muted-foreground">
                  <Paperclip className="size-3" />
                  {embeds.length} embed{embeds.length > 1 ? 's' : ''}
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {/* Attachments / media */}
        {attachments.length > 0 ? (
          <div className="overflow-hidden rounded-xl border bg-card/70">
            <div className="flex items-center gap-2 border-b p-3 sm:p-4">
              <Paperclip className="size-4 text-primary" />
              <h2 className="text-sm font-semibold">Attachments</h2>
              <span className="ml-auto text-xs text-muted-foreground">{attachments.length}</span>
            </div>
            <div className="p-3 sm:p-4">
              <AttachmentPreview attachments={attachments} variant="detail" className="mt-0" />
            </div>
          </div>
        ) : null}

        {/* Reactions */}
        {reactionGroups.length > 0 ? (
          <div className="overflow-hidden rounded-xl border bg-card/70">
            <div className="flex items-center gap-2 border-b p-3 sm:p-4">
              <Smile className="size-4 text-amber-500" />
              <h2 className="text-sm font-semibold">Reactions</h2>
              <span className="ml-auto text-xs text-muted-foreground">
                {reactionGroups.length} emoji{reactionGroups.length === 1 ? '' : 's'}
              </span>
            </div>
            <div className="space-y-3 p-3 sm:p-4">
              <div className="flex flex-wrap gap-2">
                {reactionGroups.map((group) => {
                  const isExpanded = expandedReactions.has(group.key);
                  return (
                    <button
                      key={group.key}
                      type="button"
                      onClick={() => toggleReactionGroup(group.key)}
                      aria-expanded={isExpanded}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        isExpanded
                          ? 'border-primary/50 bg-primary/10'
                          : 'bg-muted/50 hover:bg-accent'
                      )}
                    >
                      <ReactionEmoji emojiId={group.emojiId} emojiName={group.emojiName} />
                      <span className="text-xs font-medium tabular-nums text-muted-foreground">
                        {group.users.length}
                      </span>
                    </button>
                  );
                })}
              </div>

              {reactionGroups
                .filter((group) => expandedReactions.has(group.key))
                .map((group) => (
                  <div key={group.key} className="rounded-lg border bg-muted/20 p-2">
                    <div className="mb-1.5 flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
                      <ReactionEmoji emojiId={group.emojiId} emojiName={group.emojiName} />
                      <span>
                        {group.emojiId
                          ? `:${group.emojiName ?? 'emoji'}:`
                          : group.emojiName ?? 'Reaction'}
                      </span>
                      <span>· {group.users.length}</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {group.users.map((reaction) => (
                        <Link
                          key={`${group.key}-${reaction.userId}`}
                          to={`/users/${reaction.userId}`}
                          className="inline-flex items-center gap-1.5 rounded-md border bg-background/60 px-2 py-1 text-xs transition-colors hover:bg-accent"
                        >
                          <Avatar className="size-5">
                            <AvatarImage
                              src={reaction.avatarUrl ?? undefined}
                              alt={reaction.username ?? reaction.userId}
                            />
                            <AvatarFallback className="bg-primary/10 text-[10px] text-primary">
                              {(reaction.username ?? '?').charAt(0).toUpperCase()}
                            </AvatarFallback>
                          </Avatar>
                          <span className="max-w-[10rem] truncate">
                            @{reaction.username ?? reaction.userId}
                          </span>
                        </Link>
                      ))}
                    </div>
                  </div>
                ))}
            </div>
          </div>
        ) : null}

        {/* Edit history with word-level diff */}
        {edits.length > 0 ? (
          <div className="overflow-hidden rounded-xl border bg-card/70">
            <div className="flex flex-wrap items-center gap-2 border-b p-3 sm:p-4">
              <Edit3 className="size-4 text-emerald-500" />
              <h2 className="text-sm font-semibold">Edit History</h2>
              <span className="text-xs text-muted-foreground">
                ({edits.length} edit{edits.length === 1 ? '' : 's'})
              </span>
              <span className="ml-auto flex items-center gap-2 text-[10px] text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <span className="size-2 rounded-sm bg-red-500/60" />
                  removed
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="size-2 rounded-sm bg-emerald-500/60" />
                  added
                </span>
              </span>
            </div>
            <div className="divide-y">
              {edits.map((edit) => (
                <div key={edit.id} className="space-y-2 p-3 sm:p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>{formatDateTime(edit.editedAt)}</span>
                    {!edit.oldContent ? (
                      <span className="text-[10px] uppercase tracking-wide">original content</span>
                    ) : null}
                  </div>
                  <DiffText oldText={edit.oldContent ?? ''} newText={edit.newContent ?? ''} />
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {/* Surrounding messages */}
        <div className="overflow-hidden rounded-xl border bg-card/70">
          <button
            type="button"
            onClick={handleToggleSurrounding}
            className="flex w-full items-center gap-2 p-3 text-left transition-colors hover:bg-accent/20 sm:p-4"
            aria-expanded={showSurrounding}
          >
            <MessageSquare className="size-4 text-primary" />
            <h2 className="text-sm font-semibold">Surrounding Messages</h2>
            <span className="ml-auto text-xs text-muted-foreground">
              {showSurrounding ? (
                <ChevronUp className="size-4" />
              ) : (
                <ChevronDown className="size-4" />
              )}
            </span>
          </button>

          {showSurrounding ? (
            <div className="space-y-4 border-t p-3 sm:p-4">
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex items-center gap-2">
                  <label className="whitespace-nowrap text-xs text-muted-foreground">Before</label>
                  <Input
                    type="number"
                    min={0}
                    max={100}
                    value={beforeCount}
                    onChange={(event) => {
                      const val = parseInt(event.target.value, 10);
                      setBeforeCount(Number.isNaN(val) ? 0 : Math.max(0, Math.min(100, val)));
                    }}
                    className="h-8 w-20 text-sm"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <label className="whitespace-nowrap text-xs text-muted-foreground">After</label>
                  <Input
                    type="number"
                    min={0}
                    max={100}
                    value={afterCount}
                    onChange={(event) => {
                      const val = parseInt(event.target.value, 10);
                      setAfterCount(Number.isNaN(val) ? 0 : Math.max(0, Math.min(100, val)));
                    }}
                    className="h-8 w-20 text-sm"
                  />
                </div>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void fetchSurrounding()}
                  disabled={loadingSurrounding}
                  className="gap-1.5"
                >
                  {loadingSurrounding ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <MessageSquare className="size-3.5" />
                  )}
                  Load
                </Button>
              </div>

              {loadingSurrounding ? (
                <div className="text-sm text-muted-foreground">Loading surrounding messages...</div>
              ) : (
                <div className="space-y-2">
                  {surroundingBefore.length > 0 ? (
                    <div className="space-y-2">
                      {surroundingBefore.map((msg) => (
                        <MessageCard key={msg.id} message={msg} compact detailLink />
                      ))}
                    </div>
                  ) : null}

                  {surroundingBefore.length > 0 || surroundingAfter.length > 0 ? (
                    <div className="rounded-xl ring-2 ring-primary/40">
                      <MessageCard message={message} compact detailLink={false} />
                    </div>
                  ) : null}

                  {surroundingAfter.length > 0 ? (
                    <div className="space-y-2">
                      {surroundingAfter.map((msg) => (
                        <MessageCard key={msg.id} message={msg} compact detailLink />
                      ))}
                    </div>
                  ) : null}

                  {surroundingBefore.length === 0 && surroundingAfter.length === 0 ? (
                    <div className="text-sm text-muted-foreground">No surrounding messages found.</div>
                  ) : null}
                </div>
              )}
            </div>
          ) : null}
        </div>

        {message.deletedAt ? (
          <div className="flex items-center gap-3 rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-destructive">
            <Trash2 className="size-5 shrink-0" />
            <div>
              <div className="font-medium">This message was deleted</div>
              <div className="text-xs">Deleted at {formatDateTime(message.deletedAt)}</div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function DiffText({ oldText, newText }: { oldText: string; newText: string }) {
  const tokens = useMemo(() => diffWords(oldText, newText), [oldText, newText]);
  if (tokens.length === 0) {
    return (
      <div className="rounded-md border bg-muted/20 p-3 text-sm italic text-muted-foreground">
        No content
      </div>
    );
  }
  return (
    <div className="whitespace-pre-wrap break-words rounded-md border bg-muted/20 p-3 text-sm leading-relaxed">
      {tokens.map((token, index) => {
        if (token.type === 'equal') {
          return <span key={index}>{token.value}</span>;
        }
        if (/^\s+$/.test(token.value)) {
          return <span key={index}>{token.value}</span>;
        }
        if (token.type === 'add') {
          return (
            <span
              key={index}
              className="rounded-sm bg-emerald-500/20 px-0.5 text-emerald-800 dark:bg-emerald-500/25 dark:text-emerald-200"
            >
              {token.value}
            </span>
          );
        }
        return (
          <span
            key={index}
            className="rounded-sm bg-red-500/20 px-0.5 text-red-700 line-through decoration-red-500/60 dark:bg-red-500/25 dark:text-red-300"
          >
            {token.value}
          </span>
        );
      })}
    </div>
  );
}

function ReactionEmoji({
  emojiId,
  emojiName,
}: {
  emojiId: string | null;
  emojiName: string | null;
}) {
  const [failed, setFailed] = useState(false);
  if (emojiId && !failed) {
    return (
      <img
        src={`https://cdn.discordapp.com/emojis/${encodeURIComponent(emojiId)}.png`}
        alt={emojiName ?? 'emoji'}
        loading="lazy"
        className="size-4 object-contain"
        onError={() => setFailed(true)}
      />
    );
  }
  if (emojiId && failed) {
    return <span className="text-xs leading-none">:{emojiName ?? 'emoji'}:</span>;
  }
  return <span className="text-base leading-none">{emojiName ?? '❓'}</span>;
}
