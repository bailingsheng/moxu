import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  ArrowLeftRight,
  Upload,
  Layers,
  GitFork,
} from 'lucide-react';
import type {
  AppLocale,
  AppStylePreset,
  AppThemePreference,
  DocumentDetail,
  DocumentSummary,
  Facets,
  InkSuitePeerInfo,
  SendNameTemplate,
  VersionItem,
  WatcherFolder,
} from './types';
import { api, isElectronApp, setUnauthorizedHandler } from './api';
import { DEFAULT_SEND_NAME_TEMPLATES, normalizeSendNameTemplates } from '../shared/sendName';
import { t } from './i18n';
import { emptyLibrary, LibraryContext, useLibraryController, collectionList } from './library';
import { LibraryOverlays } from './components/LibraryDialog';
import { ProjectOverview } from './components/ProjectOverview';
import type { WorkIndex } from '../shared/workflow';
import type { WorkSeed } from './work/WorkArea';
const WorkArea = React.lazy(() => import('./work/WorkArea'));
import { Sidebar, isCollabView, type CollabView, type NavView, type WorkspaceMode } from './components/Sidebar';
import { ListColumn } from './components/ListColumn';
import { VersionRail } from './components/VersionRail';
import { PreviewPane, type OutlineState } from './components/PreviewPane';
import { DiffViewer } from './components/DiffViewer';
import { GraphView } from './components/GraphView';
import { CaptureModal, type CaptureContext } from './components/CaptureModal';
import { BatchImportModal } from './components/BatchImportModal';
import { SearchModal } from './components/SearchModal';
import { SettingsModal, type SettingsCategory } from './components/SettingsModal';
import { LoginScreen } from './components/LoginScreen';
import type { FlipAnimPhase } from './components/BrandFlipSeal';

