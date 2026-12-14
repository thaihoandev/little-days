import { journalMedia } from './JournalClip.js';
import { WeeklyRecap } from './WeeklyRecap.js';
import { CalendarExport } from './CalendarExport.js';
import { FirstMemory } from './FirstMemory.js';
import { readingKey, getReading, useReadingPosition } from './reading-state.js';
import { ActionPopover } from './ActionPopover.js';
import {
  Fragment,
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Heart,
  Plus,
  Search,
  X,
  ImagePlus,
  ArrowUpRight,
  Trash2,
  Repeat2,
  NotebookPen,
  BookOpen,
  UsersRound,
  MapPin,
  Pencil,
  Maximize2,
  CheckCheck,
  History,
  MessageCircle,
  Bell,
} from 'lucide-react';
import { type Album, todayIn, daysTogether, dateString } from '../../../packages/domain/index.js';
import {
  type JournalEntry,
  type JournalContent,
  type TimelineSharingState,
  journalKindNames,
  monthDays,
  occursOn,
  nextOccurrence,
  memoriesOnThisDay,
} from '../../../packages/domain/journal.js';
import { api, ApiError, clearReadMemory } from './api.js';
import { PhotoLightbox, ConfirmDialog } from './Overlays.js';
import { TimelineSharingPanel } from './TimelineSharingPanel.js';
import { LocationFields } from './LocationFields.js';
import { MemoryMapDialog } from './MemoryMapDialog.js';
import { UserAvatar } from './UserAvatar.js';
import { groupJournalDays } from '../../../packages/domain/journal-feed.js';
import { uploadImage, uploadBatch } from './image-upload.js';
import type { MilestoneLocation } from '../../../packages/domain/journal.js';
import { TimelineAlbumDialog, type TimelineChoice } from './TimelineAlbumDialog.js';
import { TimelineHeading } from './TimelineHeading.js';
import { TimelineTrail } from './TimelineTrail.js';
import { JournalDetails, JournalTrash } from './JournalDetails.js';
import { JournalDialog, JournalPhotoTiles } from './JournalDialog.js';
import { PhotoDownload } from './PhotoDownload.js';
import { useLibraryPage, useDebounced } from './useLibraryPage.js';
import type { FeedEntry } from '../../../packages/domain/library.js';
import { thumbnailUrl } from './thumbnail.js';
import { ReminderDialog } from './ReminderControls.js';
import { HolidayIcon, useHolidays } from './Holidays.js';
import { holidayCategoryNames, type Holiday } from '../../../packages/domain/holidays.js';
import type { ReminderSource, NotificationView } from '../../../packages/domain/reminders.js';
import { PlanFields } from './PlanFields.js';
import type { TimelineSpace } from '../../../packages/domain/journal.js';
type JournalState = {
  version: string;
  scope: string;
  albumVersion?: string;
  sharing?: TimelineSharingState;
};
const recentDashboards = new Map<
  string,
  { state: JournalState; entries: JournalEntry[]; sharing: TimelineSharingState; at: number }
>();
const spaceSelection = new Map<string, string>();
export function clearDashboardMemory() {
  recentDashboards.clear();
  spaceSelection.clear();
  clearReadMemory();
}
const MemoryMap = lazy(() => import('./MemoryMap.js'));

type Item = JournalEntry & { album?: Album };
const isBook = (entry: Item) => !!entry.album && entry.id.startsWith('start-');
const storyCategory = (entry: Item) =>
  entry.album ? (isBook(entry) ? 'Album' : 'Kỉ niệm trong album') : journalKindNames[entry.kind];
