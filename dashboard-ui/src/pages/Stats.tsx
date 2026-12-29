import { Fragment, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  Calendar,
  Clock,
  Hash,
  MessageSquare,
  Server,
  Smile,
  TrendingUp,
  User,
} from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import apiClient, { getApiErrorMessage } from '../api/client';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

interface DailyCount {
  day: string;
  count: number;
}

interface TopChannel {
  channelId: string;
  channelName?: string | null;
  guildIconUrl?: string | null;
  count: number;
}

interface TopUser {
  userId: string;
  username?: string | null;
  avatarUrl?: string | null;
  count: number;
}

interface OverviewStats {
  dailyCounts: DailyCount[];
  topChannels: TopChannel[];
  topUsers: TopUser[];
}

interface HourlyCount {
  hour: number;
  count: number;
}

interface MonthlyCount {
  month: string;
  count: number;
}

interface HeatmapCell {
  weekday: number;
  hour: number;
  count: number;
}

interface TopWord {
  word: string;
  count: number;
}

interface TopEmoji {
  emoji: string;
  count: number;
}

interface GuildActivity {
  guildId: string;
  name?: string | null;
  count: number;
}

interface StatsInsights {
  hourly: HourlyCount[];
  daily: DailyCount[];
  monthly: MonthlyCount[];
  heatmap: HeatmapCell[];
  topWords: TopWord[];
  topEmojis: TopEmoji[];
  guilds: GuildActivity[];
}

const EMPTY_INSIGHTS: StatsInsights = {
  hourly: [],
  daily: [],
  monthly: [],
  heatmap: [],
  topWords: [],
  topEmojis: [],
  guilds: [],
};

const chartConfig = {
  count: {
    label: 'Messages',
    color: 'hsl(var(--chart-1))',
  },
} satisfies ChartConfig;

const hourlyChartConfig = {
  count: {
    label: 'Messages',
    color: 'hsl(var(--chart-2))',
  },
} satisfies ChartConfig;

const monthlyChartConfig = {
  count: {
    label: 'Messages',
    color: 'hsl(var(--chart-3))',
  },
} satisfies ChartConfig;

const RANGE_OPTIONS = [
  { value: '7d', label: '7d' },
  { value: '30d', label: '30d' },
  { value: '90d', label: '90d' },
] as const;

type Range = (typeof RANGE_OPTIONS)[number]['value'];

const RANGE_DAYS: Record<Range, number> = {
  '7d': 7,
  '30d': 30,
  '90d': 90,
};

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function unwrapPayload(raw: unknown): Record<string, unknown> | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  const inner = asRecord(obj.data);
  return inner ?? obj;
}

