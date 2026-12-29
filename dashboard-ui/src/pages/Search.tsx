import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Calendar as CalendarIcon,
  Loader2,
  Search as SearchIcon,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import apiClient, { getApiErrorMessage } from '../api/client';
import { MessageList } from '../components/MessageList';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { parseDiscordSearchQuery } from '@/lib/search-query';
import type { Filter, FilterClause, FilterGroup } from '../../../src/shared/filters';
import type { Message } from '../types/message';

interface GuildOption {
  id: string;
  name: string;
  icon?: string | null;
  messageCount?: number;
  memberCount?: number;
}

interface ChannelOption {
  id: string;
  name: string | null;
  type?: number | null;
  messageCount?: number;
}

interface UserOption {
  userId: string;
  username: string | null;
  avatarUrl?: string | null;
  messageCount?: number;
}

type SearchMessage = Message & { highlights?: string[] };

const SELECT_CLASS =
  'h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50';

function unwrapList<T>(raw: unknown): T[] {
  if (Array.isArray(raw)) return raw as T[];
  if (raw && typeof raw === 'object') {
    const data = (raw as Record<string, unknown>).data;
    if (Array.isArray(data)) return data as T[];
  }
  return [];
}

function parseLocalDateStart(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day, 0, 0, 0, 0);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date;
}

function parseLocalDateEnd(value: string): Date | null {
  const start = parseLocalDateStart(value);
  if (!start) return null;
  return new Date(
    start.getFullYear(),
    start.getMonth(),
    start.getDate(),
    23,
    59,
    59,
    999
  );
}

function combineFilters(
  parsedFilter: Filter | undefined,
  clauses: FilterClause[]
): Filter | undefined {
  const parts: (FilterClause | FilterGroup)[] = [];
  if (parsedFilter) {
    if ('combinator' in parsedFilter) {
      parts.push(...parsedFilter.filters);
    } else {
      parts.push(parsedFilter);
    }
  }
  parts.push(...clauses);
  if (parts.length === 0) return undefined;
  if (parts.length === 1) return parts[0];
  return { combinator: 'and', filters: parts };
}