export function App() {
  const [themePreference, setThemePreference] = useState<AppThemePreference>(() => {
    const saved = localStorage.getItem('folio_theme');
    if (saved === 'dark' || saved === 'system') return saved;
    return 'light';
  });
  const [systemDark, setSystemDark] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false
  );
  const resolvedTheme: 'light' | 'dark' =
    themePreference === 'system' ? (systemDark ? 'dark' : 'light') : themePreference;
  const [locale, setLocale] = useState<AppLocale>(() => {
    return (localStorage.getItem('folio_locale') as AppLocale) || 'zh-CN';
  });
  const [stylePreset, setStylePreset] = useState<AppStylePreset>(() => {
    return (localStorage.getItem('moxu_style') as AppStylePreset) === 'craft' ? 'craft' : 'swiss';
  });
  const [showProjects, setShowProjects] = useState<boolean>(() => {
    return localStorage.getItem('moxu_show_projects') !== '0';
  });
  const [showWorkflow, setShowWorkflow] = useState<boolean>(() => {
    return localStorage.getItem('moxu_show_workflow') !== '0';
  });
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>('docs');
  const [sendTemplates, setSendTemplates] = useState<SendNameTemplate[]>(() => {
    try {
      const raw = localStorage.getItem('moxu_send_templates_v1');
      if (raw) return normalizeSendNameTemplates(JSON.parse(raw));
    } catch {
      // fallback to defaults
    }
    return DEFAULT_SEND_NAME_TEMPLATES.map((item) => ({ ...item }));
  });
  const [view, setView] = useState<NavView>('all');
  const [searchText, setSearchText] = useState('');
  const [filterModel, setFilterModel] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterCategory, setFilterCategory] = useState('');

  const [facets, setFacets] = useState<Facets | null>(null);
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [watchers, setWatchers] = useState<WatcherFolder[]>([]);

  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [activeDoc, setActiveDoc] = useState<DocumentDetail | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);

  const [railOverride, setRailOverride] = useState<boolean | null>(null);
  const [sidebarHidden, setSidebarHidden] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 1150px)').matches);
  const [diffMode, setDiffMode] = useState(false);
  const [graphMode, setGraphMode] = useState(false);
  const [previewFormat, setPreviewFormat] = useState<'source' | 'pdf'>('source');
  const [diffLeftId, setDiffLeftId] = useState('');
  const [diffRightId, setDiffRightId] = useState('');

  const [captureOpen, setCaptureOpen] = useState(false);
  const [captureContext, setCaptureContext] = useState<CaptureContext>({});
  const [batchTarget, setBatchTarget] = useState<string>();
  const [batchFiles, setBatchFiles] = useState<File[]>([]);
  const [batchOpen, setBatchOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsCategory>('watch');
  const [searchOpen, setSearchOpen] = useState(false);
  const [isDraggingGlobal, setIsDraggingGlobal] = useState(false);
  const [suitePeer, setSuitePeer] = useState<InkSuitePeerInfo | null>(null);
  const [suitePeerBusy, setSuitePeerBusy] = useState(false);
  const [suitePeerUnread, setSuitePeerUnread] = useState(false);
  const [suitePulseKey, setSuitePulseKey] = useState(0);
  const [suiteFlipAnim, setSuiteFlipAnim] = useState<FlipAnimPhase>('idle');
  const [toastState, setToastState] = useState<{
    id: number;
    msg: string;
    action?: { label: string; onClick: () => void };
  } | null>(null);

  const suitePeerRef = useRef<InkSuitePeerInfo | null>(null);
  suitePeerRef.current = suitePeer;
  const modalBlockingRef = useRef(false);
  modalBlockingRef.current = settingsOpen || captureOpen || batchOpen || searchOpen;
  const dismissLibraryMenuRef = useRef<() => void>(() => {});

  const dragCounterRef = useRef(0);
  const dragOutGuardUntilRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);
  const reboundTitlesRef = useRef<Set<string>>(new Set());
  const reboundToastTimerRef = useRef<number | null>(null);
  const previewDirtyRef = useRef(false);
  const localeRef = useRef<AppLocale>(locale);
  localeRef.current = locale;
  const selectedDocIdRef = useRef<string | null>(null);
  selectedDocIdRef.current = selectedDocId;

  const handleStartDragOut = useCallback((verId: string, customFileName?: string) => {
    // Prevent Moxu's own global file-drop overlay from flashing during an outgoing drag
    dragOutGuardUntilRef.current = Date.now() + 15000;
    dragCounterRef.current = 0;
    setIsDraggingGlobal(false);
    api.startDragVersion(verId, customFileName);
  }, []);

  const handleStartDragOutPdf = useCallback((verId: string, customFileName?: string) => {
    dragOutGuardUntilRef.current = Date.now() + 15000;
    dragCounterRef.current = 0;
    setIsDraggingGlobal(false);
    api.startDragVersionPdf(verId, customFileName);
  }, []);

  const handleUpdateSendTemplates = useCallback(async (next: SendNameTemplate[]) => {
    const clean = normalizeSendNameTemplates(next);
    setSendTemplates(clean);
    localStorage.setItem('moxu_send_templates_v1', JSON.stringify(clean));
    if (isElectronApp()) {
      await api.updateSettings({ sendNameTemplates: clean });
    }
  }, []);

  const isElectron = isElectronApp();
  const isWinElectron = isElectron && window.folioDesktop?.platform === 'win32';
  const isMacElectron = isElectron && window.folioDesktop?.platform === 'darwin';

  const [authState, setAuthState] = useState<{
    checked: boolean;
    enabled: boolean;
    authenticated: boolean;
  }>(() => ({
    checked: isElectron,
    enabled: false,
    authenticated: isElectron,
  }));

  useEffect(() => {
    if (isElectron) return;
    setUnauthorizedHandler(() => {
      setAuthState({ checked: true, enabled: true, authenticated: false });
    });
    api
      .getAuthStatus()
      .then((res) => {
        setAuthState({
          checked: true,
          enabled: Boolean(res.enabled),
          authenticated: Boolean(res.authenticated),
        });
      })
      .catch(() => {
        setAuthState({ checked: true, enabled: false, authenticated: true });
      });
    return () => setUnauthorizedHandler(null);
  }, [isElectron]);

  const showToast = useCallback(
    (msg: string, action?: { label: string; onClick: () => void }) => {
      setToastState({ id: Date.now() + Math.random(), msg, action });
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(() => setToastState(null), action ? 4500 : 2800);
    },
    []
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    setSystemDark(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', resolvedTheme);
    document.documentElement.setAttribute('data-style', stylePreset);
    localStorage.setItem('folio_theme', themePreference);
    localStorage.setItem('moxu_style', stylePreset);
    api.setThemeColor(resolvedTheme, stylePreset);
  }, [resolvedTheme, themePreference, stylePreset]);

  useEffect(() => {
    localStorage.setItem('folio_locale', locale);
  }, [locale]);

  useEffect(() => {
    localStorage.setItem('moxu_show_projects', showProjects ? '1' : '0');
  }, [showProjects]);

  useEffect(() => {
    localStorage.setItem('moxu_show_workflow', showWorkflow ? '1' : '0');
  }, [showWorkflow]);

  // Sync saved desktop settings (locale, stylePreset, themePreference, module toggles & sendNameTemplates) on launch
  useEffect(() => {
    if (!isElectron) return;
    api.getSettings().then((s) => {
      if (s?.locale) setLocale(s.locale);
      if (s?.stylePreset) setStylePreset(s.stylePreset);
      if (s?.themePreference === 'light' || s?.themePreference === 'dark' || s?.themePreference === 'system') {
        setThemePreference(s.themePreference);
      } else {
        const localTheme = localStorage.getItem('folio_theme');
        if (localTheme === 'light' || localTheme === 'dark' || localTheme === 'system') {
          void api.updateSettings({ themePreference: localTheme });
        }
      }
      if (typeof s?.showProjects === 'boolean') setShowProjects(s.showProjects);
      if (typeof s?.showWorkflow === 'boolean') setShowWorkflow(s.showWorkflow);
      if (s?.sendNameTemplates) {
        const clean = normalizeSendNameTemplates(s.sendNameTemplates);
        setSendTemplates(clean);
        localStorage.setItem('moxu_send_templates_v1', JSON.stringify(clean));
      }
    });
  }, [isElectron]);

  const flipToSuitePeer = useCallback(() => {
    if (!window.inkSuite || !suitePeerRef.current) return;
    dismissLibraryMenuRef.current();
    setSuitePeerUnread(false);
    void window.inkSuite
      .flipToPeer({ theme: resolvedTheme, stylePreset })
      .catch((err: unknown) => {
        showToast(err instanceof Error ? err.message : '切换应用失败');
      });
  }, [resolvedTheme, stylePreset, showToast]);

  const discussVersionInPeer = useCallback(
    (versionId: string) => {
      if (!window.inkSuite || !suitePeerRef.current) return;
      dismissLibraryMenuRef.current();
      setSuitePeerUnread(false);
      void window.inkSuite
        .discussVersion({ versionId, theme: resolvedTheme, stylePreset })
        .catch((err: unknown) => {
          showToast(err instanceof Error ? err.message : '发送到配套应用失败');
        });
    },
    [resolvedTheme, stylePreset, showToast]
  );

  const flipToSuitePeerRef = useRef(flipToSuitePeer);
  flipToSuitePeerRef.current = flipToSuitePeer;

  useEffect(() => {
    const suite = window.inkSuite;
    if (!suite) return;
    suite.getPeer().then((p) => setSuitePeer(p || null)).catch(() => setSuitePeer(null));
    const unsubPeer = suite.onPeerChanged((p) => setSuitePeer(p || null));
    const unsubStatus = suite.onPeerStatus((st) => {
      setSuitePeerBusy(Boolean(st?.busy));
      if (st?.completedWhileHidden) {
        setSuitePeerUnread(true);
        setSuitePulseKey((k) => k + 1);
      }
    });
    let arriveResetTimer: number | null = null;
    const unsubFlip = suite.onFlipAnim((dir) => {
      if (arriveResetTimer !== null) {
        window.clearTimeout(arriveResetTimer);
        arriveResetTimer = null;
      }
      if (dir === 'waking') setSuiteFlipAnim('waking');
      else if (dir === 'depart') setSuiteFlipAnim('depart');
      else if (dir === 'arrive') {
        setSuiteFlipAnim('arrive');
        arriveResetTimer = window.setTimeout(() => {
          arriveResetTimer = null;
          setSuiteFlipAnim('idle');
        }, 240);
      } else {
        setSuiteFlipAnim('idle');
      }
    });
    const unsubTheme = suite.onThemeSync((sync) => {
      if (sync.theme === 'light' || sync.theme === 'dark') {
        setThemePreference(sync.theme);
        if (isElectron) void api.updateSettings({ themePreference: sync.theme });
      }
      if (sync.stylePreset === 'swiss' || sync.stylePreset === 'craft') {
        setStylePreset(sync.stylePreset);
        if (isElectron) void api.updateSettings({ stylePreset: sync.stylePreset });
      }
    });
    return () => {
      if (arriveResetTimer !== null) window.clearTimeout(arriveResetTimer);
      unsubPeer();
      unsubStatus();
      unsubFlip();
      unsubTheme();
    };
  }, [isElectron]);

  // Global keyboard shortcuts (Ctrl+K search, Ctrl+` / Ctrl+Shift+M mutual companion flip)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod || e.altKey) return;
      if (!e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((v) => !v);
        return;
      }
      const isFlipBacktick = !e.shiftKey && (e.code === 'Backquote' || e.key === '`');
      const isFlipShiftM = e.shiftKey && (e.code === 'KeyM' || e.key.toLowerCase() === 'm');
      if (suitePeerRef.current && (isFlipBacktick || isFlipShiftM)) {
        if (modalBlockingRef.current) return;
        e.preventDefault();
        flipToSuitePeerRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const [work, setWork] = useState<WorkIndex>({ tasks:[], templates:[] });
  const [workSeed, setWorkSeed] = useState<WorkSeed>({});
  const [syncTick, setSyncTick] = useState(0);
  const working = isCollabView(view);
  const workSequence = useRef(0);
  const lastDocStateRef = useRef<{
    view: NavView;
    spaceId: string;
    docId: string | null;
    versionId: string | null;
    previewFormat: 'source' | 'pdf';
    searchText: string;
    filterModel: string;
    filterStatus: string;
    filterCategory: string;
  }>({
    view: 'all',
    spaceId: '',
    docId: null,
    versionId: null,
    previewFormat: 'source',
    searchText: '',
    filterModel: '',
    filterStatus: '',
    filterCategory: '',
  });
  const lastCollabStateRef = useRef<{ view: CollabView; spaceId: string; initialized: boolean }>({
    view: 'waiting',
    spaceId: '',
    initialized: false,
  });
  const refreshWork = useCallback(async () => {
    const n = ++workSequence.current;
    const next = await api.workIndex();
    if (workSequence.current === n) setWork(next);
  }, []);
  useEffect(() => {
    if (authState.authenticated) refreshWork().catch(err => showToast(err.message));
    else { workSequence.current++; setWork({ tasks:[],templates:[] }); }
  },[authState.authenticated,refreshWork,showToast]);
  const [library, setLibrary] = useState(emptyLibrary);
  const [spaceId, setSpaceId] = useState('');
  const [recentIds, setRecentIds] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem('moxu_recent_docs') || '[]'); } catch { return []; }
  });
  const collection = view === 'collection' ? library.collections.find(c => c.id === spaceId) : undefined;
  const project = view === 'project' ? library.projects.find(p => p.id === spaceId) : undefined;
  // Local mutations can overlap their own IPC / SSE notifications. Wait for the
  // newest snapshot before navigating to a project or collection just created.
  const libraryRequest = useRef<Promise<void> | null>(null);
  const refreshLibrary = useCallback(() => {
    const request: Promise<void> = api.getLibrary().then(data => {
      if (libraryRequest.current !== request) return libraryRequest.current ?? undefined;
      setLibrary(data);
    });
    libraryRequest.current = request;
    return request;
  }, []);
  const loadSequence = useRef(0);
  const listSequence = useRef(0);
  const [requestedDoc, setRequestedDoc] = useState<{
    id?: string;
    version?: string;
    format?: 'source' | 'pdf';
  } | null>(null);

  const confirmLeaveUnsaved = useCallback((): boolean => {
    if (!previewDirtyRef.current) return true;
    return window.confirm(
      localeRef.current === 'en'
        ? 'You have unsaved edits in the current document. Discard changes and continue?'
        : '当前文档存在未保存的编辑内容，确定放弃修改并切换吗？'
    );
  }, []);

  const navigate = useCallback(
    (
      next: NavView,
      id = '',
      docId?: string,
      version?: string,
      options?: {
        force?: boolean;
        preserveFilters?: boolean;
        searchText?: string;
        filterModel?: string;
        filterStatus?: string;
        filterCategory?: string;
        previewFormat?: 'source' | 'pdf';
      }
    ) => {
      if (!options?.force && !confirmLeaveUnsaved()) return;
      loadSequence.current++;
      if (isCollabView(next)) {
        setWorkspaceMode('collab');
        lastCollabStateRef.current = { view: next, spaceId: id === 'new' ? '' : id, initialized: true };
      } else if (next !== 'project') {
        setWorkspaceMode('docs');
      }
      setView(next);
      setSpaceId(id);
      setRequestedDoc({ id: docId, version, format: options?.previewFormat });
      if (options?.preserveFilters) {
        if (options.searchText !== undefined) setSearchText(options.searchText);
        if (options.filterModel !== undefined) setFilterModel(options.filterModel);
        if (options.filterStatus !== undefined) setFilterStatus(options.filterStatus);
        if (options.filterCategory !== undefined) setFilterCategory(options.filterCategory);
      } else {
        setSearchText('');
        setFilterModel('');
        setFilterCategory('');
        setFilterStatus('');
      }
      setDiffMode(false);
      setGraphMode(false);
      setFocusMode(false);
      setSelectedDocId(null);
      setSelectedVersionId(null);
      setActiveDoc(null);
    },
    [confirmLeaveUnsaved]
  );

  const switchWorkspaceMode = useCallback(
    (nextMode: WorkspaceMode) => {
      if (nextMode === workspaceMode) return;
      if (!confirmLeaveUnsaved()) return;
      if (nextMode === 'collab') {
        if (!showWorkflow) return;
        if (!isCollabView(view)) {
          lastDocStateRef.current = {
            view: view === 'project' ? 'project' : view,
            spaceId,
            docId: selectedDocId,
            versionId: selectedVersionId,
            previewFormat,
            searchText,
            filterModel,
            filterStatus,
            filterCategory,
          };
        }
        setWorkspaceMode('collab');
        if (lastCollabStateRef.current.initialized) {
          navigate(lastCollabStateRef.current.view, lastCollabStateRef.current.spaceId, undefined, undefined, { force: true });
        } else {
          const hasWaiting = work.tasks.some((t) => !t.finished && t.phase === '等待接力');
          const hasDrafts = work.tasks.some((t) => !t.docId && !t.finished);
          const initialCollab: CollabView = hasWaiting ? 'waiting' : hasDrafts ? 'drafts' : 'workflows';
          navigate(initialCollab, '', undefined, undefined, { force: true });
        }
      } else {
        if (isCollabView(view)) {
          lastCollabStateRef.current = {
            view,
            spaceId: spaceId === 'new' ? '' : spaceId,
            initialized: true,
          };
        }
        setWorkspaceMode('docs');
        const saved = lastDocStateRef.current;
        const targetView =
          !showProjects && (saved.view === 'project' || saved.view === 'collection') ? 'all' : saved.view;
        const targetSpace = targetView === 'all' ? '' : saved.spaceId;
        navigate(targetView, targetSpace, saved.docId || undefined, saved.versionId || undefined, {
          force: true,
          preserveFilters: true,
          searchText: saved.searchText,
          filterModel: saved.filterModel,
          filterStatus: saved.filterStatus,
          filterCategory: saved.filterCategory,
          previewFormat: saved.previewFormat,
        });
      }
    },
    [
      workspaceMode,
      showWorkflow,
      showProjects,
      view,
      spaceId,
      selectedDocId,
      selectedVersionId,
      previewFormat,
      searchText,
      filterModel,
      filterStatus,
      filterCategory,
      work.tasks,
      navigate,
      confirmLeaveUnsaved,
    ]
  );

  // Remember latest doc/version/filters/PDF format inside doc mode for seamless return from AI Collab mode
  useEffect(() => {
    if (!isCollabView(view) && view !== 'project') {
      lastDocStateRef.current = {
        view,
        spaceId,
        docId: selectedDocId,
        versionId: selectedVersionId,
        previewFormat,
        searchText,
        filterModel,
        filterStatus,
        filterCategory,
      };
    }
  }, [view, spaceId, selectedDocId, selectedVersionId, previewFormat, searchText, filterModel, filterStatus, filterCategory]);

  // Guard view when user disables a module in Settings
  useEffect(() => {
    if (!showWorkflow && (workspaceMode === 'collab' || isCollabView(view))) {
      setWorkspaceMode('docs');
      if (isCollabView(view)) navigate('all', '', undefined, undefined, { force: true });
    }
  }, [showWorkflow, workspaceMode, view, navigate]);

  useEffect(() => {
    if (!showProjects && (view === 'project' || view === 'collection')) {
      navigate('all', '', undefined, undefined, { force: true });
    }
  }, [showProjects, view, navigate]);

  const openCapture = () => {
    setCaptureContext({});
    setCaptureOpen(true);
  };
  const discussDocInPeerRef = useRef<(docId: string) => void>(() => {});
  const toggleStarRef = useRef<(docId: string) => void>(() => {});
  const togglePinRef = useRef<(docId: string) => void>(() => {});
  const peerDisplayName = suitePeer ? (locale === 'en' ? suitePeer.nameEn : suitePeer.name) : null;
  const spaces = useLibraryController({
    locale,
    data: library,
    collection,
    project,
    showProjects,
    getDocMeta: (docId) => {
      const fromList = documents.find((d) => d.id === docId);
      if (fromList) return { starred: Boolean(fromList.starred), pinned: Boolean(fromList.pinned) };
      if (activeDoc && activeDoc.id === docId) {
        return { starred: Boolean(activeDoc.starred), pinned: Boolean(activeDoc.pinned) };
      }
      return undefined;
    },
    onToggleStar: (docId) => toggleStarRef.current(docId),
    onTogglePin: (docId) => togglePinRef.current(docId),
    peerDiscussLabel: peerDisplayName
      ? locale === 'en'
        ? `Discuss in ${peerDisplayName}`
        : `在${peerDisplayName}中讨论`
      : undefined,
    onDiscussInPeer: suitePeer ? (docId) => discussDocInPeerRef.current(docId) : undefined,
    go: navigate,
    refresh: refreshLibrary,
    toast: showToast,
    capture: openCapture,
  });
  dismissLibraryMenuRef.current = () => spaces.setMenu(null);
  discussDocInPeerRef.current = (docId: string) => {
    const fixedVerId = collection ? spaces.members.get(docId)?.fixed_version_id : null;
    if (fixedVerId) {
      discussVersionInPeer(fixedVerId);
      return;
    }
    if (activeDoc?.id === docId && selectedVersionId) {
      discussVersionInPeer(selectedVersionId);
      return;
    }
    void api
      .getDocument(docId)
      .then((detail) => {
        const verId =
          detail.current_version_id || detail.versions[detail.versions.length - 1]?.id;
        if (!verId) {
          showToast('该文档暂无可讨论的版本');
          return;
        }
        discussVersionInPeer(verId);
      })
      .catch((err: unknown) => {
        showToast(err instanceof Error ? err.message : '读取文档版本失败');
      });
  };
  const visibleDocs = useMemo(() => {
    if (collection) return collectionList(documents,collection,spaces.members);
    if (view !== 'recent') return documents;
    const byId = new Map(documents.map(doc => [doc.id, doc]));
    return recentIds.map(id => byId.get(id)).filter((d): d is DocumentSummary => !!d);
  }, [collection,documents,spaces.members,view,recentIds]);

  const filterKey = JSON.stringify([searchText,filterModel,filterStatus,filterCategory,view,spaceId]);
  const [loadedKey, setLoadedKey] = useState('');
  const activeFilter = useRef(filterKey);
  activeFilter.current = filterKey;

  const refreshAll = useCallback(async () => {
    if (activeFilter.current !== filterKey) return { docs: [] as DocumentSummary[] };
    const seq = ++listSequence.current;
    const filterParams = {
      q: searchText,
      aiModel: filterModel,
      status: view === 'final' ? 'final' : filterStatus,
      category: filterCategory,
      starredOnly: view === 'pinned',
    };
    const [f, docs, w] = await Promise.all([
      api.getFacets(),
      isCollabView(view) ? [] : api.getDocuments(filterParams),
      api.getWatchers(),
    ]);
    if (seq !== listSequence.current || filterKey !== activeFilter.current) return { docs: [] as DocumentSummary[] };
    setLoadedKey(filterKey);
    setFacets(f);
    setDocuments(docs);
    setWatchers(w);
    return { docs };
  }, [searchText, filterModel, filterStatus, filterCategory, view, filterKey]);

  toggleStarRef.current = (docId: string) => {
    const existing =
      documents.find((d) => d.id === docId) || (activeDoc?.id === docId ? activeDoc : null);
    const nextStarred = !Boolean(existing?.starred);
    void api
      .updateDocument(docId, { starred: nextStarred })
      .then(async (updated) => {
        if (selectedDocIdRef.current === updated.id) setActiveDoc(updated);
        await refreshAll();
        showToast(
          nextStarred
            ? locale === 'en' ? 'Added to Favorites' : '已加入收藏'
            : locale === 'en' ? 'Removed from Favorites' : '已取消收藏'
        );
      })
      .catch((err: unknown) => {
        showToast(err instanceof Error ? err.message : '操作失败');
      });
  };

  togglePinRef.current = (docId: string) => {
    const existing =
      documents.find((d) => d.id === docId) || (activeDoc?.id === docId ? activeDoc : null);
    if (!existing?.starred) {
      showToast(locale === 'en' ? 'Favorite the document before pinning' : '请先收藏文档，再设为置顶收藏');
      return;
    }
    const nextPinned = !Boolean(existing.pinned);
    void api
      .updateDocument(docId, { pinned: nextPinned })
      .then(async (updated) => {
        if (selectedDocIdRef.current === updated.id) setActiveDoc(updated);
        await refreshAll();
        showToast(
          nextPinned
            ? locale === 'en' ? 'Pinned in Favorites' : '已设为置顶收藏（在收藏页置顶显示）'
            : locale === 'en' ? 'Unpinned (kept in Favorites)' : '已取消置顶，仍保留在收藏中'
        );
      })
      .catch((err: unknown) => {
        showToast(err instanceof Error ? err.message : '操作失败');
      });
  };

  const loadDocument = useCallback(
    async (docId: string, preferredVersionId?: string | null, preferredFormat?: 'source' | 'pdf') => {
      const sequence = ++loadSequence.current;
      try {
        const detail = await api.getDocument(docId);
        if (sequence !== loadSequence.current) return;
        setGraphMode(false);
        setActiveDoc(detail);
        setSelectedDocId(detail.id);
        setRequestedDoc(null);
        setRecentIds(previous => {
          const ids = [detail.id, ...previous.filter(id => id !== detail.id)].slice(0,50);
          try { localStorage.setItem('moxu_recent_docs',JSON.stringify(ids)); } catch { /* optional local history */ }
          return ids;
        });
        const targetVer =
          (preferredVersionId && detail.versions.find((v) => v.id === preferredVersionId)?.id) ||
          (detail.current_version_id && detail.versions.find((v) => v.id === detail.current_version_id)?.id) ||
          detail.versions[detail.versions.length - 1]?.id ||
          null;
        setSelectedVersionId(targetVer);
        const targetObj = detail.versions.find((v) => v.id === targetVer);
        const canRestorePdf = preferredFormat === 'pdf' && Boolean(targetObj?.pdf_blob_hash);
        setPreviewFormat(canRestorePdf ? 'pdf' : 'source');
      } catch {
        if (sequence !== loadSequence.current) return;
        setRequestedDoc(null);
        setActiveDoc(null);
      }
    },
    []
  );

  useEffect(() => {
    if (!authState.authenticated) return;
    refreshLibrary().catch(err => showToast(err.message));
  }, [authState.authenticated, refreshLibrary, showToast]);

  useEffect(() => {
    if (!authState.authenticated || !authState.checked) return;
    const timer = setTimeout(() => refreshAll().catch(err => showToast(err.message)), searchText ? 100 : 0);
    return () => clearTimeout(timer);
  }, [refreshAll, authState, searchText, showToast]);

  useEffect(() => {
    if ((view === 'project' && !project) || (view === 'collection' && !collection)) {
      navigate('all', '', undefined, undefined, { force: true });
      return;
    }
    if (working || project || loadedKey !== filterKey || !authState.authenticated) return;
    if (selectedDocId && !requestedDoc) {
      if (!collection || spaces.members.has(selectedDocId)) return;
      setActiveDoc(null);
      setSelectedDocId(null);
      setDiffMode(false);
      setGraphMode(false);
    }
    const requested = requestedDoc?.id;
    const id = requested && (!collection || spaces.members.has(requested)) ? requested : visibleDocs[0]?.id;
    if (!id) return;
    const fixed = spaces.members.get(id)?.fixed_version_id;
    void loadDocument(id, requestedDoc?.version || fixed, requestedDoc?.format);

  }, [view,project,collection,loadedKey,filterKey,authState.authenticated,selectedDocId,requestedDoc,spaces.members,
      visibleDocs,loadDocument,navigate]);

  const openCaptureResult = async (
    id: string,
    version: string | null,
    target: string | undefined,
    toastMessage: string
  ) => {
    await refreshLibrary();
    if (previewDirtyRef.current) {
      await refreshAll();
      showToast(toastMessage, {
        label: localeRef.current === 'en' ? 'View' : '查看',
        onClick: () => {
          if (!confirmLeaveUnsaved()) return;
          if (target) navigate('collection', target, id, version ?? undefined, { force: true });
          else navigate('all', '', id, version ?? undefined, { force: true });
        },
      });
      return;
    }
    if (target) navigate('collection', target, id, version ?? undefined, { force: true });
    else navigate('all', '', id, version ?? undefined, { force: true });
    await refreshAll();
    showToast(toastMessage);
  };


  // Subscribe to real-time desktop IPC or web SSE events
  useEffect(() => {
    if (!authState.checked || !authState.authenticated) return;
    const unsubscribe = api.subscribeEvents((data) => {
      if (data.type === 'quick_capture_clipboard') {
        setCaptureContext({
          targetDocId: selectedDocIdRef.current,
          initialText: data.clipboardText || '',
          sourceHint: '剪贴板一键收录',
        });
        setCaptureOpen(true);
        return;
      }
      if (data.type === 'live_edit_saved' && data.title) {
        showToast(`检测到外部保存，已自动生成新版本：${data.title} (${data.versionLabel || '新版'})`);
      } else if ((data.source === 'ai-mcp' || data.source === 'ai-cli') && data.title) {
        showToast(`AI 直出已收录：${data.title} (${data.versionLabel || '新版'})`);
      } else if (data.source === 'ai-inbox' && data.title) {
        showToast(`直出目录自动归档：${data.title} (${data.versionLabel || '新版'})`);
      } else if (data.source === 'watcher' && data.title) {
        showToast(`自动捕获更新：${data.title} (${data.versionLabel || '新版'})`);
      } else if (data.source === 'watcher-rebound' && data.title) {
        reboundTitlesRef.current.add(data.title);
        if (reboundToastTimerRef.current) window.clearTimeout(reboundToastTimerRef.current);
        reboundToastTimerRef.current = window.setTimeout(() => {
          const titles = Array.from(reboundTitlesRef.current);
          reboundTitlesRef.current.clear();
          reboundToastTimerRef.current = null;
          if (titles.length === 0) return;
          const joined = localeRef.current === 'en' ? titles.join(', ') : titles.join('、');
          showToast(
            localeRef.current === 'en'
              ? `${titles.length > 1 ? 'Folders' : 'Folder'} "${joined}" reconnected — click Sync to import files added while disconnected`
              : `目录「${joined}」已重新接入，如需补收断开期间的文件请点「同步已有」`
          );
        }, 320);
      }
      if (data.type === 'backup_restored') {
        setActiveDoc(null);
        setSelectedDocId(null);
        setSelectedVersionId(null);
        setDiffMode(false);
        setGraphMode(false);
        setSyncTick((n) => n + 1);
        navigate('all', '', undefined, undefined, { force: true });
        Promise.all([refreshAll(), refreshLibrary(), refreshWork()]).catch(() => {});
        return;
      }
      if (data.type === 'work_updated') {
        setSyncTick((n) => n + 1);
        refreshWork().catch(() => {});
        if (!data.documentId) return;
      }
      if (
        data.type === 'document_updated' ||
        data.type === 'document_deleted' ||
        data.type === 'version_updated' ||
        data.type === 'version_deleted' ||
        data.type === 'library_updated'
      ) {
        setSyncTick((n) => n + 1);
      }
      refreshLibrary().catch(() => {});
      if (data.type === 'library_updated') {
        refreshWork().catch(() => {});
        return;
      }
      refreshAll().catch(() => {});
      const docId = selectedDocIdRef.current;
      if (!docId || (data.documentId && data.documentId !== docId)) return;
      if (data.type === 'document_deleted') {
        setDocuments((prev) => prev.filter((d) => d.id !== docId));
        setActiveDoc(null);
        setSelectedDocId(null);
        setSelectedVersionId(null);
      } else if (data.type !== 'watcher_updated') {
        // A background revision updates the timeline without changing what the user is reading or editing.
        const sequence = loadSequence.current;
        api.getDocument(docId).then((detail) => {
          if (sequence !== loadSequence.current || selectedDocIdRef.current !== docId) return;
          setActiveDoc(detail);
          if (detail.versions.length < 2) setDiffMode(false);
          setSelectedVersionId((id) =>
            detail.versions.some((v) => v.id === id) ? id : detail.current_version_id
          );
        }).catch(() => {});
      }
    });
    return () => {
      unsubscribe();
      if (reboundToastTimerRef.current) {
        window.clearTimeout(reboundToastTimerRef.current);
        reboundToastTimerRef.current = null;
      }
      reboundTitlesRef.current.clear();
    };
  }, [refreshAll, refreshLibrary, showToast, authState.checked, authState.authenticated]);

  // Global file drag-and-drop (single file -> CaptureModal, 2+ files -> Smart BatchImportModal!)
  useEffect(() => {
    const onDragEnter = (e: DragEvent) => {
      if (e.target instanceof Element && e.target.closest('.work-area')) return;
      if (Date.now() < dragOutGuardUntilRef.current) return;
      if (!e.dataTransfer?.types?.includes('Files')) return;
      dragCounterRef.current++;
      setIsDraggingGlobal(true);
    };
    const onDragLeave = (e: DragEvent) => {
      if (Date.now() < dragOutGuardUntilRef.current) return;
      if (!e.dataTransfer?.types?.includes('Files')) return;
      dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
      if (dragCounterRef.current === 0) setIsDraggingGlobal(false);
    };
    const onDragOver = (e: DragEvent) => {
      if (Date.now() < dragOutGuardUntilRef.current) return;
      if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
    };
    const onDrop = (e: DragEvent) => {
      if (Date.now() < dragOutGuardUntilRef.current) {
        dragCounterRef.current = 0;
        setIsDraggingGlobal(false);
        return;
      }
      if (!e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault();
      dragCounterRef.current = 0;
      setIsDraggingGlobal(false);
      const droppedFiles = Array.from(e.dataTransfer.files || []);
      if (droppedFiles.length > 1) {
        setBatchTarget(undefined);
        setBatchFiles(droppedFiles);
        setBatchOpen(true);
      } else if (droppedFiles.length === 1) {
        setCaptureContext({
          targetDocId: selectedDocIdRef.current,
          initialFile: droppedFiles[0],
        });
        setCaptureOpen(true);
      }
    };
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, []);

  const [railTab, setRailTab] = useState<'versions' | 'outline'>('versions');
  const [outlineState, setOutlineState] = useState<OutlineState>({
    headings: [],
    label: '目录',
    activeIndex: 0,
    jumpTo: () => {},
  });
  const [stickyTitleVisible, setStickyTitleVisible] = useState(false);

  const activeDocId = activeDoc?.id ?? null;
  const activeVersionCount = activeDoc?.versions.length ?? 0;
  useEffect(() => {
    const query = window.matchMedia('(max-width: 1150px)');
    const resize = () => setNarrow(query.matches);
    query.addEventListener('change', resize);
    return () => query.removeEventListener('change', resize);
  }, []);

  useEffect(() => {
    setRailOverride(null);
    if (!activeDocId) {
      setFocusMode(false);
      setStickyTitleVisible(false);
    }
  }, [activeDocId, narrow]);

  useEffect(() => {
    setRailTab(activeVersionCount > 1 ? 'versions' : 'outline');
  }, [activeDocId, activeVersionCount]);

  const focused = focusMode && !graphMode && !diffMode && !!activeDoc;
  const hasOutline = outlineState.headings.length > 0;
  const showVersionRail =
    !graphMode &&
    (focused
      ? railOverride === true
      : railOverride ?? (!narrow && (activeVersionCount > 1 || hasOutline)));
  useEffect(() => {
    const dismiss = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        document.querySelector('.modal-backdrop, .popover-menu, .rename-send-popover, .reading-outline')
      ) {
        return;
      }
      if ((narrow || focused) && showVersionRail) setRailOverride(false);
      else if (focused) setFocusMode(false);
    };
    window.addEventListener('keydown', dismiss);
    return () => window.removeEventListener('keydown', dismiss);
  }, [focused, narrow, showVersionRail]);

  const activeVersion = useMemo<VersionItem | null>(() => {
    if (!activeDoc) return null;
    return (
      activeDoc.versions.find((v) => v.id === selectedVersionId) ||
      activeDoc.versions.find((v) => v.id === activeDoc.current_version_id) ||
      activeDoc.versions[activeDoc.versions.length - 1] ||
      null
    );
  }, [activeDoc, selectedVersionId]);

  const parentVersion = useMemo<VersionItem | null>(() => {
    if (!activeDoc || !activeVersion?.parent_version_id) return null;
    return activeDoc.versions.find((v) => v.id === activeVersion.parent_version_id) || null;
  }, [activeDoc, activeVersion]);

  // A filter may hide the open document from the list while it remains the capture target.
  const captureTargets = useMemo(() => {
    if (!activeDoc || documents.some((d) => d.id === activeDoc.id)) return documents;
    return [{
      id: activeDoc.id,
      title: activeDoc.title,
      current_version_label: activeDoc.versions.find((v) => v.id === activeDoc.current_version_id)?.version_label ?? null,
      version_count: activeDoc.versions.length,
      version_locked: activeDoc.version_locked,
    }, ...documents];
  }, [activeDoc, documents]);

  const activeWatchersCount = watchers.filter((w) => w.enabled && w.active).length;

  const openDiffForVersion = (targetVer?: VersionItem) => {
    if (!activeDoc || activeDoc.versions.length < 2) {
      showToast('该文档至少需要 2 个版本才能对比');
      return;
    }
    if (!diffMode && !confirmLeaveUnsaved()) return;
    const right = targetVer || activeVersion || activeDoc.versions[activeDoc.versions.length - 1];
    const parent = right.parent_version_id
      ? activeDoc.versions.find((v) => v.id === right.parent_version_id)
      : null;
    const fallbackLeft =
      parent ||
      activeDoc.versions.find((v) => v.id !== right.id && v.id === activeDoc.current_version_id) ||
      activeDoc.versions.find((v) => v.id !== right.id) ||
      activeDoc.versions[0];

    if (narrow) setRailOverride(false);
    setDiffLeftId(fallbackLeft.id);
    setDiffRightId(right.id);
    setGraphMode(false);
    setDiffMode(true);
  };

  const toggleVersionLock = async (verId: string) => {
    if (!activeDoc) return;
    const locked = !(activeDoc.version_locked && activeDoc.current_version_id === verId);
    try {
      const updated = await api.updateDocument(activeDoc.id, {
        current_version_id: verId,
        version_locked: locked,
      });
      if (selectedDocIdRef.current === updated.id) setActiveDoc(updated);
      await refreshAll();
      showToast(locked ? '已锁定正式版，后续更新将单独保留' : '已解除锁定，后续更新可设为当前版');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '版本锁定失败');
    }
  };

  const handleDeleteCurrentDocument = async () => {
    if (!activeDoc) return;
    if (
      !window.confirm(
        `确定将文档「${activeDoc.title}」（共 ${activeDoc.versions.length} 个版本）移入回收站？`
      )
    ) {
      return;
    }
    const deletedId = activeDoc.id;
    await api.deleteDocument(deletedId);
    setDocuments((prev) => prev.filter((d) => d.id !== deletedId));
    setActiveDoc(null);
    setSelectedDocId(null);
    setSelectedVersionId(null);
    setDiffMode(false);
    await refreshAll();
    showToast(
      locale === 'en'
        ? 'Moved to Trash. Restore in Settings → Trash.'
        : '已移入回收站，可在「设置 → 回收站」恢复'
    );
  };

  const handleDeleteSelectedVersion = async () => {
    if (!activeDoc || !activeVersion) return;
    const isLast = activeDoc.versions.length <= 1;
    const msg = isLast
      ? `这是「${activeDoc.title}」的唯一版本，删除后将把整篇文档移入回收站，确定继续？`
      : `确定将版本 ${activeVersion.version_label} 移入回收站？`;
    if (!window.confirm(msg)) return;

    const res = await api.deleteVersion(activeVersion.id);
    if (res.documentDeleted) {
      const deletedId = activeDoc.id;
      setDocuments((prev) => prev.filter((d) => d.id !== deletedId));
      setActiveDoc(null);
      setSelectedDocId(null);
      setSelectedVersionId(null);
      setDiffMode(false);
      await refreshAll();
    } else {
      const fixed = spaces.members.get(activeDoc.id)?.fixed_version_id;
      await loadDocument(activeDoc.id, fixed !== activeVersion.id && fixed ? fixed : res.fallbackVersionId);
      await refreshAll();
    }
    showToast(
      isLast
        ? locale === 'en'
          ? 'Document moved to Trash. Restore in Settings → Trash.'
          : '文档已移入回收站，可在「设置 → 回收站」恢复'
        : locale === 'en'
          ? 'Version moved to Trash. Restore in Settings → Trash.'
          : '版本已移入回收站，可在「设置 → 回收站」恢复'
    );
  };

  const handleEditCategory = async () => {
    if (!activeDoc) return;
    const next = window.prompt('修改轻量标签：', activeDoc.category);
    if (next === null) return;
    const updated = await api.updateDocument(activeDoc.id, { category: next.trim() || '默认' });
    if (selectedDocIdRef.current === updated.id) setActiveDoc(updated);
    await refreshAll();
    showToast('已更新标签');
  };

  const shellClasses = [
    'app-shell',
    sidebarHidden ? 'nav-collapsed' : '',
    focused ? 'reading-focus' : '',
    suiteFlipAnim === 'depart' ? 'suite-departing' : '',
    suiteFlipAnim === 'arrive' ? 'suite-arriving' : '',
    isWinElectron ? 'electron-win' : '',
    isMacElectron ? 'electron-mac' : '',
  ]
    .filter(Boolean)
    .join(' ');

  if (!authState.checked) {
    return <div className="auth-shell" />;
  }

  if (!authState.authenticated) {
    return (
      <LoginScreen
        theme={resolvedTheme}
        onToggleTheme={() => setThemePreference(resolvedTheme === 'light' ? 'dark' : 'light')}
        onAuthenticated={() => {
          setAuthState({ checked: true, enabled: true, authenticated: true });
        }}
      />
    );
  }

  return (
    <LibraryContext.Provider value={spaces}>
    <div className={shellClasses}>
      <Sidebar
        onCollapse={() => setSidebarHidden(true)}
        locale={locale}
        workspaceMode={workspaceMode}
        onSwitchMode={switchWorkspaceMode}
        showProjects={showProjects}
        showWorkflow={showWorkflow}
        work={work}
        view={view}
        onViewChange={v => navigate(v)}
        facets={facets}
        filterModel={filterModel}
        onFilterModel={value => { if (project || working) navigate('all'); setFilterModel(value); }}
        filterStatus={filterStatus}
        onFilterStatus={setFilterStatus}
        filterCategory={filterCategory}
        onFilterCategory={value => { if (project || working) navigate('all'); setFilterCategory(value); }}
        activeWatchersCount={activeWatchersCount}
        suitePeer={suitePeer}
        suitePeerBusy={suitePeerBusy}
        suitePeerUnread={suitePeerUnread}
        suitePulseKey={suitePulseKey}
        suiteFlipAnim={suiteFlipAnim}
        onFlipToPeer={suitePeer ? flipToSuitePeer : undefined}
        theme={resolvedTheme}
        onToggleTheme={() => {
          const next: AppThemePreference = resolvedTheme === 'light' ? 'dark' : 'light';
          setThemePreference(next);
          if (isElectron) void api.updateSettings({ themePreference: next });
        }}
        onOpenCapture={openCapture}
        onOpenNewTask={() => {
          const targetView: CollabView = isCollabView(view) && view !== 'templates' ? view : 'workflows';
          setWorkSeed({ preferFlow: targetView === 'workflows' || targetView === 'active' });
          navigate(targetView, 'new');
        }}
        onOpenSettings={() => {
          setSettingsInitialTab('watch');
          setSettingsOpen(true);
        }}
      />

      {working ? <React.Suspense fallback={<div className="empty-state">{locale === 'en' ? 'Loading tasks…' : '正在加载任务…'}</div>}>
        <WorkArea key={view + spaceId} mode={view} locale={locale} showProjects={showProjects} id={spaceId} index={work} syncTick={syncTick} refresh={refreshWork}
          expand={sidebarHidden ? () => setSidebarHidden(false) : undefined}
          seed={spaceId === 'new' ? workSeed : {}}
          go={(mode,id='') => navigate(mode,id)}
          openDoc={(id,ver) => navigate('all','',id,ver)}/>
      </React.Suspense> : project ? <ProjectOverview key={project.id} project={project}
        locale={locale}
        showWorkflow={showWorkflow}
        tasks={work.tasks}
        onNewTask={() => {
          setWorkSeed({ projectId: project.id, preferFlow: workspaceMode === 'collab' });
          navigate(workspaceMode === 'collab' ? 'workflows' : 'drafts', 'new');
        }}
        onOpenTask={(t) => {
          const targetView: CollabView = t.finished ? 'done' : t.started || t.docId ? 'workflows' : t.phase === '等待接力' ? 'waiting' : 'drafts';
          navigate(targetView, t.id);
        }}
        openDoc={(id,ver) => navigate('all','',id,ver)}
        expand={sidebarHidden ? () => setSidebarHidden(false) : undefined} /> : <>
      <ListColumn
        key={view + spaceId}
        locale={locale}
        showProjects={showProjects}
        hasSuitePeer={Boolean(suitePeer)}
        isFavoritesView={view === 'pinned'}
        showStatusFilter={view === 'all'}
        hideFinalBadge={view === 'final'}
        iteratingCount={facets ? Math.max(0, facets.stats.total_documents - facets.stats.final_documents) : 0}
        finalCount={facets?.stats.final_documents ?? 0}
        recent={view === 'recent'}
        onExpandNav={sidebarHidden ? () => setSidebarHidden(false) : undefined}
        documents={loadedKey === filterKey || searchText ? visibleDocs : []}
        selectedDocId={selectedDocId}
        searchText={searchText}
        onSearchTextChange={setSearchText}
        onOpenGlobalSearch={() => setSearchOpen(true)}
        filterModel={filterModel}
        filterStatus={filterStatus}
        onFilterStatusChange={setFilterStatus}
        filterCategory={filterCategory}
        onClearFilters={() => {
          setFilterModel('');
          setFilterStatus('');
          setFilterCategory('');
        }}
        sampleCount={facets?.stats.sample_documents || 0}
        onClearSamples={async () => {
          if (!window.confirm('清空内置示例文档？你自行收录的内容不会受影响。')) return;
          const res = await api.clearSamples();
          setDiffMode(false);
          const { docs } = await refreshAll();
          if (activeDoc?.is_sample) {
            if (docs.length > 0) loadDocument(docs[0].id);
            else {
              setActiveDoc(null);
              setSelectedDocId(null);
              setSelectedVersionId(null);
            }
          }
          showToast(`已清空 ${res.removed} 份示例文档`);
        }}
        onSelectDocument={(docId) => {
          if (docId === selectedDocId && !diffMode && !graphMode) return;
          if (!confirmLeaveUnsaved()) return;
          setDiffMode(false);
          loadDocument(docId, spaces.members.get(docId)?.fixed_version_id);
        }}
      />

      <main className="workspace-column">
        {activeDoc && activeVersion ? (
          <>
            {(() => {
              const docCollection =
                collection ||
                spaces.data.collections.find((c) =>
                  spaces.data.members.some((m) => m.collection_id === c.id && m.document_id === activeDoc.id)
                ) ||
                null;
              const docProject = docCollection?.project_id
                ? spaces.data.projects.find((p) => p.id === docCollection.project_id) || null
                : spaces.data.projects.find((p) =>
                    spaces.data.projectMembers.some((pm) => pm.project_id === p.id && pm.document_id === activeDoc.id)
                  ) || null;
              const fixedMember = collection ? spaces.members.get(activeDoc.id) : undefined;
              const showStickyNow = stickyTitleVisible || diffMode || graphMode;

              return (
                <>
                  <header className="workspace-header workspace-window-bar app-drag">
                    <div className="workspace-crumb-bar">
                      {showProjects && (docProject || docCollection) && (
                        <nav className="workspace-breadcrumb app-no-drag" aria-label={locale === 'en' ? 'Path' : '归属路径'}>
                          {docProject && (
                            <button
                              type="button"
                              className="crumb-link"
                              onClick={() => navigate('project', docProject.id)}
                            >
                              {docProject.name}
                            </button>
                          )}
                          {docProject && docCollection && <span className="crumb-sep">›</span>}
                          {docCollection && (
                            <button
                              type="button"
                              className="crumb-link"
                              onClick={() => navigate('collection', docCollection.id)}
                            >
                              {docCollection.name}
                            </button>
                          )}
                        </nav>
                      )}
                      <span
                        className={`workspace-sticky-title ${showStickyNow ? 'visible' : ''}`}
                        title={activeDoc.title}
                      >
                        {activeDoc.title}
                      </span>
                    </div>

                    {(diffMode || graphMode) && (
                      <div className="workspace-actions app-no-drag">
                        {diffMode && (
                          <button className="btn-outline active" onClick={() => setDiffMode(false)}>
                            <ArrowLeftRight size={13} />
                            <span>{t(locale, 'exitDiff')}</span>
                          </button>
                        )}
                        {graphMode && (
                          <button className="btn-outline active" onClick={() => setGraphMode(false)}>
                            <GitFork size={13} />
                            <span>{t(locale, 'exitDiff')}</span>
                          </button>
                        )}
                      </div>
                    )}
                  </header>

                  <div className="workspace-body">
                    {graphMode ? (
                      <GraphView
                        versions={activeDoc.versions}
                        currentVersionId={activeDoc.current_version_id}
                        selectedVersionId={activeVersion.id}
                        onOpenVersion={(verId) => {
                          setSelectedVersionId(verId);
                          setPreviewFormat('source');
                          setGraphMode(false);
                          setDiffMode(false);
                        }}
                        versionLocked={Boolean(activeDoc.version_locked)}
                        onSetCurrentVersion={toggleVersionLock}
                        onComparePair={(leftId, rightId) => {
                          setDiffLeftId(leftId);
                          setDiffRightId(rightId);
                          setGraphMode(false);
                          setDiffMode(true);
                        }}
                        onDragOutVersion={handleStartDragOut}
                        onClose={() => setGraphMode(false)}
                      />
                    ) : diffMode && activeDoc.versions.length >= 2 ? (
                      <DiffViewer
                        versions={activeDoc.versions}
                        leftVersionId={diffLeftId}
                        rightVersionId={diffRightId}
                        onChangeLeft={setDiffLeftId}
                        onChangeRight={setDiffRightId}
                        onClose={() => setDiffMode(false)}
                      />
                    ) : (
                      <PreviewPane
                        key={activeVersion.id}
                        locale={locale}
                        focused={focused}
                        onToggleFocus={() => {
                          setRailOverride(null);
                          setFocusMode((prev) => !prev);
                        }}
                        showRightRail={showVersionRail}
                        onOpenRightRail={() => {
                          if (railTab === 'outline' && !hasOutline) setRailTab('versions');
                          setRailOverride(true);
                        }}
                        version={activeVersion}
                        docTitle={activeDoc.title}
                        docStatus={activeDoc.status}
                        onChangeDocStatus={async (st) => {
                          const updated = await api.updateDocument(activeDoc.id, { status: st });
                          if (selectedDocIdRef.current === updated.id) setActiveDoc(updated);
                          await refreshAll();
                        }}
                        onRenameDocTitle={async (nextTitle) => {
                          const updated = await api.updateDocument(activeDoc.id, { title: nextTitle });
                          if (selectedDocIdRef.current === updated.id) {
                            setActiveDoc(updated);
                          }
                          await refreshAll();
                          showToast('已更新文档标题');
                        }}
                        parentVersion={parentVersion}
                        isCurrentVersion={activeDoc.current_version_id === activeVersion.id || !activeDoc.current_version_id}
                        isCollectionFixed={Boolean(fixedMember?.fixed_version_id === activeVersion.id)}
                        onJumpToCurrentVersion={
                          activeDoc.current_version_id && activeDoc.current_version_id !== activeVersion.id
                            ? () => {
                                if (!confirmLeaveUnsaved()) return;
                                setSelectedVersionId(activeDoc.current_version_id);
                                setPreviewFormat('source');
                              }
                            : undefined
                        }
                        locked={Boolean(activeDoc.version_locked && activeDoc.current_version_id === activeVersion.id)}
                        previewFormat={previewFormat}
                        onChangePreviewFormat={(fmt) => {
                          if (fmt === previewFormat) return;
                          if (!confirmLeaveUnsaved()) return;
                          setPreviewFormat(fmt);
                        }}
                        onStickyTitleChange={setStickyTitleVisible}
                        onOutlineChange={setOutlineState}
                        onDirtyChange={(dirty) => {
                          previewDirtyRef.current = dirty;
                        }}
                        docActions={{
                          starred: Boolean(activeDoc.starred),
                          pinned: Boolean(activeDoc.pinned),
                          category: activeDoc.category,
                          versionCount: activeDoc.versions.length,
                          canCompare: activeDoc.versions.length >= 2,
                          showProjects,
                          showWorkflow,
                          hasActiveWorkflow: work.tasks.some((wk) => wk.docId === activeDoc.id && !wk.finished),
                          hasCollectionMembership: Boolean(collection && spaces.members.has(activeDoc.id)),
                          onAddNewVersion: () => {
                            setCaptureContext({ targetDocId: activeDoc.id, parentVersion: null, initialFile: null });
                            setCaptureOpen(true);
                          },
                          onToggleStar: () => toggleStarRef.current(activeDoc.id),
                          onTogglePin: () => togglePinRef.current(activeDoc.id),
                          onAssignCollections: () => spaces.setDialog({ type: 'assign', ids: [activeDoc.id] }),
                          onFixCollectionVersion: () => {
                            if (fixedMember) spaces.setDialog({ type: 'fix', member: fixedMember });
                          },
                          onOpenWorkflow: () => {
                            const task = work.tasks.find((wk) => wk.docId === activeDoc.id && !wk.finished);
                            if (task) navigate('workflows', task.id);
                            else {
                              setWorkSeed({
                                docId: activeDoc.id,
                                versionId: activeVersion.id,
                                title: activeDoc.title,
                                model: activeVersion.ai_model,
                                collectionId: collection?.id,
                                preferFlow: true,
                              });
                              navigate('workflows', 'new');
                            }
                          },
                          onEditCategory: handleEditCategory,
                          onCompare: () => openDiffForVersion(),
                          onToggleGraph: () => {
                            if (!graphMode && !confirmLeaveUnsaved()) return;
                            setDiffMode(false);
                            setGraphMode((v) => !v);
                          },
                          onToggleVersionLock: () => void toggleVersionLock(activeVersion.id),
                          peerDiscussLabel: peerDisplayName
                            ? locale === 'en'
                              ? `Discuss This Version in ${peerDisplayName}`
                              : `在${peerDisplayName}中讨论此版本`
                            : undefined,
                          onDiscussInPeer: suitePeer ? () => discussVersionInPeer(activeVersion.id) : undefined,
                          onDeleteDoc: handleDeleteCurrentDocument,
                        }}
                        sendTemplates={sendTemplates}
                        onUpdateSendTemplates={handleUpdateSendTemplates}
                        onBranchFrom={() => {
                          setCaptureContext({
                            targetDocId: activeDoc.id,
                            parentVersion: activeVersion,
                            initialFile: null,
                          });
                          setCaptureOpen(true);
                        }}
                        onDragOutVersion={handleStartDragOut}
                        onDragOutVersionPdf={handleStartDragOutPdf}
                        onVersionPdfChanged={(updatedVer) => {
                          setActiveDoc((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  versions: prev.versions.map((v) => (v.id === updatedVer.id ? updatedVer : v)),
                                }
                              : prev
                          );
                        }}
                        onSaveNewVersionFromEdit={async ({ contentText, aiModel, note, setAsCurrent }) => {
                          const created = await api.addVersionText(activeDoc.id, {
                            parentVersionId: activeVersion.id,
                            aiModel,
                            note,
                            contentText,
                            fileExt: activeVersion.file_ext || '.md',
                            setAsCurrent: setAsCurrent && !activeDoc.version_locked,
                          });
                          await loadDocument(activeDoc.id, created.id);
                          await refreshAll();
                          showToast(`已保存为新版本 ${created.version_label}`);
                        }}
                        onUpdateMeta={async (patch) => {
                          await api.updateVersion(activeVersion.id, patch);
                          await loadDocument(activeDoc.id, activeVersion.id);
                          await refreshAll();
                          showToast('已更新版本信息');
                        }}
                        onDeleteVersion={handleDeleteSelectedVersion}
                        onToast={showToast}
                      />
                    )}
                    {(narrow || focused) && showVersionRail && (
                      <button
                        className="rail-backdrop"
                        aria-label="关闭右栏"
                        onClick={() => setRailOverride(false)}
                      />
                    )}
                    {!graphMode && (
                      <div className="rail-slot" inert={!showVersionRail} data-open={showVersionRail}>
                        <VersionRail
                          locale={locale}
                          activeTab={railTab}
                          onTabChange={setRailTab}
                          outline={outlineState}
                          versions={activeDoc.versions}
                          collectionFixedVersionId={fixedMember?.fixed_version_id || null}
                          versionLocked={Boolean(activeDoc.version_locked)}
                          diffMode={diffMode}
                          onCollapse={() => setRailOverride(false)}
                          onAfterOutlineJump={() => {
                            if (narrow || focused) setRailOverride(false);
                          }}
                          onCompare={openDiffForVersion}
                          onOpenGraph={() => {
                            if (!graphMode && !confirmLeaveUnsaved()) return;
                            setDiffMode(false);
                            setGraphMode(true);
                          }}
                          currentVersionId={activeDoc.current_version_id}
                          selectedVersionId={diffMode ? diffRightId : activeVersion.id}
                          previewFormat={previewFormat}
                          onSelectVersion={(verId) => {
                            if (verId === activeVersion.id && previewFormat === 'source' && !diffMode) return;
                            if (!confirmLeaveUnsaved()) return;
                            if (narrow || focused) setRailOverride(false);
                            setSelectedVersionId(verId);
                            setPreviewFormat('source');
                            if (diffMode) setDiffRightId(verId);
                          }}
                          onSelectVersionPdf={(verId) => {
                            if (verId === activeVersion.id && previewFormat === 'pdf' && !diffMode && !graphMode) return;
                            if (!confirmLeaveUnsaved()) return;
                            if (narrow || focused) setRailOverride(false);
                            setSelectedVersionId(verId);
                            setDiffMode(false);
                            setGraphMode(false);
                            setPreviewFormat('pdf');
                          }}
                          onOpenVersionExternally={async (ver) => {
                            try {
                              await api.openVersionExternally(ver.id, true);
                              showToast(`已直接打开 ${ver.version_label}，保存 (Ctrl+S) 后自动生成新版`);
                            } catch (err: unknown) {
                              showToast(err instanceof Error ? err.message : '打开失败');
                            }
                          }}
                          onOpenVersionPdfExternally={async (verId) => {
                            try {
                              await api.openVersionPdfExternally(verId);
                            } catch (err: unknown) {
                              showToast(err instanceof Error ? err.message : '打开 PDF 失败');
                            }
                          }}
                          onCopyVersionPdf={async (verId) => {
                            try {
                              await api.copyVersionPdfToClipboard(verId);
                              showToast('已复制 PDF 文件，切到微信按 Ctrl+V 即可直接发送');
                            } catch (err: unknown) {
                              showToast(err instanceof Error ? err.message : '复制 PDF 失败');
                            }
                          }}
                          onDragOutVersion={handleStartDragOut}
                          onDragOutVersionPdf={handleStartDragOutPdf}
                          onSetCurrentVersion={toggleVersionLock}
                        />
                      </div>
                    )}
                  </div>
                </>
              );
            })()}
          </>
        ) : collection ? (
          <div className="empty-state app-drag">
            <div className="empty-icon"><Layers size={20}/></div>
            <div className="empty-title">{collection.name}</div>
            <div className="empty-desc">{collection.description || '从已有文档中选择，或直接收录一份新文档。'}</div>
            <div className="collection-empty-actions app-no-drag">
              <button className="btn-outline" onClick={() => spaces.setDialog({type:'pick',collection})}>添加已有文档</button>
              <button className="btn-solid" onClick={openCapture}><Plus size={14}/>收录文档</button>
            </div>
          </div>
        ) : (
          <div className="empty-state app-drag">
            <div className="empty-icon">
              <Layers size={20} />
            </div>
            <div className="empty-title">把 AI 的每一份文档放在台面上</div>
            <div className="empty-desc">
              按时间顺序与版本演进自动归档，告别混乱的文件夹与“最终版_v3”。支持批量拖入散乱文件智能归并。
            </div>
            <button
              className="btn-solid app-no-drag"
              style={{ marginTop: 8 }}
              onClick={() => {
                setCaptureContext({});
                setCaptureOpen(true);
              }}
            >
              <Plus size={14} />
              收录第一份文档
            </button>
          </div>
        )}
      </main>
      </>}

      <CaptureModal
        open={captureOpen}
        context={captureContext}
        documents={captureTargets}
        existingModels={facets?.models.map((m) => m.name) || []}
        onClose={() => setCaptureOpen(false)}
        onHandOffBatchFiles={(picked, target) => {
          setBatchTarget(target);
          setBatchFiles(picked);
          setBatchOpen(true);
        }}
        onSubmitNewDocText={async (payload) => {
          const doc = await api.createDocumentText(payload);
          await openCaptureResult(doc.id, doc.current_version_id, payload.collectionId, `已收录新文档「${doc.title}」`);
        }}
        onSubmitNewDocFile={async (payload) => {
          const doc = await api.createDocumentFile(payload);
          await openCaptureResult(doc.id, doc.current_version_id, payload.collectionId, `已导入文件「${doc.title}」`);
        }}
        onSubmitAddVersionText={async (docId, payload) => {
          const ver = await api.addVersionText(docId, payload);
          await openCaptureResult(docId, ver.id, payload.collectionId, `已追加新版本 ${ver.version_label}`);
        }}
        onSubmitAddVersionFile={async (docId, payload) => {
          const ver = await api.addVersionFile(docId, payload);
          await openCaptureResult(docId, ver.id, payload.collectionId, `已导入为新版本 ${ver.version_label}`);
        }}
      />

      <BatchImportModal
        open={batchOpen}
        files={batchFiles}
        target={batchTarget ?? collection?.id}
        onClose={() => setBatchOpen(false)}
        onImported={async (firstDocId, summary, target) => {
          const msg = `批量归并完成：导入 ${summary.docs} 篇文档，共 ${summary.versions} 个版本`;
          if (firstDocId) await openCaptureResult(firstDocId, null, target, msg);
          else showToast(msg);
        }}
      />

      <SettingsModal
        open={settingsOpen}
        initialTab={settingsInitialTab}
        locale={locale}
        themePreference={themePreference}
        stylePreset={stylePreset}
        sendTemplates={sendTemplates}
        previewDocSample={
          activeDoc && activeVersion
            ? {
                title: activeDoc.title,
                fileName: activeVersion.file_name,
                versionLabel: activeVersion.version_label,
                aiModel: activeVersion.ai_model,
                fileExt:
                  previewFormat === 'pdf' && Boolean(activeVersion.pdf_blob_hash)
                    ? '.pdf'
                    : activeVersion.file_ext || '.md',
              }
            : undefined
        }
        watchers={watchers}
        trashCount={facets?.stats.trash_count ?? 0}
        onRefreshWatchers={async () => {
          await refreshAll();
        }}
        onTrashChanged={async (restored) => {
          await Promise.all([refreshAll(), refreshLibrary()]);
          if (!restored?.docId) return;
          const currentId = selectedDocIdRef.current;
          if (!currentId && !project) {
            if (collection && !spaces.members.has(restored.docId)) return;
            await loadDocument(
              restored.docId,
              spaces.members.get(restored.docId)?.fixed_version_id || restored.versionId
            );
          } else if (currentId === restored.docId) {
            // Refresh timeline in place without interrupting an open inline editor
            const sequence = loadSequence.current;
            api
              .getDocument(currentId)
              .then((detail) => {
                if (sequence !== loadSequence.current || selectedDocIdRef.current !== currentId) return;
                setActiveDoc(detail);
                setSelectedVersionId((id) =>
                  detail.versions.some((v) => v.id === id) ? id : detail.current_version_id
                );
              })
              .catch(() => {});
          }
        }}
        onOpenRestored={(target) => {
          if (!confirmLeaveUnsaved()) return;
          setSettingsOpen(false);
          setDiffMode(false);
          setGraphMode(false);
          const fixedInCollection = collection ? spaces.members.get(target.docId)?.fixed_version_id : null;
          if (
            project ||
            working ||
            (collection && !spaces.members.has(target.docId)) ||
            (target.versionId && fixedInCollection && fixedInCollection !== target.versionId)
          ) {
            navigate('all', '', target.docId, target.versionId, { force: true });
          } else {
            void loadDocument(target.docId, target.versionId || fixedInCollection);
          }
        }}
        onUpdateSendTemplates={handleUpdateSendTemplates}
        authEnabled={!isElectron && authState.enabled}
        onLogout={async () => {
          await api.logout();
          setSettingsOpen(false);
          setActiveDoc(null);
          setSelectedDocId(null);
          setSelectedVersionId(null);
          setDocuments([]);
          libraryRequest.current = null;
          setLibrary(emptyLibrary);
          navigate('all', '', undefined, undefined, { force: true });
          setAuthState({ checked: true, enabled: true, authenticated: false });
        }}
        onLocaleChange={setLocale}
        onThemePreferenceChange={setThemePreference}
        onStylePresetChange={setStylePreset}
        showProjects={showProjects}
        showWorkflow={showWorkflow}
        suitePeerName={peerDisplayName}
        onToggleShowProjects={(enabled) => {
          if (!enabled && (view === 'project' || view === 'collection') && !confirmLeaveUnsaved()) {
            return false;
          }
          setShowProjects(enabled);
          return true;
        }}
        onToggleShowWorkflow={(enabled) => {
          if (!enabled && (workspaceMode === 'collab' || isCollabView(view)) && !confirmLeaveUnsaved()) {
            return false;
          }
          setShowWorkflow(enabled);
          return true;
        }}
        onBackupRestored={async () => {
          setActiveDoc(null);
          setSelectedDocId(null);
          setSelectedVersionId(null);
          setDiffMode(false);
          setGraphMode(false);
          navigate('all', '', undefined, undefined, { force: true });
          await Promise.all([refreshAll(), refreshLibrary(), refreshWork()]);
        }}
        onClose={() => setSettingsOpen(false)}
        onToast={showToast}
      />

      <SearchModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        onPickResult={(item) => {
          navigate('all', '', item.document_id, item.id);
        }}
      />

      {isDraggingGlobal && (
        <div className="global-drop-overlay">
          <Upload size={28} />
          <div style={{ fontSize: 15, fontWeight: 600 }}>{t(locale, 'dropTitle')}</div>
          <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
            {t(locale, 'dropMultiDesc')}
          </div>
        </div>
      )}

      {toastState && (
        <div
          key={toastState.id}
          className={`toast ${toastState.action ? 'has-action' : ''}`}
          role="status"
        >
          <span>{toastState.msg}</span>
          {toastState.action && (
            <button
              type="button"
              className="toast-action-btn"
              onClick={() => {
                const act = toastState.action;
                setToastState(null);
                act?.onClick();
              }}
            >
              {toastState.action.label}
            </button>
          )}
        </div>
      )}
      <LibraryOverlays />
    </div>
    </LibraryContext.Provider>
  );
}

export default App;