function toCount(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

function asString(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function normalizeDaily(raw: unknown): DailyCount[] {
  if (!Array.isArray(raw)) return [];
  const out: DailyCount[] = [];
  for (const item of raw) {
    const row = asRecord(item);
    if (!row) continue;
    const day = asString(row.day ?? row.date);
    if (!day) continue;
    out.push({ day, count: toCount(row.count ?? row.messages) });
  }
  return out;
}

function normalizeOverview(raw: unknown): OverviewStats | null {
  const obj = unwrapPayload(raw);
  if (!obj) return null;

  const topChannels: TopChannel[] = [];
  if (Array.isArray(obj.topChannels)) {
    for (const item of obj.topChannels) {
      const row = asRecord(item);
      if (!row) continue;
      const channelId = asString(row.channelId ?? row.id);
      if (!channelId) continue;
      topChannels.push({
        channelId,
        channelName: asString(row.channelName ?? row.name) || null,
        guildIconUrl: asString(row.guildIconUrl) || null,
        count: toCount(row.count),
      });
    }
  }

  const topUsers: TopUser[] = [];
  if (Array.isArray(obj.topUsers)) {
    for (const item of obj.topUsers) {
      const row = asRecord(item);
      if (!row) continue;
      const userId = asString(row.userId ?? row.id);
      if (!userId) continue;
      topUsers.push({
        userId,
        username: asString(row.username) || null,
        avatarUrl: asString(row.avatarUrl) || null,
        count: toCount(row.count),
      });
    }
  }

  return {
    dailyCounts: normalizeDaily(obj.dailyCounts),
    topChannels,
    topUsers,
  };
}

function normalizeInsights(raw: unknown): StatsInsights {
  const obj = unwrapPayload(raw);
  if (!obj) return EMPTY_INSIGHTS;

  const hourly: HourlyCount[] = [];
  if (Array.isArray(obj.hourly)) {
    for (const item of obj.hourly) {
      const row = asRecord(item);
      if (!row) continue;
      const hour = Number(row.hour);
      if (!Number.isFinite(hour) || hour < 0 || hour > 23) continue;
      hourly.push({ hour: Math.trunc(hour), count: toCount(row.count) });
    }
  }

  const monthly: MonthlyCount[] = [];
  if (Array.isArray(obj.monthly)) {
    for (const item of obj.monthly) {
      const row = asRecord(item);
      if (!row) continue;
      const month = asString(row.month ?? row.day);
      if (!month) continue;
      monthly.push({ month, count: toCount(row.count) });
    }
  }

  const heatmap: HeatmapCell[] = [];
  if (Array.isArray(obj.heatmap)) {
    for (const item of obj.heatmap) {
      const row = asRecord(item);
      if (!row) continue;
      const weekday = Number(row.weekday);
      const hour = Number(row.hour);
      if (!Number.isFinite(weekday) || weekday < 0 || weekday > 7) continue;
      if (!Number.isFinite(hour) || hour < 0 || hour > 23) continue;
      heatmap.push({
        weekday: Math.trunc(weekday),
        hour: Math.trunc(hour),
        count: toCount(row.count),
      });
    }
  }

  const topWords: TopWord[] = [];
  if (Array.isArray(obj.topWords)) {
    for (const item of obj.topWords) {
      const row = asRecord(item);
      if (!row) continue;
      const word = asString(row.word ?? row.text);
      if (!word) continue;
      topWords.push({ word, count: toCount(row.count) });
    }
  }

  const topEmojis: TopEmoji[] = [];
  if (Array.isArray(obj.topEmojis)) {
    for (const item of obj.topEmojis) {
      const row = asRecord(item);
      if (!row) continue;
      const emoji = asString(row.emoji ?? row.name ?? row.emojiName);
      if (!emoji) continue;
      topEmojis.push({ emoji, count: toCount(row.count) });
    }
  }

  const guilds: GuildActivity[] = [];
  if (Array.isArray(obj.guilds)) {
    for (const item of obj.guilds) {
      const row = asRecord(item);
      if (!row) continue;
      const guildId = asString(row.guildId ?? row.id);
      const name = asString(row.name ?? row.guildName) || null;
      if (!guildId && !name) continue;
      guilds.push({ guildId: guildId || name || '', name, count: toCount(row.count) });
    }
  }

  return {
    hourly,
    daily: normalizeDaily(obj.daily),
    monthly,
    heatmap,
    topWords,
    topEmojis,
    guilds,
  };
}

export default function Stats() {
  const [range, setRange] = useState<Range>('30d');
  const [stats, setStats] = useState<OverviewStats | null>(null);
  const [insights, setInsights] = useState<StatsInsights>(EMPTY_INSIGHTS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [insightsError, setInsightsError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setInsightsError(null);
    const days = RANGE_DAYS[range];

    Promise.allSettled([
      apiClient.get<unknown>(`/stats/overview?range=${range}`),
      apiClient.get<unknown>(`/stats/insights?days=${days}`),
    ])
      .then(([overviewResult, insightsResult]) => {
        if (cancelled) return;

        if (overviewResult.status === 'fulfilled') {
          const normalized = normalizeOverview(overviewResult.value.data);
          if (normalized) {
            setStats(normalized);
          } else {
            setStats(null);
            setError('Unexpected statistics response');
          }
        } else {
          setStats(null);
          setError(getApiErrorMessage(overviewResult.reason, 'Failed to load statistics'));
        }

        if (insightsResult.status === 'fulfilled') {
          setInsights(normalizeInsights(insightsResult.value.data));
        } else {
          setInsights(EMPTY_INSIGHTS);
          setInsightsError(getApiErrorMessage(insightsResult.reason, 'Insights unavailable'));
        }
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(getApiErrorMessage(err, 'Failed to load statistics'));
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [range]);

  const dailySource = useMemo(() => {
    const source = stats?.dailyCounts?.length ? stats.dailyCounts : insights.daily;
    return source.slice().sort((a, b) => a.day.localeCompare(b.day));
  }, [stats, insights.daily]);

  const dailyData = useMemo(
    () =>
      dailySource.map((item) => ({
        date: formatShortDate(item.day),
        count: item.count,
      })),
    [dailySource]
  );

  const hourlyData = useMemo(() => {
    const counts = new Map<number, number>();
    for (const item of insights.hourly) {
      counts.set(item.hour, (counts.get(item.hour) ?? 0) + item.count);
    }
    return Array.from({ length: 24 }, (_, hour) => ({
      hour,
      label: formatHourLabel(hour),
      count: counts.get(hour) ?? 0,
    }));
  }, [insights.hourly]);

  const monthlyData = useMemo(
    () =>
      insights.monthly
        .slice()
        .sort((a, b) => a.month.localeCompare(b.month))
        .map((item) => ({
          month: formatMonthLabel(item.month),
          count: item.count,
        })),
    [insights.monthly]
  );

  const heatmap = useMemo(() => {
    const cells = new Map<string, number>();
    const hasIsoSunday = insights.heatmap.some((cell) => cell.weekday === 7);
    let max = 0;
    for (const cell of insights.heatmap) {
      const weekday = hasIsoSunday
        ? cell.weekday === 7
          ? 0
          : cell.weekday
        : ((cell.weekday % 7) + 7) % 7;
      const key = `${weekday}:${cell.hour}`;
      const next = (cells.get(key) ?? 0) + cell.count;
      cells.set(key, next);
      if (next > max) max = next;
    }
    return { cells, max };
  }, [insights.heatmap]);

  const topChannels = useMemo(
    () =>
      (stats?.topChannels ?? []).map((item) => ({
        id: item.channelId,
        label: item.channelName ? `#${item.channelName}` : `#${item.channelId.slice(-6)}`,
        avatarUrl: item.guildIconUrl,
        count: item.count,
      })),
    [stats]
  );

  const topUsers = useMemo(
    () =>
      (stats?.topUsers ?? []).map((item) => ({
        id: item.userId,
        label: item.username ? `@${item.username}` : item.userId.slice(-6),
        avatarUrl: item.avatarUrl,
        count: item.count,
        to: `/users/${item.userId}`,
      })),
    [stats]
  );

  const serverActivity = useMemo(
    () =>
      insights.guilds
        .slice()
        .sort((a, b) => b.count - a.count)
        .map((item, index) => ({
          id: item.guildId || `guild-${index}`,
          label: item.name || (item.guildId ? `Server ${item.guildId.slice(-6)}` : 'Unknown server'),
          count: item.count,
          to: item.guildId ? `/guilds/${item.guildId}` : undefined,
        })),
    [insights.guilds]
  );

  const topWords = useMemo(
    () => insights.topWords.slice().sort((a, b) => b.count - a.count).slice(0, 30),
    [insights.topWords]
  );

  const topEmojis = useMemo(
    () => insights.topEmojis.slice().sort((a, b) => b.count - a.count).slice(0, 24),
    [insights.topEmojis]
  );

  const totalMessages = useMemo(
    () => dailySource.reduce((sum, item) => sum + item.count, 0),
    [dailySource]
  );

  const avgPerDay = useMemo(
    () => (dailySource.length ? Math.round(totalMessages / dailySource.length) : 0),
    [dailySource, totalMessages]
  );

  const peakDay = useMemo(
    () =>
      dailySource.reduce(
        (max, item) => (item.count > max.count ? item : max),
        { day: '', count: 0 }
      ),
    [dailySource]
  );

  const summaryCards = [
    {
      label: `Messages (${range})`,
      value: loading ? null : totalMessages.toLocaleString(),
      icon: MessageSquare,
      description: 'Total captured in period',
    },
    {
      label: 'Daily Average',
      value: loading ? null : avgPerDay.toLocaleString(),
      icon: TrendingUp,
      description: 'Mean messages per day',
    },
    {
      label: 'Peak Day',
      value: loading ? null : peakDay.count > 0 ? peakDay.count.toLocaleString() : '—',
      icon: BarChart3,
      description: !loading && peakDay.day ? formatShortDate(peakDay.day) : 'No data yet',
    },
  ];

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-6">
      <div className="mx-auto flex max-w-7xl flex-col gap-4 sm:gap-6">
        {/* Header */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1">
            <h1 className="text-2xl font-semibold tracking-tight">Analytics</h1>
            <p className="text-sm text-muted-foreground">
              Message volume, activity patterns, top channels, and most active users over time.
            </p>
          </div>
          <RangeSelector value={range} onChange={setRange} />
        </div>

        {!loading && (error || insightsError) ? (
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
            <span className="min-w-0 break-words">
              {error ? `Overview: ${error}` : ''}
              {error && insightsError ? ' · ' : ''}
              {insightsError ? `Insights: ${insightsError}` : ''}
            </span>
          </div>
        ) : null}

        {/* Summary cards */}
        <div className="grid gap-4 sm:grid-cols-3">
          {summaryCards.map((card) => (
            <Card key={card.label}>
              <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0 pb-2">
                <CardDescription className="text-sm font-medium">{card.label}</CardDescription>
                <div className="rounded-md bg-muted p-1.5">
                  <card.icon className="size-4 text-muted-foreground" />
                </div>
              </CardHeader>
              <CardContent className="flex flex-col gap-1">
                {card.value === null ? (
                  <Skeleton className="h-8 w-24" />
                ) : (
                  <p className="text-2xl font-bold tabular-nums tracking-tight">{card.value}</p>
                )}
                <p className="text-xs text-muted-foreground">{card.description}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Daily messages / server activity trend */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-3">
            <div className="flex flex-col gap-1">
              <CardTitle className="text-base font-semibold">Daily Messages</CardTitle>
              <CardDescription>Server activity trend — message volume per day in the selected period</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            {loading ? (
              <Skeleton className="h-[280px] w-full rounded-lg" />
            ) : dailyData.length === 0 ? (
              <EmptyChart />
            ) : (
              <ChartContainer config={chartConfig} className="h-[280px] w-full">
                <BarChart data={dailyData} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
                  <CartesianGrid vertical={false} strokeDasharray="3 3" className="stroke-border" />
                  <XAxis
                    dataKey="date"
                    tickLine={false}
                    axisLine={false}
                    tickMargin={8}
                    tick={{ fontSize: 11 }}
                    interval="preserveStartEnd"
                    minTickGap={16}
                  />
                  <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 11 }} allowDecimals={false} />
                  <ChartTooltip content={<ChartTooltipContent indicator="line" />} />
                  <Bar
                    dataKey="count"
                    fill="var(--color-count)"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={32}
                  />
                </BarChart>
              </ChartContainer>
            )}
          </CardContent>
        </Card>

        {/* Hourly + Monthly */}
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <Clock className="size-4 text-muted-foreground" />
                Messages by Hour
              </CardTitle>
              <CardDescription>Message volume by hour of day in the selected period</CardDescription>
            </CardHeader>
            <CardContent>
              {loading ? (
                <Skeleton className="h-[240px] w-full rounded-lg" />
              ) : insights.hourly.length === 0 ? (
                <EmptyChart height={240} label="Hourly activity data is not available yet." />
              ) : (
                <ChartContainer config={hourlyChartConfig} className="h-[240px] w-full">
                  <BarChart data={hourlyData} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
                    <CartesianGrid vertical={false} strokeDasharray="3 3" className="stroke-border" />
                    <XAxis
                      dataKey="label"
                      tickLine={false}
                      axisLine={false}
                      tickMargin={8}
                      tick={{ fontSize: 10 }}
                      interval={2}
                    />
                    <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 11 }} allowDecimals={false} />
                    <ChartTooltip content={<ChartTooltipContent indicator="line" />} />
                    <Bar
                      dataKey="count"
                      fill="var(--color-count)"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={18}
                    />
                  </BarChart>
                </ChartContainer>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <Calendar className="size-4 text-muted-foreground" />
                Messages by Month
              </CardTitle>
              <CardDescription>Long-term message volume by month</CardDescription>
            </CardHeader>
            <CardContent>
              {loading ? (
                <Skeleton className="h-[240px] w-full rounded-lg" />
              ) : insights.monthly.length === 0 ? (
                <EmptyChart height={240} label="Monthly activity data is not available yet." />
              ) : (
                <ChartContainer config={monthlyChartConfig} className="h-[240px] w-full">
                  <BarChart data={monthlyData} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
                    <CartesianGrid vertical={false} strokeDasharray="3 3" className="stroke-border" />
                    <XAxis
                      dataKey="month"
                      tickLine={false}
                      axisLine={false}
                      tickMargin={8}
                      tick={{ fontSize: 11 }}
                      interval="preserveStartEnd"
                    />
                    <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 11 }} allowDecimals={false} />
                    <ChartTooltip content={<ChartTooltipContent indicator="line" />} />
                    <Bar
                      dataKey="count"
                      fill="var(--color-count)"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={32}
                    />
                  </BarChart>
                </ChartContainer>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Activity heatmap */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base font-semibold">
              <Activity className="size-4 text-muted-foreground" />
              Activity Heatmap
            </CardTitle>
            <CardDescription>Messages by weekday and hour (local time) in the selected period</CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <Skeleton className="h-[220px] w-full rounded-lg" />
            ) : insights.heatmap.length === 0 ? (
              <EmptyChart height={200} label="Activity heatmap data is not available yet." />
            ) : (
              <div className="space-y-2">
                <div className="overflow-x-auto pb-1">
                  <div className="min-w-[620px]">
                    <div
                      className="grid gap-1"
                      style={{ gridTemplateColumns: '2.5rem repeat(24, minmax(0, 1fr))' }}
                    >
                      <div />
                      {Array.from({ length: 24 }, (_, hour) => (
                        <div
                          key={`hour-${hour}`}
                          className="text-center text-[10px] text-muted-foreground"
                        >
                          {hour % 3 === 0 ? formatHourLabel(hour) : ''}
                        </div>
                      ))}
                      {WEEKDAY_LABELS.map((dayLabel, dayIndex) => (
                        <Fragment key={dayLabel}>
                          <div className="flex items-center pr-1 text-[10px] font-medium text-muted-foreground">
                            {dayLabel}
                          </div>
                          {Array.from({ length: 24 }, (_, hour) => {
                            const count = heatmap.cells.get(`${dayIndex}:${hour}`) ?? 0;
                            const intensity =
                              heatmap.max > 0 && count > 0
                                ? Math.max(0.12, Math.min(1, Math.sqrt(count / heatmap.max)))
                                : 0;
                            return (
                              <div
                                key={`${dayIndex}-${hour}`}
                                title={`${dayLabel} ${formatHourLabel(hour)}: ${count.toLocaleString()} message${count === 1 ? '' : 's'}`}
                                className={cn(
                                  'aspect-square w-full rounded-[3px] transition-colors',
                                  count === 0 && 'bg-muted/60'
                                )}
                                style={
                                  count > 0
                                    ? { backgroundColor: `hsl(var(--chart-1) / ${intensity})` }
                                    : undefined
                                }
                              />
                            );
                          })}
                        </Fragment>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-muted-foreground">
                  <span>Each cell is one hour; darker means more messages.</span>
                  <span className="flex items-center gap-1">
                    Less
                    <span className="flex gap-0.5">
                      <span className="size-2.5 rounded-[2px] bg-muted/60" />
                      <span
                        className="size-2.5 rounded-[2px]"
                        style={{ backgroundColor: 'hsl(var(--chart-1) / 0.25)' }}
                      />
                      <span
                        className="size-2.5 rounded-[2px]"
                        style={{ backgroundColor: 'hsl(var(--chart-1) / 0.6)' }}
                      />
                      <span
                        className="size-2.5 rounded-[2px]"
                        style={{ backgroundColor: 'hsl(var(--chart-1) / 1)' }}
                      />
                    </span>
                    More
                  </span>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Top Channels + Top Users */}
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <Hash className="size-4 text-muted-foreground" />
                Top Channels
              </CardTitle>
              <CardDescription>Most active channels in the selected period</CardDescription>
            </CardHeader>
            <CardContent>
              {loading ? (
                <RankListSkeleton />
              ) : (
                <RankList items={topChannels} emptyLabel="No channel activity yet." />
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-3">
              <div className="flex flex-col gap-1">
                <CardTitle className="flex items-center gap-2 text-base font-semibold">
                  <User className="size-4 text-muted-foreground" />
                  Top Users
                </CardTitle>
                <CardDescription>Most active users in the selected period</CardDescription>
              </div>
              <Button variant="ghost" size="sm" asChild className="gap-1 text-xs">
                <Link to="/users">
                  Show All
                  <ArrowUpRight className="size-3.5" />
                </Link>
              </Button>
            </CardHeader>
            <CardContent>
              {loading ? (
                <RankListSkeleton />
              ) : (
                <RankList items={topUsers} emptyLabel="No user activity yet." />
              )}
            </CardContent>
          </Card>
        </div>

        {/* Server activity, top words, top emojis */}
        <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <Server className="size-4 text-muted-foreground" />
                Server Activity
              </CardTitle>
              <CardDescription>Message volume by server in the selected period</CardDescription>
            </CardHeader>
            <CardContent>
              {loading ? (
                <RankListSkeleton showAvatar={false} />
              ) : (
                <RankList items={serverActivity} emptyLabel="No server activity data yet." />
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <MessageSquare className="size-4 text-muted-foreground" />
                Top Words
              </CardTitle>
              <CardDescription>Most frequently used words in the selected period</CardDescription>
            </CardHeader>
            <CardContent>
              {loading ? (
                <ChipsSkeleton />
              ) : topWords.length === 0 ? (
                <ListEmpty label="No word data yet." />
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {topWords.map((item) => (
                    <span
                      key={item.word}
                      className="inline-flex max-w-full items-center gap-1.5 rounded-md border bg-muted/30 px-2 py-1 text-xs"
                    >
                      <span className="max-w-[11rem] truncate font-medium">{item.word}</span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">
                        {item.count.toLocaleString()}
                      </span>
                    </span>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <Smile className="size-4 text-muted-foreground" />
                Top Emojis
              </CardTitle>
              <CardDescription>Most frequently used emojis in the selected period</CardDescription>
            </CardHeader>
            <CardContent>
              {loading ? (
                <ChipsSkeleton />
              ) : topEmojis.length === 0 ? (
                <ListEmpty label="No emoji data yet." />
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {topEmojis.map((item, index) => (
                    <span
                      key={`${item.emoji}-${index}`}
                      className="inline-flex max-w-full items-center gap-1.5 rounded-full border bg-muted/30 px-2.5 py-1"
                    >
                      <span className="max-w-[8rem] truncate text-base leading-none">{item.emoji}</span>
                      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                        {item.count.toLocaleString()}
                      </span>
                    </span>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

      </div>
    </div>
  );
}

function RangeSelector({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  return (
    <div className="inline-flex items-center gap-0.5 self-start rounded-lg border bg-muted p-1 sm:self-auto">
      {RANGE_OPTIONS.map((opt) => (
        <button
          key={opt.value}
          type="button"
          onClick={() => onChange(opt.value)}
          className={`rounded-md px-3 py-1.5 text-xs font-medium transition-all ${
            value === opt.value
              ? 'bg-background text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

function RankList({
  items,
  emptyLabel,
}: {
  items: { id: string; label: string; avatarUrl?: string | null; count: number; to?: string }[];
  emptyLabel: string;
}) {
  const maxCount = Math.max(...items.map((item) => item.count), 1);

  if (items.length === 0) {
    return <ListEmpty label={emptyLabel} />;
  }

  return (
    <div className="flex flex-col gap-3">
      {items.slice(0, 7).map((item, index) => {
        const initials = item.label.slice(0, 2).toUpperCase();
        return (
          <div key={item.id} className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="w-4 shrink-0 text-xs tabular-nums text-muted-foreground">
                  {index + 1}
                </span>
                {item.avatarUrl !== undefined && (
                  <Avatar className="size-5 shrink-0">
                    <AvatarImage src={item.avatarUrl ?? undefined} alt={item.label} />
                    <AvatarFallback className="text-[10px]">{initials}</AvatarFallback>
                  </Avatar>
                )}
                {item.to ? (
                  <Link to={item.to} className="truncate text-sm font-medium hover:underline">
                    {item.label}
                  </Link>
                ) : (
                  <span className="truncate text-sm font-medium">{item.label}</span>
                )}
              </div>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                {item.count.toLocaleString()}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary/70 transition-all"
                style={{ width: `${Math.max((item.count / maxCount) * 100, 4)}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function RankListSkeleton({ showAvatar = true }: { showAvatar?: boolean }) {
  return (
    <div className="flex flex-col gap-3">
      {Array.from({ length: 7 }).map((_, i) => (
        <div key={i} className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {showAvatar && <Skeleton className="size-5 rounded-full" />}
              <Skeleton className="h-4 w-32" />
            </div>
            <Skeleton className="h-4 w-10" />
          </div>
          <Skeleton className="h-1.5 w-full rounded-full" />
        </div>
      ))}
    </div>
  );
}

function ChipsSkeleton() {
  return (
    <div className="flex flex-wrap gap-1.5">
      {Array.from({ length: 12 }).map((_, index) => (
        <Skeleton
          key={index}
          className="h-7 rounded-md"
          style={{ width: `${48 + ((index * 17) % 56)}px` }}
        />
      ))}
    </div>
  );
}

function ListEmpty({ label }: { label: string }) {
  return (
    <div className="flex min-h-[120px] items-center justify-center text-center text-sm text-muted-foreground">
      {label}
    </div>
  );
}

function EmptyChart({
  height = 280,
  label = 'No activity data yet',
}: {
  height?: number;
  label?: string;
}) {
  return (
    <div
      className="flex items-center justify-center rounded-lg border border-dashed"
      style={{ height }}
    >
      <div className="flex flex-col items-center gap-2 text-center">
        <BarChart3 className="size-8 text-muted-foreground/40" />
        <p className="text-sm text-muted-foreground">{label}</p>
      </div>
    </div>
  );
}

function formatShortDate(value: string) {
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatMonthLabel(value: string) {
  const normalized = /^\d{4}-\d{2}$/.test(value) ? `${value}-01` : value;
  const date = new Date(`${normalized}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, { month: 'short', year: '2-digit' });
}

function formatHourLabel(hour: number) {
  return `${hour}:00`;
}
