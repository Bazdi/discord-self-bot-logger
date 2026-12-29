import type { TimestampValue } from '../utils/datetime';

export interface MessageAuthor {
  id: string;
  username: string | null;
  discriminator?: string | null;
  avatarUrl?: string | null;
  roleColor?: string | null;
}

export interface MessageAttachment {
  id: string;
  fileName?: string | null;
  contentType?: string | null;
  localPath?: string | null;
  originalUrl?: string | null;
  width?: number | null;
  height?: number | null;
  compressedSizeBytes?: number | null;
  originalSizeBytes?: number | null;
  sha256?: string | null;
}

export interface MessageReactionSummary {
  emojiId?: string | null;
  emojiName?: string | null;
  count?: number;
  me?: boolean;
}

export interface Message {
  id: string;
  guildId?: string | null;
  channelId: string;
  channelName?: string | null;
  authorId: string;
  content?: string | null;
  createdAt: TimestampValue;
  editedAt?: TimestampValue;
  deletedAt?: TimestampValue;
  isDm?: boolean | number | null;
  replyToId?: string | null;
  stickerIds?: string | null;
  stickerLinks?: string | null;
  embedsJson?: string | null;
  componentsJson?: string | null;
  flags?: number | null;
  author?: MessageAuthor | null;
  attachments?: MessageAttachment[] | null;
  attachmentsCount?: number | null;
  reactions?: MessageReactionSummary[] | number | null;
  reactionsCount?: number | null;
  highlights?: string[];
}

export interface PaginatedMessagesResponse {
  data: Message[];
  nextCursor: string | null;
}

export interface CalendarDayCount {
  day: string;
  count: number;
}
