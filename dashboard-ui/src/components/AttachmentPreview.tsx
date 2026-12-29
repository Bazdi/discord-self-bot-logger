import { useState } from 'react';
import { Download, FileText, Volume2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  formatFileSize,
  getAttachmentDownloadUrl,
  getAttachmentKind,
  getAttachmentName,
  getAttachmentPreviewUrl,
  normalizeAttachments,
} from '../lib/attachments';
import type { MessageAttachment } from '../types/message';

interface AttachmentPreviewProps {
  attachments?: MessageAttachment[] | null;
  variant?: 'message' | 'detail';
  className?: string;
}

export function AttachmentPreview({
  attachments,
  variant = 'message',
  className,
}: AttachmentPreviewProps) {
  const items = normalizeAttachments(attachments);
  if (items.length === 0) return null;

  const allImages = items.every((item) => getAttachmentKind(item) === 'image');
  const useGrid = allImages && items.length > 1;

  return (
    <div
      className={cn(
        useGrid
          ? 'mt-2 grid max-w-xl grid-cols-2 gap-2 sm:grid-cols-3'
          : 'mt-2 flex flex-col gap-2',
        className
      )}
    >
      {items.map((attachment) => (
        <AttachmentItem
          key={attachment.id}
          attachment={attachment}
          variant={variant}
          compactGrid={useGrid}
        />
      ))}
    </div>
  );
}

function AttachmentItem({
  attachment,
  variant,
  compactGrid,
}: {
  attachment: MessageAttachment;
  variant: 'message' | 'detail';
  compactGrid: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const kind = getAttachmentKind(attachment);
  const previewUrl = getAttachmentPreviewUrl(attachment);
  const downloadUrl = getAttachmentDownloadUrl(attachment);
  const name = getAttachmentName(attachment);
  const size = formatFileSize(attachment.originalSizeBytes ?? attachment.compressedSizeBytes);

  if (kind === 'image' && !failed) {
    return (
      <div
        className={cn(
          'overflow-hidden rounded-lg border bg-muted/30',
          compactGrid ? 'aspect-square w-full' : 'w-fit max-w-full'
        )}
      >
        <a href={downloadUrl} target="_blank" rel="noreferrer" className="block" title={name}>
          <img
            src={previewUrl}
            alt={name}
            loading="lazy"
            onError={() => setFailed(true)}
            className={cn(
              'w-full',
              compactGrid
                ? 'h-full object-cover'
                : variant === 'detail'
                  ? 'max-h-[28rem] w-auto max-w-full object-contain'
                  : 'max-h-72 w-auto max-w-full object-contain sm:max-h-80'
            )}
          />
        </a>
      </div>
    );
  }

  if (kind === 'video' && !failed) {
    return (
      <div className="w-full max-w-full overflow-hidden rounded-lg border bg-black/5 dark:bg-black/40 sm:max-w-xl">
        <video
          src={previewUrl}
          controls
          preload="metadata"
          onError={() => setFailed(true)}
          className={cn(
            'w-full bg-black',
            variant === 'detail' ? 'max-h-[28rem]' : 'max-h-80'
          )}
        />
        <div className="flex items-center justify-between gap-2 border-t bg-card/80 px-2.5 py-1.5 text-xs">
          <span className="min-w-0 truncate font-medium">{name}</span>
          <a
            href={downloadUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex shrink-0 items-center gap-1 text-muted-foreground transition-colors hover:text-foreground"
            title="Open / download"
          >
            <Download className="size-3.5" />
            <span className="sr-only">Open / download</span>
          </a>
        </div>
      </div>
    );
  }

  if (kind === 'audio' && !failed) {
    return (
      <div className="flex w-full max-w-full flex-col gap-2 rounded-lg border bg-muted/30 p-3 sm:max-w-md">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
            <Volume2 className="size-4" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-medium">{name}</p>
            {size ? <p className="text-[10px] text-muted-foreground">{size}</p> : null}
          </div>
          <a
            href={downloadUrl}
            target="_blank"
            rel="noreferrer"
            className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            title="Open / download"
          >
            <Download className="size-3.5" />
          </a>
        </div>
        <audio
          src={previewUrl}
          controls
          preload="metadata"
          onError={() => setFailed(true)}
          className="h-9 w-full"
        />
      </div>
    );
  }

  return (
    <div className="flex w-full max-w-full items-center gap-3 rounded-lg border bg-muted/30 p-3 sm:max-w-md">
      <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
        <FileText className="size-4" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs font-medium">{name}</p>
        <p className="truncate text-[10px] text-muted-foreground">
          {failed ? 'Preview unavailable' : size || attachment.contentType || 'File'}
        </p>
      </div>
      <a
        href={downloadUrl}
        target="_blank"
        rel="noreferrer"
        className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        title="Open / download"
      >
        <Download className="size-3.5" />
      </a>
    </div>
  );
}
