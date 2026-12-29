import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  ArrowLeft,
  Hash,
  MessageSquare,
  Radio,
  Settings,
  Volume2,
} from 'lucide-react';
import apiClient from '../api/client';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { useGuildSocket } from '../socket/hooks';

interface ChannelItem {
  id: string;
  name: string | null;
  type: number | null;
  messageCount: number;
}

interface GuildDetail {
  id: string;
  name: string;
  icon?: string | null;
  messageCount: number;
  memberCount: number;
}

export default function GuildView() {
  const { id } = useParams<{ id: string }>();
  const [guild, setGuild] = useState<GuildDetail | null>(null);
  const [channels, setChannels] = useState<ChannelItem[]>([]);
  const [loading, setLoading] = useState(true);
  const { events } = useGuildSocket(id);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    async function fetchData() {
      try {
        const [gRes, cRes] = await Promise.all([
          apiClient.get<GuildDetail>(`/guilds/${id}`).catch(() => null),
          apiClient.get<unknown>(`/guilds/${id}/channels`),
        ]);
        if (cancelled) return;
        if (gRes) setGuild(gRes.data);
        const raw = cRes.data;
        const list = Array.isArray(raw)
          ? (raw as ChannelItem[])
          : raw && typeof raw === 'object' && Array.isArray((raw as { data?: unknown }).data)
            ? ((raw as { data: ChannelItem[] }).data)
            : [];
        setChannels(list);
      } catch (err) {
        console.error(err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void fetchData();
    return () => {
      cancelled = true;
    };
  }, [id]);

  // type 0 = text, 5 = announcement, 15 = forum, null = unknown (treat as text)
  const textChannels = channels.filter(
    (c) => c.type === 0 || c.type === 5 || c.type === 15 || c.type == null
  );
  // type 2 = voice, 13 = stage
  const voiceChannels = channels.filter((c) => c.type === 2 || c.type === 13);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
      <div className="mx-auto w-full max-w-5xl space-y-6">
        <div className="flex items-center gap-3">
          <Button variant="outline" size="icon" asChild className="size-9 shrink-0">
            <Link to="/guilds" aria-label="Back to servers">
              <ArrowLeft className="size-4" />
            </Link>
          </Button>
          {guild ? (
            <Avatar className="size-10 shrink-0 rounded-xl">
              <AvatarImage
                src={guild.icon ?? undefined}
                alt={guild.name}
                className="rounded-xl object-cover"
              />
              <AvatarFallback className="rounded-xl text-xs font-medium">
                {guild.name.slice(0, 2).toUpperCase()}
              </AvatarFallback>
            </Avatar>
          ) : null}
          <div className="min-w-0">
            <h1 className="truncate text-xl font-bold sm:text-2xl">{guild?.name ?? 'Guild'}</h1>
            <p className="text-sm text-muted-foreground">
              {guild?.messageCount ?? 0} messages · {guild?.memberCount ?? 0} members
            </p>
          </div>
        </div>

        {loading ? (
          <div className="text-sm text-muted-foreground">Loading channels...</div>
        ) : channels.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed p-10 text-center">
            <Settings className="size-8 text-muted-foreground/60" />
            <div>
              <p className="text-sm font-medium text-foreground">No data logged for this server yet</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Add this server in{' '}
                <Link to="/setup" className="text-primary hover:underline">
                  Setup
                </Link>{' '}
                to start capturing messages and channels.
              </p>
            </div>
          </div>
        ) : (
          <>
            <div className="overflow-hidden rounded-xl border bg-card">
              <div className="flex items-center gap-2 border-b p-4">
                <Hash className="size-4 text-primary" />
                <h2 className="font-semibold">Text Channels</h2>
                <span className="ml-auto text-xs text-muted-foreground">{textChannels.length}</span>
              </div>
              <div className="divide-y">
                {textChannels.map((ch) => (
                  <Link
                    key={ch.id}
                    to={`/guilds/${id}/channels/${ch.id}`}
                    className="flex items-center justify-between gap-3 p-4 transition-colors hover:bg-accent/50"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <MessageSquare className="size-4 shrink-0 text-muted-foreground" />
                      <span className="truncate text-sm font-medium">
                        {ch.name ?? `#${ch.id.slice(-6)}`}
                      </span>
                    </div>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {ch.messageCount.toLocaleString()} msgs
                    </span>
                  </Link>
                ))}
                {textChannels.length === 0 && (
                  <div className="p-4 text-sm text-muted-foreground">No text channels found.</div>
                )}
              </div>
            </div>

            <div className="overflow-hidden rounded-xl border bg-card">
              <div className="flex items-center gap-2 border-b p-4">
                <Volume2 className="size-4 text-fuchsia-500" />
                <h2 className="font-semibold">Voice Channels</h2>
                <span className="ml-auto text-xs text-muted-foreground">{voiceChannels.length}</span>
              </div>
              <div className="divide-y">
                {voiceChannels.map((ch) => (
                  <div
                    key={ch.id}
                    className="flex items-center justify-between gap-3 p-4 text-muted-foreground"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <Radio className="size-4 shrink-0" />
                      <span className="truncate text-sm font-medium">
                        {ch.name ?? `#${ch.id.slice(-6)}`}
                      </span>
                    </div>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {ch.messageCount.toLocaleString()} msgs
                    </span>
                  </div>
                ))}
                {voiceChannels.length === 0 && (
                  <div className="p-4 text-sm text-muted-foreground">No voice channels found.</div>
                )}
              </div>
            </div>

            {events.length > 0 && (
              <div className="overflow-hidden rounded-xl border bg-card">
                <div className="border-b p-4">
                  <h2 className="font-semibold">Live Activity</h2>
                </div>
                <div className="max-h-64 space-y-1 overflow-y-auto p-2">
                  {events.slice(0, 20).map((ev, i) => (
                    <div key={i} className="rounded bg-muted/40 px-2 py-1 text-xs text-muted-foreground">
                      <span className="font-medium text-primary">{ev.type}</span>{' '}
                      {JSON.stringify(ev.payload).slice(0, 120)}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
