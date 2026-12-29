import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  ArrowLeft,
  MessageSquare,
  Calendar,
  Hash,
  Activity,
  Clock,
} from 'lucide-react';
import apiClient from '../api/client';
import { MessageList } from '../components/MessageList';
import { formatDate, formatDateTime, type TimestampValue } from '../utils/datetime';

interface UserProfileData {
  id: string;
  username: string;
  discriminator?: string | null;
  avatarUrl?: string | null;
  bot?: number;
  firstSeenAt?: TimestampValue;
  stats: {
    messageCount: number;
    guildCount: number;
    firstMessageAt?: TimestampValue;
    lastMessageAt?: TimestampValue;
  };
}

interface UserStats {
  messageCount: number;
  guildCount: number;
  firstMessageAt?: TimestampValue;
  lastMessageAt?: TimestampValue;
}

interface UserMessage {
  id: string;
  guildId?: string | null;
  channelId: string;
  authorId: string;
  content?: string | null;
  createdAt: TimestampValue;
  editedAt?: TimestampValue;
  deletedAt?: TimestampValue;
  author?: {
    id: string;
    username: string;
    avatarUrl?: string | null;
  } | null;
}

interface PresenceSession {
  start: string;
  end: string | null;
  durationMs: number | null;
}

function formatSessionDuration(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `<1m`;
}

export default function UserProfile() {
  const { id } = useParams<{ id: string }>();
  const [user, setUser] = useState<UserProfileData | null>(null);
  const [stats, setStats] = useState<UserStats | null>(null);
  const [messages, setMessages] = useState<UserMessage[]>([]);
  const [sessions, setSessions] = useState<PresenceSession[]>([]);
  const [sessionsLoaded, setSessionsLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'messages' | 'activity'>('messages');

  useEffect(() => {
    if (!id) return;
    async function fetchData() {
      try {
        const [uRes, mRes] = await Promise.all([
          apiClient.get<UserProfileData>(`/users/${id}`),
          // Message preview is a separate concern from stats
          apiClient.get<{ data: UserMessage[] }>(`/users/${id}/messages?limit=20`),
        ]);
        setUser(uRes.data);
        setMessages(mRes.data.data);
        setStats(uRes.data.stats);
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    }
    fetchData();
  }, [id]);

  useEffect(() => {
    if (activeTab !== 'activity' || !id || sessionsLoaded) return;
    apiClient.get<PresenceSession[]>(`/activity/presence/sessions?userId=${id}&limit=100`)
      .then((r) => { setSessions(r.data); setSessionsLoaded(true); })
      .catch(() => setSessionsLoaded(true));
  }, [activeTab, id, sessionsLoaded]);

  if (loading) {
    return (
      <div className="p-6">
        <div className="text-sm text-muted-foreground">Loading profile...</div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="p-6">
        <div className="text-sm text-muted-foreground">User not found.</div>
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
      <div className="mx-auto w-full max-w-5xl space-y-6">
      <div className="flex items-center gap-3">
        <button
          onClick={() => history.back()}
          className="p-2 rounded-lg bg-card border border-border hover:bg-muted transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>
        <h1 className="text-2xl font-bold">User Profile</h1>
      </div>

      {/* Profile Header */}
      <div className="flex items-center gap-4 rounded-xl border bg-card p-4 sm:p-6">
        {user.avatarUrl ? (
          <img src={user.avatarUrl} alt={user.username} className="w-16 h-16 rounded-full" />
        ) : (
          <div className="w-16 h-16 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-xl font-bold">
            {user.username?.charAt(0).toUpperCase() ?? '?'}
          </div>
        )}
        <div>
          <div className="text-xl font-bold">
            {user.username}
            {user.discriminator ? `#${user.discriminator}` : ''}
            {user.bot ? (
              <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-primary text-primary-foreground">
                BOT
              </span>
            ) : null}
          </div>
          <div className="text-xs text-muted-foreground mt-1">ID: {user.id}</div>
          {user.firstSeenAt && (
            <div className="text-xs text-muted-foreground/70 mt-0.5">
              First seen {formatDate(user.firstSeenAt)}
            </div>
          )}
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <StatCard icon={MessageSquare} label="Messages" value={stats?.messageCount ?? 0} color="text-emerald-500" />
        <StatCard icon={Hash} label="Guilds" value={stats?.guildCount ?? 0} color="text-primary" />
        <StatCard icon={Calendar} label="First Msg" value={formatDate(stats?.firstMessageAt)} color="text-amber-500" />
        <StatCard icon={Activity} label="Last Msg" value={formatDate(stats?.lastMessageAt)} color="text-fuchsia-500" />
      </div>

      {/* Tabs */}
      <div className="flex gap-2 border-b border-border">
        {(['messages', 'activity'] as const).map((tab) => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
              activeTab === tab
                ? 'border-primary text-primary'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            {tab.charAt(0).toUpperCase() + tab.slice(1)}
          </button>
        ))}
      </div>

      {activeTab === 'messages' && (
        <div className="space-y-2">
          {messages.length === 0 ? (
            <div className="text-sm text-muted-foreground">No messages found.</div>
          ) : (
            <MessageList messages={messages} detailLink />
          )}
        </div>
      )}

      {activeTab === 'activity' && (
        <div className="bg-card border border-border rounded-xl overflow-hidden">
          <div className="p-4 border-b border-border flex items-center gap-2">
            <Clock className="w-4 h-4 text-muted-foreground" />
            <span className="text-sm font-medium">Presence Sessions</span>
            {sessionsLoaded && (
              <span className="ml-auto text-xs text-muted-foreground">{sessions.length} session{sessions.length !== 1 ? 's' : ''}</span>
            )}
          </div>
          {!sessionsLoaded ? (
            <div className="p-6 text-sm text-muted-foreground">Loading...</div>
          ) : sessions.length === 0 ? (
            <div className="p-6 text-sm text-muted-foreground">No presence sessions recorded.</div>
          ) : (
            <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-xs text-muted-foreground">
                  <th className="px-4 py-2 text-left font-medium">Start</th>
                  <th className="px-4 py-2 text-left font-medium">End</th>
                  <th className="px-4 py-2 text-left font-medium">Duration</th>
                </tr>
              </thead>
              <tbody>
                {sessions.map((s, i) => (
                  <tr key={i} className="border-b border-border/50 last:border-0 hover:bg-muted/30">
                    <td className="px-4 py-2.5 tabular-nums text-xs text-muted-foreground">
                      {formatDateTime(s.start)}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums text-xs">
                      {s.end ? (
                        <span className="text-muted-foreground">{formatDateTime(s.end)}</span>
                      ) : (
                        <span className="flex items-center gap-1.5 text-emerald-400">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse inline-block" />
                          Online now
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-muted-foreground">
                      {s.durationMs != null ? formatSessionDuration(s.durationMs) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </div>
      )}
      </div>
    </div>
  );
}

function StatCard({
  icon: Icon,
  label,
  value,
  color,
}: {
  icon: React.ElementType;
  label: string;
  value: string | number;
  color: string;
}) {
  return (
    <div className="flex items-center gap-3 rounded-xl border bg-card p-4">
      <Icon className={`w-5 h-5 ${color}`} />
      <div>
        <div className="text-lg font-bold">{value}</div>
        <div className="text-[10px] text-muted-foreground uppercase tracking-wider">{label}</div>
      </div>
    </div>
  );
}
