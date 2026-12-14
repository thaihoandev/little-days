import { FramePicker } from './FramePicker.js';
import { configureSignatureFeatures, signatureFeaturesAvailable } from './signature-features.js';
import { PairingAccept } from './Pairing.js';
import { SessionBootstrapContext } from './DeviceLock.js';
import {
  photoStyleIds,
  photoStyleNames,
  photoFrame,
} from '../../../packages/domain/photo-frames.js';
import { LongCardEditor } from './LongCardEditor.js';
import {
  lazy,
  Suspense,
  useContext,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  Album as AlbumIcon,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Eye,
  Film,
  Flower2,
  Heart,
  History,
  HelpCircle,
  ImagePlus,
  Images,
  LayoutTemplate,
  LoaderCircle,
  Lock,
  LogOut,
  Minus,
  MoreHorizontal,
  Plus,
  PanelLeftClose,
  PanelRightClose,
  RotateCcw,
  RotateCw,
  Save,
  Settings2,
  Share2,
  Sparkles,
  Trash2,
  Type,
  Unlock,
  UserRound,
  X,
  AlignLeft,
  AlignCenter,
  AlignRight,
} from 'lucide-react';
import { MotionConfig, motion } from 'motion/react';
import {
  type Album,
  type Memory,
  type Page,
  type ScrapElement,
  type Theme,
  assetUrl,
  createAlbumContent,
  daysTogether,
  element,
  nextAnnual,
  stickerOptions,
  themeNames,
  todayIn,
  fonts,
} from '../../../packages/domain/index.js';
import { api, ApiError, clearReadMemory } from './api.js';
import { clearReadingMemory } from './reading-state.js';
import { downloadFile } from './portable-files.js';
import { SelectionTools, Layers, TemplateLibrary } from './LayoutTools.js';
import {
  expandSelection,
  translated,
  cloneLayout,
  alignElements,
} from '../../../packages/domain/layout.js';
import { useDocument } from './useDocument.js';
import AccountDeletionStatus, { readDeletionReceipt } from './AccountDeletionStatus.js';
import { readAuthLink } from './auth-link.js';
import { Modal } from './Modal.js';
import { CreateModal } from './CreateAlbumModal.js';
import { TextOverflowWarning } from './TextOverflowWarning.js';
import { PwaInstallBanner, PwaHeaderButton, PwaSidebarButton } from './PwaInstallPrompt.js';
import JournalDashboard, { clearDashboardMemory } from './JournalDashboard.js';
import { TogetherHome, clearRhythmMemory } from './TogetherHome.js';
import { useAppRoute, sectionPaths, type AppSection } from './useAppRoute.js';
import { usePageMotion } from './usePageMotion.js';
import { UserAvatar } from './UserAvatar.js';
import { DecorationPreview, CounterPresetPreview } from './DecorationPreview.js';
const TogetherPage = lazy(() => import('./TogetherPage.js'));
import { PhotosLibrary } from './PhotosLibrary.js';
import type { ProfileView } from './ProfileSettings.js';
import { uploadImage, uploadBatch, configureUploads } from './image-upload.js';
import { configureThumbnails, thumbnailUrl } from './thumbnail.js';
import { NotificationCenter } from './ReminderControls.js';
import type { NotificationView } from '../../../packages/domain/reminders.js';
import { ConfirmDialog, PhotoLightbox } from './Overlays.js';
import { decorationCatalog } from '../../../packages/domain/decorations.js';
import {
  counterPresets,
  counterPreset,
  textPresets,
  textPreset,
} from '../../../packages/domain/presets.js';
import {
  counterStyleNames,
  counterThemes,
  counterAppearance,
} from '../../../packages/domain/counter.js';
import {
  captureDesign,
  applyDesign,
  type ElementDesign,
} from '../../../packages/domain/design-tools.js';
import { smallSymbols } from '../../../packages/domain/extra-decorations.js';
import { visualEffects } from '../../../packages/domain/visual-effects.js';
import { ElementContent } from '../../../packages/scrapbook-renderer/index.js';
import { LegalLinks } from './LegalLinks.js';
import { InlineTitle } from './InlineTitle.js';
import { paperPalettes, recolorPage } from '../../../packages/domain/palettes.js';
import { PhotoEditorDialog } from './PhotoEditorDialog.js';
import {
  fullPhoto,
  photoWindow,
  photoZoom,
  zoomPhoto,
  panPhoto,
} from '../../../packages/domain/photo-edit.js';
import type { PublicUser } from './AccountSettings.js';
const AccountSettings = lazy(() => import('./AccountSettings.js'));
const AuthLinkPage = lazy(() => import('./AuthLinkPage.js'));
const CanvasEditor = lazy(() =>
  import('./CanvasEditor.js').then((m) => ({ default: m.CanvasEditor })),
);
import { PagePreview, Viewer } from './Viewer.js';
import { PresentationSettings } from './PresentationSettings.js';
const VideoModal = lazy(() => import('./VideoModal.js'));
const VersionHistory = lazy(() => import('./VersionHistory.js'));
type User = PublicUser;

function TextAlignment({
  value,
  onChange,
}: {
  value: ScrapElement['align'];
  onChange: (align: ScrapElement['align']) => void;
}) {
  return (
    <div className="text-align-control" role="group" aria-label="Căn nội dung trong khung chữ">
      {(
        [
          { id: 'left', label: 'Căn trái', Icon: AlignLeft },
          { id: 'center', label: 'Căn giữa', Icon: AlignCenter },
          { id: 'right', label: 'Căn phải', Icon: AlignRight },
        ] as const
      ).map(({ id, label, Icon }) => (
        <button
          key={id}
          type="button"
          className="icon-button"
          aria-label={label}
          title={label}
          aria-pressed={value === id}
          onClick={() => onChange(id)}
        >
          <Icon size={18} />
        </button>
      ))}
    </div>
  );
}

