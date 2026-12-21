import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  ArrowLeftRight,
  Pin,
  PanelLeft,
  MoreHorizontal,
  Trash2,
  Tag,
  Upload,
  Layers,
  ChevronDown,
  Check,
  Star,
  GitFork,
} from 'lucide-react';
import type {
  AppLocale,
  AppStylePreset,
  DocStatus,
  DocumentDetail,
  DocumentSummary,
  Facets,
  SendNameTemplate,
  VersionItem,
  WatcherFolder,
} from './types';
import { api, isElectronApp, setUnauthorizedHandler } from './api';
import { DEFAULT_SEND_NAME_TEMPLATES, normalizeSendNameTemplates } from '../shared/sendName';
import { t } from './i18n';
import { STATUS_META } from './utils';
import { Sidebar, type NavView } from './components/Sidebar';
import { ListColumn } from './components/ListColumn';
import { VersionRail } from './components/VersionRail';
import { PreviewPane } from './components/PreviewPane';
import { DiffViewer } from './components/DiffViewer';
import { GraphView } from './components/GraphView';
import { CaptureModal, type CaptureContext } from './components/CaptureModal';
import { BatchImportModal } from './components/BatchImportModal';
import { WatcherModal } from './components/WatcherModal';
import { SearchModal } from './components/SearchModal';
import { SettingsModal } from './components/SettingsModal';
import { LoginScreen } from './components/LoginScreen';

