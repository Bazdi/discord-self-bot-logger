import { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight } from 'lucide-react';
import apiClient, { getApiErrorMessage } from '../api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { formatDateKey, parseDateKey } from '../utils/datetime';

interface DayCalendarProps {
  channelId: string;
  guildId?: string;
  selectedDay: string | null;
  onSelectDay: (day: string | null) => void;
}

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

function shortDayLabel(dayKey: string): string {
  const date = parseDateKey(dayKey);
  if (!date) return dayKey;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function extractCalendarCounts(raw: unknown): Record<string, number> {
  let list: unknown = raw;
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && 'data' in raw) {
    list = (raw as { data?: unknown }).data;
  }
  const counts: Record<string, number> = {};
  if (!Array.isArray(list)) return counts;
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    const day = typeof entry.day === 'string' ? entry.day : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    const count = Number(entry.count);
    counts[day] = Number.isFinite(count) && count > 0 ? count : 0;
  }
  return counts;
}

export function DayCalendar({ channelId, guildId, selectedDay, onSelectDay }: DayCalendarProps) {
  const [open, setOpen] = useState(false);
  const [viewDate, setViewDate] = useState<Date>(() => {
    const base = parseDateKey(selectedDay) ?? new Date();
    return new Date(base.getFullYear(), base.getMonth(), 1);
  });
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [loadingCounts, setLoadingCounts] = useState(false);
  const [countsError, setCountsError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setOpen(false);
    setCounts({});
    setCountsError(null);
  }, [channelId]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (target && containerRef.current && !containerRef.current.contains(target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const monthStart = useMemo(
    () => new Date(viewDate.getFullYear(), viewDate.getMonth(), 1),
    [viewDate]
  );
  const monthEnd = useMemo(
    () => new Date(viewDate.getFullYear(), viewDate.getMonth() + 1, 0),
    [viewDate]
  );

  useEffect(() => {
    if (!open || !channelId) return;
    let cancelled = false;
    setLoadingCounts(true);
    setCountsError(null);

    apiClient
      .get<unknown>('/messages/calendar', {
        params: {
          channelId,
          guildId: guildId || undefined,
          dateFrom: formatDateKey(monthStart),
          dateTo: formatDateKey(monthEnd),
        },
      })
      .then((res) => {
        if (cancelled) return;
        setCounts(extractCalendarCounts(res.data));
      })
      .catch((err) => {
        if (cancelled) return;
        setCounts({});
        setCountsError(getApiErrorMessage(err, 'Calendar unavailable'));
      })
      .finally(() => {
        if (!cancelled) setLoadingCounts(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, channelId, guildId, monthStart, monthEnd]);

  const cells = useMemo(() => {
    const year = viewDate.getFullYear();
    const month = viewDate.getMonth();
    const firstDayOfWeek = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const result: Array<{ key: string; dayKey: string | null; dayNumber: number | null }> = [];
    for (let i = 0; i < firstDayOfWeek; i++) {
      result.push({ key: `blank-start-${i}`, dayKey: null, dayNumber: null });
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const date = new Date(year, month, day);
      const dayKey = formatDateKey(date);
      result.push({ key: dayKey, dayKey, dayNumber: day });
    }
    while (result.length % 7 !== 0) {
      result.push({ key: `blank-end-${result.length}`, dayKey: null, dayNumber: null });
    }
    return result;
  }, [viewDate]);

  const todayKey = formatDateKey(new Date());

  const handleToggle = () => {
    const nextOpen = !open;
    if (nextOpen) {
      const base = parseDateKey(selectedDay) ?? new Date();
      setViewDate(new Date(base.getFullYear(), base.getMonth(), 1));
    }
    setOpen(nextOpen);
  };

  const shiftMonth = (delta: number) => {
    setViewDate((prev) => new Date(prev.getFullYear(), prev.getMonth() + delta, 1));
  };

  const selectDay = (dayKey: string) => {
    onSelectDay(dayKey);
    setOpen(false);
  };

  return (
    <div className="relative" ref={containerRef}>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={handleToggle}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Jump to a day"
        className={cn(
          'h-9 gap-1.5 px-2.5',
          selectedDay && 'border-primary/50 text-primary'
        )}
      >
        <CalendarIcon className="size-4" />
        <span className="hidden sm:inline">
          {selectedDay ? shortDayLabel(selectedDay) : 'Calendar'}
        </span>
      </Button>

      {open ? (
        <div
          role="dialog"
          aria-label="Jump to a day"
          className="fixed inset-x-2 top-16 z-50 max-h-[calc(100vh-5rem)] overflow-y-auto rounded-xl border bg-popover p-3 text-popover-foreground shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:max-h-none sm:w-[19.5rem] sm:overflow-visible"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8"
              onClick={() => shiftMonth(-1)}
              aria-label="Previous month"
            >
              <ChevronLeft className="size-4" />
            </Button>
            <div className="text-sm font-semibold">
              {viewDate.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8"
              onClick={() => shiftMonth(1)}
              aria-label="Next month"
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
            {WEEKDAYS.map((weekday) => (
              <div key={weekday} className="py-1">
                {weekday}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1">
            {cells.map((cell) => {
              if (!cell.dayKey || cell.dayNumber == null) {
                return <div key={cell.key} aria-hidden="true" className="h-10" />;
              }
              const dayKey = cell.dayKey;
              const count = counts[dayKey] ?? 0;
              const hasCount = count > 0;
              const isSelected = selectedDay === dayKey;
              const isToday = todayKey === dayKey;

              return (
                <button
                  key={cell.key}
                  type="button"
                  onClick={() => selectDay(dayKey)}
                  aria-label={`${dayKey}${hasCount ? `, ${count} message${count === 1 ? '' : 's'}` : ''}`}
                  aria-pressed={isSelected}
                  className={cn(
                    'flex h-10 min-w-0 flex-col items-center justify-center rounded-md text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    isSelected
                      ? 'bg-primary text-primary-foreground'
                      : hasCount
                        ? 'bg-primary/10 text-foreground hover:bg-primary/20'
                        : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                    isToday && !isSelected && 'ring-1 ring-inset ring-primary/50'
                  )}
                >
                  <span className="leading-none">{cell.dayNumber}</span>
                  <span
                    className={cn(
                      'mt-0.5 h-3 text-[9px] leading-none tabular-nums',
                      isSelected
                        ? 'text-primary-foreground/80'
                        : hasCount
                          ? 'text-primary'
                          : 'text-transparent'
                    )}
                  >
                    {hasCount ? (count > 999 ? '999+' : count) : loadingCounts ? '·' : '0'}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
            <span className="shrink-0">
              {loadingCounts ? 'Loading counts...' : countsError ? 'Counts unavailable' : 'Message counts shown'}
            </span>
            {countsError ? (
              <span className="min-w-0 truncate text-destructive" title={countsError}>
                {countsError}
              </span>
            ) : null}
          </div>

          <div className="mt-3 space-y-2 border-t pt-3">
            <label className="flex flex-col gap-1 text-[11px] font-medium text-muted-foreground">
              Jump to date
              <Input
                type="date"
                value={selectedDay ?? ''}
                onChange={(event) => {
                  const value = event.target.value;
                  if (value) selectDay(value);
                }}
                className="h-9 text-sm"
              />
            </label>
            <div className="flex items-center justify-between gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={() => selectDay(todayKey)}
              >
                Today
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={() => {
                  onSelectDay(null);
                  setOpen(false);
                }}
              >
                Back to latest
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default DayCalendar;