export default function App() {
  const bootstrap = useContext(SessionBootstrapContext),
    initialSession = useRef(bootstrap);
  const [pairToken, setPairToken] = useState(() =>
    new URLSearchParams(location.hash.slice(1)).get('pair'),
  );
  useEffect(() => {
    const change = () => setPairToken(new URLSearchParams(location.hash.slice(1)).get('pair'));
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);
  const [deletionReceipt, setDeletionReceipt] = useState(readDeletionReceipt);
  const [authLink, setAuthLink] = useState(readAuthLink);
  const [accountMode, setAccountMode] = useState<'register' | 'login'>('register');
  const [user, setUser] = useState<User | null>(null);
  const [albums, setAlbums] = useState<Album[]>([]);
  const libraryLoadedAt = useRef(0),
    libraryActor = useRef<string | undefined>(undefined);
  const [active, setActive] = useState<Album | null>(null);
  const [openingAlbum, setOpeningAlbum] = useState(false);
  const [albumOpenVersion, setAlbumOpenVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [modal, setModal] = useState<'create' | 'account' | 'help' | null>(null);
  const { route, pathname, search, navigate, entryKey } = useAppRoute();
  usePageMotion(pathname, loading || !!authLink || openingAlbum);
  const [notifications, setNotifications] = useState<{
    userId: string;
    items: NotificationView[];
  }>();
  const section = route.section;
  const setSection = (section: AppSection) => navigate(sectionPaths[section]);
  const openAlbum = (album: Album) => {
    setActive(null);
    setOpeningAlbum(true);
    setAlbumOpenVersion((version) => version + 1);
    navigate('/albums/' + album.id);
  };
  const [shared, setShared] = useState<Album | null>(null);
  const [photoPreview, setPhotoPreview] = useState<{
    photos: Album['assets'];
    index: number;
  } | null>(null);
  const token = new URLSearchParams(location.search).get('share');
  const notify = (message: string) => setToast(message);
  const load = async (useBootstrap = false) => {
    setError('');
    try {
      if (token) {
        setShared(await api<Album>(`/shared/${encodeURIComponent(token)}`));
        return true;
      }
      const first = initialSession.current;
      initialSession.current = null;
      const session =
        useBootstrap && first && Date.now() - first.at < 5000
          ? first.session
          : await api<User>('/session');
      window.dispatchEvent(new CustomEvent('little-days:actor', { detail: session.id }));
      configureSignatureFeatures(session.signatureFeaturesVersion === 1);
      if (libraryActor.current && libraryActor.current !== session.id) clearReadingMemory();
      configureUploads(session.libraryVersion === 1);
      configureThumbnails(session.libraryVersion === 1, session.imagePreviewVersion === 1);
      const library = await api<Album[]>(
        '/albums' + (session.libraryVersion === 1 ? '?summary=1' : ''),
      );
      setUser(session);
      setAlbums(library);
      libraryActor.current = session.id;
      libraryLoadedAt.current = Date.now();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    const restore = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      clearReadMemory();
      clearDashboardMemory();
      clearRhythmMemory();
      setUser(null);
      setAlbums([]);
      void load();
    };
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  }, []);
  useEffect(() => {
    if (!authLink) void load(true);
  }, []);
  useEffect(() => {
    const imported = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== libraryActor.current) return;
      clearDashboardMemory();
      libraryLoadedAt.current = 0;
      void load();
    };
    window.addEventListener('little-days:archive-imported', imported);
    return () => window.removeEventListener('little-days:archive-imported', imported);
  }, [token]);
  useEffect(() => {
    if (token || authLink || loading) return;
    let current = true;
    if (pathname === '/' && !pairToken) navigate('/today', true);
    if (route.albumId) {
      setActive(null);
      setOpeningAlbum(true);
      setError('');
      void api<Album>('/albums/' + route.albumId)
        .then((album) => {
          if (current) setActive(album);
        })
        .catch((error) => {
          if (current) setError(error.message);
        })
        .finally(() => {
          if (current) setOpeningAlbum(false);
        });
    } else {
      setActive(null);
      setOpeningAlbum(false);
    }
    return () => {
      current = false;
    };
  }, [pathname, loading, user?.id, albumOpenVersion]);
  useEffect(() => {
    if (!token && !authLink)
      document.title = `${active?.title || { home: 'Hôm nay', timeline: 'Dòng thời gian', calendar: 'Lịch của mình', albums: 'Album của mình', photos: 'Ảnh đã lưu', together: 'Câu hỏi & Lọ điều thương' }[section]} · Little Days`;
  }, [section, active?.title, token, authLink]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 5000);
    return () => clearTimeout(timer);
  }, [toast]);
  if (authLink)
    return (
      <Suspense fallback={<div className="loading-screen">Đang mở tài khoản…</div>}>
        <AuthLinkPage
          link={authLink}
          onContinue={async () => {
            // Keep the link screen until both account data and its lazy form are ready.
            const [ready] = await Promise.all([load(), import('./AccountSettings.js')]);
            if (!ready) throw new Error('Chưa mở được tài khoản. Hãy thử lại.');
            setAccountMode('login');
            setModal('account');
            navigate('/today', true);
            setAuthLink(null);
          }}
        />
      </Suspense>
    );
  if (loading || openingAlbum || (pathname === '/' && !pairToken && !token && !authLink))
    return (
      <div className="loading-screen">
        <span className="wordmark">
          little days<span>♡</span>
        </span>
        <LoaderCircle className="spin" />
        <p>Đang mở cuốn sổ của bạn…</p>
      </div>
    );
  if (token)
    return shared ? (
      <MotionConfig reducedMotion="user">
        <Viewer album={shared} />
      </MotionConfig>
    ) : (
      <div className="loading-screen">
        <Heart />
        <h2>Chưa mở được cuốn sổ này</h2>
        <p>{error}</p>
        <a href="/" className="button primary">
          Về trang chủ
        </a>
      </div>
    );
  if (active && user)
    return (
      <MotionConfig reducedMotion="user">
        <Editor
          key={active.id}
          initial={active}
          userId={user.id}
          extendedFonts={user.fontCatalogVersion === 1}
          advancedDesign={user.designCatalogVersion === 2}
          presentationEnabled={user.albumPresentationVersion === 1}
          designExperienceEnabled={user.designExperienceVersion === 1}
          recurrenceEnabled={user.calendarRecurrenceVersion === 1}
          audioClipEnabled={user.previewAudioClipVersion === 1}
          notify={notify}
          onBack={() => {
            setActive(null);
            navigate('/albums');
            void load();
          }}
        />
        {toast && (
          <div className="toast" role="status">
            <Check size={16} />
            {toast}
          </div>
        )}
      </MotionConfig>
    );
  return (
    <MotionConfig reducedMotion="user">
      {pairToken ? (
        <PairingAccept
          onRefresh={() => load()}
          token={pairToken}
          user={user}
          onLogin={() => {
            setAccountMode('login');
            setModal('account');
          }}
          onDone={() => {
            setPairToken(null);
            setSection('timeline');
            void load();
          }}
        />
      ) : (
        <div className="app-shell">
          <aside className="sidebar">
            <a href="/" className="wordmark">
              little days<span>♡</span>
            </a>
            <div className="workspace-label">Không gian của bạn</div>
            <nav>
              <button
                className={
                  section === 'home' || section === 'together' ? 'nav-item active' : 'nav-item'
                }
                onClick={() => setSection('home')}
              >
                <Heart size={19} />
                <span className="nav-label">Hôm nay</span>
              </button>
              <button
                className={section === 'timeline' ? 'nav-item active' : 'nav-item'}
                onClick={() => setSection('timeline')}
              >
                <History size={19} />
                <span className="nav-label">Dòng thời gian</span>
              </button>
              <button
                className={section === 'calendar' ? 'nav-item active' : 'nav-item'}
                onClick={() => setSection('calendar')}
              >
                <CalendarDays size={19} />
                <span className="nav-label">Lịch của mình</span>
              </button>
              <button
                className={
                  section === 'albums' || section === 'photos' ? 'nav-item active' : 'nav-item'
                }
                onClick={() => setSection('albums')}
              >
                <AlbumIcon size={19} />
                <span className="nav-label">Album của mình</span>
                <span className="nav-count">{albums.length}</span>
              </button>
            </nav>
            <div className="sidebar-bottom">
              <PwaSidebarButton />
              <button className="nav-item" onClick={() => setModal('help')}>
                <HelpCircle size={18} />
                Một chút hướng dẫn
              </button>
              <button
                className="account-button"
                aria-label="Tài khoản cá nhân"
                onClick={() => setModal('account')}
              >
                <UserAvatar name={user?.displayName} url={user?.avatarUrl} />
                <span>
                  <strong>
                    {user?.displayName || user?.email?.split('@')[0] || 'Góc riêng của bạn'}
                  </strong>
                  <small>{user?.email ? 'Tài khoản cá nhân' : 'Đăng ký để giữ tài khoản'}</small>
                </span>
                <ChevronDown size={15} />
              </button>
            </div>
          </aside>
          <main className="dashboard">
            {route.unknown && (
              <div className="error-banner">
                Trang này không tồn tại.{' '}
                <button onClick={() => setSection('home')}>Về Hôm nay</button>
              </div>
            )}
            {route.albumId && error && (
              <div className="error-banner">
                {error}
                <button onClick={() => setSection('albums')}>Về album của mình</button>
              </div>
            )}
            {deletionReceipt && (
              <AccountDeletionStatus
                receipt={deletionReceipt}
                onDismiss={() => {
                  setDeletionReceipt(null);
                  try {
                    sessionStorage.removeItem('scrapbook-deletion-receipt');
                  } catch {}
                }}
              />
            )}
            <header className="dashboard-top">
              <span>
                {
                  {
                    home: 'Hôm nay',
                    timeline: 'Dòng thời gian',
                    calendar: 'Lịch',
                    albums: 'Thư viện album',
                    photos: 'Ảnh đã lưu',
                    together: 'Câu hỏi & Lọ điều thương',
                  }[section]
                }
              </span>
              <div className="dashboard-account-tools">
                {user?.remindersVersion === 1 && (
                  <NotificationCenter
                    key={user.id}
                    userId={user.id}
                    onNavigate={navigate}
                    onOpenDay={(date) => navigate('/calendar?date=' + date)}
                    onItems={(items) => setNotifications({ userId: user.id, items })}
                    onPreferences={(prefs) =>
                      setUser((current) =>
                        current?.id === user.id
                          ? { ...current, showHolidays: prefs.showHolidays }
                          : current,
                      )
                    }
                  />
                )}
                <PwaHeaderButton />
                <button
                  className="icon-button help-top-button"
                  aria-label="Một chút hướng dẫn"
                  title="Một chút hướng dẫn"
                  onClick={() => setModal('help')}
                >
                  <HelpCircle size={18} />
                </button>
                <button
                  className="icon-button"
                  aria-label="Tài khoản"
                  onClick={() => setModal('account')}
                >
                  <UserAvatar name={user?.displayName} url={user?.avatarUrl} />
                </button>
              </div>
            </header>
            <PwaInstallBanner />
            {user && section === 'together' && (
              <Suspense fallback={<p role="status">Đang mở Câu hỏi & Lọ điều thương…</p>}>
                <TogetherPage
                  key={user.id}
                  userId={user.id}
                  ready={user.coupleRitualsVersion === 1}
                  photoEnabled={user.jarPhotoVersion === 1}
                  topicsEnabled={user.questionCatalogVersion === 1}
                  search={search}
                  onNavigate={navigate}
                  onAccount={() => setModal('account')}
                />
              </Suspense>
            )}
            {user && ['home', 'timeline', 'calendar'].includes(section) && (
              <JournalDashboard
                key={user.id + ':' + entryKey}
                userId={user.id}
                verified={!!user.emailVerified}
                displayName={user.email ? user.displayName : undefined}
                enhancedReady={typeof user.profileRevision === 'number'}
                communityReady={user.journalFeatures === 1}
                libraryReady={user.libraryVersion === 1}
                independentSpacesReady={user.independentSpacesVersion === 1}
                clipsReady={user.journalClipsVersion === 1}
                weeklyReady={user.weeklyRecapVersion === 1}
                onViewRecaps={() => navigate('/albums?kind=recap')}
                onOpenTogether={
                  user.coupleRitualsVersion === 1
                    ? (space) =>
                        navigate('/together?tab=questions&space=' + encodeURIComponent(space))
                    : undefined
                }
                remindersReady={user.remindersVersion === 1}
                homeActions={(spaces, refreshKey, ready) =>
                  user.coupleRitualsVersion === 1 ? (
                    <TogetherHome
                      ready={ready}
                      userId={user.id}
                      spaces={spaces}
                      enabled={user.coupleRhythmVersion === 1}
                      refreshKey={refreshKey}
                      immersiveActive={!modal}
                      onNavigate={navigate}
                    />
                  ) : null
                }
                sharedPlansReady={user.sharedPlansVersion === 1}
                separateSpaces={user.spacesVersion === 2}
                onRefreshAlbums={async (force = false) => {
                  if (!force && Date.now() - libraryLoadedAt.current < 15000) return;
                  const actor = user.id;
                  const items = await api<Album[]>(
                    '/albums' + (user.libraryVersion === 1 ? '?summary=1' : ''),
                  );
                  if (libraryActor.current === actor) {
                    setAlbums(items);
                    libraryLoadedAt.current = Date.now();
                  }
                }}
                showHolidays={user.showHolidays !== false}
                focusDate={new URLSearchParams(search).get('date') || undefined}
                focusEntry={new URLSearchParams(search).get('entry') || undefined}
                focusSpace={new URLSearchParams(search).get('space') || undefined}
                onClearFocus={() => navigate('/timeline', true)}
                sharingRequested={new URLSearchParams(search).get('sharing') === '1'}
                notifications={notifications?.userId === user.id ? notifications.items : []}
                onOpenDay={(date) => navigate('/calendar?date=' + date)}
                albums={albums}
                mode={section as 'home' | 'timeline' | 'calendar'}
                onOpenAlbum={openAlbum}
                onCreatedAlbum={(album) => {
                  setAlbums((items) => [album, ...items]);
                  openAlbum(album);
                }}
              />
            )}
            {section === 'albums' ? (
              <>
                <section className="albums-section">
                  <div className="section-heading">
                    <div>
                      <h2>
                        Cuốn sổ của mình <span>{albums.length.toString().padStart(2, '0')}</span>
                      </h2>
                      <p>Mở một trang cũ, hay bắt đầu một câu chuyện mới.</p>
                    </div>
                    <div className="album-library-actions">
                      <button className="button quiet" onClick={() => setSection('photos')}>
                        <Images size={16} />
                        Ảnh đã lưu
                      </button>
                      <button className="button quiet" onClick={() => setModal('create')}>
                        <Plus size={16} />
                        Tạo album
                      </button>
                    </div>
                  </div>
                  {error && (
                    <div className="error-banner">
                      {error}
                      <button onClick={() => void load()}>Thử lại</button>
                    </div>
                  )}
                  <nav className="library-tabs" aria-label="Loại cuốn sổ">
                    {[
                      ['all', 'Tất cả'],
                      ['book', 'Sổ kỉ niệm'],
                      ['invitation', 'Thiệp mời'],
                      ['recap', 'Recap tuần'],
                    ].map(([id, label]) => (
                      <button
                        key={id}
                        className="button quiet"
                        aria-pressed={(new URLSearchParams(search).get('kind') || 'all') === id}
                        onClick={() => navigate('/albums' + (id === 'all' ? '' : '?kind=' + id))}
                      >
                        {label}
                      </button>
                    ))}
                  </nav>
                  <div className="album-grid">
                    {albums
                      .filter((album) => {
                        const filter = new URLSearchParams(search).get('kind');
                        return filter === 'recap'
                          ? !!album.weeklyRecap
                          : filter === 'invitation'
                            ? album.documentKind === 'invitation'
                            : filter === 'book'
                              ? !album.weeklyRecap && album.documentKind !== 'invitation'
                              : true;
                      })
                      .map((album) => (
                        <article className="album-card" key={album.id}>
                          <button
                            className="album-cover"
                            onClick={() => openAlbum(album)}
                            aria-label={`Mở ${album.title}`}
                          >
                            <div className="cover-preview">
                              <PagePreview album={album} width={246} thumbnails />
                            </div>
                            <span className="cover-tag">
                              {album.weeklyRecap
                                ? 'Recap · ' +
                                  album.weeklyRecap.weekStart.split('-').reverse().join('/')
                                : album.documentKind === 'invitation'
                                  ? 'Thiệp mời'
                                  : themeNames[album.theme]}
                            </span>
                          </button>
                          <div className="album-info">
                            <button onClick={() => openAlbum(album)}>
                              <h3>{album.title}</h3>
                              <p>
                                {album.names.join(' & ')} <span>·</span>{' '}
                                {(album as Album & { pageCount?: number }).pageCount ??
                                  album.pages.length}{' '}
                                trang
                              </p>
                            </button>
                            <button
                              className="icon-button"
                              onClick={() => openAlbum(album)}
                              aria-label="Mở album"
                            >
                              <ArrowRight size={18} />
                            </button>
                          </div>
                        </article>
                      ))}
                    <button className="new-album-card" onClick={() => setModal('create')}>
                      <span>
                        <Plus size={25} />
                      </span>
                      <h3>Một câu chuyện mới</h3>
                      <p>Chừa một chỗ cho những ngày đẹp.</p>
                      <small>
                        Tạo cuốn sổ đầu tiên <ArrowRight size={14} />
                      </small>
                    </button>
                  </div>
                </section>
                <footer className="dashboard-footer">
                  <span>Made for the little things.</span>
                  <span>
                    Gom một chút thương, giữ một chút nhớ. <Heart size={13} />
                  </span>
                </footer>
              </>
            ) : section === 'photos' ? (
              <PhotosLibrary
                key={user?.id}
                albums={albums}
                libraryReady={user?.libraryVersion === 1}
                onAlbums={() => setSection('albums')}
                onBack={() => setSection('albums')}
                onOpenAlbum={openAlbum}
              />
            ) : null}
            <div className="dashboard-legal">
              <LegalLinks />
            </div>
          </main>
        </div>
      )}
      {photoPreview && (
        <PhotoLightbox
          {...photoPreview}
          onIndex={(index) => setPhotoPreview({ ...photoPreview, index })}
          onClose={() => setPhotoPreview(null)}
        />
      )}
      {modal === 'create' && (
        <CreateModal
          presentationEnabled={user?.albumPresentationVersion === 1}
          designExperienceEnabled={user?.designExperienceVersion === 1}
          onClose={() => setModal(null)}
          onCreated={(album) => {
            setAlbums((a) => [album, ...a]);
            openAlbum(album);
            setModal(null);
          }}
        />
      )}
      {modal === 'account' && (
        <AccountModal
          user={user}
          initialMode={accountMode}
          onProfileChange={(profile) =>
            setUser((current) => (current ? { ...current, ...profile } : current))
          }
          onClose={() => setModal(null)}
          onChange={(message, receipt) => {
            clearDashboardMemory();
            clearReadingMemory();
            clearRhythmMemory();
            libraryActor.current = undefined;
            if (receipt) {
              setDeletionReceipt(receipt);
              try {
                sessionStorage.setItem('scrapbook-deletion-receipt', receipt);
              } catch {}
            }
            setUser(null);
            setActive(null);
            if (!pairToken) navigate('/today');
            setAlbums([]);
            setLoading(true);
            setModal(null);
            if (message) notify(message);
            void load();
          }}
        />
      )}
      {modal === 'help' && (
        <Modal title="Một chút hướng dẫn" onClose={() => setModal(null)}>
          <div className="help-content">
            <p>
              <strong>1. Tạo cuốn sổ.</strong> Chọn mẫu và điền ngày bắt đầu của hai bạn.
            </p>
            <p>
              <strong>2. Kể chuyện theo cách của mình.</strong> Thêm ảnh, chữ, sticker; kéo, xoay và
              sắp xếp từng món trên trang.
            </p>
            <p>
              <strong>3. Giữ lại.</strong> Thay đổi tự lưu. Bạn có thể xem album, tạo link chỉ đọc
              hoặc xuất video 15–60 giây.
            </p>
            <p className="notice">
              Phiên khách gắn với trình duyệt. Hãy đăng ký tài khoản trước khi đổi thiết bị hoặc xóa
              dữ liệu trình duyệt.
            </p>
            <p className="small muted">
              Ảnh trong mẫu là tranh minh họa. Hãy thay bằng ảnh của hai bạn để cuốn sổ trở thành
              của riêng mình.
            </p>
          </div>
        </Modal>
      )}
      {toast && (
        <div className="toast" role="status">
          <Check size={16} />
          {toast}
        </div>
      )}
    </MotionConfig>
  );
}