export function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    return (localStorage.getItem('folio_theme') as 'light' | 'dark') || 'light';
  });
  const [locale, setLocale] = useState<AppLocale>(() => {
    return (localStorage.getItem('folio_locale') as AppLocale) || 'zh-CN';
  });
  const [stylePreset, setStylePreset] = useState<AppStylePreset>(() => {
    return (localStorage.getItem('moxu_style') as AppStylePreset) === 'craft' ? 'craft' : 'swiss';
  });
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
  const [titleDraft, setTitleDraft] = useState('');

  const [railOverride, setRailOverride] = useState<boolean | null>(null);
  const [diffMode, setDiffMode] = useState(false);
  const [graphMode, setGraphMode] = useState(false);
  const [previewFormat, setPreviewFormat] = useState<'source' | 'pdf'>('source');
  const [diffLeftId, setDiffLeftId] = useState('');
  const [diffRightId, setDiffRightId] = useState('');

  const [captureOpen, setCaptureOpen] = useState(false);
  const [captureContext, setCaptureContext] = useState<CaptureContext>({});
  const [batchFiles, setBatchFiles] = useState<File[]>([]);
  const [batchOpen, setBatchOpen] = useState(false);
  const [watcherOpen, setWatcherOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
  const [isDraggingGlobal, setIsDraggingGlobal] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const dragCounterRef = useRef(0);
  const dragOutGuardUntilRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);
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

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 2800);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.setAttribute('data-style', stylePreset);
    localStorage.setItem('folio_theme', theme);
    localStorage.setItem('moxu_style', stylePreset);
    api.setThemeColor(theme, stylePreset);
  }, [theme, stylePreset]);

  useEffect(() => {
    localStorage.setItem('folio_locale', locale);
  }, [locale]);

  // Sync saved desktop settings (locale, stylePreset & sendNameTemplates) on launch
  useEffect(() => {
    if (!isElectron) return;
    api.getSettings().then((s) => {
      if (s?.locale) setLocale(s.locale);
      if (s?.stylePreset) setStylePreset(s.stylePreset);
      if (s?.sendNameTemplates) {
        const clean = normalizeSendNameTemplates(s.sendNameTemplates);
        setSendTemplates(clean);
        localStorage.setItem('moxu_send_templates_v1', JSON.stringify(clean));
      }
    });
  }, [isElectron]);

  // Global keyboard shortcuts (Ctrl+K)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setMenuOpen(false);
        setStatusMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const refreshAll = useCallback(async () => {
    const filterParams = {
      q: searchText,
      aiModel: filterModel,
      status: view === 'final' ? 'final' : filterStatus,
      category: filterCategory,
      pinnedOnly: view === 'pinned',
    };
    const [f, docs, w] = await Promise.all([
      api.getFacets(),
      api.getDocuments(filterParams),
      api.getWatchers(),
    ]);
    setFacets(f);
    setDocuments(docs);
    setWatchers(w);
    return { docs };
  }, [searchText, filterModel, filterStatus, filterCategory, view]);

  const loadDocument = useCallback(async (docId: string, preferredVersionId?: string | null) => {
    try {
      const detail = await api.getDocument(docId);
      setActiveDoc(detail);
      setSelectedDocId(detail.id);
      setTitleDraft(detail.title);
      const targetVer =
        (preferredVersionId && detail.versions.find((v) => v.id === preferredVersionId)?.id) ||
        (detail.current_version_id && detail.versions.find((v) => v.id === detail.current_version_id)?.id) ||
        detail.versions[detail.versions.length - 1]?.id ||
        null;
      setSelectedVersionId(targetVer);
      setPreviewFormat('source');
    } catch {
      setActiveDoc(null);
    }
  }, []);

  useEffect(() => {
    if (!authState.checked || !authState.authenticated) return;
    let alive = true;
    const timer = setTimeout(() => {
      refreshAll()
        .then(({ docs }) => {
          if (!alive) return;
          if (!selectedDocIdRef.current && docs.length > 0) {
            loadDocument(docs[0].id);
          }
        })
        .catch(() => {});
    }, 80);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [refreshAll, loadDocument, view, authState.checked, authState.authenticated]);

  // Subscribe to real-time desktop IPC or web SSE events
  useEffect(() => {
    if (!authState.checked || !authState.authenticated) return;
    return api.subscribeEvents((data) => {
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
      }
      refreshAll().catch(() => {});
      if (selectedDocIdRef.current && (!data.documentId || data.documentId === selectedDocIdRef.current)) {
        if (data.type === 'document_deleted') {
          setActiveDoc(null);
          setSelectedDocId(null);
          setSelectedVersionId(null);
        } else if (data.source === 'pdf_generated' || data.source === 'pdf_removed') {
          api
            .getDocument(selectedDocIdRef.current)
            .then((detail) => setActiveDoc(detail))
            .catch(() => {});
        } else {
          loadDocument(selectedDocIdRef.current, data.versionId).catch(() => {});
        }
      }
    });
  }, [refreshAll, loadDocument, showToast, authState.checked, authState.authenticated]);

  // Global file drag-and-drop (single file -> CaptureModal, 2+ files -> Smart BatchImportModal!)
  useEffect(() => {
    const onDragEnter = (e: DragEvent) => {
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

  const activeDocId = activeDoc?.id ?? null;
  useEffect(() => {
    setRailOverride(null);
  }, [activeDocId]);

  const showVersionRail =
    railOverride !== null ? railOverride : Boolean(activeDoc && activeDoc.versions.length >= 2);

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

  const activeWatchersCount = watchers.filter((w) => w.enabled && w.active).length;

  const openDiffForVersion = (targetVer?: VersionItem) => {
    if (!activeDoc || activeDoc.versions.length < 2) {
      showToast('该文档至少需要 2 个版本才能对比');
      return;
    }
    const right = targetVer || activeVersion || activeDoc.versions[activeDoc.versions.length - 1];
    const parent = right.parent_version_id
      ? activeDoc.versions.find((v) => v.id === right.parent_version_id)
      : null;
    const fallbackLeft =
      parent ||
      activeDoc.versions.find((v) => v.id !== right.id && v.id === activeDoc.current_version_id) ||
      activeDoc.versions.find((v) => v.id !== right.id) ||
      activeDoc.versions[0];

    setDiffLeftId(fallbackLeft.id);
    setDiffRightId(right.id);
    setGraphMode(false);
    setDiffMode(true);
  };

  const handleRenameCommit = async () => {
    if (!activeDoc) return;
    const trimmed = titleDraft.trim();
    if (!trimmed || trimmed === activeDoc.title) {
      setTitleDraft(activeDoc.title);
      return;
    }
    const updated = await api.updateDocument(activeDoc.id, { title: trimmed });
    setActiveDoc(updated);
    await refreshAll();
    showToast('已更新文档标题');
  };

  const handleDeleteCurrentDocument = async () => {
    if (!activeDoc) return;
    setMenuOpen(false);
    if (
      !window.confirm(
        `确定将文档「${activeDoc.title}」（共 ${activeDoc.versions.length} 个版本）移入回收站？`
      )
    ) {
      return;
    }
    await api.deleteDocument(activeDoc.id);
    setActiveDoc(null);
    setSelectedDocId(null);
    setSelectedVersionId(null);
    setDiffMode(false);
    const { docs } = await refreshAll();
    if (docs.length > 0) loadDocument(docs[0].id);
    showToast('已移入回收站，可在「偏好设置 → 回收站」恢复');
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
      setActiveDoc(null);
      setSelectedDocId(null);
      setSelectedVersionId(null);
      setDiffMode(false);
      const { docs } = await refreshAll();
      if (docs.length > 0) loadDocument(docs[0].id);
    } else {
      await loadDocument(activeDoc.id, res.fallbackVersionId);
      await refreshAll();
    }
    showToast(
      isLast
        ? '文档已移入回收站，可在「偏好设置 → 回收站」恢复'
        : '版本已移入回收站，可在「偏好设置 → 回收站」恢复'
    );
  };

  const handleEditCategory = async () => {
    if (!activeDoc) return;
    setMenuOpen(false);
    const next = window.prompt('修改轻量标签：', activeDoc.category);
    if (next === null) return;
    const updated = await api.updateDocument(activeDoc.id, { category: next.trim() || '默认' });
    setActiveDoc(updated);
    await refreshAll();
    showToast('已更新标签');
  };

  const shellClasses = [
    'app-shell',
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
        theme={theme}
        onToggleTheme={() => setTheme((cur) => (cur === 'light' ? 'dark' : 'light'))}
        onAuthenticated={() => {
          setAuthState({ checked: true, enabled: true, authenticated: true });
        }}
      />
    );
  }

  return (
    <div
      className={shellClasses}
      onClick={() => {
        if (menuOpen) setMenuOpen(false);
        if (statusMenuOpen) setStatusMenuOpen(false);
      }}
    >
      <Sidebar
        locale={locale}
        view={view}
        onViewChange={(v) => {
          setView(v);
          setDiffMode(false);
        }}
        facets={facets}
        filterModel={filterModel}
        onFilterModel={setFilterModel}
        filterStatus={filterStatus}
        onFilterStatus={setFilterStatus}
        filterCategory={filterCategory}
        onFilterCategory={setFilterCategory}
        activeWatchersCount={activeWatchersCount}
        theme={theme}
        onToggleTheme={() => setTheme((cur) => (cur === 'light' ? 'dark' : 'light'))}
        onOpenCapture={() => {
          setCaptureContext({ targetDocId: null, parentVersion: null, initialFile: null });
          setCaptureOpen(true);
        }}
        onOpenWatchers={() => setWatcherOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <ListColumn
        documents={documents}
        selectedDocId={selectedDocId}
        searchText={searchText}
        onSearchTextChange={setSearchText}
        onOpenGlobalSearch={() => setSearchOpen(true)}
        filterModel={filterModel}
        filterStatus={filterStatus}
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
          setDiffMode(false);
          loadDocument(docId);
        }}
      />

      <main className="workspace-column">
        {activeDoc && activeVersion ? (
          <>
            <header className="workspace-header app-drag">
              <div className="workspace-title-area">
                <input
                  className="doc-title-input app-no-drag"
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={handleRenameCommit}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                  }}
                  title="点击可直接重命名文档主题"
                />

                <div className="popover-wrap app-no-drag" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    className={`status-trigger ${statusMenuOpen ? 'open' : ''}`}
                    onClick={() => {
                      setStatusMenuOpen((v) => !v);
                      setMenuOpen(false);
                    }}
                    title="切换文档状态"
                  >
                    {activeDoc.status === 'final' ? (
                      <Star size={11} style={{ color: 'var(--gold)', flexShrink: 0 }} fill="var(--gold)" />
                    ) : (
                      <span
                        className="model-dot"
                        style={{ background: STATUS_META[activeDoc.status]?.dot || '#A1A1AA' }}
                      />
                    )}
                    <span>{t(locale, activeDoc.status)}</span>
                    <ChevronDown size={11} style={{ opacity: 0.55 }} />
                  </button>

                  {statusMenuOpen && (
                    <div className="popover-menu status-popover">
                      {(['draft', 'iterating', 'final'] as DocStatus[]).map((st) => {
                        const isSelected = activeDoc.status === st;
                        return (
                          <button
                            key={st}
                            type="button"
                            className={`popover-item ${isSelected ? 'selected' : ''}`}
                            onClick={async () => {
                              setStatusMenuOpen(false);
                              if (st === activeDoc.status) return;
                              const updated = await api.updateDocument(activeDoc.id, { status: st });
                              setActiveDoc(updated);
                              await refreshAll();
                            }}
                          >
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flex: 1 }}>
                              {st === 'final' ? (
                                <Star size={11} style={{ color: 'var(--gold)' }} fill="var(--gold)" />
                              ) : (
                                <span
                                  className="model-dot"
                                  style={{ background: STATUS_META[st].dot }}
                                />
                              )}
                              <span>{t(locale, st)}</span>
                            </span>
                            {isSelected && <Check size={12} style={{ color: 'var(--text-muted)' }} />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              <div className="workspace-actions app-no-drag">
                <button
                  className={`btn-outline ${diffMode ? 'active' : ''}`}
                  disabled={activeDoc.versions.length < 2}
                  onClick={() => (diffMode ? setDiffMode(false) : openDiffForVersion())}
                  title={activeDoc.versions.length < 2 ? '至少需要 2 个版本才可对比' : '对比任意两个版本差异'}
                >
                  <ArrowLeftRight size={13} />
                  {diffMode ? t(locale, 'exitDiff') : t(locale, 'compareDiff')}
                </button>

                <button
                  className={`btn-outline ${graphMode ? 'active' : ''}`}
                  onClick={() => {
                    setDiffMode(false);
                    setGraphMode((v) => !v);
                  }}
                  title="查看单文档演进脉络图（横向版本 × 纵向 AI 泳道）"
                >
                  <GitFork size={13} />
                  {graphMode ? '返回阅读' : '脉络图'}
                </button>

                <div className="popover-wrap" onClick={(e) => e.stopPropagation()}>
                  <button
                    className={`btn-icon ${menuOpen ? 'active' : ''}`}
                    onClick={() => setMenuOpen((v) => !v)}
                    title="更多操作"
                  >
                    <MoreHorizontal size={15} />
                  </button>
                  {menuOpen && (
                    <div className="popover-menu">
                      <button
                        className="popover-item"
                        onClick={() => {
                          setMenuOpen(false);
                          setCaptureContext({ targetDocId: activeDoc.id, parentVersion: null, initialFile: null });
                          setCaptureOpen(true);
                        }}
                      >
                        <Plus size={13} />
                        {t(locale, 'newVersion')}
                      </button>
                      <button
                        className="popover-item"
                        onClick={async () => {
                          setMenuOpen(false);
                          const updated = await api.updateDocument(activeDoc.id, { pinned: !activeDoc.pinned });
                          setActiveDoc(updated);
                          await refreshAll();
                          showToast(updated.pinned ? '已置顶文档' : '已取消置顶');
                        }}
                      >
                        <Pin size={13} />
                        {activeDoc.pinned ? '取消置顶' : '置顶此文档'}
                      </button>
                      <button
                        className="popover-item"
                        onClick={() => {
                          setMenuOpen(false);
                          setRailOverride(!showVersionRail);
                        }}
                      >
                        <PanelLeft size={13} />
                        {showVersionRail ? '收起版本演进栏' : '展开版本演进栏'}
                      </button>
                      <div className="popover-divider" />
                      <button className="popover-item" onClick={handleEditCategory}>
                        <Tag size={13} />
                        标签：{activeDoc.category}
                      </button>
                      <button className="popover-item danger" onClick={handleDeleteCurrentDocument}>
                        <Trash2 size={13} />
                        删除整篇文档
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </header>

            <div className="workspace-body">
              {showVersionRail && !graphMode && (
                <VersionRail
                  versions={activeDoc.versions}
                  currentVersionId={activeDoc.current_version_id}
                  selectedVersionId={activeVersion.id}
                  previewFormat={previewFormat}
                  onSelectVersion={(verId) => {
                    setSelectedVersionId(verId);
                    setPreviewFormat('source');
                    if (diffMode) setDiffRightId(verId);
                  }}
                  onSelectVersionPdf={(verId) => {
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
                  onSetCurrentVersion={async (verId) => {
                    const updated = await api.updateDocument(activeDoc.id, { current_version_id: verId });
                    setActiveDoc(updated);
                    await refreshAll();
                    showToast('已锁定为当前正式版 ★');
                  }}
                />
              )}

              {graphMode ? (
                <GraphView
                  versions={activeDoc.versions}
                  currentVersionId={activeDoc.current_version_id}
                  selectedVersionId={activeVersion.id}
                  onOpenVersion={(verId) => {
                    setSelectedVersionId(verId);
                    setGraphMode(false);
                    setDiffMode(false);
                  }}
                  onSetCurrentVersion={async (verId) => {
                    const updated = await api.updateDocument(activeDoc.id, { current_version_id: verId });
                    setActiveDoc(updated);
                    await refreshAll();
                    showToast('已锁定为当前正式版 ★');
                  }}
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
                  version={activeVersion}
                  docTitle={activeDoc.title}
                  parentVersion={parentVersion}
                  previewFormat={previewFormat}
                  onChangePreviewFormat={setPreviewFormat}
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
                      setAsCurrent,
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
            </div>
          </>
        ) : (
          <div className="empty-state app-drag">
            <div className="empty-icon">
              <Layers size={20} />
            </div>
            <div className="empty-title">把 AI 的每一份草稿放在台面上</div>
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
              收录第一份草稿
            </button>
          </div>
        )}
      </main>

      <CaptureModal
        open={captureOpen}
        context={captureContext}
        documents={documents}
        existingModels={facets?.models.map((m) => m.name) || []}
        onClose={() => setCaptureOpen(false)}
        onHandOffBatchFiles={(picked) => {
          setBatchFiles(picked);
          setBatchOpen(true);
        }}
        onSubmitNewDocText={async (payload) => {
          const doc = await api.createDocumentText(payload);
          setDiffMode(false);
          await refreshAll();
          await loadDocument(doc.id, doc.current_version_id);
          showToast(`已收录新文档「${doc.title}」`);
        }}
        onSubmitNewDocFile={async (payload) => {
          const doc = await api.createDocumentFile(payload);
          setDiffMode(false);
          await refreshAll();
          await loadDocument(doc.id, doc.current_version_id);
          showToast(`已导入文件「${doc.title}」`);
        }}
        onSubmitAddVersionText={async (docId, payload) => {
          const ver = await api.addVersionText(docId, payload);
          setDiffMode(false);
          await refreshAll();
          await loadDocument(docId, ver.id);
          showToast(`已追加新版本 ${ver.version_label}`);
        }}
        onSubmitAddVersionFile={async (docId, payload) => {
          const ver = await api.addVersionFile(docId, payload);
          setDiffMode(false);
          await refreshAll();
          await loadDocument(docId, ver.id);
          showToast(`已导入为新版本 ${ver.version_label}`);
        }}
      />

      <BatchImportModal
        open={batchOpen}
        files={batchFiles}
        onClose={() => setBatchOpen(false)}
        onImported={async (firstDocId, summary) => {
          setDiffMode(false);
          await refreshAll();
          if (firstDocId) await loadDocument(firstDocId);
          showToast(`批量归并完成：导入 ${summary.docs} 篇文档，共 ${summary.versions} 个版本`);
        }}
      />

      <WatcherModal
        open={watcherOpen}
        watchers={watchers}
        onClose={() => setWatcherOpen(false)}
        onRefresh={async () => {
          await refreshAll();
        }}
        onToast={showToast}
      />

      <SettingsModal
        open={settingsOpen}
        locale={locale}
        stylePreset={stylePreset}
        sendTemplates={sendTemplates}
        onUpdateSendTemplates={handleUpdateSendTemplates}
        authEnabled={!isElectron && authState.enabled}
        onLogout={async () => {
          await api.logout();
          setSettingsOpen(false);
          setActiveDoc(null);
          setSelectedDocId(null);
          setSelectedVersionId(null);
          setDocuments([]);
          setAuthState({ checked: true, enabled: true, authenticated: false });
        }}
        onLocaleChange={setLocale}
        onStylePresetChange={setStylePreset}
        onTrashChanged={async (restored) => {
          const { docs } = await refreshAll();
          if (restored?.docId) {
            if (activeDoc && activeDoc.id === restored.docId) {
              await loadDocument(restored.docId, restored.versionId || selectedVersionId);
            } else if (!activeDoc) {
              await loadDocument(restored.docId, restored.versionId);
            }
          } else if (!activeDoc && docs.length > 0) {
            await loadDocument(docs[0].id);
          }
        }}
        onClose={() => setSettingsOpen(false)}
        onToast={showToast}
      />

      <SearchModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        onPickResult={(item) => {
          setDiffMode(false);
          loadDocument(item.document_id, item.id);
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

      {toastMsg && <div className="toast">{toastMsg}</div>}
    </div>
  );
}

export default App;