export default function Search() {
  const [searchParams, setSearchParams] = useSearchParams();
  const rawQuery = searchParams.get('query') ?? '';
  const parsedQuery = useMemo(() => parseDiscordSearchQuery(rawQuery), [rawQuery]);

  const [showFilters, setShowFilters] = useState(true);

  const [guildId, setGuildId] = useState(() => searchParams.get('guild') ?? '');
  const [channelId, setChannelId] = useState(() => searchParams.get('channel') ?? '');
  const [authorId, setAuthorId] = useState(() => searchParams.get('author') ?? '');
  const [dateFrom, setDateFrom] = useState(() => searchParams.get('from') ?? '');
  const [dateTo, setDateTo] = useState(() => searchParams.get('to') ?? '');

  const [guilds, setGuilds] = useState<GuildOption[]>([]);
  const [channels, setChannels] = useState<ChannelOption[]>([]);
  const [channelsLoading, setChannelsLoading] = useState(false);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [debouncedUserSearch, setDebouncedUserSearch] = useState('');

  const [results, setResults] = useState<SearchMessage[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  // Keep explicit filters in the URL so views are shareable/bookmarkable.
  useEffect(() => {
    const next = new URLSearchParams(searchParams);
    const setOrDelete = (key: string, value: string) => {
      if (value) next.set(key, value);
      else next.delete(key);
    };
    setOrDelete('guild', guildId);
    setOrDelete('channel', channelId);
    setOrDelete('author', authorId);
    setOrDelete('from', dateFrom);
    setOrDelete('to', dateTo);
    const nextString = next.toString();
    if (nextString !== searchParams.toString()) {
      setSearchParams(next, { replace: true });
    }
  }, [guildId, channelId, authorId, dateFrom, dateTo, searchParams, setSearchParams]);

  useEffect(() => {
    let cancelled = false;
    apiClient
      .get<unknown>('/guilds')
      .then((res) => {
        if (!cancelled) setGuilds(unwrapList<GuildOption>(res.data));
      })
      .catch(() => {
        if (!cancelled) setGuilds([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!guildId) {
      setChannels([]);
      setChannelsLoading(false);
      return;
    }
    let cancelled = false;
    setChannelsLoading(true);
    apiClient
      .get<unknown>(`/guilds/${encodeURIComponent(guildId)}/channels`)
      .then((res) => {
        if (!cancelled) setChannels(unwrapList<ChannelOption>(res.data));
      })
      .catch(() => {
        if (!cancelled) setChannels([]);
      })
      .finally(() => {
        if (!cancelled) setChannelsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [guildId]);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedUserSearch(userSearch.trim()), 300);
    return () => clearTimeout(timer);
  }, [userSearch]);

  useEffect(() => {
    let cancelled = false;
    apiClient
      .get<unknown>('/users', {
        params: {
          search: debouncedUserSearch || undefined,
          sort: 'messages_desc',
          limit: '100',
        },
      })
      .then((res) => {
        if (!cancelled) setUsers(unwrapList<UserOption>(res.data));
      })
      .catch(() => {
        if (!cancelled) setUsers([]);
      });
    return () => {
      cancelled = true;
    };
  }, [debouncedUserSearch]);

  const explicitClauses = useMemo<FilterClause[]>(() => {
    const clauses: FilterClause[] = [];
    if (guildId) clauses.push({ field: 'guildId', op: 'eq', value: guildId });
    if (channelId) clauses.push({ field: 'channelId', op: 'eq', value: channelId });
    if (authorId) clauses.push({ field: 'authorId', op: 'eq', value: authorId });
    if (dateFrom) {
      const date = parseLocalDateStart(dateFrom);
      if (date) clauses.push({ field: 'createdAt', op: 'gte', value: date.toISOString() });
    }
    if (dateTo) {
      const date = parseLocalDateEnd(dateTo);
      if (date) clauses.push({ field: 'createdAt', op: 'lte', value: date.toISOString() });
    }
    return clauses;
  }, [guildId, channelId, authorId, dateFrom, dateTo]);

  const combinedFilter = useMemo(
    () => combineFilters(parsedQuery.filter, explicitClauses),
    [parsedQuery.filter, explicitClauses]
  );
  const hasCriteria = Boolean(parsedQuery.text || combinedFilter);
  const hasExplicitFilters = Boolean(guildId || channelId || authorId || dateFrom || dateTo);

  const executeSearch = useCallback(
    async (afterCursor?: string | null) => {
      if (afterCursor && loading) return;
      const seq = ++requestSeqRef.current;
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        if (parsedQuery.text) params.set('q', parsedQuery.text);
        if (combinedFilter) params.set('filters', JSON.stringify(combinedFilter));
        params.set('limit', '25');
        if (afterCursor) params.set('cursor', afterCursor);

        const res = await apiClient.get<{
          data?: SearchMessage[];
          nextCursor?: string | null;
        }>(`/search?${params.toString()}`);
        if (seq !== requestSeqRef.current) return;

        const data = Array.isArray(res.data?.data) ? res.data.data : [];
        if (afterCursor) {
          setResults((prev) => {
            const seen = new Set(prev.map((item) => item.id));
            return [...prev, ...data.filter((item) => !seen.has(item.id))];
          });
        } else {
          setResults(data);
        }
        const nextCursor = res.data?.nextCursor ?? null;
        setCursor(nextCursor);
        setHasMore(Boolean(nextCursor));
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        setError(getApiErrorMessage(err, 'Search failed. Please try again.'));
        if (!afterCursor) {
          setResults([]);
          setCursor(null);
          setHasMore(false);
        }
      } finally {
        if (seq === requestSeqRef.current) setLoading(false);
      }
    },
    [parsedQuery.text, combinedFilter, loading]
  );

  useEffect(() => {
    if (!hasCriteria) {
      requestSeqRef.current++;
      setResults([]);
      setCursor(null);
      setHasMore(false);
      setLoading(false);
      setError(null);
      return;
    }
    void executeSearch(null);
    // executeSearch identity changes only when the query or filters change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasCriteria, parsedQuery.text, combinedFilter]);

  const clearExplicitFilters = () => {
    setGuildId('');
    setChannelId('');
    setAuthorId('');
    setDateFrom('');
    setDateTo('');
  };

  const clearQuery = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('query');
    setSearchParams(next, { replace: true });
  };

  const selectedGuild = guilds.find((guild) => guild.id === guildId);
  const selectedChannel = channels.find((channel) => channel.id === channelId);
  const selectedUser = users.find((user) => user.userId === authorId);

  const channelOptions = useMemo(() => {
    if (channelId && !channels.some((channel) => channel.id === channelId)) {
      return [...channels, { id: channelId, name: null, type: null }];
    }
    return channels;
  }, [channels, channelId]);

  const guildOptions = useMemo(() => {
    if (guildId && !guilds.some((guild) => guild.id === guildId)) {
      return [...guilds, { id: guildId, name: `Guild ${guildId.slice(-6)}` }];
    }
    return guilds;
  }, [guilds, guildId]);

  const userOptions = useMemo(() => {
    if (authorId && !users.some((user) => user.userId === authorId)) {
      return [...users, { userId: authorId, username: null }];
    }
    return users;
  }, [users, authorId]);

  const filterChips = useMemo(() => {
    const chips: Array<{ key: string; label: string; onRemove: () => void }> = [];
    if (guildId) {
      chips.push({
        key: 'guild',
        label: `server:${selectedGuild?.name ?? guildId}`,
        onRemove: () => {
          setGuildId('');
          setChannelId('');
        },
      });
    }
    if (channelId) {
      chips.push({
        key: 'channel',
        label: `in:#${selectedChannel?.name ?? channelId.slice(-6)}`,
        onRemove: () => setChannelId(''),
      });
    }
    if (authorId) {
      chips.push({
        key: 'author',
        label: `from:@${selectedUser?.username ?? authorId}`,
        onRemove: () => setAuthorId(''),
      });
    }
    if (dateFrom) {
      chips.push({
        key: 'from',
        label: `after:${dateFrom}`,
        onRemove: () => setDateFrom(''),
      });
    }
    if (dateTo) {
      chips.push({
        key: 'to',
        label: `before:${dateTo}`,
        onRemove: () => setDateTo(''),
      });
    }
    return chips;
  }, [guildId, channelId, authorId, dateFrom, dateTo, selectedGuild, selectedChannel, selectedUser]);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-6">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
          <Card>
            <CardHeader className="gap-3 p-4 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col gap-1">
                  <CardTitle className="flex items-center gap-2 text-xl">
                    <SearchIcon className="size-5 text-muted-foreground" />
                    Search Results
                  </CardTitle>
                  <CardDescription>
                    {rawQuery ? (
                      <span className="break-words">
                        Query: <span className="font-mono text-foreground">{rawQuery}</span>
                      </span>
                    ) : (
                      'Combine a text query with explicit filters to find messages.'
                    )}
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant={showFilters ? 'default' : 'outline'}
                    size="sm"
                    className="gap-1.5"
                    onClick={() => setShowFilters((prev) => !prev)}
                    aria-expanded={showFilters}
                  >
                    <SlidersHorizontal className="size-3.5" />
                    Filters
                    {filterChips.length > 0 ? (
                      <span
                        className={cn(
                          'ml-0.5 rounded-full px-1.5 py-0.5 text-[10px] leading-none',
                          showFilters
                            ? 'bg-primary-foreground/20 text-primary-foreground'
                            : 'bg-primary text-primary-foreground'
                        )}
                      >
                        {filterChips.length}
                      </span>
                    ) : null}
                  </Button>
                  <Button variant="outline" size="sm" asChild>
                    <Link to="/">Back to overview</Link>
                  </Button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {parsedQuery.chips.map((chip, index) => (
                  <Badge
                    key={`query-${chip}-${index}`}
                    variant="default"
                    className="max-w-full truncate rounded-md px-2 py-1 text-xs font-medium"
                  >
                    {chip}
                  </Badge>
                ))}
                {filterChips.map((chip) => (
                  <Badge
                    key={chip.key}
                    variant="secondary"
                    className="gap-1 rounded-md py-1 pl-2 pr-1 text-xs font-medium"
                  >
                    <span className="max-w-[16rem] truncate">{chip.label}</span>
                    <button
                      type="button"
                      onClick={chip.onRemove}
                      className="rounded-sm p-0.5 text-muted-foreground transition-colors hover:bg-background/60 hover:text-foreground"
                      aria-label={`Remove ${chip.label} filter`}
                    >
                      <X className="size-3" />
                    </button>
                  </Badge>
                ))}
                {rawQuery ? (
                  <button
                    type="button"
                    onClick={clearQuery}
                    className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                  >
                    Clear query
                  </button>
                ) : null}
              </div>
            </CardHeader>

            <CardContent className="flex flex-col gap-4 p-4 pt-0 sm:p-6 sm:pt-0">
              {showFilters ? (
                <div className="rounded-lg border bg-muted/20 p-3 sm:p-4">
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="search-filter-guild" className="text-xs font-medium text-muted-foreground">
                        Server
                      </label>
                      <select
                        id="search-filter-guild"
                        value={guildId}
                        onChange={(event) => {
                          setGuildId(event.target.value);
                          setChannelId('');
                        }}
                        className={SELECT_CLASS}
                      >
                        <option value="">All servers</option>
                        {guildOptions.map((guild) => (
                          <option key={guild.id} value={guild.id}>
                            {guild.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="search-filter-channel" className="text-xs font-medium text-muted-foreground">
                        Channel
                      </label>
                      <select
                        id="search-filter-channel"
                        value={channelId}
                        onChange={(event) => setChannelId(event.target.value)}
                        disabled={!guildId || channelsLoading}
                        className={SELECT_CLASS}
                      >
                        <option value="">
                          {!guildId
                            ? 'Select a server first'
                            : channelsLoading
                              ? 'Loading channels...'
                              : 'All channels'}
                        </option>
                        {channelOptions.map((channel) => (
                          <option key={channel.id} value={channel.id}>
                            #{channel.name ?? channel.id.slice(-6)}
                            {typeof channel.messageCount === 'number'
                              ? ` (${channel.messageCount.toLocaleString()})`
                              : ''}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="search-filter-author" className="text-xs font-medium text-muted-foreground">
                        Author
                      </label>
                      <Input
                        value={userSearch}
                        onChange={(event) => setUserSearch(event.target.value)}
                        placeholder="Filter users by name..."
                        className="h-9 text-sm"
                        aria-label="Filter users by name"
                      />
                      <select
                        id="search-filter-author"
                        value={authorId}
                        onChange={(event) => setAuthorId(event.target.value)}
                        className={SELECT_CLASS}
                      >
                        <option value="">All authors</option>
                        {userOptions.map((user) => (
                          <option key={user.userId} value={user.userId}>
                            {user.username ? `@${user.username}` : `User ${user.userId.slice(-6)}`}
                            {typeof user.messageCount === 'number'
                              ? ` (${user.messageCount.toLocaleString()})`
                              : ''}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="search-filter-from" className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
                        <CalendarIcon className="size-3.5" />
                        Date from
                      </label>
                      <Input
                        id="search-filter-from"
                        type="date"
                        value={dateFrom}
                        max={dateTo || undefined}
                        onChange={(event) => setDateFrom(event.target.value)}
                        className="h-9 text-sm"
                      />
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="search-filter-to" className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
                        <CalendarIcon className="size-3.5" />
                        Date to
                      </label>
                      <Input
                        id="search-filter-to"
                        type="date"
                        value={dateTo}
                        min={dateFrom || undefined}
                        onChange={(event) => setDateTo(event.target.value)}
                        className="h-9 text-sm"
                      />
                    </div>

                    <div className="flex items-end">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-9 w-full"
                        onClick={clearExplicitFilters}
                        disabled={!hasExplicitFilters}
                      >
                        Clear filters
                      </Button>
                    </div>
                  </div>
                  <p className="mt-3 text-[11px] text-muted-foreground">
                    Explicit filters are combined with the query text. Dates are inclusive and use
                    your local timezone.
                  </p>
                </div>
              ) : null}

              {error ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                >
                  <span className="min-w-0 break-words">{error}</span>
                  {hasCriteria ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={() => void executeSearch(null)}
                    >
                      Retry
                    </Button>
                  ) : null}
                </div>
              ) : null}

              <div className="flex flex-col gap-2">
                {loading && results.length === 0 ? (
                  <div className="flex flex-col gap-2">
                    {Array.from({ length: 3 }).map((_, index) => (
                      <div key={index} className="flex items-start gap-3 rounded-lg border p-3">
                        <Skeleton className="size-9 shrink-0 rounded-full" />
                        <div className="flex flex-1 flex-col gap-2">
                          <Skeleton className="h-4 w-32" />
                          <Skeleton className="h-3 w-full max-w-md" />
                        </div>
                      </div>
                    ))}
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Loader2 className="size-3.5 animate-spin" />
                      Searching...
                    </div>
                  </div>
                ) : null}

                {!loading && !error && results.length === 0 && hasCriteria ? (
                  <div className="flex items-center gap-2 rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
                    <SearchIcon className="size-4 shrink-0" />
                    No results found for this query and filter combination.
                  </div>
                ) : null}

                {!hasCriteria ? (
                  <div className="flex flex-col gap-2 rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
                    <div className="flex items-center gap-2">
                      <SearchIcon className="size-4 shrink-0" />
                      Use the top search bar with a query like{' '}
                      <code className="rounded bg-muted px-1 py-0.5 text-xs">
                        hello in:1241473215264460885
                      </code>
                      , or choose filters above to browse messages.
                    </div>
                  </div>
                ) : null}

                {results.length > 0 ? (
                  <MessageList messages={results} detailLink />
                ) : null}
              </div>

              {results.length > 0 || hasMore ? (
                <div className="flex flex-col gap-2 border-t pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>
                      Showing {results.length.toLocaleString()} result
                      {results.length === 1 ? '' : 's'}
                      {hasMore ? ' (more available)' : ''}
                    </span>
                    {loading ? (
                      <span className="inline-flex items-center gap-1.5">
                        <Loader2 className="size-3.5 animate-spin" />
                        Loading...
                      </span>
                    ) : null}
                  </div>
                  {hasMore ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void executeSearch(cursor)}
                      disabled={loading || !cursor}
                      className="w-full"
                    >
                      {loading ? 'Loading...' : 'Load more results'}
                    </Button>
                  ) : (
                    <div className="text-center text-[11px] text-muted-foreground">
                      End of results
                    </div>
                  )}
                </div>
              ) : null}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