function AccountModal({
  user,
  onClose,
  onChange,
  initialMode,
  onProfileChange,
}: {
  user: User | null;
  onClose: () => void;
  onChange: (message?: string, receipt?: string) => void;
  initialMode: 'register' | 'login';
  onProfileChange?: (value: ProfileView) => void;
}) {
  return (
    <Modal
      title={user?.email ? 'Tài khoản của bạn' : 'Giữ lại góc riêng của mình'}
      onClose={onClose}
      wide={!!user?.email}
      className={user?.email ? 'account-modal' : ''}
    >
      <Suspense fallback={<p>Đang mở tài khoản…</p>}>
        <AccountSettings
          user={user}
          onChange={onChange}
          initialMode={initialMode}
          onProfileChange={onProfileChange}
        />
      </Suspense>
    </Modal>
  );
}

function Editor({
  audioClipEnabled,
  recurrenceEnabled,
  initial,
  userId,
  onBack,
  notify,
  extendedFonts,
  advancedDesign,
  presentationEnabled,
  designExperienceEnabled,
}: {
  audioClipEnabled: boolean;
  initial: Album;
  recurrenceEnabled: boolean;
  userId: string;
  onBack: () => void;
  notify: (s: string) => void;
  extendedFonts: boolean;
  advancedDesign: boolean;
  presentationEnabled: boolean;
  designExperienceEnabled: boolean;
}) {
  const doc = useDocument(initial, userId);
  const [reloadConflict, setReloadConflict] = useState(false),
    [reloadingConflict, setReloadingConflict] = useState(false);
  const { album } = doc;
  const [pageId, setPageId] = useState(album.pages[0].id);
  const page = album.pages.find((p) => p.id === pageId) || album.pages[0];
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const selectedIdsHere = selectedIds.filter((id) => page.elements.some((e) => e.id === id));
  const selected = selectedIdsHere.length === 1 ? selectedIdsHere[0] : null;
  const selectedElement = page.elements.find((e) => e.id === selected);
  const setSelected = (id: string | null) => setSelectedIds(id ? [id] : []);
  useEffect(() => {
    setSelectedIds([]);
  }, [page.id]);
  const changeElements = (elements: ScrapElement[]) =>
    doc.edit((a) => ({
      ...a,
      pages: a.pages.map((p) => (p.id === page.id ? { ...p, elements } : p)),
    }));
  const [panel, setPanel] = useState<
    'pages' | 'photos' | 'decorations' | 'memories' | 'settings' | 'layers'
  >('pages');
  const [libraryHidden, setLibraryHidden] = useState(false);
  const [propertiesHidden, setPropertiesHidden] = useState(false);
  const [decorationSearch, setDecorationSearch] = useState('');
  const [styleClipboard, setStyleClipboard] = useState<ElementDesign | null>(null);
  const activeDecorations = (
    advancedDesign ? decorationCatalog : decorationCatalog.slice(0, 18)
  ).filter(
    (d) =>
      !d.collection.startsWith('Ký hiệu') &&
      (signatureFeaturesAvailable() || !d.id.startsWith('vn-')),
  );
  const [zoom, setZoom] = useState(1);
  const [keepPhotoRatio, setKeepPhotoRatio] = useState(false);
  const [editingPhoto, setEditingPhoto] = useState<string | null>(null);
  const [autoCutout, setAutoCutout] = useState(false);
  const [viewer, setViewer] = useState(false);
  const [video, setVideo] = useState<Album | null>(null);
  const [share, setShare] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [failedUploads, setFailedUploads] = useState<File[]>([]);
  const [uploadMessage, setUploadMessage] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [localError, setLocalError] = useState('');
  const localMaintenanceError = useRef<string | null>(null);
  const reportLocalError = (error: unknown) => {
    const message = error instanceof Error ? error.message : 'Có lỗi xử lý. Vui lòng thử lại.';
    localMaintenanceError.current =
      error instanceof ApiError && error.status === 503 && error.code === 'BACKUP_IN_PROGRESS'
        ? message
        : null;
    setLocalError(message);
  };
  useEffect(() => {
    if (doc.status !== 'saved' || !localMaintenanceError.current) return;
    const message = localMaintenanceError.current;
    localMaintenanceError.current = null;
    setLocalError((previous) => (previous === message ? '' : previous));
  }, [doc.status]);
  const [editText, setEditText] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pageToDelete, setPageToDelete] = useState<string | null>(null);
  const [decorationCollection, setDecorationCollection] = useState('Tất cả');
  const filteredDecorations = activeDecorations.filter(
    (d) =>
      (decorationCollection === 'Tất cả' || d.collection === decorationCollection) &&
      (!decorationSearch ||
        (d.name + ' ' + d.collection)
          .toLocaleLowerCase('vi')
          .includes(decorationSearch.toLocaleLowerCase('vi'))),
  );
  const [reference, setReference] = useState(todayIn(album.timezone));
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const timer = setInterval(() => setReference(todayIn(album.timezone)), 30000);
    return () => clearInterval(timer);
  }, [album.timezone]);
  const patch = (id: string, patch: Partial<ScrapElement>, group?: string) =>
    doc.edit(
      (a) => ({
        ...a,
        pages: a.pages.map((p) =>
          p.id === page.id
            ? { ...p, elements: p.elements.map((e) => (e.id === id ? { ...e, ...patch } : e)) }
            : p,
        ),
      }),
      group,
    );
  const add = (e: ScrapElement) => {
    if (page.elements.length >= 50) {
      notify('Mỗi trang tối đa 50 phần tử.');
      return;
    }
    doc.edit((a) => ({
      ...a,
      pages: a.pages.map((p) => (p.id === page.id ? { ...p, elements: [...p.elements, e] } : p)),
    }));
    setSelected(e.id);
  };
  const remove = () => {
    if (page.elements.some((e) => selectedIdsHere.includes(e.id) && e.locked)) return;
    changeElements(page.elements.filter((e) => !selectedIdsHere.includes(e.id)));
    setSelectedIds([]);
  };
  const deletePage = (id: string) => {
    if (album.pages.length <= 1) return;
    const target = album.pages.find((p) => p.id === id);
    if (!target) return;
    const remaining = album.pages.filter((p) => p.id !== id);
    doc.edit((a) => ({ ...a, pages: a.pages.filter((p) => p.id !== id) }));
    if (page.id === id) {
      setPageId(
        remaining[
          Math.min(
            album.pages.findIndex((p) => p.id === id),
            remaining.length - 1,
          )
        ].id,
      );
      setSelectedIds([]);
    }
    setPageToDelete(null);
  };
  const duplicateSelected = () => {
    const chosen = page.elements.filter((e) => selectedIdsHere.includes(e.id));
    if (!chosen.length) return;
    if (page.elements.length + chosen.length > 50) {
      notify('Mỗi trang tối đa 50 phần tử.');
      return;
    }
    const copies = cloneLayout({ ...page, elements: chosen }).elements.map((e) => ({
      ...e,
      x: Math.min(2000, e.x + 20),
      y: Math.min(2500, e.y + 20),
      locked: false,
    }));
    changeElements([...page.elements, ...copies]);
    setSelectedIds(copies.map((e) => e.id));
  };
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (uploading || historyOpen || pageToDelete || document.querySelector('dialog[open]'))
        return;
      const tag = (e.target as HTMLElement).tagName;
      if (
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) ||
        (e.target as HTMLElement).isContentEditable ||
        viewer ||
        video ||
        editText
      )
        return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && selectedIdsHere.length) {
        e.preventDefault();
        duplicateSelected();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        e.shiftKey ? doc.redo() : doc.undo();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void doc.flush().catch(reportLocalError);
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        remove();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setSelectedIds(
          expandSelection(
            page.elements,
            page.elements.filter((e) => e.visible !== false && !e.locked).map((e) => e.id),
          ),
        );
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        if (
          selectedIdsHere.length > 1 &&
          !page.elements.some((el) => selectedIdsHere.includes(el.id) && el.locked)
        ) {
          const groupId = e.shiftKey ? null : crypto.randomUUID();
          changeElements(
            page.elements.map((el) => (selectedIdsHere.includes(el.id) ? { ...el, groupId } : el)),
          );
        }
      }
      if (
        selectedIdsHere.length &&
        ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)
      ) {
        e.preventDefault();
        const amount = e.shiftKey ? 10 : 1;
        changeElements(
          translated(
            page.elements,
            selectedIdsHere,
            e.key === 'ArrowRight' ? amount : e.key === 'ArrowLeft' ? -amount : 0,
            e.key === 'ArrowDown' ? amount : e.key === 'ArrowUp' ? -amount : 0,
          ),
        );
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });
  const safe = async (fn: () => Promise<void>) => {
    setLocalError('');
    localMaintenanceError.current = null;
    try {
      await fn();
    } catch (e) {
      reportLocalError(e);
    }
  };
  const upload = async (files: FileList | File[] | null) => {
    if (!files?.length || uploading) return;
    const picked = Array.from(files);
    setFailedUploads((previous) => [...new Set([...previous, ...picked])]);
    setUploading(true);
    setUploadMessage('Đang lưu các thay đổi trước khi tải ảnh…');
    await safe(async () => {
      await doc.flush();
      let completed = 0;
      const batch = await uploadBatch<Album>(picked, async (file, index) => {
        const updated = await uploadImage<Album>(`/albums/${album.id}/assets`, file, (p) =>
          setUploadMessage(
            `Đã lưu ${completed}/${picked.length} · Ảnh ${index + 1}: ${p.phase === 'prepare' ? 'đang tối ưu' : p.phase === 'save' ? 'đang lưu' : Math.round((p.loaded / Math.max(1, p.total)) * 100) + '%'}`,
          ),
        );
        completed++;
        return updated;
      });
      if (batch.latest) doc.accept(batch.latest);
      const failed = batch.results.filter((r) => r.error);
      setFailedUploads((previous) => [
        ...previous.filter((file) => !picked.includes(file)),
        ...failed.map((r) => r.file),
      ]);
      if (failed.length)
        throw new Error(`Đã lưu ${completed}/${picked.length} ảnh. ${failed[0].error!.message}`);
      notify('Ảnh đã được tối ưu và lưu. Chạm vào ảnh để thêm vào trang.');
    });
    setUploading(false);
    if (input.current) input.current.value = '';
  };
  const addPage = () => {
    if (album.pages.length >= 20) {
      notify('Album tối đa 20 trang.');
      return;
    }
    const next: Page = {
      id: crypto.randomUUID(),
      title: 'Trang mới',
      background: page.background,
      elements: [],
    };
    doc.edit((a) => ({ ...a, pages: [...a.pages, next] }));
    setPageId(next.id);
    setSelected(null);
  };
  const statusLabels = {
    saved: 'Đã lưu',
    dirty: 'Chưa lưu',
    saving: 'Đang lưu…',
    error: 'Lưu lại',
    conflict: 'Có xung đột',
  };
  const days = daysTogether(album.startDate, reference);
  const anniversary = nextAnnual(album.startDate, reference);
  return (
    <>
      <div
        className="editor-shell"
        data-library-hidden={libraryHidden}
        data-properties-hidden={propertiesHidden}
        inert={uploading || historyOpen || viewer}
        aria-busy={uploading}
      >
        <header className="editor-header">
          <div className="row">
            <button
              className="icon-button"
              aria-label="Về danh sách album"
              onClick={() =>
                void safe(async () => {
                  await doc.flush();
                  onBack();
                })
              }
            >
              <ArrowLeft size={19} />
            </button>
            <span className="header-divider" />
            <div>
              <InlineTitle
                value={album.title}
                onSave={(title) => doc.edit((a) => ({ ...a, title }), 'album-title')}
              />
              <button
                className={`save-status ${doc.status}`}
                onClick={() =>
                  void safe(async () => {
                    await doc.flush();
                  })
                }
              >
                {doc.status === 'saved' ? (
                  <Check size={12} />
                ) : doc.status === 'saving' ? (
                  <LoaderCircle className="spin" size={12} />
                ) : (
                  <Save size={12} />
                )}{' '}
                {statusLabels[doc.status]}
              </button>
            </div>
          </div>
          <div className="row header-actions">
            <button
              className="icon-button"
              aria-label="Hoàn tác"
              disabled={!doc.canUndo}
              onClick={doc.undo}
            >
              <RotateCcw size={18} />
            </button>
            <button
              className="icon-button"
              aria-label="Làm lại"
              disabled={!doc.canRedo}
              onClick={doc.redo}
            >
              <RotateCw size={18} />
            </button>
            <button
              className="icon-button"
              aria-label="Lịch sử phiên bản"
              title="Lịch sử phiên bản"
              onClick={() =>
                void safe(async () => {
                  await doc.flush();
                  setHistoryOpen(true);
                })
              }
            >
              <History size={18} />
            </button>
            <span className="header-divider" />
            <button className="button quiet" aria-label="Xem album" onClick={() => setViewer(true)}>
              <Eye size={16} />
              <span>Xem album</span>
            </button>
            <button
              className="button quiet"
              aria-label="Chia sẻ"
              onClick={() =>
                void safe(async () => {
                  await doc.flush();
                  const result = await api<{ token: string }>(`/albums/${album.id}/share`, {
                    method: 'POST',
                  });
                  setShare(`${location.origin}/?share=${result.token}`);
                })
              }
            >
              <Share2 size={16} />
              <span>Chia sẻ</span>
            </button>
            <button
              className="button primary"
              aria-label="Tạo video"
              disabled={uploading}
              onClick={() =>
                void safe(async () => {
                  setVideo(await doc.flush());
                })
              }
            >
              <Film size={16} />
              <span>Tạo video</span>
            </button>
          </div>
        </header>
        {(localError || doc.error) && (
          <div className="error-banner" role="alert">
            {localError || doc.error}
            {doc.status === 'conflict' && (
              <button onClick={() => setReloadConflict(true)}>Tải bản mới</button>
            )}
            {doc.error && (
              <button
                title="Giữ cấu trúc và chữ hiện tại; không kèm tệp ảnh hoặc nhạc"
                onClick={() =>
                  downloadFile(
                    new Blob([JSON.stringify(doc.draftSnapshot(), null, 2)], {
                      type: 'application/json',
                    }),
                    `little-days-draft-${album.id}.json`,
                  )
                }
              >
                Tải bản nháp (.json)
              </button>
            )}
            <button aria-label="Đóng thông báo" onClick={() => setLocalError('')}>
              <X size={15} />
            </button>
          </div>
        )}
        {doc.draft && (
          <div className="draft-banner">
            Có bản nháp chưa được lưu từ lần trước.
            {doc.branches.length > 1 && (
              <select
                aria-label="Chọn bản nháp từ các phiên"
                onChange={(e) => doc.chooseDraft(e.target.value)}
              >
                {doc.branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {new Date(b.at).toLocaleString('vi-VN')} · phiên bản gốc {b.baseRevision}
                  </option>
                ))}
              </select>
            )}
            <button onClick={() => doc.restoreDraft()}>Khôi phục</button>
            <button onClick={doc.discardDraft}>Bỏ bản nháp</button>
          </div>
        )}
        <div className="editor-workspace">
          <nav className="tool-rail" aria-label="Công cụ biên tập">
            {(
              [
                { id: 'pages', icon: LayoutTemplate, label: 'Trang sổ' },
                { id: 'photos', icon: Images, label: 'Ảnh' },
                { id: 'decorations', icon: Flower2, label: 'Trang trí' },
                { id: 'memories', icon: CalendarDays, label: 'Kỉ niệm' },
                { id: 'settings', icon: Settings2, label: 'Thiết lập' },
                { id: 'layers', icon: LayoutTemplate, label: 'Lớp' },
              ] as const
            ).map(({ id, icon: Icon, label }) => (
              <button
                key={id}
                className={panel === id ? 'active' : ''}
                onClick={() => {
                  setPanel(id);
                  setLibraryHidden(false);
                }}
                aria-pressed={panel === id && !libraryHidden}
                title={label}
              >
                <Icon size={21} />
                <span>{label}</span>
              </button>
            ))}
            <span className="rail-flower">✿</span>
          </nav>
          <aside className="library-panel">
            <div className="panel-title">
              <h3>
                {
                  {
                    layers: 'Các lớp trên trang',
                    pages: 'Những trang thương',
                    photos: 'Ảnh của hai bạn',
                    decorations: 'Thêm một chút xinh',
                    memories: 'Những lần cùng nhau',
                    settings: 'Câu chuyện của mình',
                  }[panel]
                }
              </h3>
              <p>
                {
                  {
                    layers: 'Sắp xếp, ẩn và khóa từng chi tiết.',
                    pages: 'Mỗi trang, một điều muốn giữ.',
                    photos: 'Chọn ảnh để đặt vào trang sổ.',
                    decorations: 'Chữ, sticker và những lời thương.',
                    memories: 'Lưu những dấu mốc thật riêng.',
                    settings: 'Để cuốn sổ kể đúng chuyện hai bạn.',
                  }[panel]
                }
              </p>
            </div>
            <input
              ref={input}
              hidden
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => {
                const target = e.currentTarget;
                void upload(target.files).finally(() => {
                  target.value = '';
                });
              }}
            />
            {panel === 'layers' && (
              <Layers
                page={page}
                selected={selectedIdsHere}
                onSelect={setSelectedIds}
                onChange={changeElements}
              />
            )}
            {panel === 'pages' && (
              <>
                <div className="page-list">
                  {album.pages.map((p, i) => (
                    <div
                      key={p.id}
                      className={page.id === p.id ? 'page-item selected' : 'page-item'}
                    >
                      <button
                        className="page-thumb"
                        onClick={() => {
                          setPageId(p.id);
                          setSelected(null);
                        }}
                      >
                        <PagePreview album={album} index={i} width={126} thumbnails />
                      </button>
                      <div className="row between">
                        <button className="text-button" onClick={() => setPageId(p.id)}>
                          {i + 1}. {p.title}
                        </button>
                        <button
                          className="icon-button tiny"
                          aria-label="Nhân bản trang"
                          disabled={album.pages.length >= 20}
                          onClick={() => {
                            const next = {
                              ...cloneLayout(p),
                              id: crypto.randomUUID(),
                              title: `${p.title} (bản sao)`,
                            };
                            doc.edit((a) => ({ ...a, pages: [...a.pages, next] }));
                            setPageId(next.id);
                          }}
                        >
                          <Copy size={13} />
                        </button>
                        <button
                          className="icon-button tiny page-delete"
                          aria-label={'Xóa trang ' + (i + 1) + ': ' + p.title}
                          title="Xóa trang · Có thể hoàn tác"
                          disabled={album.pages.length === 1}
                          onClick={() => setPageToDelete(p.id)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                <TemplateLibrary
                  album={album}
                  page={page}
                  onError={setLocalError}
                  onApply={(next) => {
                    doc.edit((a) => ({ ...a, pages: [...a.pages, next] }));
                    setPageId(next.id);
                    setSelectedIds([]);
                  }}
                />
                <button
                  className="button quiet full"
                  disabled={album.pages.length >= 20}
                  onClick={addPage}
                >
                  <Plus size={14} />
                  Thêm trang trống
                </button>
                <p className="muted small">
                  Mẫu là điểm bắt đầu. Mọi ảnh và dòng chữ đều có thể chỉnh.
                </p>
              </>
            )}
            {panel === 'photos' && (
              <>
                {designExperienceEnabled && (
                  <>
                    <h4>Chọn một khung ảnh</h4>
                    <FramePicker
                      album={album}
                      onChange={(style) =>
                        add(
                          element('image', {
                            assetId: album.assets[0]?.id || 'demo-1',
                            photoStyle: style,
                            x: 180,
                            y: 230,
                            width: 300,
                            height: 350,
                          }),
                        )
                      }
                    />
                  </>
                )}
                <button
                  className="upload-zone"
                  disabled={uploading}
                  onClick={() => input.current?.click()}
                >
                  {uploading ? <LoaderCircle className="spin" /> : <ImagePlus />}
                  <strong>{uploading ? 'Đang lưu ảnh…' : 'Thêm ảnh của hai bạn'}</strong>
                  <span>JPEG, PNG, WebP · tối đa 20 MB/ảnh</span>
                </button>
                {failedUploads.length > 0 && !uploading && (
                  <div className="upload-retry-list" role="status">
                    <p>{failedUploads.length} ảnh chưa tải xong. Ảnh đã lưu được giữ nguyên.</p>
                    {failedUploads.map((file, index) => (
                      <button
                        key={index}
                        className="button quiet"
                        onClick={() => void upload([file])}
                      >
                        Thử lại ảnh {index + 1}
                      </button>
                    ))}
                    {failedUploads.length > 1 && (
                      <button className="button quiet" onClick={() => void upload(failedUploads)}>
                        Thử lại các ảnh lỗi
                      </button>
                    )}
                  </div>
                )}
                <div className="media-grid">
                  {album.assets.map((a) => (
                    <button
                      key={a.id}
                      disabled={uploading}
                      title="Thêm ảnh vào trang sổ"
                      aria-label={`Thêm ${a.name}`}
                      onClick={() =>
                        add(
                          element('image', {
                            assetId: a.id,
                            width: 265,
                            height: 315,
                            rotation: -4,
                            text: 'một khoảnh khắc của mình',
                          }),
                        )
                      }
                    >
                      <img src={thumbnailUrl(a.url)} alt={a.name} loading="lazy" decoding="async" />
                    </button>
                  ))}
                </div>
                <h4>Tranh trong mẫu</h4>
                <div className="media-grid">
                  {[1, 2, 3].map((i) => (
                    <button
                      key={i}
                      onClick={() =>
                        add(
                          element('image', {
                            assetId: `demo-${i}`,
                            width: 265,
                            height: 315,
                            text: 'một ngày thật đẹp',
                          }),
                        )
                      }
                    >
                      <img src={`/illustrations/demo-${i}.svg`} alt={`Tranh minh họa ${i}`} />
                    </button>
                  ))}
                </div>
                <p className="muted small">
                  Tranh minh họa để bạn thử bố cục. Thay bằng ảnh thật bất cứ lúc nào.
                </p>
              </>
            )}
            {panel === 'decorations' && (
              <>
                <h4 className="preset-heading">Chữ & lời nhắn</h4>
                <div className="creative-presets text-presets">
                  {textPresets.map((p) => (
                    <button key={p.id} aria-label={p.label} onClick={() => add(textPreset(p.id))}>
                      <span className={'text-preset-sample ' + p.font}>
                        {p.id === 'quote'
                          ? '“cùng nhau”'
                          : p.id === 'label'
                            ? 'LITTLE DAYS'
                            : p.id === 'letter'
                              ? 'Gửi người thương,'
                              : 'một chút thương'}
                      </span>
                      <strong>{p.name}</strong>
                    </button>
                  ))}
                </div>
                <h4>Bộ đếm & ngày kỉ niệm</h4>
                <div className="creative-presets counter-presets">
                  {counterPresets
                    .filter(
                      (p) =>
                        advancedDesign ||
                        ['card', 'ticket', 'seal', 'calendar', 'milestone', 'plain'].includes(p.id),
                    )
                    .map((p) => {
                      const e = counterPreset(p.id);
                      return (
                        <button
                          key={p.id}
                          aria-label={'Thêm bộ đếm ' + p.name}
                          title={p.name}
                          onClick={() => add(counterPreset(p.id))}
                        >
                          <CounterPresetPreview
                            element={e}
                            album={album}
                            referenceDate={reference}
                          />
                          <strong>{p.name}</strong>
                        </button>
                      );
                    })}
                </div>
                <h4>Một chút trang trí</h4>
                <input
                  aria-label="Tìm trang trí"
                  className="decoration-search"
                  placeholder="Tìm hoa, cà phê, chuyến đi…"
                  value={decorationSearch}
                  onChange={(e) => setDecorationSearch(e.target.value)}
                  maxLength={100}
                />
                <div className="decoration-collections" role="group" aria-label="Bộ trang trí">
                  {['Tất cả', ...new Set(activeDecorations.map((d) => d.collection))].map(
                    (name) => (
                      <button
                        key={name}
                        aria-pressed={decorationCollection === name}
                        onClick={() => setDecorationCollection(name)}
                      >
                        {name}
                      </button>
                    ),
                  )}
                </div>
                <div className="decoration-gallery">
                  {filteredDecorations.map((d) => (
                    <button
                      key={d.id}
                      title={d.name}
                      aria-label={'Thêm trang trí ' + d.name}
                      onClick={() =>
                        add(
                          element('sticker', {
                            decorationId: d.id,
                            text: d.name,
                            width: d.width,
                            height: d.height,
                            x: 220,
                            y: 300,
                          }),
                        )
                      }
                    >
                      <DecorationPreview src={d.src} />
                      <span>{d.name}</span>
                    </button>
                  ))}
                </div>
                {!filteredDecorations.length && (
                  <p className="muted small" role="status">
                    Chưa tìm thấy trang trí phù hợp. Thử từ khóa khác hoặc chọn Tất cả.
                  </p>
                )}
                <h4>Ký hiệu nhỏ</h4>
                {advancedDesign && (
                  <div className="symbol-groups">
                    {[...new Set(smallSymbols.map((s) => s.group))].map((group) => (
                      <section key={group}>
                        <h5>{group}</h5>
                        <div className="sticker-grid">
                          {smallSymbols
                            .filter((s) => s.group === group)
                            .map((symbol) => (
                              <button
                                key={symbol.id}
                                aria-label={'Thêm ký hiệu ' + symbol.name}
                                title={symbol.name}
                                onClick={() =>
                                  add(
                                    element('sticker', {
                                      decorationId: symbol.id,
                                      text: symbol.name,
                                      width: 72,
                                      height: 72,
                                      x: 300,
                                      y: 380,
                                    }),
                                  )
                                }
                              >
                                <DecorationPreview src={symbol.src} small />
                              </button>
                            ))}
                        </div>
                      </section>
                    ))}
                  </div>
                )}
                <div className="sticker-grid text-symbols">
                  {stickerOptions.map((s, i) => (
                    <button
                      key={s}
                      aria-label={'Thêm ký tự ' + s}
                      style={{ color: ['#a35a48', '#bf7557', '#758058'][i % 3] }}
                      onClick={() =>
                        add(
                          element('sticker', {
                            text: s,
                            width: 90,
                            height: 90,
                            fontSize: 80,
                            color: ['#a35a48', '#bf7557', '#758058'][i % 3],
                          }),
                        )
                      }
                    >
                      <DecorationPreview
                        small
                        src={
                          'data:image/svg+xml;charset=utf-8,' +
                          encodeURIComponent(
                            `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><text x="50" y="78" text-anchor="middle" font-family="serif" font-size="80" fill="${['#a35a48', '#bf7557', '#758058'][i % 3]}">${s}</text></svg>`,
                          )
                        }
                      />
                    </button>
                  ))}
                </div>
                <div className="note-card hand">
                  Chừa một chút khoảng trống,
                  <br />
                  để kỉ niệm được thở. ♡
                </div>
              </>
            )}
            {panel === 'settings' && (
              <div className="form-stack">
                {presentationEnabled && (
                  <PresentationSettings
                    audioClipEnabled={audioClipEnabled}
                    designExperienceEnabled={designExperienceEnabled}
                    album={album}
                    onChange={(patch) => doc.edit((a) => ({ ...a, ...patch }))}
                  />
                )}
                {album.documentKind === 'invitation' && (
                  <section className="invitation-outline" aria-label="Sửa nội dung thiệp">
                    <h4>Lời mời trên trang này</h4>
                    <p className="small muted">
                      Chọn một dòng để đổi tên, giờ hẹn hoặc địa điểm. Mọi chi tiết đều có thể kéo
                      và sắp xếp trên trang.
                    </p>
                    {page.elements
                      .filter((e) => e.type === 'text' && e.visible !== false)
                      .map((e) => (
                        <button
                          className="invitation-text-button"
                          key={e.id}
                          onClick={() => {
                            setSelected(e.id);
                            setEditText(true);
                          }}
                        >
                          <Type size={15} />
                          <span>{e.text}</span>
                        </button>
                      ))}
                  </section>
                )}
                <label>
                  Tên cuốn sổ
                  <input
                    maxLength={120}
                    value={album.title}
                    onChange={(e) =>
                      doc.edit((a) => ({ ...a, title: e.target.value }), 'album-title')
                    }
                  />
                </label>
                <label>
                  Tên người thứ nhất
                  <input
                    maxLength={60}
                    value={album.names[0]}
                    onChange={(e) =>
                      doc.edit((a) => ({ ...a, names: [e.target.value, a.names[1]] }), 'name-1')
                    }
                  />
                </label>
                <label>
                  Tên người thứ hai
                  <input
                    maxLength={60}
                    value={album.names[1]}
                    onChange={(e) =>
                      doc.edit((a) => ({ ...a, names: [a.names[0], e.target.value] }), 'name-2')
                    }
                  />
                </label>
                <label>
                  Ngày bắt đầu bên nhau
                  <input
                    type="date"
                    min="1900-01-01"
                    max="2200-12-31"
                    value={album.startDate}
                    onChange={(e) =>
                      doc.edit((a) => ({ ...a, startDate: e.target.value }), 'start-date')
                    }
                  />
                </label>
                {recurrenceEnabled && (
                  <label className="annual-album-toggle">
                    <input
                      type="checkbox"
                      aria-label="Lặp ngày bắt đầu album hằng năm"
                      checked={album.startDateAnnual === true}
                      onChange={(e) =>
                        doc.edit(
                          (a) => ({ ...a, startDateAnnual: e.target.checked }),
                          'start-annual',
                        )
                      }
                    />
                    <span>Lặp ngày bắt đầu trên lịch hằng năm</span>
                  </label>
                )}
                <label>
                  Múi giờ
                  <select
                    value={album.timezone}
                    onChange={(e) => doc.edit((a) => ({ ...a, timezone: e.target.value }))}
                  >
                    <option value="Asia/Ho_Chi_Minh">Việt Nam (UTC+7)</option>
                    <option value="Asia/Tokyo">Nhật Bản (UTC+9)</option>
                    <option value="Europe/Paris">Paris</option>
                    <option value="America/New_York">New York</option>
                    <option value="UTC">UTC</option>
                  </select>
                </label>
                <div className="date-card">
                  <Heart size={22} />
                  <strong>{days >= 0 ? days.toLocaleString('vi-VN') : -days}</strong>
                  <span>{days >= 0 ? 'ngày đã bên nhau' : 'ngày đến ngày bắt đầu'}</span>
                  <small>
                    {anniversary.days === 0
                      ? 'Hôm nay là ngày kỉ niệm!'
                      : `Còn ${anniversary.days} ngày đến mốc ${anniversary.years} năm`}
                  </small>
                </div>
                <p className="small muted">
                  Ngày bắt đầu tính là 0 ngày đã trôi qua. Ngày 29/2 được tính vào 28/2 trong năm
                  không nhuận.
                </p>
                <button className="button danger" onClick={() => setConfirmDelete(true)}>
                  <Trash2 size={15} />
                  Xóa album
                </button>
              </div>
            )}
            {panel === 'memories' && (
              <Memories
                album={album}
                edit={doc.edit}
                onAddText={(m) =>
                  add(
                    element('text', {
                      text: `${m.title}\n${m.body}`,
                      width: 420,
                      height: 200,
                      fontSize: 30,
                    }),
                  )
                }
              />
            )}
          </aside>
          <main className="editor-main">
            <div className="canvas-toolbar">
              <div className="row">
                <button
                  className="icon-button editor-dock-toggle"
                  aria-label={libraryHidden ? 'Hiện thư viện thiết kế' : 'Ẩn thư viện thiết kế'}
                  aria-pressed={!libraryHidden}
                  title="Thu gọn / mở thư viện"
                  onClick={() => setLibraryHidden(!libraryHidden)}
                >
                  <PanelLeftClose size={17} />
                </button>
                <span className="page-indicator">
                  TRANG {album.pages.findIndex((p) => p.id === page.id) + 1}
                </span>
                <input
                  aria-label="Tên trang"
                  value={page.title}
                  maxLength={120}
                  onChange={(e) =>
                    doc.edit(
                      (a) => ({
                        ...a,
                        pages: a.pages.map((p) =>
                          p.id === page.id ? { ...p, title: e.target.value } : p,
                        ),
                      }),
                      `page-title-${page.id}`,
                    )
                  }
                />
              </div>
              <div className="row">
                <button
                  className="icon-button tiny"
                  aria-label="Thu nhỏ"
                  disabled={zoom <= 0.6}
                  onClick={() => setZoom((z) => Math.max(0.6, z - 0.1))}
                >
                  <Minus size={15} />
                </button>
                <button
                  className="zoom-reset"
                  aria-label="Đặt lại mức thu phóng"
                  title="Về 100%"
                  onClick={() => setZoom(1)}
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  className="icon-button tiny"
                  aria-label="Phóng to"
                  disabled={zoom >= 1.5}
                  onClick={() => setZoom((z) => Math.min(1.5, z + 0.1))}
                >
                  <Plus size={15} />
                </button>
                <button
                  className="icon-button editor-dock-toggle"
                  aria-label={propertiesHidden ? 'Hiện bảng thuộc tính' : 'Ẩn bảng thuộc tính'}
                  aria-pressed={!propertiesHidden}
                  title="Thu gọn / mở thuộc tính"
                  onClick={() => setPropertiesHidden(!propertiesHidden)}
                >
                  <PanelRightClose size={17} />
                </button>
              </div>
            </div>
            <div className="design-quickbar" role="toolbar" aria-label="Thiết kế nhanh">
              {selectedElement?.type === 'image' && (
                <button
                  disabled={
                    selectedElement.locked ||
                    !album.assets.some((a) => a.id === selectedElement.assetId)
                  }
                  onClick={() => {
                    setAutoCutout(true);
                    setEditingPhoto(selectedElement.id);
                  }}
                >
                  <Sparkles size={16} />
                  Tách nền sticker
                </button>
              )}
              <button
                onClick={() =>
                  add(
                    element('text', {
                      text: 'Viết một điều thương…',
                      x: 150,
                      y: 330,
                      width: 420,
                      height: 100,
                    }),
                  )
                }
                title="Thêm chữ nhanh"
              >
                <Type size={16} />
                Chữ
              </button>
              <button
                onClick={() =>
                  add(
                    element('image', {
                      assetId: album.assets[0]?.id ?? null,
                      x: 210,
                      y: 230,
                      width: 300,
                      height: 360,
                      text: 'Ảnh của mình',
                    }),
                  )
                }
                title="Thêm khung ảnh nhanh"
              >
                <ImagePlus size={16} />
                Khung ảnh
              </button>
              <button
                onClick={() =>
                  add(
                    element('sticker', {
                      text: '♡',
                      x: 300,
                      y: 350,
                      width: 100,
                      height: 100,
                      fontSize: 80,
                      color: '#ac6b55',
                    }),
                  )
                }
                title="Thêm sticker nhanh"
              >
                <Heart size={16} />
                Sticker
              </button>
              <span className="quickbar-divider" />
              <button
                disabled={
                  !selectedIdsHere.length || page.elements.length + selectedIdsHere.length > 50
                }
                onClick={duplicateSelected}
                title="Nhân bản nhanh · Ctrl/⌘ D"
              >
                <Copy size={16} />
                Nhân bản
              </button>
              <button
                disabled={
                  !selectedIdsHere.length ||
                  page.elements.some((e) => selectedIdsHere.includes(e.id) && e.locked)
                }
                onClick={() =>
                  changeElements(alignElements(page.elements, selectedIdsHere, 'page-center'))
                }
                title="Căn lựa chọn vào giữa trang"
              >
                <LayoutTemplate size={16} />
                Căn giữa
              </button>
              <button
                onClick={() => {
                  setPanel('photos');
                  input.current?.click();
                }}
                title="Tải ảnh nhanh"
              >
                <Images size={16} />
                Tải ảnh
              </button>
              <button
                disabled={!selectedElement}
                onClick={() => selectedElement && setStyleClipboard(captureDesign(selectedElement))}
                title="Lưu kiểu chữ, màu và hiệu ứng của phần tử đang chọn"
              >
                Sao chép kiểu
              </button>
              <button
                disabled={
                  !styleClipboard ||
                  !selectedIdsHere.length ||
                  page.elements.some((e) => selectedIdsHere.includes(e.id) && e.locked)
                }
                onClick={() =>
                  styleClipboard &&
                  changeElements(applyDesign(page.elements, selectedIdsHere, styleClipboard))
                }
                title="Áp dụng kiểu, giữ vị trí, nội dung và ảnh"
              >
                Dán kiểu
              </button>
              <button
                disabled={
                  !selectedIdsHere.length ||
                  page.elements.some((e) => selectedIdsHere.includes(e.id) && e.locked)
                }
                onClick={() =>
                  changeElements(
                    page.elements.map((e) =>
                      selectedIdsHere.includes(e.id) ? { ...e, rotation: 0 } : e,
                    ),
                  )
                }
                title="Đặt góc của lựa chọn về 0 độ"
              >
                Đặt lại góc
              </button>
            </div>
            <Suspense
              fallback={
                <div className="canvas-scroll">
                  <LoaderCircle className="spin" />
                  <p>Đang mở bàn scrapbook…</p>
                </div>
              }
            >
              <LongCardEditor album={album} pageId={page.id} onSelect={setPageId} zoom={zoom}>
                <CanvasEditor
                  album={album}
                  page={page}
                  selected={selectedIdsHere}
                  onSelect={setSelectedIds}
                  onPatchMany={(patches) =>
                    changeElements(
                      page.elements.map((e) => ({
                        ...e,
                        ...patches.find((p) => p.id === e.id)?.patch,
                      })),
                    )
                  }
                  referenceDate={reference}
                  onEditText={() => setEditText(true)}
                  onEditPhoto={setEditingPhoto}
                  keepPhotoRatio={keepPhotoRatio}
                  zoom={zoom}
                  onZoomChange={setZoom}
                />
              </LongCardEditor>
            </Suspense>
            <div className="editor-bottom">
              <LegalLinks />
              <span>
                <Lock size={12} /> Chỉ bạn có thể chỉnh sửa
              </span>
              <span>
                Ctrl Z để hoàn tác <span className="key-hint">⌘ / Ctrl S</span>
              </span>
            </div>
          </main>
          <aside className="properties-panel">
            <div className="panel-title">
              <h3>
                {selectedIdsHere.length > 1
                  ? 'Bố cục đã chọn'
                  : selectedElement
                    ? 'Chi tiết nhỏ xinh'
                    : 'Trang sổ của mình'}
              </h3>
              <p>
                {selectedIdsHere.length > 1
                  ? 'Kéo và đổi kích thước cùng nhau.'
                  : selectedElement
                    ? 'Tùy chỉnh theo cách bạn thích.'
                    : 'Chọn một món trên trang để chỉnh sửa.'}
              </p>
            </div>
            {selectedIdsHere.length > 0 && (
              <SelectionTools
                page={page}
                ids={selectedIdsHere}
                onChange={changeElements}
                onSelect={setSelectedIds}
              />
            )}
            {selectedElement ? (
              <>
                <ElementProperties
                  designExperienceEnabled={designExperienceEnabled}
                  extendedFonts={extendedFonts}
                  advancedDesign={advancedDesign}
                  e={selectedElement}
                  keepPhotoRatio={keepPhotoRatio}
                  onKeepPhotoRatio={setKeepPhotoRatio}
                  onEditPhoto={() => setEditingPhoto(selectedElement.id)}
                  patch={(p) =>
                    patch(
                      selectedElement.id,
                      p,
                      `property-${selectedElement.id}-${Object.keys(p).join()}`,
                    )
                  }
                  album={album}
                />
              </>
            ) : selectedIdsHere.length > 1 ? (
              <p className="muted small">Chọn riêng một phần tử để sửa nội dung và kiểu chữ.</p>
            ) : (
              <div className="form-stack">
                <label>
                  Màu giấy
                  <input
                    type="color"
                    value={page.background}
                    onChange={(e) =>
                      doc.edit(
                        (a) => ({
                          ...a,
                          pages: a.pages.map((p) =>
                            p.id === page.id ? { ...p, background: e.target.value } : p,
                          ),
                        }),
                        `background-${page.id}`,
                      )
                    }
                  />
                </label>
                <div className="paper-colors">
                  {paperPalettes.map(({ paper: color, name }) => (
                    <button
                      key={color}
                      aria-label={`Giấy ${color}`}
                      title={name}
                      style={{ background: color }}
                      onClick={() =>
                        doc.edit((a) => ({
                          ...a,
                          pages: a.pages.map((p) =>
                            p.id === page.id ? { ...p, background: color } : p,
                          ),
                        }))
                      }
                    />
                  ))}
                </div>
                <p className="muted small">Phối cả màu giấy và chữ cho trang hiện tại:</p>
                <div className="page-palette-grid">
                  {paperPalettes.map((palette) => (
                    <button
                      key={palette.name}
                      aria-label={'Phối màu ' + palette.name}
                      style={{ background: palette.paper, color: palette.ink }}
                      onClick={() =>
                        doc.edit((a) => ({
                          ...a,
                          pages: a.pages.map((p) =>
                            p.id === page.id ? recolorPage(p, palette) : p,
                          ),
                        }))
                      }
                    >
                      {palette.name}
                    </button>
                  ))}
                </div>
                <div className="note-card">
                  <Flower2 size={30} />
                  <p>Kéo ảnh và chữ để sắp xếp. Chạm hai lần vào chữ để viết lời nhắn.</p>
                </div>
                <button
                  className="button quiet"
                  disabled={album.pages.findIndex((p) => p.id === page.id) === 0}
                  onClick={() =>
                    doc.edit((a) => {
                      const i = a.pages.findIndex((p) => p.id === page.id);
                      [a.pages[i], a.pages[i - 1]] = [a.pages[i - 1], a.pages[i]];
                      return a;
                    })
                  }
                >
                  <ArrowUp size={15} />
                  Đưa trang lên trước
                </button>
                <button
                  className="button quiet"
                  disabled={
                    album.pages.findIndex((p) => p.id === page.id) === album.pages.length - 1
                  }
                  onClick={() =>
                    doc.edit((a) => {
                      const i = a.pages.findIndex((p) => p.id === page.id);
                      [a.pages[i], a.pages[i + 1]] = [a.pages[i + 1], a.pages[i]];
                      return a;
                    })
                  }
                >
                  <ArrowDown size={15} />
                  Đưa trang ra sau
                </button>
                <button
                  className="button danger"
                  disabled={album.pages.length === 1}
                  onClick={() => setPageToDelete(page.id)}
                >
                  <Trash2 size={15} />
                  Xóa trang này
                </button>
              </div>
            )}
          </aside>
        </div>
        {reloadConflict && (
          <ConfirmDialog
            title="Tải bản trên máy chủ?"
            description="Bản nháp trên thiết bị vẫn được giữ để khôi phục khi mở lại sổ. Nội dung đang xem sẽ chuyển sang phiên bản máy chủ."
            confirmLabel="Tải bản mới"
            busy={reloadingConflict}
            onClose={() => setReloadConflict(false)}
            onConfirm={() => {
              setReloadingConflict(true);
              void api<Album>(`/albums/${album.id}`)
                .then((value) => {
                  doc.accept(value);
                  setReloadConflict(false);
                })
                .catch((error) => setLocalError((error as Error).message))
                .finally(() => setReloadingConflict(false));
            }}
          />
        )}
        {pageToDelete && (
          <ConfirmDialog
            title="Xóa trang sổ này?"
            description={
              'Trang “' +
              (album.pages.find((p) => p.id === pageToDelete)?.title || '') +
              '” sẽ được bỏ khỏi cuốn sổ. Bạn có thể hoàn tác để lấy lại.'
            }
            onClose={() => setPageToDelete(null)}
            onConfirm={() => deletePage(pageToDelete)}
          />
        )}
        {viewer && (
          <Viewer
            album={album}
            onClose={() => setViewer(false)}
            onPresentationChange={
              presentationEnabled
                ? (presentation) => doc.edit((a) => ({ ...a, presentation }))
                : undefined
            }
          />
        )}
        <Suspense
          fallback={
            <div className="modal-backdrop">
              <div className="loading-screen">
                <LoaderCircle className="spin" />
                <p>Đang mở phòng dựng phim…</p>
              </div>
            </div>
          }
        >
          {video && <VideoModal album={video} onClose={() => setVideo(null)} notify={notify} />}
        </Suspense>
        {share && (
          <Modal title="Gửi một chút thương" onClose={() => setShare(null)}>
            <div className="form-stack">
              <p className="muted">Ai có link này đều xem được album. Họ không thể chỉnh sửa.</p>
              <input readOnly value={share} aria-label="Link chia sẻ" />
              <button
                className="button primary"
                onClick={() =>
                  void navigator.clipboard
                    .writeText(share)
                    .then(() => notify('Đã sao chép link.'))
                    .catch(() => notify('Hãy chọn và sao chép link trong ô trên.'))
                }
              >
                <Copy size={16} />
                Sao chép link
              </button>
              <button
                className="button danger"
                onClick={() =>
                  void safe(async () => {
                    await api(`/albums/${album.id}/share`, { method: 'DELETE' });
                    setShare(null);
                    notify('Đã thu hồi tất cả link của album này.');
                  })
                }
              >
                Thu hồi mọi link chia sẻ
              </button>
            </div>
          </Modal>
        )}
        {editText && selectedElement && (
          <Modal
            title="Viết một lời thương"
            className="text-editor-modal"
            onClose={() => setEditText(false)}
          >
            <div className="text-format-tools">
              <TextAlignment
                value={selectedElement.align}
                onChange={(align) => patch(selectedElement.id, { align })}
              />
              <label>
                Kiểu chữ
                <select
                  aria-label="Kiểu chữ trong nội dung"
                  value={selectedElement.font}
                  onChange={(ev) =>
                    patch(selectedElement.id, { font: ev.target.value as ScrapElement['font'] })
                  }
                >
                  {Object.entries(fonts).map(([id, name]) => (
                    <option
                      key={id}
                      value={id}
                      disabled={!extendedFonts && !['serif', 'sans', 'hand'].includes(id)}
                    >
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <textarea
              className="large-textarea"
              aria-label="Nội dung chữ trong sổ"
              data-autofocus
              style={{ textAlign: selectedElement.align, fontFamily: fonts[selectedElement.font] }}
              rows={7}
              autoFocus
              maxLength={3000}
              value={selectedElement.text}
              onChange={(e) =>
                patch(selectedElement.id, { text: e.target.value }, `text-${selectedElement.id}`)
              }
            />
            <button className="button primary full" onClick={() => setEditText(false)}>
              <Check size={16} />
              Viết xong rồi
            </button>
          </Modal>
        )}
        {confirmDelete && (
          <Modal title="Xóa cuốn sổ này?" onClose={() => setConfirmDelete(false)}>
            <div className="form-stack">
              <p>Album, ảnh và link chia sẻ sẽ bị xóa. Thao tác này không thể hoàn tác.</p>
              <button
                className="button danger"
                onClick={() =>
                  void safe(async () => {
                    await doc.flush();
                    await api(`/albums/${album.id}`, { method: 'DELETE' });
                    onBack();
                    notify('Đã xóa album.');
                  })
                }
              >
                <Trash2 size={16} />
                Xóa album và ảnh
              </button>
              <button className="button quiet" onClick={() => setConfirmDelete(false)}>
                Giữ lại cuốn sổ
              </button>
            </div>
          </Modal>
        )}
      </div>
      <Suspense
        fallback={
          <div className="modal-backdrop">
            <p>Đang mở lịch sử…</p>
          </div>
        }
      >
        {historyOpen && (
          <VersionHistory
            album={album}
            onClose={() => setHistoryOpen(false)}
            onCheckpoint={async (label) => {
              const latest = await doc.flush();
              await api('/albums/' + album.id + '/versions', {
                method: 'POST',
                body: JSON.stringify({ expectedRevision: latest.revision, label }),
              });
              return latest;
            }}
            onRestore={async (revision) => {
              const latest = await doc.flush();
              try {
                const restored = await api<Album>(
                  '/albums/' + album.id + '/versions/' + revision + '/restore',
                  { method: 'POST', body: JSON.stringify({ expectedRevision: latest.revision }) },
                );
                doc.accept(restored, true);
                setPageId(restored.pages[0].id);
                setSelectedIds([]);
                notify('Đã khôi phục album. Bản trước vẫn có trong lịch sử.');
                return restored;
              } catch (error) {
                if (error instanceof ApiError && error.status === 409)
                  doc.markConflict(error.message);
                throw error;
              }
            }}
          />
        )}
      </Suspense>
      {editingPhoto && page.elements.find((e) => e.id === editingPhoto && !e.locked) && (
        <PhotoEditorDialog
          autoCutout={autoCutout}
          uploadStatus={uploadMessage}
          element={page.elements.find((e) => e.id === editingPhoto)!}
          album={album}
          onClose={() => {
            setEditingPhoto(null);
            setAutoCutout(false);
          }}
          onApply={(p) => patch(editingPhoto, p)}
          onUpload={async (file) => {
            setUploadMessage('Đang chuẩn bị ảnh…');
            await doc.flush();
            const updated = await uploadImage<Album>(`/albums/${album.id}/assets`, file, (p) =>
              setUploadMessage(
                p.phase === 'prepare'
                  ? 'Đang tối ưu ảnh…'
                  : p.phase === 'save'
                    ? 'Đang lưu ảnh…'
                    : `Đang tải ${Math.round((p.loaded / Math.max(1, p.total)) * 100)}%`,
              ),
            );
            doc.accept(updated);
            const asset = updated.assets.find((a) => !album.assets.some((old) => old.id === a.id));
            if (!asset) throw new Error('Không tìm thấy ảnh vừa tải.');
            return asset;
          }}
        />
      )}
      {uploading && (
        <div className="upload-progress" role="status" aria-live="polite">
          <LoaderCircle className="spin" size={28} />
          <strong>Đang giữ lại những khoảnh khắc…</strong>
          <span>{uploadMessage || 'Đang chuẩn bị ảnh…'}</span>
        </div>
      )}
    </>
  );
}

function ElementProperties({
  designExperienceEnabled,
  e,
  patch,
  album,
  keepPhotoRatio,
  onKeepPhotoRatio,
  onEditPhoto,
  extendedFonts,
  advancedDesign,
}: {
  designExperienceEnabled: boolean;
  e: ScrapElement;
  patch: (p: Partial<ScrapElement>) => void;
  album: Album;
  keepPhotoRatio: boolean;
  onKeepPhotoRatio: (value: boolean) => void;
  onEditPhoto: () => void;
  extendedFonts: boolean;
  advancedDesign: boolean;
}) {
  const asset = album.assets.find((a) => a.id === e.assetId),
    crop = photoWindow(e, asset);
  return (
    <fieldset className="form-stack properties" disabled={e.locked}>
      <TextOverflowWarning element={e} album={album} />
      <div className="element-type">
        {e.type === 'image' ? (
          <Images size={15} />
        ) : e.type === 'anniversary' ? (
          <CalendarDays size={15} />
        ) : (
          <Type size={15} />
        )}
        {
          {
            image: 'Ảnh Polaroid',
            text: 'Lời nhắn',
            sticker: 'Sticker',
            anniversary: 'Ngày bên nhau',
          }[e.type]
        }
      </div>
      {e.type !== 'anniversary' && !e.decorationId && (
        <label>
          {e.type === 'image' ? 'Chú thích ảnh' : 'Nội dung'}
          <textarea
            aria-label={e.type === 'image' ? 'Chú thích ảnh' : 'Nội dung'}
            rows={e.type === 'text' ? 4 : 2}
            maxLength={3000}
            value={e.text}
            onChange={(ev) => patch({ text: ev.target.value })}
          />
        </label>
      )}
      {e.type === 'anniversary' && (
        <>
          <label>
            Giao diện bộ đếm
            <select
              aria-label="Giao diện bộ đếm"
              value={e.counterStyle || 'plain'}
              onChange={(ev) => {
                const style = ev.target.value as NonNullable<ScrapElement['counterStyle']>;
                patch({
                  counterStyle: style,
                  ...(!e.counterFill
                    ? {
                        color:
                          style === 'midnight'
                            ? '#f4e7c6'
                            : e.counterStyle === 'midnight' && e.color === '#f4e7c6'
                              ? '#687952'
                              : e.color,
                      }
                    : {}),
                  ...(style === 'plain'
                    ? {}
                    : style === 'seal'
                      ? { width: 230, height: 230 }
                      : { height: Math.max(e.height, 170), width: Math.max(e.width, 300) }),
                });
              }}
            >
              {Object.entries(counterStyleNames)
                .filter(
                  ([value]) =>
                    advancedDesign ||
                    ['plain', 'card', 'ticket', 'seal', 'calendar'].includes(value),
                )
                .map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Kiểu ngày kỉ niệm
            <select
              aria-label="Kiểu ngày kỉ niệm"
              value={e.dateMode || 'elapsed'}
              onChange={(ev) => patch({ dateMode: ev.target.value as ScrapElement['dateMode'] })}
            >
              <option value="elapsed">Số ngày đã bên nhau</option>
              <option value="annual">Đếm ngược kỉ niệm hằng năm</option>
              <option value="milestone">Mốc số ngày tùy chỉnh</option>
            </select>
          </label>
          {advancedDesign && (
            <>
              <label>
                Ngày riêng của bộ đếm
                <input
                  aria-label="Ngày riêng của bộ đếm"
                  type="date"
                  min="1900-01-01"
                  max="2200-12-31"
                  value={e.counterDate || album.startDate}
                  onChange={(ev) => patch({ counterDate: ev.target.value || undefined })}
                />
              </label>
              {(!e.dateMode || e.dateMode === 'elapsed') && (
                <label>
                  Lời nhắn bộ đếm
                  <input
                    aria-label="Lời nhắn bộ đếm"
                    maxLength={80}
                    value={e.counterCaption || ''}
                    placeholder="bên nhau"
                    onChange={(ev) => patch({ counterCaption: ev.target.value })}
                  />
                </label>
              )}
              {e.counterStyle && e.counterStyle !== 'plain' && (
                <>
                  <div className="counter-theme-list" aria-label="Bảng màu bộ đếm">
                    {counterThemes.map((theme) => (
                      <button
                        type="button"
                        key={theme.id}
                        title={theme.name}
                        aria-label={'Bộ đếm màu ' + theme.name}
                        style={{ background: theme.fill, outlineColor: theme.stroke }}
                        onClick={() =>
                          patch({
                            counterFill: theme.fill,
                            counterStroke: theme.stroke,
                            counterAccent: theme.accent,
                            color: theme.color,
                          })
                        }
                      />
                    ))}
                  </div>
                  {(['counterFill', 'counterStroke', 'counterAccent'] as const).map((key, i) => (
                    <label key={key}>
                      {['Màu nền bộ đếm', 'Màu viền bộ đếm', 'Màu nhấn bộ đếm'][i]}
                      <input
                        type="color"
                        aria-label={['Màu nền bộ đếm', 'Màu viền bộ đếm', 'Màu nhấn bộ đếm'][i]}
                        value={
                          e[key] ||
                          counterAppearance(e.counterStyle, e)?.[
                            (['fill', 'stroke', 'accent'] as const)[i]
                          ] ||
                          '#ffffff'
                        }
                        onChange={(ev) => patch({ [key]: ev.target.value })}
                      />
                    </label>
                  ))}
                </>
              )}
            </>
          )}
          {e.dateMode === 'milestone' && (
            <label>
              Mốc số ngày
              <input
                type="number"
                min={1}
                max={50000}
                value={e.milestoneDays || 1000}
                onChange={(ev) =>
                  patch({ milestoneDays: Math.max(1, Math.min(50000, Number(ev.target.value))) })
                }
              />
            </label>
          )}
        </>
      )}
      {e.type === 'image' ? (
        <>
          <button className="button primary" onClick={onEditPhoto}>
            Chỉnh / thay ảnh trong khung
          </button>
          <label>
            Kiểu hiển thị ảnh
            <select
              aria-label="Kiểu hiển thị ảnh"
              value={e.photoStyle || 'polaroid'}
              onChange={(ev) =>
                patch({
                  photoStyle: ev.target.value as ScrapElement['photoStyle'],
                  crop: { ...fullPhoto },
                })
              }
            >
              {(designExperienceEnabled ? photoStyleIds : (['polaroid', 'cutout'] as const))
                .filter((id) => signatureFeaturesAvailable() || id !== 'film-35')
                .map((id) => (
                  <option key={id} value={id}>
                    {photoStyleNames[id]}
                  </option>
                ))}
            </select>
          </label>
          {designExperienceEnabled && e.photoStyle !== 'cutout' && (
            <label>
              Màu viền khung
              <input
                type="color"
                aria-label="Màu viền khung"
                value={photoFrame(e).color}
                onChange={(ev) => patch({ frameColor: ev.target.value })}
              />
            </label>
          )}
          {designExperienceEnabled && (
            <FramePicker
              album={album}
              selected={e}
              onChange={(style) => patch({ photoStyle: style, crop: { ...fullPhoto } })}
            />
          )}
          <label className="photo-ratio-toggle">
            <input
              type="checkbox"
              checked={keepPhotoRatio}
              onChange={(ev) => onKeepPhotoRatio(ev.target.checked)}
            />
            Giữ tỉ lệ khi kéo khung
          </label>
          <label>
            Thay ảnh
            <select
              aria-label="Thay ảnh"
              value={e.assetId || ''}
              onChange={(ev) => patch({ assetId: ev.target.value || null, crop: { ...fullPhoto } })}
            >
              <option value="">Khung trống</option>
              {[1, 2, 3].map((i) => (
                <option key={i} value={`demo-${i}`}>
                  Tranh minh họa {i}
                </option>
              ))}
              {album.assets.map((a, i) => (
                <option value={a.id} key={a.id}>
                  Ảnh kỉ niệm {i + 1}
                </option>
              ))}
            </select>
          </label>
          <label>
            Phóng vùng ảnh
            <input
              type="range"
              min={1}
              max={8}
              step={0.05}
              value={Math.min(8, photoZoom(e, asset))}
              onChange={(ev) => {
                const value = Number(ev.target.value);
                patch({ crop: zoomPhoto(e, asset, value) });
              }}
            />
          </label>
          <label>
            Dịch ngang vùng ảnh
            <input
              type="range"
              min={0}
              max={Math.max(0, 1 - crop.width)}
              step={0.01}
              value={crop.x}
              onChange={(ev) =>
                patch({ crop: panPhoto(e, asset, Number(ev.target.value), crop.y) })
              }
            />
          </label>
          <label>
            Dịch dọc vùng ảnh
            <input
              type="range"
              min={0}
              max={Math.max(0, 1 - crop.height)}
              step={0.01}
              value={crop.y}
              onChange={(ev) =>
                patch({ crop: panPhoto(e, asset, crop.x, Number(ev.target.value)) })
              }
            />
          </label>
        </>
      ) : !e.decorationId ? (
        <>
          <label>
            Kiểu chữ
            <select
              value={e.font}
              onChange={(ev) => patch({ font: ev.target.value as ScrapElement['font'] })}
            >
              {Object.entries(fonts).map(([id, name]) => (
                <option
                  key={id}
                  value={id}
                  disabled={!extendedFonts && !['serif', 'sans', 'hand'].includes(id)}
                >
                  {name}
                </option>
              ))}
            </select>
          </label>
          <div className="two-fields">
            <label>
              Cỡ chữ
              <input
                type="number"
                min={10}
                max={160}
                value={e.fontSize}
                onChange={(ev) =>
                  patch({ fontSize: Math.max(10, Math.min(160, Number(ev.target.value))) })
                }
              />
            </label>
            <label>
              Màu chữ
              <input
                type="color"
                value={e.color}
                onChange={(ev) => patch({ color: ev.target.value })}
              />
            </label>
          </div>
          <TextAlignment value={e.align} onChange={(align) => patch({ align })} />
        </>
      ) : (
        <p className="notice">
          Trang trí vector · có thể di chuyển, xoay, đổi kích thước, độ trong và thứ tự lớp.
        </p>
      )}
      <div className="two-fields">
        {(['x', 'y', 'width', 'height'] as const).map((k) => (
          <label key={k}>
            {{ x: 'Vị trí X', y: 'Vị trí Y', width: 'Chiều rộng', height: 'Chiều cao' }[k]}
            <input
              type="number"
              value={Math.round(e[k])}
              min={k === 'width' || k === 'height' ? 48 : -1000}
              max={k === 'height' || k === 'y' ? 2000 : 1600}
              onChange={(ev) =>
                patch({
                  [k]: Math.max(
                    k === 'width' || k === 'height' ? 48 : -1000,
                    Math.min(k === 'height' || k === 'y' ? 2000 : 1600, Number(ev.target.value)),
                  ),
                })
              }
            />
          </label>
        ))}
      </div>
      <label>
        Góc xoay <span>{Math.round(e.rotation)}°</span>
        <input
          aria-label="Góc xoay"
          type="range"
          min={-180}
          max={180}
          value={e.rotation}
          onChange={(ev) => patch({ rotation: Number(ev.target.value) })}
        />
      </label>
      <label>
        Độ rõ
        <input
          type="range"
          min={0.1}
          max={1}
          step={0.05}
          value={e.opacity}
          onChange={(ev) => patch({ opacity: Number(ev.target.value) })}
        />
      </label>
      <label>
        Chuyển động trong video
        <select
          value={e.animation}
          onChange={(ev) => patch({ animation: ev.target.value as ScrapElement['animation'] })}
        >
          <option value="none">Giữ nguyên</option>
          <option value="fade">Hiện nhẹ</option>
          <option value="rise">Nâng lên nhẹ</option>
          <option value="drop">Ảnh rơi vào trang</option>
        </select>
      </label>
      {advancedDesign && (
        <label>
          Hiệu ứng lặp trong xem trước & video
          <select
            aria-label="Hiệu ứng lặp"
            value={e.visualEffect || 'none'}
            onChange={(ev) =>
              patch({ visualEffect: ev.target.value as ScrapElement['visualEffect'] })
            }
          >
            {Object.entries(visualEffects).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
      )}
      <p className="small muted">Nếu chữ bị khuất, tăng chiều cao khung hoặc giảm cỡ chữ.</p>
    </fieldset>
  );
}

function Memories({
  album,
  edit,
  onAddText,
}: {
  album: Album;
  edit: (fn: (a: Album) => Album, group?: string) => void;
  onAddText: (m: Memory) => void;
}) {
  const [form, setForm] = useState<Memory | null>(null);
  const [error, setError] = useState('');
  const save = (ev: FormEvent) => {
    ev.preventDefault();
    if (!form) return;
    if (!form.title.trim() || !form.date) {
      setError('Điền tên và ngày kỉ niệm.');
      return;
    }
    edit((a) => ({
      ...a,
      memories: [...a.memories.filter((m) => m.id !== form.id), form].sort((a, b) =>
        a.date.localeCompare(b.date),
      ),
    }));
    setForm(null);
    setError('');
  };
  return (
    <>
      <button
        className="button primary full"
        disabled={album.memories.length >= 100}
        onClick={() =>
          setForm({
            id: crypto.randomUUID(),
            title: '',
            date: todayIn(album.timezone),
            body: '',
            featured: true,
            assetId: null,
          })
        }
      >
        <Plus size={15} />
        Thêm kỉ niệm
      </button>
      {form && (
        <form className="form-stack memory-form" onSubmit={save}>
          <label>
            Tên dấu mốc
            <input
              required
              maxLength={160}
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
            />
          </label>
          <label>
            Ngày
            <input
              required
              type="date"
              min="1900-01-01"
              max="2200-12-31"
              value={form.date}
              onChange={(e) => setForm({ ...form, date: e.target.value })}
            />
          </label>
          <label>
            Lời nhắn
            <textarea
              maxLength={3000}
              rows={3}
              value={form.body}
              onChange={(e) => setForm({ ...form, body: e.target.value })}
            />
          </label>
          <label>
            Ảnh gắn với kỉ niệm
            <select
              value={form.assetId || ''}
              onChange={(e) => setForm({ ...form, assetId: e.target.value || null })}
            >
              <option value="">Chưa chọn ảnh</option>
              {album.assets.map((a, i) => (
                <option key={a.id} value={a.id}>
                  Ảnh kỉ niệm {i + 1}
                </option>
              ))}
            </select>
          </label>
          <label className="check-label">
            <input
              type="checkbox"
              checked={form.featured}
              onChange={(e) => setForm({ ...form, featured: e.target.checked })}
            />
            Kỉ niệm nổi bật
          </label>
          {error && <p className="error">{error}</p>}
          <div className="row">
            <button className="button primary" type="submit">
              Lưu kỉ niệm
            </button>
            <button className="button quiet" type="button" onClick={() => setForm(null)}>
              Hủy
            </button>
          </div>
        </form>
      )}
      <div className="memory-list">
        {album.memories.map((m) => (
          <article key={m.id}>
            {m.assetId && <img src={assetUrl(m.assetId, album)} alt={m.title} />}
            <span className="memory-date">
              {new Date(`${m.date}T00:00:00Z`).toLocaleDateString('vi-VN', { timeZone: 'UTC' })}
              {m.featured && ' · ♡'}
            </span>
            <h4>{m.title}</h4>
            <p>{m.body}</p>
            <div className="row">
              <button className="text-button" onClick={() => onAddText(m)}>
                Đặt lời nhắn vào trang
              </button>
              <button
                className="icon-button tiny"
                aria-label="Sửa kỉ niệm"
                onClick={() => setForm({ ...m })}
              >
                <Settings2 size={13} />
              </button>
              <button
                className="icon-button tiny"
                aria-label="Xóa kỉ niệm"
                onClick={() =>
                  edit((a) => ({ ...a, memories: a.memories.filter((item) => item.id !== m.id) }))
                }
              >
                <Trash2 size={13} />
              </button>
            </div>
          </article>
        ))}
      </div>
      {!album.memories.length && !form && (
        <div className="note-card">
          <CalendarDays size={26} />
          <p>Lần đầu gặp nhau, một chuyến đi, hay một buổi chiều không có gì đặc biệt.</p>
          <span className="hand">đều đáng để nhớ ♡</span>
        </div>
      )}
    </>
  );
}