async function readSharing() {
  try {
    return await api<TimelineSharingState>('/timeline-sharing');
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}
const dateLabel = (
  date: string,
  options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', year: 'numeric' },
) =>
  new Intl.DateTimeFormat('vi-VN', { ...options, timeZone: 'UTC' }).format(
    new Date(date + 'T12:00:00Z'),
  );
export default function JournalDashboard({
  albums,
  mode,
  onOpenAlbum,
  onCreatedAlbum,
  userId,
  verified,
  displayName,
  enhancedReady,
  clipsReady = false,
  independentSpacesReady = false,
  communityReady = false,
  libraryReady = false,
  remindersReady = false,
  sharedPlansReady = false,
  separateSpaces = false,
  onRefreshAlbums,
  showHolidays = true,
  focusDate,
  notifications = [],
  onOpenDay,
  homeActions,
  weeklyReady = false,
  sharingRequested = false,
  focusEntry,
  focusSpace,
  onClearFocus,
  onViewRecaps = () => {},
  onOpenTogether,
}: {
  albums: Album[];
  mode: 'home' | 'timeline' | 'calendar';
  onOpenAlbum: (album: Album) => void;
  onCreatedAlbum: (album: Album) => void;
  userId: string;
  verified: boolean;
  displayName?: string;
  enhancedReady: boolean;
  clipsReady?: boolean;
  independentSpacesReady?: boolean;
  communityReady?: boolean;
  libraryReady?: boolean;
  remindersReady?: boolean;
  sharedPlansReady?: boolean;
  separateSpaces?: boolean;
  onRefreshAlbums?: (force?: boolean) => Promise<void>;
  showHolidays?: boolean;
  focusDate?: string;
  focusEntry?: string;
  focusSpace?: string;
  onClearFocus?: () => void;
  notifications?: NotificationView[];
  onOpenDay?: (date: string) => void;
  homeActions?: (
    spaces: TimelineSpace[],
    refreshKey: string,
    ready: boolean,
  ) => import('react').ReactNode;
  weeklyReady?: boolean;
  sharingRequested?: boolean;
  onViewRecaps?: () => void;
  onOpenTogether?: (space: string) => void;
}) {
  const viewKey = useRef(readingKey(userId, mode)).current;
  const remembered = useRef(getReading(viewKey)).current;
  const [today, setToday] = useState(() =>
    todayIn(Intl.DateTimeFormat().resolvedOptions().timeZone),
  );
  const [newKind, setNewKind] = useState<JournalContent['kind']>('memory');
  const [calendarExport, setCalendarExport] = useState<JournalEntry | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [expandedDays, setExpandedDays] = useState<Set<string>>(new Set(remembered.expanded));
  const [homeExpanded, setHomeExpanded] = useState(false);
  useEffect(() => {
    setExpandedDays(new Set(remembered.expanded));
    setHomeExpanded(false);
  }, [mode, userId]);
  const [reminderTarget, setReminderTarget] = useState<{
    source: ReminderSource;
    title: string;
  } | null>(null);
  const [holidayDraft, setHolidayDraft] = useState<Partial<JournalContent>>();
  const [locationDraft, setLocationDraft] = useState<Partial<JournalContent>>();
  const [locationHint, setLocationHint] = useState<MilestoneLocation>();
  const [convertingPlan, setConvertingPlan] = useState(false);
  const loadVersion = useRef(0);
  const [contentVersion, setContentVersion] = useState(0);
  const [sharingReady, setSharingReady] = useState(false);
  const [details, setDetails] = useState<{ entry: JournalEntry; tab: 'social' | 'history' } | null>(
      null,
    ),
    [trashOpen, setTrashOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(false),
    [mapPoint, setMapPoint] = useState<MilestoneLocation | null>(null);
  const [openingPoint, setOpeningPoint] = useState(false);
  const [sharing, setSharing] = useState<TimelineSharingState>({ ownId: userId, grants: [] }),
    [sharingOpen, setSharingOpen] = useState(false),
    [selectedTimeline, setSelectedTimeline] = useState(remembered.timeline || 'all'),
    [deleting, setDeleting] = useState<JournalEntry | null>(null),
    [deletingBusy, setDeletingBusy] = useState(false);
  const legacyOptions = [
    { id: userId, label: 'Dòng thời gian của tôi' },
    ...sharing.grants
      .filter((g) => g.memberId === userId && g.state === 'active')
      .map((g) => ({ id: g.timelineOwner, label: 'Cùng ' + g.ownerLabel })),
  ];
  const timelineOptions =
    sharedPlansReady && sharing.spaces?.length
      ? sharing.spaces.map((space) => ({
          id: space.id,
          label: space.shared
            ? space.title + ' · ' + space.members.map((m) => m.displayName).join(' & ')
            : space.title,
        }))
      : legacyOptions;
  const currentSpace = sharing.spaces?.find((s) => s.id === selectedTimeline);
  const syncState = useRef<JournalState | undefined>(undefined);
  const refreshBusy = useRef(false);
  const selectionReady = useRef(false);
  const applySharing = (state: TimelineSharingState | null) => {
    setSharingReady(!!state);
    setSharing(state || { ownId: userId, grants: [] });
    if (
      sharedPlansReady &&
      mode === 'timeline' &&
      state &&
      (!selectionReady.current ||
        (!spaceSelection.has(userId) &&
          state.spaces?.some((s) => s.shared && s.members.length > 1)))
    ) {
      const desired =
        remembered.timeline ||
        spaceSelection.get(userId) ||
        state.spaces?.find((s) => s.shared && s.members.length > 1)?.id ||
        (separateSpaces ? state.spaces?.find((s) => !s.shared)?.id : undefined) ||
        'all';
      setSelectedTimeline(
        desired === 'all' || state.spaces?.some((s) => s.id === desired) ? desired : 'all',
      );
      selectionReady.current = true;
    }
  };
  const [chosen, setChosen] = useState<string[]>([]),
    [creatingAlbum, setCreatingAlbum] = useState(false);
  useEffect(() => {
    if (sharingRequested && mode === 'timeline') setSharingOpen(true);
  }, [sharingRequested, mode]);
  const chosenItems = useRef(new Map<string, Item>());
  const [photoPreview, setPhotoPreview] = useState<{
    photos: JournalEntry['assets'];
    index: number;
  } | null>(null);
  useEffect(() => {
    const timer = setInterval(
      () => setToday(todayIn(Intl.DateTimeFormat().resolvedOptions().timeZone)),
      60000,
    );
    return () => clearInterval(timer);
  }, []);
  const [selected, setSelected] = useState(remembered.selected || today),
    [month, setMonth] = useState(remembered.month || today.slice(0, 7)),
    [entries, setEntries] = useState<JournalEntry[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [query, setQuery] = useState(remembered.query || ''),
    [kind, setKind] = useState(remembered.kind || 'all'),
    [limit, setLimit] = useState(20),
    [editing, setEditing] = useState<JournalEntry | null | undefined>();
  useEffect(() => {
    if (focusDate && dateString.safeParse(focusDate).success) {
      setSelected(focusDate);
      setMonth(focusDate.slice(0, 7));
    }
  }, [focusDate]);
  const holidayData = useHolidays(month, remindersReady && showHolidays && mode !== 'timeline');
  const holidaysByDay = useMemo(() => {
    const map = new Map<string, Holiday[]>();
    for (const holiday of holidayData.items)
      map.set(holiday.date, [...(map.get(holiday.date) || []), holiday]);
    return map;
  }, [holidayData.items]);
  const planHoliday = (holiday: Holiday) => {
    setSelected(holiday.date);
    setHolidayDraft({
      title: 'Kế hoạch · ' + holiday.title,
      date: holiday.date,
      note: holiday.hint,
      kind: 'plan',
      annual: false,
    });
    setNewKind('plan');
    setEditing(null);
  };
  const paged = mode === 'timeline' && libraryReady;
  const search = useDebounced(query);
  const pageQuery = new URLSearchParams({
    limit: '20',
    q: search,
    kind,
    timeline: selectedTimeline,
    today,
  });
  const feed = useLibraryPage<FeedEntry>('/library/feed?' + pageQuery, paged && !loading);
  const restoreCount = Math.min(200, remembered.count || 0);
  const moreToRestore =
    paged && !feed.error && feed.items.length < restoreCount && !!feed.nextCursor;
  useEffect(() => {
    if (!loading && !feed.loading && moreToRestore) feed.loadMore();
  }, [loading, feed.loading, feed.items.length, feed.nextCursor, moreToRestore]);
  useReadingPosition(
    viewKey,
    {
      query,
      kind,
      timeline: selectedTimeline,
      selected,
      month,
      expanded: [...expandedDays],
      count: feed.items.length,
    },
    !loading && (!paged || feed.ready) && !feed.loading && !moreToRestore && !error && !feed.error,
  );
  const points = useLibraryPage<FeedEntry>(
    '/library/map?' + pageQuery,
    paged && enhancedReady && !loading,
  );
  const fromFeed = (item: FeedEntry): Item => ({
    ...item,
    album: item.albumId ? albums.find((a) => a.id === item.albumId) : undefined,
  });
  useEffect(() => {
    let active = true;
    const version = ++loadVersion.current;
    const cacheKey =
      userId + ':' + (paged ? 'paged' : 'full') + ':' + (separateSpaces ? 'spaces-v2' : 'legacy');
    const load = async () => {
      const stamp = sharedPlansReady
        ? await api<JournalState>('/journal-state?sharing=1')
        : undefined;
      const cached = recentDashboards.get(cacheKey);
      if (stamp?.albumVersion && (!cached || cached.state.albumVersion !== stamp.albumVersion))
        await onRefreshAlbums?.(!!cached);
      const result =
        stamp && cached && cached.state.version === stamp.version && Date.now() - cached.at < 120000
          ? ([cached.entries, cached.sharing] as const)
          : await Promise.all([
              paged ? Promise.resolve([]) : api<JournalEntry[]>('/journal'),
              stamp?.sharing ? Promise.resolve(stamp.sharing) : readSharing(),
            ]);
      return { result, stamp };
    };
    void load()
      .then(({ result: [data, state], stamp }) => {
        if (active && version === loadVersion.current) {
          setEntries(data);
          applySharing(state);
          syncState.current = stamp;
          if (stamp && state) {
            recentDashboards.set(cacheKey, {
              entries: data,
              sharing: state,
              state: stamp,
              at: Date.now(),
            });
            if (recentDashboards.size > 4)
              recentDashboards.delete(recentDashboards.keys().next().value!);
          }
        }
      })
      .catch((e) => {
        if (active && version === loadVersion.current) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      loadVersion.current++;
    };
  }, [mode, libraryReady, userId, sharedPlansReady, separateSpaces]);
  const refresh = async (background = false) => {
    if (refreshBusy.current) return;
    refreshBusy.current = true;
    try {
      const stamp = sharedPlansReady
        ? await api<JournalState>(background ? '/journal-state' : '/journal-state?sharing=1')
        : undefined;
      if (background && sharingReady && stamp && stamp.version === syncState.current?.version)
        return;
      if (stamp && syncState.current && stamp.scope !== syncState.current.scope) {
        setEntries([]);
        feed.setItems([]);
        points.setItems([]);
        recentDashboards.clear();
      }
      if (stamp?.albumVersion && stamp.albumVersion !== syncState.current?.albumVersion)
        await onRefreshAlbums?.(true);
      const version = ++loadVersion.current;
      if (paged) {
        feed.refresh();
        points.refresh();
      }
      const [data, state] = await Promise.all([
        paged ? Promise.resolve([]) : api<JournalEntry[]>('/journal'),
        stamp?.sharing ? Promise.resolve(stamp.sharing) : readSharing(),
      ]);
      if (version !== loadVersion.current) return;
      setEntries(data);
      applySharing(state);
      syncState.current = stamp;
      if (stamp && state) {
        recentDashboards.set(
          userId +
            ':' +
            (paged ? 'paged' : 'full') +
            ':' +
            (separateSpaces ? 'spaces-v2' : 'legacy'),
          {
            entries: data,
            sharing: state,
            state: stamp,
            at: Date.now(),
          },
        );
        if (recentDashboards.size > 4)
          recentDashboards.delete(recentDashboards.keys().next().value!);
      }
      setError('');
      if (
        selectedTimeline !== 'all' &&
        (separateSpaces
          ? !state?.spaces?.some((s) => s.id === selectedTimeline)
          : selectedTimeline !== userId &&
            !state?.grants.some(
              (g) =>
                g.memberId === userId &&
                g.timelineOwner === selectedTimeline &&
                g.state === 'active',
            ))
      )
        setSelectedTimeline(
          separateSpaces ? state?.spaces?.find((s) => !s.shared)?.id || 'all' : 'all',
        );
    } finally {
      refreshBusy.current = false;
    }
  };
  useEffect(() => {
    const update = () => {
      if (document.visibilityState === 'visible' && editing === undefined && !sharingOpen)
        void refresh(true).catch((e) => {
          if (e instanceof ApiError && (e.status === 401 || e.status === 404)) {
            setEntries([]);
            feed.setItems([]);
            points.setItems([]);
            recentDashboards.clear();
          }
          setError(e.message);
        });
    };
    const timer = setInterval(update, 30000);
    window.addEventListener('focus', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, [
    editing,
    sharingOpen,
    selectedTimeline,
    paged,
    search,
    kind,
    feed.items.length,
    chosen.length,
    sharingReady,
  ]);
  useEffect(() => setLimit(20), [query, kind, mode]);
  const albumItems: Item[] = useMemo(
    () =>
      albums.flatMap((album) => [
        {
          id: 'start-' + album.id,
          title: 'Ngày bắt đầu · ' + album.names.join(' & '),
          date: album.startDate,
          note: 'Câu chuyện của hai đứa bắt đầu từ đây.',
          kind: 'anniversary' as const,
          annual: album.startDateAnnual === true,
          assets: album.assets.slice(0, 1),
          revision: album.revision,
          createdAt: album.createdAt,
          updatedAt: album.updatedAt,
          album,
        },
        ...album.memories.map((memory) => ({
          ...memory,
          id: album.id + ':' + memory.id,
          note: memory.body,
          kind: 'memory' as const,
          annual: false,
          assets: album.assets.filter((a) => a.id === memory.assetId),
          revision: album.revision,
          createdAt: album.createdAt,
          updatedAt: album.updatedAt,
          album,
        })),
      ]),
    [albums],
  );
  const all: Item[] = useMemo(
    () =>
      (paged ? feed.items.map(fromFeed) : [...entries, ...albumItems]).filter((e: Item) =>
        mode === 'timeline'
          ? paged ||
            selectedTimeline === 'all' ||
            (e.spaceId ||
              (e.album && separateSpaces
                ? sharing.spaces?.find((s) => !s.shared)?.id
                : undefined) ||
              e.timelineId ||
              userId) === selectedTimeline
          : e.calendarVisible !== false,
      ),
    [
      paged,
      feed.items,
      entries,
      albumItems,
      albums,
      mode,
      selectedTimeline,
      userId,
      separateSpaces,
      sharing.spaces,
    ],
  );
  const upcomingFrom = mode === 'calendar' ? selected : today;
  const homeSpace = sharing.spaces?.find((space) => space.shared && space.members.length > 1);
  const upcoming = all
    .map((entry) => ({ entry, next: nextOccurrence(entry, upcomingFrom) }))
    .filter((i): i is { entry: Item; next: string } => !!i.next)
    .filter((i) => mode !== 'calendar' || i.next > selected)
    .filter(
      (i) =>
        mode !== 'home' ||
        (i.next > today &&
          (i.entry.kind === 'plan' || i.entry.kind === 'anniversary' || i.entry.annual)),
    )
    .sort((a, b) => a.next.localeCompare(b.next))
    .slice(0, 4);
  const homePlan = upcoming.find(
    (item) => item.entry.kind === 'plan' && daysTogether(today, item.next) <= 7,
  );
  const agenda = [
    ...upcoming.map(({ entry, next }) => ({
      id: entry.id,
      title: entry.title,
      date: next,
      entry,
      holiday: undefined as Holiday | undefined,
    })),
    ...(remindersReady && showHolidays
      ? holidayData.items
          .filter((h) => h.date > selected)
          .map((holiday) => ({
            id: holiday.id,
            title: holiday.title,
            date: holiday.date,
            entry: undefined as Item | undefined,
            holiday,
          }))
      : []),
  ]
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    .slice(0, 5);
  useEffect(() => {
    for (const id of chosen) {
      const current = all.find((entry) => entry.id === id);
      if (current) chosenItems.current.set(id, current);
    }
    for (const id of chosenItems.current.keys())
      if (!chosen.includes(id)) chosenItems.current.delete(id);
  }, [chosen, all]);
  const choices: TimelineChoice[] = chosen
    .map((id) => all.find((entry) => entry.id === id) || chosenItems.current.get(id))
    .filter((e): e is Item => !!e && !e.timelineId)
    .map((entry) => ({
      entry,
      source: entry.album
        ? {
            kind: entry.id.startsWith('start-') ? 'album-start' : 'album-memory',
            id: entry.album.id,
            expectedRevision: entry.album.revision,
            ...(entry.id.startsWith('start-') ? {} : { memoryId: entry.id.split(':')[1] }),
          }
        : { kind: 'journal', id: entry.id, expectedRevision: entry.revision },
    }));
  const dayItems = all.filter((item) => occursOn(item, selected)),
    filtered = all
      .filter(
        (item) =>
          (kind === 'all' || item.kind === kind) &&
          (!query ||
            (item.title + ' ' + item.note)
              .toLocaleLowerCase('vi')
              .includes(query.toLocaleLowerCase('vi'))),
      )
      .sort((a, b) => b.date.localeCompare(a.date));
  const pagedPoints = useMemo(() => points.items.map(fromFeed), [points.items, albums]);
  const mapEntries = paged ? pagedPoints : mode === 'timeline' ? filtered : all;
  const todayItems = all.filter((item) => occursOn(item, today));
  const visible =
    mode === 'calendar'
      ? dayItems
      : mode === 'home'
        ? todayItems.slice(0, homeExpanded ? 4 : 2)
        : paged
          ? filtered
          : filtered.slice(0, limit);
  const [year, monthIndex] = month.split('-').map(Number),
    days = monthDays(year, monthIndex - 1);
  const groupedDays = groupJournalDays(
    visible.map((entry) =>
      mode !== 'timeline' && occursOn(entry, mode === 'home' ? today : selected)
        ? { ...entry, occurrenceDate: mode === 'home' ? today : selected }
        : entry,
    ),
  );
  const moveMonth = (delta: number) => {
    const d = new Date(Date.UTC(year, monthIndex - 1 + delta, 1));
    if (d.getUTCFullYear() >= 1900 && d.getUTCFullYear() <= 2200)
      setMonth(d.toISOString().slice(0, 7));
  };
  const update = (entry: JournalEntry) => {
    loadVersion.current++;
    setContentVersion((value) => value + 1);
    setEntries((previous) => [entry, ...previous.filter((e) => e.id !== entry.id)]);
    if (paged) {
      feed.refresh();
      points.refresh();
    }
  };
  const openMapEntry = async (entry: JournalEntry) => {
    if (!paged) {
      setEditing(entry);
      return;
    }
    setOpeningPoint(true);
    try {
      setEditing(await api<JournalEntry>('/journal/' + entry.id));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setOpeningPoint(false);
    }
  };
  useEffect(() => {
    if (mode !== 'timeline' || !focusEntry || !sharingReady) return;
    if (!/^[a-f0-9-]{36}$/i.test(focusEntry)) return;
    const controller = new AbortController();
    void api<JournalEntry>('/journal/' + encodeURIComponent(focusEntry), {
      signal: controller.signal,
    })
      .then((entry) => {
        if (controller.signal.aborted) return;
        if (focusSpace && entry.spaceId !== focusSpace)
          throw Error('Dấu mốc không còn ở không gian này.');
        if (focusSpace) {
          setSelectedTimeline(focusSpace);
          spaceSelection.set(userId, focusSpace);
        }
        setEditing(entry);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [mode, focusEntry, focusSpace, sharingReady, userId]);
  const remove = async (entry: JournalEntry) => {
    if (deletingBusy) return;
    setDeletingBusy(true);
    try {
      await api('/journal/' + entry.id, {
        method: 'DELETE',
        body: JSON.stringify({ expectedRevision: entry.revision }),
      });
      loadVersion.current++;
      setContentVersion((value) => value + 1);
      setEntries((previous) => previous.filter((e) => e.id !== entry.id));
      if (paged) {
        feed.refresh();
        points.refresh();
      }
      setDeleting(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setDeletingBusy(false);
    }
  };
  return (
    <section
      className={'journal-home ' + mode + '-mode' + (mode !== 'timeline' ? ' daily-cards' : '')}
      aria-label="Lịch và dòng thời gian của bạn"
    >
      <div className="journal-hero">
        <div>
          {mode === 'timeline' ? (
            currentSpace?.shared ? (
              <div className="timeline-heading-edit">
                <h1>{currentSpace.title}</h1>
                <p>
                  {currentSpace.members.map((m) => m.displayName).join(' & ')} · Cùng viết một câu
                  chuyện
                </p>
              </div>
            ) : (
              <TimelineHeading />
            )
          ) : (
            <>
              <h1>
                {mode === 'calendar'
                  ? 'Lịch của ' + (displayName || 'mình')
                  : 'Hôm nay của ' + (displayName || 'bạn')}
              </h1>
            </>
          )}
          <span className="journal-today">
            <CalendarDays size={15} />
            {dateLabel(today, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
          </span>
        </div>
        <div className="journal-primary-actions">
          {mode === 'timeline' && (
            <button
              className="button quiet journal-share-action"
              disabled={!sharingReady}
              aria-label="Chia sẻ dòng thời gian"
              title={
                sharingReady
                  ? 'Chia sẻ dòng thời gian'
                  : 'Chia sẻ tạm thời chưa sẵn sàng; lịch riêng vẫn sử dụng bình thường.'
              }
              onClick={() => setSharingOpen(true)}
            >
              <UsersRound size={17} />
              <span className="share-action-label">Chia sẻ dòng thời gian</span>
              {mode === 'timeline' &&
                sharing.grants.some((g) => g.memberId === userId && g.state === 'pending') && (
                  <span className="invitation-count">
                    {
                      sharing.grants.filter((g) => g.memberId === userId && g.state === 'pending')
                        .length
                    }
                  </span>
                )}
            </button>
          )}
          <button
            className="button primary moment-primary-action"
            aria-label="Thêm dấu mốc"
            onClick={() => {
              setNewKind('memory');
              setEditing(null);
            }}
          >
            <Plus size={17} />
            {mode === 'calendar'
              ? `Thêm cho ngày ${Number(selected.slice(-2))}/${Number(selected.slice(5, 7))}`
              : 'Thêm dấu mốc'}
          </button>
        </div>
      </div>
      {sharing.grants.some((g) => g.memberId === userId && g.state === 'pending') && (
        <button className="timeline-invitation-banner" onClick={() => setSharingOpen(true)}>
          <UsersRound size={18} />
          <span>Bạn có lời mời cùng xây dựng dòng thời gian</span>
          <ArrowUpRight size={16} />
        </button>
      )}
      {mode === 'home' &&
        !loading &&
        !error &&
        sharingReady &&
        entries.length === 0 &&
        albums.length === 0 && (
          <FirstMemory
            actor={userId}
            onCreate={() => {
              setNewKind('memory');
              setSelected(today);
              setSelectedTimeline(sharing.spaces?.find((s) => !s.shared)?.id || 'all');
              setEditing(null);
            }}
          />
        )}
      {mode === 'home' && weeklyReady && (
        <WeeklyRecap
          spaces={sharing.spaces || []}
          ready={sharingReady}
          refreshKey={`${syncState.current?.version || ''}:${contentVersion}`}
          onCreated={onCreatedAlbum}
          onViewRecaps={onViewRecaps}
          onAddDay={(date, space) => {
            setSelected(date);
            setMonth(date.slice(0, 7));
            setSelectedTimeline(space);
            setNewKind('memory');
            setEditing(null);
          }}
        />
      )}

      {mode === 'home' && sharingReady && (
        <button
          className="home-next-step"
          onClick={() => {
            if (homePlan) setEditing(homePlan.entry);
            else if (homeSpace && onOpenTogether) onOpenTogether(homeSpace.id);
            else {
              setNewKind('memory');
              setEditing(null);
            }
          }}
        >
          <span className="next-step-seal">
            <Heart size={19} />
          </span>
          <span>
            <small>
              {homePlan
                ? dateLabel(homePlan.next)
                : homeSpace && onOpenTogether
                  ? homeSpace.title
                  : 'MỘT CHÚT CHO HÔM NAY'}
            </small>
            <strong>
              {homePlan
                ? 'Chuẩn bị cho ' + homePlan.entry.title
                : homeSpace && onOpenTogether
                  ? 'Câu hỏi hôm nay của hai đứa'
                  : 'Giữ lại một điều nhỏ hôm nay'}
            </strong>
          </span>
          <ArrowUpRight size={18} />
        </button>
      )}
      {mode === 'home' &&
        homeActions?.(
          sharing.spaces || [],
          String(syncState.current?.version || '') + ':' + contentVersion,
          sharingReady,
        )}
      {mode === 'timeline' &&
        (separateSpaces || timelineOptions.length > 1 || sharing.spaces?.some((s) => s.shared)) && (
          <div className="timeline-scope">
            <div>
              <span className="eyebrow">NƠI GIỮ NHỮNG NGÀY</span>
              <strong>Không gian đang mở</strong>
              <small>
                {selectedTimeline === 'all'
                  ? 'Tổng hợp nội dung từ các không gian bạn được xem.'
                  : currentSpace?.shared
                    ? 'Các thành viên cùng xem và chỉnh sửa tại đây.'
                    : 'Nội dung riêng chỉ mình bạn xem.'}
              </small>
            </div>
            <select
              aria-label="Chọn dòng thời gian"
              value={selectedTimeline}
              onChange={(e) => {
                setSelectedTimeline(e.target.value);
                spaceSelection.set(userId, e.target.value);
                if (spaceSelection.size > 10)
                  spaceSelection.delete(spaceSelection.keys().next().value!);
                setChosen([]);
              }}
            >
              <option value="all">Tất cả không gian của tôi</option>
              {timelineOptions.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
        )}
      {mode === 'timeline' && (
        <div className="journey-intro">
          <div className="journey-numbers" aria-label="Câu chuyện qua những con số">
            <div>
              <Heart size={19} />
              <strong>
                {paged ? (feed.stats?.milestones ?? 0) : all.filter((e) => !e.album).length}
              </strong>
              <span>dấu mốc đã giữ</span>
            </div>
            <div>
              <ImagePlus size={19} />
              <strong>
                {paged
                  ? (feed.stats?.photos ?? 0)
                  : new Set(all.flatMap((e) => e.assets.map((a) => a.id))).size}
              </strong>
              <span>tấm ảnh kỉ niệm</span>
            </div>
            <div>
              <CalendarDays size={19} />
              <strong>
                {paged
                  ? (feed.stats?.upcoming ?? 0)
                  : all.filter((e) => !!nextOccurrence(e, today)).length}
              </strong>
              <span>ngày đang chờ</span>
            </div>
          </div>
        </div>
      )}
      {error && (
        <p className="error-banner" role="alert">
          {error}
          <button
            className="text-button"
            onClick={() => {
              setError('');
              refresh().catch((e) => setError(e.message));
            }}
          >
            Tải lại
          </button>
        </p>
      )}
      {paged && feed.error && (
        <p className="error-banner" role="alert">
          {feed.error} <button onClick={feed.retry}>Thử lại</button>
        </p>
      )}
      {mode === 'calendar' && (
        <div className="journal-overview">
          <section className="calendar-card" aria-label="Lịch tháng">
            <header>
              <div>
                <span className="eyebrow">LỊCH CỦA CHÚNG MÌNH</span>
                <h2>
                  Tháng {monthIndex}, {year}
                </h2>
              </div>
              <div className="row">
                <button
                  className="icon-button"
                  aria-label="Tháng trước"
                  onClick={() => moveMonth(-1)}
                >
                  <ChevronLeft size={17} />
                </button>
                <button
                  className="text-button"
                  onClick={() => {
                    setSelected(today);
                    setMonth(today.slice(0, 7));
                  }}
                >
                  Hôm nay
                </button>
                <button className="icon-button" aria-label="Tháng sau" onClick={() => moveMonth(1)}>
                  <ChevronRight size={17} />
                </button>
              </div>
            </header>
            <div className="calendar-week">
              {['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map((d) => (
                <span key={d}>{d}</span>
              ))}
            </div>
            <div className="calendar-grid">
              {days.map((day) => {
                const events = all.filter((e) => occursOn(e, day)),
                  count = events.length;
                const photos = [
                  ...new Map(
                    events
                      .flatMap((e) =>
                        e.assets.length
                          ? e.assets.slice(0, 1)
                          : (e.clips || []).slice(0, 1).map((c) => ({ ...c, url: c.posterUrl })),
                      )
                      .map((a) => [a.id, a]),
                  ).values(),
                ];
                const holidays = holidaysByDay.get(day) || [];
                return (
                  <button
                    key={day}
                    disabled={day < '1900-01-01' || day > '2200-12-31'}
                    aria-label={
                      dateLabel(day) +
                      (count ? ` · ${count} dấu mốc` : '') +
                      (holidays.length ? ' · ' + holidays.map((h) => h.title).join(', ') : '')
                    }
                    aria-pressed={selected === day}
                    className={[
                      day.slice(0, 7) !== month ? 'outside' : '',
                      day === today ? 'today' : '',
                      day === selected ? 'selected' : '',
                      holidays.length ? 'has-holiday' : '',
                    ].join(' ')}
                    onClick={() => {
                      setSelected(day);
                      setMonth(day.slice(0, 7));
                    }}
                  >
                    <span>{Number(day.slice(-2))}</span>
                    {holidays.length > 0 && (
                      <span
                        className="calendar-holiday-icons"
                        aria-hidden="true"
                        title={holidays.map((h) => h.title).join(' · ')}
                      >
                        {holidays.slice(0, 2).map((h) => (
                          <HolidayIcon key={h.id} name={h.icon} size={12} />
                        ))}
                      </span>
                    )}
                    {photos.length ? (
                      <span
                        className={'calendar-photos' + (photos.length > 1 ? ' multiple' : '')}
                        aria-hidden="true"
                      >
                        {photos.slice(0, 2).map((a) => (
                          <img
                            key={a.id}
                            src={thumbnailUrl(a.url)}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            onError={(e) => {
                              e.currentTarget.style.visibility = 'hidden';
                            }}
                          />
                        ))}
                        {photos.length > 2 && <b>+{photos.length - 2}</b>}
                      </span>
                    ) : (
                      <i className={count ? 'has-events' : ''} aria-hidden="true" />
                    )}
                  </button>
                );
              })}
            </div>
            <p className="calendar-foot">
              {holidayData.loading && (
                <span className="calendar-holiday-status" role="status">
                  Đang tải ngày lễ…{' '}
                </span>
              )}
              Chọn một ngày để xem kỉ niệm hoặc ghi thêm một lời nhắn.
            </p>
            {holidayData.error && (
              <p role="alert">
                {holidayData.error}{' '}
                <button className="text-button" onClick={holidayData.retry}>
                  Tải lại ngày lễ
                </button>
              </p>
            )}
            {(holidaysByDay.get(selected) || []).length > 0 && (
              <div className="selected-holidays" aria-label="Ngày lễ đang chọn">
                {holidaysByDay.get(selected)!.map((h) => (
                  <article key={h.id}>
                    <span className={'holiday-icon ' + h.category}>
                      <HolidayIcon name={h.icon} />
                    </span>
                    <div>
                      <strong>{h.title}</strong>
                      <small>{holidayCategoryNames[h.category]}</small>
                    </div>
                    <button
                      className="button quiet"
                      aria-label={'Lên kế hoạch cho ' + h.title}
                      onClick={() => planHoliday(h)}
                    >
                      Lên kế hoạch
                    </button>
                  </article>
                ))}
              </div>
            )}
          </section>
          <aside className="upcoming-card">
            <section className="selected-day-notes" aria-label="Ghi chú ngày đang chọn">
              <span className="eyebrow">NGÀY ĐANG CHỌN</span>
              <h3>{dateLabel(selected, { day: 'numeric', month: 'long' })}</h3>
              {dayItems.filter((e) => e.kind === 'note').length ? (
                dayItems
                  .filter((e) => e.kind === 'note')
                  .slice(0, 3)
                  .map((e) => (
                    <button key={e.id} className="day-note" onClick={() => setEditing(e)}>
                      <NotebookPen size={17} aria-hidden="true" />
                      <span>
                        <strong>{e.title}</strong>
                        <span>{e.note || 'Mở ghi chú'}</span>
                      </span>
                      <Pencil size={14} aria-hidden="true" />
                    </button>
                  ))
              ) : (
                <p className="muted small">Chưa có ghi chú cho ngày này.</p>
              )}
            </section>
            <section className="calendar-agenda" aria-label="Sắp tới">
              <header>
                <CalendarDays size={17} />
                <h3>Sắp tới</h3>
              </header>
              {agenda.length ? (
                agenda.map((item) => (
                  <button
                    className="agenda-item"
                    key={(item.holiday ? 'holiday-' : 'entry-') + item.id}
                    onClick={() => {
                      setSelected(item.date);
                      setMonth(item.date.slice(0, 7));
                    }}
                  >
                    <span className="agenda-date">
                      <b>{Number(item.date.slice(-2))}</b>
                      <small>Th{Number(item.date.slice(5, 7))}</small>
                    </span>
                    <span>
                      <strong>{item.title}</strong>
                      <small>
                        {item.holiday
                          ? holidayCategoryNames[item.holiday.category]
                          : item.entry?.annual
                            ? 'Ngày kỉ niệm · Mỗi năm'
                            : journalKindNames[item.entry!.kind]}
                      </small>
                    </span>
                    {item.holiday ? (
                      <HolidayIcon name={item.holiday.icon} size={17} />
                    ) : (
                      <ChevronRight size={16} />
                    )}
                  </button>
                ))
              ) : (
                <p className="muted small">Chưa có lịch hẹn sau ngày đang chọn.</p>
              )}
              {remindersReady && showHolidays && (
                <details className="holiday-info">
                  <summary>Về ngày lễ & lịch nghỉ</summary>
                  <p>
                    Ngày lễ và dịp kỷ niệm; lịch nghỉ, nghỉ bù theo công bố của cơ quan hoặc đơn vị.
                  </p>
                </details>
              )}
            </section>
            <button
              className="button quiet full"
              onClick={() => {
                setNewKind('note');
                setEditing(null);
              }}
            >
              <NotebookPen size={15} />
              Ghi chú cho ngày {Number(selected.slice(-2))}/{Number(selected.slice(5, 7))}
            </button>
          </aside>
        </div>
      )}
      {mode === 'home' && memoriesOnThisDay(all, today).length > 0 && (
        <section className="on-this-day" aria-label="Ngày này năm trước">
          <header>
            <span className="eyebrow">MÌNH ĐÃ TỪNG CÓ NHỮNG NGÀY NHƯ THẾ</span>
            <h2>Ngày này năm trước</h2>
          </header>
          <div className="on-this-day-cards">
            {memoriesOnThisDay(all, today)
              .slice(0, 8)
              .map((entry) => (
                <button
                  key={entry.id}
                  onClick={() => {
                    if (entry.album) onOpenAlbum(entry.album);
                    else setEditing(entry);
                  }}
                >
                  {entry.assets[0] ? (
                    <img
                      src={thumbnailUrl(entry.assets[0].url)}
                      alt="Một kỉ niệm năm cũ"
                      loading="lazy"
                    />
                  ) : (
                    <Heart size={28} />
                  )}
                  <span>
                    <small>
                      {Number(today.slice(0, 4)) - Number(entry.date.slice(0, 4))} năm trước ·{' '}
                      {entry.date.slice(0, 4)}
                    </small>
                    <strong>{entry.title}</strong>
                    <p>{entry.note.slice(0, 140)}</p>
                  </span>
                </button>
              ))}
          </div>
        </section>
      )}
      {mode === 'timeline' && selectionMode && (
        <section className="timeline-import-bar" aria-label="Tạo sổ từ dấu mốc">
          <div>
            <BookOpen size={20} />
            <span>
              <strong>
                {choices.length ? choices.length + ' dấu mốc đã chọn' : 'Tạo sổ từ dấu mốc'}
              </strong>
              <small>Chọn tối đa 20 mốc, rồi chọn bố cục cho scrapbook.</small>
            </span>
          </div>
          <div className="import-bar-actions">
            <button
              className="icon-button"
              aria-label="Chọn mốc đang hiện"
              title="Chọn các mốc đang hiện để tạo scrapbook"
              onClick={() =>
                setChosen(
                  visible
                    .filter((e) => !e.timelineId)
                    .slice(0, 20)
                    .map((e) => e.id),
                )
              }
            >
              <CheckCheck size={17} />
            </button>
            {selectionMode && (
              <button
                className="icon-button"
                aria-label="Bỏ chọn"
                title="Bỏ chọn dấu mốc"
                onClick={() => {
                  setChosen([]);
                  setSelectionMode(false);
                }}
              >
                <X size={17} />
              </button>
            )}
            <button
              className="button primary"
              disabled={!choices.length}
              onClick={() => setCreatingAlbum(true)}
            >
              <BookOpen size={16} />
              Tạo scrapbook
            </button>
          </div>
        </section>
      )}
      <div className={mode === 'timeline' ? 'timeline-workspace' : 'journal-workspace'}>
        <section className="journal-feed" aria-label="Các dấu mốc">
          <header className="section-heading">
            <div>
              <h2>
                {mode === 'timeline'
                  ? 'Dòng thời gian'
                  : mode === 'home'
                    ? 'Trong ngày hôm nay'
                    : dateLabel(selected)}
              </h2>
              <p>
                {mode === 'calendar'
                  ? `${dayItems.length} nội dung · Những điều đã lưu cho ngày này`
                  : mode === 'home'
                    ? ''
                    : `${visible.length} nội dung đang hiện`}
              </p>
            </div>
            {mode === 'timeline' && (
              <div className="journal-filters">
                <label className="journal-search">
                  <Search size={15} />
                  <input
                    aria-label="Tìm dấu mốc"
                    maxLength={200}
                    placeholder="Tìm một kỉ niệm…"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </label>
                <select
                  aria-label="Lọc loại dấu mốc"
                  value={kind}
                  onChange={(e) => setKind(e.target.value)}
                >
                  <option value="all">Tất cả</option>
                  {Object.entries(journalKindNames).map(([key, name]) => (
                    <option key={key} value={key}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {communityReady && mode === 'timeline' && (
              <button
                className="button quiet journal-trash-action"
                aria-label="Mở thùng rác dấu mốc"
                title="Thùng rác dấu mốc"
                onClick={() => setTrashOpen(true)}
              >
                <Trash2 size={17} />
                <span>Thùng rác</span>
              </button>
            )}
            {mode === 'timeline' && (
              <button
                className={'button quiet select-stories' + (selectionMode ? ' active' : '')}
                aria-pressed={selectionMode}
                onClick={() => {
                  setChosen([]);
                  setSelectionMode(!selectionMode);
                }}
              >
                <BookOpen size={16} />
                Chọn để tạo sổ
              </button>
            )}
          </header>
          {(paged ? feed.loading && !feed.items.length : loading) ? (
            <p className="muted" role="status">
              Đang mở những ngày đã lưu…
            </p>
          ) : visible.length ? (
            <div className="journal-timeline">
              {mode === 'timeline' && (
                <TimelineTrail
                  signature={groupedDays
                    .map((g) => g.date + ':' + g.items.map((e) => e.id).join(','))
                    .join('|')}
                />
              )}
              {groupedDays.map((group, index) => (
                <section
                  className="journal-day-group"
                  key={group.date}
                  aria-label={'Kỉ niệm ngày ' + group.date}
                >
                  {mode === 'timeline' &&
                    (index === 0 ||
                      groupedDays[index - 1].date.slice(0, 7) !== group.date.slice(0, 7)) && (
                      <div className="timeline-month">
                        <span>{dateLabel(group.date, { month: 'long', year: 'numeric' })}</span>
                      </div>
                    )}
                  <header
                    className={
                      'journal-day-heading' + (mode === 'calendar' ? ' calendar-day-summary' : '')
                    }
                  >
                    {mode !== 'calendar' && (
                      <time dateTime={group.date}>{dateLabel(group.date)}</time>
                    )}
                    <span>
                      {[
                        group.items.filter(isBook).length
                          ? `${group.items.filter(isBook).length} album`
                          : '',
                        group.items.filter((e) => !isBook(e)).length
                          ? `${group.items.filter((e) => !isBook(e)).length} dấu mốc`
                          : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </header>
                  <div className="journal-day-stories">
                    {group.items
                      .slice(
                        0,
                        mode === 'timeline' && !selectionMode && !expandedDays.has(group.date)
                          ? 3
                          : undefined,
                      )
                      .map((entry, itemIndex) => (
                        <Fragment key={entry.id}>
                          {mode === 'timeline' &&
                            (itemIndex === 0 ||
                              storyCategory(group.items[itemIndex - 1]) !==
                                storyCategory(entry)) && (
                              <h4 className="story-category">{storyCategory(entry)}</h4>
                            )}
                          <article
                            data-reading-id={entry.id}
                            className={
                              'journal-entry ' +
                              entry.kind +
                              (isBook(entry) ? ' album-story' : ' milestone-story')
                            }
                          >
                            {entry.album && isBook(entry) && (
                              <button
                                className="story-album-cover"
                                aria-label={'Mở album trong dòng thời gian ' + entry.album.title}
                                onClick={() => onOpenAlbum(entry.album!)}
                              >
                                {entry.assets[0] || entry.album.assets[0] ? (
                                  <img
                                    src={thumbnailUrl(
                                      (entry.assets[0] || entry.album.assets[0]).url,
                                    )}
                                    alt=""
                                    loading="lazy"
                                  />
                                ) : (
                                  <BookOpen size={34} />
                                )}
                                <span>{entry.album.title}</span>
                              </button>
                            )}
                            <div className="journal-entry-body">
                              {mode !== 'timeline' && !isBook(entry) && (
                                <JournalPhotoTiles
                                  entry={entry}
                                  onOpen={(index) =>
                                    setPhotoPreview({ photos: journalMedia(entry), index })
                                  }
                                />
                              )}
                              {mode === 'timeline' && selectionMode && !entry.timelineId && (
                                <label className="import-pick" title="Chọn dấu mốc làm scrapbook">
                                  <input
                                    type="checkbox"
                                    aria-label={'Chọn dấu mốc ' + entry.title}
                                    checked={chosen.includes(entry.id)}
                                    disabled={chosen.length >= 20 && !chosen.includes(entry.id)}
                                    onChange={(e) =>
                                      setChosen((ids) =>
                                        e.target.checked
                                          ? [...ids, entry.id]
                                          : ids.filter((id) => id !== entry.id),
                                      )
                                    }
                                  />
                                  <span>Chọn làm scrapbook</span>
                                </label>
                              )}
                              <div className="journal-entry-meta">
                                <span>
                                  {entry.album
                                    ? isBook(entry)
                                      ? `Album · ${entry.album.pages.length} trang`
                                      : 'Kỉ niệm trong ' + entry.album.title
                                    : journalKindNames[entry.kind]}
                                </span>
                                {entry.timelineLabel && !sharedPlansReady && (
                                  <small className="shared-timeline-label">
                                    <UsersRound size={12} />
                                    {entry.timelineAvatarUrl && (
                                      <UserAvatar
                                        name={entry.timelineLabel}
                                        url={entry.timelineAvatarUrl}
                                      />
                                    )}
                                    Cùng {entry.timelineLabel}
                                  </small>
                                )}
                                {entry.annual && (
                                  <small>
                                    <Repeat2 size={12} />
                                    Mỗi năm
                                  </small>
                                )}
                              </div>
                              <h3>
                                {mode !== 'timeline' && isBook(entry)
                                  ? entry.album!.title
                                  : entry.title}
                              </h3>
                              {!entry.album && sharedPlansReady && (
                                <div className="entry-author">
                                  <UserAvatar name={entry.authorName} url={entry.authorAvatarUrl} />
                                  <span>
                                    Đăng bởi <strong>{entry.authorName || 'Thành viên'}</strong>
                                  </span>
                                  {entry.spaceTitle && <small>{entry.spaceTitle}</small>}
                                </div>
                              )}
                              {!entry.album &&
                                sharedPlansReady &&
                                (entry.kind === 'plan' || entry.plan) && (
                                  <section
                                    className="plan-summary"
                                    aria-label={'Chuẩn bị cho ' + entry.title}
                                  >
                                    <header>
                                      <span
                                        className={
                                          'plan-status ' + (entry.plan?.status || 'planned')
                                        }
                                      >
                                        {entry.plan?.status === 'completed'
                                          ? 'Đã hoàn thành'
                                          : 'Dự định'}
                                      </span>
                                      <small>
                                        {entry.plan?.checklist.filter((t) => t.done).length || 0}/
                                        {entry.plan?.checklist.length || 0} việc
                                      </small>
                                    </header>
                                    {entry.plan?.checklist.slice(0, 4).map((task) => (
                                      <div
                                        className={'plan-task-preview ' + (task.done ? 'done' : '')}
                                        key={task.id}
                                      >
                                        <CheckCheck size={14} />
                                        <span>{task.text}</span>
                                        <small>
                                          {sharing.spaces
                                            ?.find(
                                              (s) =>
                                                s.id ===
                                                (entry.spaceId || entry.timelineId || userId),
                                            )
                                            ?.members.find((m) => m.id === task.assigneeId)
                                            ?.displayName ||
                                            (task.assigneeId
                                              ? 'Thành viên trước đây'
                                              : 'Cùng nhau')}
                                        </small>
                                      </div>
                                    ))}
                                    <div className="plan-actions">
                                      <button
                                        className="button quiet"
                                        onClick={() => setEditing(entry)}
                                      >
                                        Chuẩn bị
                                      </button>
                                      {entry.kind === 'plan' && (
                                        <button
                                          className="button quiet"
                                          onClick={() => {
                                            setConvertingPlan(true);
                                            setEditing(entry);
                                          }}
                                        >
                                          Thêm ảnh & lưu thành kỉ niệm
                                        </button>
                                      )}
                                    </div>
                                  </section>
                                )}
                              {entry.location && (
                                <button
                                  className="story-location"
                                  onClick={() => {
                                    setMapPoint(entry.location!);
                                    setMapOpen(true);
                                  }}
                                >
                                  <MapPin size={14} />
                                  {entry.location.label || 'Địa điểm đã ghim'}
                                </button>
                              )}
                              {entry.note &&
                                (mode !== 'timeline' && entry.note.length > 180 ? (
                                  <details className="today-note">
                                    <summary>
                                      {entry.note.slice(0, 160)}… <small>Xem thêm</small>
                                    </summary>
                                    <p>{entry.note}</p>
                                  </details>
                                ) : (
                                  <p>{entry.note}</p>
                                ))}
                              {mode === 'timeline' && !isBook(entry) && (
                                <JournalPhotoTiles
                                  entry={entry}
                                  onOpen={(index) =>
                                    setPhotoPreview({ photos: journalMedia(entry), index })
                                  }
                                />
                              )}
                              <div className="journal-entry-actions">
                                {!entry.album && communityReady && (
                                  <button
                                    className="icon-button"
                                    aria-label={'Lời nhắn và cảm xúc ' + entry.title}
                                    title="Lời nhắn & cảm xúc"
                                    onClick={() => setDetails({ entry, tab: 'social' })}
                                  >
                                    <MessageCircle size={16} />
                                  </button>
                                )}
                                <button
                                  className="icon-button"
                                  aria-label={
                                    entry.album
                                      ? 'Mở album ' + entry.album.title
                                      : 'Sửa dấu mốc ' + entry.title
                                  }
                                  title={entry.album ? 'Mở album' : 'Chỉnh sửa dấu mốc'}
                                  onClick={() =>
                                    entry.album ? onOpenAlbum(entry.album) : setEditing(entry)
                                  }
                                >
                                  {entry.album ? <ArrowUpRight size={17} /> : <Pencil size={16} />}
                                </button>
                                {(!entry.album || remindersReady) && (
                                  <ActionPopover label={'Tùy chọn ' + entry.title}>
                                    {!entry.album && (
                                      <button
                                        onClick={() => setCalendarExport(entry as JournalEntry)}
                                      >
                                        <CalendarDays size={16} />
                                        <span>Thêm vào lịch điện thoại</span>
                                      </button>
                                    )}
                                    {remindersReady && (
                                      <button
                                        className="icon-button"
                                        aria-label={'Nhắc tôi về ' + entry.title}
                                        title="Thiết lập lời nhắc"
                                        onClick={() =>
                                          setReminderTarget({
                                            title: entry.title,
                                            source: entry.album
                                              ? entry.id.startsWith('start-')
                                                ? { kind: 'album-start', id: entry.album.id }
                                                : {
                                                    kind: 'album-memory',
                                                    id: entry.album.id,
                                                    memoryId: entry.id.split(':')[1],
                                                  }
                                              : { kind: 'journal', id: entry.id },
                                          })
                                        }
                                      >
                                        <Bell size={16} />
                                        <span>Nhắc ngày này</span>
                                      </button>
                                    )}

                                    {!entry.album && communityReady && (
                                      <button
                                        className="icon-button"
                                        aria-label={'Lịch sử dấu mốc ' + entry.title}
                                        title="Lịch sử dấu mốc"
                                        onClick={() => setDetails({ entry, tab: 'history' })}
                                      >
                                        <History size={16} />
                                        <span>Lịch sử</span>
                                      </button>
                                    )}
                                    {!entry.album && (
                                      <button
                                        className="danger-action"
                                        aria-label={'Xóa dấu mốc ' + entry.title}
                                        onClick={() => setDeleting(entry)}
                                      >
                                        <Trash2 size={16} />
                                        <span>Xóa dấu mốc</span>
                                      </button>
                                    )}
                                  </ActionPopover>
                                )}
                              </div>
                            </div>
                          </article>
                        </Fragment>
                      ))}
                    {mode === 'timeline' && !selectionMode && group.items.length > 3 && (
                      <button
                        className="day-expand"
                        aria-expanded={expandedDays.has(group.date)}
                        onClick={() =>
                          setExpandedDays((previous) => {
                            const next = new Set(previous);
                            if (next.has(group.date)) next.delete(group.date);
                            else next.add(group.date);
                            return next;
                          })
                        }
                      >
                        {expandedDays.has(group.date)
                          ? 'Thu gọn ngày này'
                          : `Xem thêm ${group.items.length - 3} điều của ngày này`}
                        <ChevronRight size={15} />
                      </button>
                    )}
                  </div>
                </section>
              ))}
            </div>
          ) : (
            <div className="journal-empty">
              <Heart size={27} />
              <h3>Chừa một chỗ cho điều đáng nhớ</h3>
              <p>Thêm dấu mốc, ảnh kỉ niệm hoặc ghi chú cho ngày này.</p>
              <button
                className="button quiet"
                onClick={() => {
                  setNewKind('memory');
                  setEditing(null);
                }}
              >
                Thêm điều muốn giữ
              </button>
            </div>
          )}
          {mode === 'timeline' && (paged ? !!feed.nextCursor : filtered.length > limit) && (
            <button
              className="button quiet"
              disabled={paged && feed.loading}
              onClick={() => (paged ? feed.loadMore() : setLimit((n) => n + 20))}
            >
              Xem thêm dấu mốc
            </button>
          )}
          {mode === 'home' && todayItems.length > 2 && !homeExpanded && (
            <button className="button quiet home-more" onClick={() => setHomeExpanded(true)}>
              Xem thêm hôm nay <ChevronRight size={15} />
            </button>
          )}
          {mode === 'home' && homeExpanded && todayItems.length > 4 && (
            <button className="button quiet" onClick={() => onOpenDay?.(today)}>
              Xem đủ {todayItems.length} điều trong lịch <ArrowUpRight size={14} />
            </button>
          )}
        </section>
        {mode === 'home' && (
          <aside className="home-upcoming" aria-label="Hẹn sắp tới">
            <header>
              <CalendarDays size={18} />
              <h2>Hẹn sắp tới</h2>
            </header>
            {upcoming.length ? (
              upcoming.slice(0, 3).map(({ entry, next }) => (
                <button key={entry.id} onClick={() => onOpenDay?.(next)}>
                  <span>{dateLabel(next, { day: 'numeric', month: 'short' })}</span>
                  <strong>{entry.title}</strong>
                  <ChevronRight size={15} />
                </button>
              ))
            ) : (
              <p>Chừa một ngày cho điều mình muốn làm cùng nhau.</p>
            )}
            <button className="text-button" onClick={() => onOpenDay?.(today)}>
              Mở lịch của mình <ArrowUpRight size={14} />
            </button>
          </aside>
        )}
        {mode === 'timeline' && enhancedReady && (
          <aside className="timeline-map-panel" aria-label="Bản đồ dòng thời gian">
            <header>
              <div>
                <span className="eyebrow">NHỮNG NƠI ĐÃ ĐẾN</span>
                <h2>Bản đồ kỉ niệm</h2>
                <p>
                  {points.loading
                    ? 'Đang tải địa điểm…'
                    : `${mapEntries.filter((e) => e.location).length} dấu mốc đã ghim`}
                </p>
              </div>
              <button
                className="icon-button"
                aria-label="Mở rộng bản đồ"
                title="Mở rộng bản đồ"
                onClick={() => {
                  setMapPoint(null);
                  setMapOpen(true);
                }}
              >
                <Maximize2 size={17} />
              </button>
            </header>
            <Suspense fallback={<p role="status">Đang mở bản đồ…</p>}>
              <MemoryMap
                entries={mapEntries}
                selected={mapPoint}
                onOpen={(entry) => void openMapEntry(entry)}
              />
            </Suspense>
            {openingPoint && <p role="status">Đang mở dấu mốc…</p>}
            {points.error && (
              <p role="alert">
                {points.error} <button onClick={points.retry}>Thử lại</button>
              </p>
            )}
            {points.nextCursor && (
              <button className="button quiet" disabled={points.loading} onClick={points.loadMore}>
                Xem thêm địa điểm ({points.items.length}/{points.total})
              </button>
            )}
            {!mapEntries.some((e) => e.location) && (
              <p className="map-empty-hint">
                Ghim địa điểm khi thêm dấu mốc để lưu lại những nơi của hai bạn.
              </p>
            )}
          </aside>
        )}
      </div>
      {creatingAlbum && (
        <TimelineAlbumDialog
          choices={choices}
          onClose={() => setCreatingAlbum(false)}
          onCreated={(album) => {
            setCreatingAlbum(false);
            setChosen([]);
            onCreatedAlbum(album);
          }}
        />
      )}
      {mapOpen && (
        <MemoryMapDialog
          entries={mapEntries}
          selected={mapPoint}
          onClose={() => setMapOpen(false)}
          onOpen={(entry) => {
            setMapOpen(false);
            void openMapEntry(entry);
          }}
          onAddAtProvince={(province) => {
            setMapOpen(false);
            setLocationDraft(undefined);
            setLocationHint({
              label: province.name,
              latitude: province.lat,
              longitude: province.lng,
            });
            setEditing(null);
          }}
        />
      )}
      {photoPreview && (
        <PhotoLightbox
          {...photoPreview}
          onIndex={(index) => setPhotoPreview({ ...photoPreview, index })}
          onClose={() => setPhotoPreview(null)}
        />
      )}
      {calendarExport && (
        <CalendarExport entry={calendarExport} onClose={() => setCalendarExport(null)} />
      )}
      {details && (
        <JournalDetails
          entry={details.entry}
          initialTab={details.tab}
          onClose={() => setDetails(null)}
          onRestored={(entry) => {
            update(entry);
            setDetails(null);
          }}
        />
      )}
      {trashOpen && <JournalTrash onClose={() => setTrashOpen(false)} onRestored={update} />}
      {editing !== undefined && separateSpaces && !sharingReady && loading && (
        <p role="status">Đang xác định không gian lưu…</p>
      )}
      {editing !== undefined && (!separateSpaces || sharingReady) && (
        <JournalDialog
          clipsReady={clipsReady}
          enhancedReady={enhancedReady}
          sharedPlansReady={sharedPlansReady}
          separateSpaces={separateSpaces}
          ownerId={userId}
          convertPlan={convertingPlan}
          spaces={sharing.spaces || []}
          timelines={timelineOptions}
          defaultTimeline={
            selectedTimeline !== 'all'
              ? selectedTimeline
              : sharing.spaces?.find((s) => s.shared && s.members.length > 1)?.id ||
                (separateSpaces ? sharing.spaces?.find((s) => !s.shared)?.id : undefined) ||
                userId
          }
          initial={editing}
          locationHint={editing === null ? locationHint : undefined}
          draft={editing === null ? { ...holidayDraft, ...locationDraft } : undefined}
          initialKind={newKind}
          date={selected}
          onClose={() => {
            setEditing(undefined);
            if (focusEntry) onClearFocus?.();
            setConvertingPlan(false);
            setHolidayDraft(undefined);
            setLocationDraft(undefined);
            setLocationHint(undefined);
          }}
          onUpdated={update}
          onSaved={(entry) => {
            update(entry);
            setEditing(undefined);
            if (focusEntry) onClearFocus?.();
            setConvertingPlan(false);
            setHolidayDraft(undefined);
            setLocationDraft(undefined);
            setLocationHint(undefined);
            setSelected(entry.date);
            setMonth(entry.date.slice(0, 7));
          }}
        />
      )}
      {sharingOpen && (
        <TimelineSharingPanel
          independent={independentSpacesReady}
          onSelectSpace={setSelectedTimeline}
          state={sharing}
          spaceId={currentSpace?.id}
          verified={verified}
          onChange={refresh}
          onClose={() => setSharingOpen(false)}
        />
      )}
      {reminderTarget && (
        <ReminderDialog
          {...reminderTarget}
          onClose={() => setReminderTarget(null)}
          onSaved={() => window.dispatchEvent(new Event('little-days:reminders'))}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title="Xóa dấu mốc?"
          busy={deletingBusy}
          description={
            communityReady
              ? 'Chuyển “' +
                deleting.title +
                '” vào thùng rác. Bạn có thể lấy lại cả nội dung và ảnh sau đó.'
              : 'Xóa “' +
                deleting.title +
                '” cùng ảnh khỏi dòng thời gian và lịch của mọi thành viên?'
          }
          confirmLabel="Xóa dấu mốc"
          onClose={() => {
            if (!deletingBusy) setDeleting(null);
          }}
          onConfirm={() => void remove(deleting)}
        />
      )}
    </section>
  );
}
function FlowerMark() {
  return (
    <span className="journal-flower" aria-hidden="true">
      ✿
    </span>
  );
}
