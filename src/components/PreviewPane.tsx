import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Download, X, Save, ExternalLink, ChevronDown, ChevronUp, Minus, Plus, Check } from 'lucide-react';
import { PreviewToolbar, type DocumentMenuActions } from './PreviewToolbar';
import type { AppLocale, DocStatus, SendNameTemplate, VersionItem } from '../types';
import { api, getRawVersionUrl, getVersionPdfUrl, isElectronApp } from '../api';
import { handleProseCodeAction, renderMarkdownWithMath, renderRichHtmlWithMath } from '../mathRender';
import {
  formatBytes,
  formatDateTime,
  formatVersionTime,
  getModelColor,
  isDuplicateHeadingTitle,
  isImageExt,
  isMarkdownExt,
  isPdfExt,
  PRESET_MODELS,
  STATUS_META,
} from '../utils';
import { t } from '../i18n';

export interface OutlineHeading {
  label: string;
  level: number;
  index: number;
}

export interface OutlineState {
  headings: OutlineHeading[];
  label: string;
  activeIndex: number;
  jumpTo: (index: number) => void;
}

export interface PreviewPaneProps {
  locale?: AppLocale;
  focused: boolean;
  onToggleFocus: () => void;
  showRightRail?: boolean;
  onOpenRightRail?: () => void;
  version: VersionItem;
  docTitle: string;
  docStatus: DocStatus;
  onChangeDocStatus?: (status: DocStatus) => Promise<void>;
  onRenameDocTitle?: (nextTitle: string) => Promise<void>;
  parentVersion: VersionItem | null;
  isCurrentVersion?: boolean;
  isCollectionFixed?: boolean;
  onJumpToCurrentVersion?: () => void;
  locked: boolean;
  previewFormat?: 'source' | 'pdf';
  onChangePreviewFormat?: (fmt: 'source' | 'pdf') => void;
  docActions?: DocumentMenuActions;
  onStickyTitleChange?: (visible: boolean) => void;
  onOutlineChange?: (state: OutlineState) => void;
  onDirtyChange?: (dirty: boolean) => void;
  sendTemplates?: SendNameTemplate[];
  onUpdateSendTemplates?: (next: SendNameTemplate[]) => Promise<void> | void;
  onBranchFrom: () => void;
  onDragOutVersion?: (verId: string, customFileName?: string) => void;
  onDragOutVersionPdf?: (verId: string, customFileName?: string) => void;
  onVersionPdfChanged?: (updated: VersionItem) => void;
  onSaveNewVersionFromEdit: (payload: {
    contentText: string;
    aiModel: string;
    note: string;
    setAsCurrent: boolean;
  }) => Promise<void>;
  onUpdateMeta: (patch: { ai_model: string; prompt: string; note: string; version_label: string }) => Promise<void>;
  onDeleteVersion: () => void;
  onToast: (msg: string) => void;
}

export function PreviewPane(props: PreviewPaneProps) {
  const {
    locale = 'zh-CN',
    version,
    docTitle,
    docStatus,
    onChangeDocStatus,
    onRenameDocTitle,
    isCurrentVersion = true,
    onJumpToCurrentVersion,
    previewFormat,
    onStickyTitleChange,
    onOutlineChange,
    onDirtyChange,
    onSaveNewVersionFromEdit,
    onUpdateMeta,
    onToast,
  } = props;
  const isEn = locale === 'en';
  const viewport = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const [zoom, setZoom] = useState(100);
  const [dimensions, setDimensions] = useState('');
  const [rawMode, setRawMode] = useState(false);
  const [editingContent, setEditingContent] = useState(false);
  const [draftText, setDraftText] = useState('');
  const [draftModel, setDraftModel] = useState('本地/手动');
  const [draftNote, setDraftNote] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(docTitle);
  const skipCommitOnBlurRef = useRef(false);
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
  const statusWrapRef = useRef<HTMLDivElement>(null);

  const [editingMeta, setEditingMeta] = useState(false);
  const [metaModel, setMetaModel] = useState('');
  const [metaLabel, setMetaLabel] = useState('');
  const [metaNote, setMetaNote] = useState('');
  const [metaPrompt, setMetaPrompt] = useState('');
  const [liveTracking, setLiveTracking] = useState(false);
  const [contextExpanded, setContextExpanded] = useState(false);

  const [countLabel, setCountLabel] = useState('');

  const extLower = (version.file_ext || '').toLowerCase();
  const isImg = isImageExt(version.file_ext);
  const isPdf = isPdfExt(version.file_ext);
  const isMd = isMarkdownExt(version.file_ext) || (!version.is_binary && !version.file_ext);
  const hasRichHtml = Boolean(version.rendered_html);
  const hasAttachedPdf = Boolean(version.pdf_blob_hash) && !isPdf;
  const viewingAttachedPdf = hasAttachedPdf && previewFormat === 'pdf';
  const readingPdf = viewingAttachedPdf || isPdf;
  const isMediaPreview = readingPdf || isImg;
  const readingText = !isMediaPreview && !editingContent && Boolean(version.content_text || version.rendered_html);

  const renderedHtml = useMemo(() => {
    if (hasRichHtml && version.rendered_html) {
      return renderRichHtmlWithMath(version.rendered_html);
    }
    if (isMd && version.content_text) {
      return renderMarkdownWithMath(version.content_text);
    }
    return '';
  }, [hasRichHtml, isMd, version.rendered_html, version.content_text]);

  // Synchronously determine leading-H1 deduplication before first paint so scroll restoration
  // never observes an intermediate layout with a subsequently hidden <h1>.
  const dedupLeadingH1 = useMemo(() => {
    if (isMediaPreview || editingContent || rawMode || !renderedHtml || extLower === '.xlsx' || extLower === '.pptx') {
      return false;
    }
    if (typeof document === 'undefined') return false;
    const tpl = document.createElement('template');
    tpl.innerHTML = renderedHtml.trim();
    const firstEl = tpl.content.firstElementChild;
    return Boolean(firstEl && firstEl.tagName === 'H1' && isDuplicateHeadingTitle(docTitle, firstEl.textContent || ''));
  }, [isMediaPreview, editingContent, rawMode, renderedHtml, extLower, docTitle]);

  useEffect(() => {
    setTitleDraft(docTitle);
  }, [docTitle]);

  useEffect(() => {
    if (viewingAttachedPdf) {
      setEditingContent(false);
      setEditingMeta(false);
      setEditingTitle(false);
    }
  }, [viewingAttachedPdf]);

  const defaultDraftNote = `基于 ${version.version_label} 手动修订`;
  const hasUnsavedContent =
    editingContent &&
    (draftText !== (version.content_text || '') ||
      draftModel !== '本地/手动' ||
      draftNote !== defaultDraftNote);
  const hasUnsavedMeta =
    editingMeta &&
    (metaModel !== (version.ai_model || '') ||
      metaLabel !== (version.version_label || '') ||
      metaNote !== (version.note || '') ||
      metaPrompt !== (version.prompt || ''));
  const hasUnsavedTitle = editingTitle && titleDraft.trim() !== docTitle.trim();
  const hasUnsavedEdits = hasUnsavedContent || hasUnsavedMeta || hasUnsavedTitle;

  const onDirtyChangeRef = useRef(onDirtyChange);
  onDirtyChangeRef.current = onDirtyChange;

  useEffect(() => {
    onDirtyChangeRef.current?.(hasUnsavedEdits);
  }, [hasUnsavedEdits]);

  useEffect(() => () => onDirtyChangeRef.current?.(false), []);

  const startRenameTitle = () => {
    if (!onRenameDocTitle || editingContent) return;
    skipCommitOnBlurRef.current = false;
    setTitleDraft(docTitle);
    setEditingTitle(true);
    requestAnimationFrame(() => {
      if (!isMediaPreview) viewport.current?.scrollTo({ top: 0 });
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
    });
  };

  useEffect(() => {
    if (!statusMenuOpen) return;
    const outside = (e: Event) => {
      if (!statusWrapRef.current?.contains(e.target as Node)) setStatusMenuOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setStatusMenuOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', key);
    };
  }, [statusMenuOpen]);

  // Observe inline document heading so top window bar fades in sticky doc title once heading scrolls out of view.
  // Non-text media files render a persistent compact .doc-media-header below the toolbar, so top bar stays quiet.
  useEffect(() => {
    if (editingContent) {
      onStickyTitleChange?.(true);
      return;
    }
    if (isMediaPreview) {
      onStickyTitleChange?.(false);
      return;
    }
    const root = viewport.current;
    const target = headingRef.current;
    if (!root || !target || typeof IntersectionObserver === 'undefined') {
      onStickyTitleChange?.(false);
      return;
    }
    onStickyTitleChange?.(false);
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        onStickyTitleChange?.(!entry.isIntersecting && entry.boundingClientRect.bottom < root.getBoundingClientRect().top + 12);
      },
      { root, threshold: 0 }
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [isMediaPreview, editingContent, version.id, onStickyTitleChange]);

  // Unified layout effect: extract headings (after synchronous dedupLeadingH1 is already applied),
  // restore saved reading scroll position + chapter anchor with zero drift (even across right-rail
  // width transitions and raw/format switches), and sync scrollspy.
  const activeIndexRef = useRef(0);
  const manualJumpUntilRef = useRef(0);
  const headingsRef = useRef<OutlineHeading[]>([]);
  const outlineLabelRef = useRef<string>(isEn ? 'Outline' : '目录');
  const saveCurrentScrollNowRef = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    const pane = viewport.current;
    if (!pane || !readingText) {
      saveCurrentScrollNowRef.current = null;
      setCountLabel('');
      headingsRef.current = [];
      onOutlineChange?.({
        headings: [],
        label: isEn ? 'Outline' : '目录',
        activeIndex: 0,
        jumpTo: () => {},
      });
      return;
    }

    const article = pane.querySelector('article');
    const sheets = !rawMode && Boolean(renderedHtml) && extLower === '.xlsx';
    const slides = !rawMode && Boolean(renderedHtml) && extLower === '.pptx';
    const outlineLabel = sheets
      ? isEn
        ? 'Sheets'
        : '工作表'
      : slides
        ? isEn
          ? 'Slides'
          : '幻灯片'
        : isEn
          ? 'Outline'
          : '目录';
    outlineLabelRef.current = outlineLabel;

    const selector = sheets ? '.moxu-sheet-title' : slides ? '.moxu-slide-card' : 'h1,h2,h3';
    const allNodes = Array.from(article?.querySelectorAll<HTMLElement>(selector) ?? []);
    const visibleNodes = allNodes.filter((node) => {
      if (dedupLeadingH1 && node === article?.firstElementChild && node.tagName === 'H1') return false;
      return true;
    });

    const extracted: OutlineHeading[] = visibleNodes
      .map((h, index) => ({
        index,
        label: slides
          ? [`第 ${index + 1} 页`, h.querySelector('.moxu-slide-title')?.textContent?.trim()].filter(Boolean).join(' · ')
          : h.innerText.trim(),
        level: slides || sheets ? 1 : Number(h.tagName[1]),
      }))
      .filter((h) => h.label);

    headingsRef.current = extracted;

    if (sheets) {
      setCountLabel(isEn ? `${extracted.length} sheets` : `${extracted.length} 张工作表`);
    } else if (slides) {
      setCountLabel(isEn ? `${extracted.length} slides` : `${extracted.length} 张幻灯片`);
    } else {
      const visible = article?.innerText ?? version.content_text ?? '';
      const chars = Array.from(visible.replace(/\s/g, '')).length;
      setCountLabel(isEn ? `${chars.toLocaleString('en-US')} chars` : `${chars.toLocaleString('zh-CN')} 字`);
    }

    // Pure layout top inside `pane` (immune to CSS transform animations such as `reader-enter`).
    const getLayoutTopInPane = (el: HTMLElement): number => {
      let top = 0;
      let cur: HTMLElement | null = el;
      while (cur && cur !== pane) {
        top += cur.offsetTop;
        cur = cur.offsetParent as HTMLElement | null;
      }
      return top;
    };

    const isNodeLiveInPane = (node: HTMLElement | null | undefined): node is HTMLElement =>
      Boolean(node && node.isConnected && pane.contains(node));

    const scrollKey = `moxu:reading:${version.id}:${rawMode ? 'raw' : 'rendered'}`;
    type ScrollSnapshot = {
      top: number;
      headingIndex: number;
      headingOffset: number | null;
      width: number | null;
    };

    let saved: ScrollSnapshot | null = null;
    if (!editingMeta) {
      try {
        const rawSaved = sessionStorage.getItem(scrollKey);
        if (rawSaved) {
          if (rawSaved.startsWith('{')) {
            const parsed = JSON.parse(rawSaved) as Partial<ScrollSnapshot>;
            const top = typeof parsed.top === 'number' && Number.isFinite(parsed.top) ? parsed.top : 0;
            const headingIndex =
              typeof parsed.headingIndex === 'number' && Number.isInteger(parsed.headingIndex)
                ? parsed.headingIndex
                : -1;
            const headingOffset =
              typeof parsed.headingOffset === 'number' && Number.isFinite(parsed.headingOffset)
                ? parsed.headingOffset
                : null;
            const width =
              typeof parsed.width === 'number' && Number.isFinite(parsed.width) ? parsed.width : null;
            saved = { top, headingIndex, headingOffset, width };
          } else {
            const n = Number(rawSaved);
            if (Number.isFinite(n)) {
              saved = { top: n, headingIndex: -1, headingOffset: null, width: null };
            }
          }
        }
      } catch {
        // ignore storage parse failures
      }
    }

    const computeActiveIndex = () => {
      if (visibleNodes.length === 0) return 0;
      const threshold = pane.scrollTop + 48;
      let current = 0;
      for (let i = 0; i < visibleNodes.length; i++) {
        if (getLayoutTopInPane(visibleNodes[i]) <= threshold) {
          current = i;
        } else {
          break;
        }
      }
      return current;
    };

    let lastValidSnapshot: ScrollSnapshot | null = null;
    const captureLiveSnapshot = (): ScrollSnapshot | null => {
      if (editingMeta || !pane.isConnected) return null;
      if (article && !article.isConnected) return null;
      const hasNodes = visibleNodes.length > 0;
      const anchorIdx = hasNodes
        ? Math.min(Math.max(0, activeIndexRef.current), visibleNodes.length - 1)
        : -1;
      const anchorNode = anchorIdx >= 0 ? visibleNodes[anchorIdx] : null;
      if (hasNodes && !isNodeLiveInPane(anchorNode)) {
        // Old rendered article nodes were already replaced (e.g. rawMode/PDF toggle) — never read detached offsetTop=0
        return null;
      }
      const headingOffset =
        anchorNode && isNodeLiveInPane(anchorNode)
          ? Math.round(getLayoutTopInPane(anchorNode) - pane.scrollTop)
          : null;
      const snap: ScrollSnapshot = {
        top: pane.scrollTop,
        headingIndex: anchorNode ? anchorIdx : -1,
        headingOffset,
        width: pane.clientWidth,
      };
      lastValidSnapshot = snap;
      return snap;
    };

    const persistSnapshot = (snap: ScrollSnapshot | null) => {
      if (!snap || editingMeta) return;
      try {
        sessionStorage.setItem(scrollKey, JSON.stringify(snap));
      } catch {
        // ignore storage quota errors
      }
    };

    saveCurrentScrollNowRef.current = () => {
      const snap = captureLiveSnapshot() || lastValidSnapshot;
      persistSnapshot(snap);
    };

    let pendingRestore: ScrollSnapshot | null = null;
    let pendingRestoreDeadline = 0;
    let lastAppliedRestoreTop: number | null = null;

    const applySavedPosition = (target: ScrollSnapshot) => {
      if (
        target.width !== null &&
        Math.abs(target.width - pane.clientWidth) > 2 &&
        target.headingOffset !== null &&
        target.headingIndex >= 0 &&
        target.headingIndex < visibleNodes.length &&
        isNodeLiveInPane(visibleNodes[target.headingIndex])
      ) {
        const layoutTop = getLayoutTopInPane(visibleNodes[target.headingIndex]);
        pane.scrollTop = Math.max(0, layoutTop - target.headingOffset);
      } else {
        pane.scrollTop = target.top;
      }
      lastAppliedRestoreTop = pane.scrollTop;
    };

    if (!editingMeta) {
      if (saved) {
        applySavedPosition(saved);
        // Keep a short re-anchor window so right-rail width transitions (210ms) settle cleanly onto the exact chapter
        pendingRestore = saved;
        pendingRestoreDeadline = Date.now() + 450;
      } else {
        pane.scrollTop = 0;
      }
    }

    const syncActiveHeading = (preserveBottomTarget?: ScrollSnapshot | null) => {
      let current = computeActiveIndex();
      const nearBottom = pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 4;
      if (
        preserveBottomTarget &&
        nearBottom &&
        preserveBottomTarget.headingIndex >= current &&
        preserveBottomTarget.headingIndex < visibleNodes.length
      ) {
        current = preserveBottomTarget.headingIndex;
        manualJumpUntilRef.current = Date.now() + 180;
      }
      activeIndexRef.current = current;
      return current;
    };

    const initialActive = syncActiveHeading(!editingMeta ? saved : null);
    if (!editingMeta) captureLiveSnapshot();

    const jumpTo = (targetIdx: number) => {
      const targetNode = visibleNodes[targetIdx];
      if (!targetNode) return;
      pendingRestore = null;
      lastAppliedRestoreTop = null;
      manualJumpUntilRef.current = Date.now() + 650;
      targetNode.scrollIntoView({
        block: 'start',
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      });
      activeIndexRef.current = targetIdx;
      onOutlineChange?.({
        headings: extracted,
        label: outlineLabel,
        activeIndex: targetIdx,
        jumpTo,
      });
    };

    onOutlineChange?.({
      headings: extracted,
      label: outlineLabel,
      activeIndex: initialActive,
      jumpTo,
    });

    const cancelPendingRestore = () => {
      pendingRestore = null;
      lastAppliedRestoreTop = null;
    };

    const onScroll = () => {
      if (pendingRestore && Date.now() <= pendingRestoreDeadline) {
        if (lastAppliedRestoreTop !== null && Math.abs(pane.scrollTop - lastAppliedRestoreTop) > 4) {
          pendingRestore = null;
          lastAppliedRestoreTop = null;
        }
      }
      if (extracted.length > 0 && Date.now() >= manualJumpUntilRef.current) {
        const current = computeActiveIndex();
        if (current !== activeIndexRef.current) {
          activeIndexRef.current = current;
          onOutlineChange?.({
            headings: extracted,
            label: outlineLabel,
            activeIndex: current,
            jumpTo,
          });
        }
      }
      captureLiveSnapshot();
    };

    let lastObservedWidth = pane.clientWidth;
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        const nextWidth = pane.clientWidth;
        if (Math.abs(nextWidth - lastObservedWidth) <= 0.5) return;
        lastObservedWidth = nextWidth;
        if (!pendingRestore || Date.now() > pendingRestoreDeadline) {
          pendingRestore = null;
          lastAppliedRestoreTop = null;
          return;
        }
        applySavedPosition(pendingRestore);
        const updatedActive = syncActiveHeading(pendingRestore);
        onOutlineChange?.({
          headings: extracted,
          label: outlineLabel,
          activeIndex: updatedActive,
          jumpTo,
        });
        captureLiveSnapshot();
      });
      ro.observe(pane);
    }

    pane.addEventListener('scroll', onScroll, { passive: true });
    pane.addEventListener('wheel', cancelPendingRestore, { passive: true });
    pane.addEventListener('pointerdown', cancelPendingRestore, { passive: true });
    pane.addEventListener('touchstart', cancelPendingRestore, { passive: true });
    return () => {
      ro?.disconnect();
      pane.removeEventListener('scroll', onScroll);
      pane.removeEventListener('wheel', cancelPendingRestore);
      pane.removeEventListener('pointerdown', cancelPendingRestore);
      pane.removeEventListener('touchstart', cancelPendingRestore);
      const finalSnap = captureLiveSnapshot() || lastValidSnapshot;
      persistSnapshot(finalSnap);
      saveCurrentScrollNowRef.current = null;
    };
  }, [version.id, readingText, rawMode, renderedHtml, dedupLeadingH1, editingMeta, extLower, isEn, version.content_text, onOutlineChange]);

  const commitInlineTitle = async () => {
    if (skipCommitOnBlurRef.current) {
      skipCommitOnBlurRef.current = false;
      return;
    }
    setEditingTitle(false);
    const trimmed = titleDraft.trim();
    if (!trimmed || trimmed === docTitle) {
      setTitleDraft(docTitle);
      return;
    }
    await onRenameDocTitle?.(trimmed);
  };

  const startInlineEdit = () => {
    saveCurrentScrollNowRef.current?.();
    setEditingTitle(false);
    setDraftText(version.content_text || '');
    setDraftModel('本地/手动');
    setDraftNote(`基于 ${version.version_label} 手动修订`);
    setEditingContent(true);
    setEditingMeta(false);
  };

  const submitInlineEdit = async () => {
    setSavingEdit(true);
    try {
      await onSaveNewVersionFromEdit({
        contentText: draftText,
        aiModel: draftModel,
        note: draftNote,
        setAsCurrent: true,
      });
      setEditingContent(false);
    } catch (error) {
      onToast(error instanceof Error ? error.message : '保存失败');
    } finally {
      setSavingEdit(false);
    }
  };

  const startEditMeta = () => {
    setMetaModel(version.ai_model || '');
    setMetaLabel(version.version_label || '');
    setMetaNote(version.note || '');
    setMetaPrompt(version.prompt || '');
    setEditingMeta(true);
    setEditingContent(false);
  };

  const submitMeta = async () => {
    try {
      await onUpdateMeta({
        ai_model: metaModel,
        version_label: metaLabel,
        note: metaNote,
        prompt: metaPrompt,
      });
      setEditingMeta(false);
    } catch (error) {
      onToast(error instanceof Error ? error.message : '保存失败');
    }
  };

  const editAtTop = (start: () => void) => {
    start();
    requestAnimationFrame(() => viewport.current?.scrollTo(0, 0));
  };

  const hasContextDetails = Boolean(version.note || version.prompt);

  const renderDocHeader = (compact: boolean) => (
    <header
      className={compact ? 'doc-media-header' : 'doc-reading-header'}
      ref={compact ? undefined : headingRef}
    >
      <div className={compact ? 'doc-media-header-row' : undefined}>
        {editingTitle ? (
          <input
            ref={titleInputRef}
            className={`doc-reading-title-input ${compact ? 'is-compact' : ''}`}
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={() => void commitInlineTitle()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                skipCommitOnBlurRef.current = true;
                setTitleDraft(docTitle);
                setEditingTitle(false);
              }
            }}
          />
        ) : (
          <h1
            className={`doc-reading-title ${compact ? 'is-compact' : ''}`}
            onClick={startRenameTitle}
            title={isEn ? 'Click to rename document' : '点击可直接重命名文档'}
          >
            {docTitle}
          </h1>
        )}

        <div className={`doc-byline ${compact ? 'is-compact' : ''}`}>
          <span className="doc-byline-item">
            <span className="model-dot" style={{ background: getModelColor(version.ai_model) }} />
            <span>{version.ai_model}</span>
          </span>
          <span className="doc-byline-sep">·</span>
          <time className="doc-byline-item" dateTime={version.created_at} title={formatDateTime(version.created_at)}>
            {formatVersionTime(version.created_at, locale)}
          </time>
          {!compact && countLabel && (
            <>
              <span className="doc-byline-sep">·</span>
              <span className="doc-byline-item">{countLabel}</span>
            </>
          )}

          {onChangeDocStatus && (
            <>
              <span className="doc-byline-sep">·</span>
              <div className="popover-wrap" ref={statusWrapRef}>
                <button
                  type="button"
                  className={`doc-byline-btn ${statusMenuOpen ? 'active' : ''}`}
                  onClick={() => setStatusMenuOpen((v) => !v)}
                  title={isEn ? 'Change document status' : '切换文档状态'}
                >
                  <span className={docStatus === 'final' ? 'doc-byline-final' : ''}>{t(locale, docStatus)}</span>
                  <ChevronDown size={11} />
                </button>
                {statusMenuOpen && (
                  <div className={`popover-menu status-popover ${compact ? 'is-right' : ''}`}>
                    {(['iterating', 'final'] as DocStatus[]).map((st) => {
                      const isSelected = docStatus === st;
                      return (
                        <button
                          key={st}
                          type="button"
                          className={`popover-item ${isSelected ? 'selected' : ''}`}
                          onClick={async () => {
                            setStatusMenuOpen(false);
                            if (st === docStatus) return;
                            await onChangeDocStatus(st);
                          }}
                        >
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flex: 1 }}>
                            <span className="model-dot" style={{ background: STATUS_META[st].dot }} />
                            <span>{t(locale, st)}</span>
                          </span>
                          {isSelected && <Check size={12} style={{ color: 'var(--text-muted)' }} />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}

          {hasContextDetails && !editingMeta && (
            <>
              <span className="doc-byline-sep">·</span>
              <button
                type="button"
                className={`doc-byline-btn ${contextExpanded ? 'active' : ''}`}
                onClick={() => setContextExpanded((v) => !v)}
              >
                <span>{isEn ? 'Note' : '说明'}</span>
                {contextExpanded ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
              </button>
            </>
          )}

          {!isCurrentVersion && onJumpToCurrentVersion && (
            <>
              <span className="doc-byline-sep">·</span>
              <button
                type="button"
                className="doc-byline-link"
                onClick={onJumpToCurrentVersion}
              >
                {isEn ? 'Switch to Current' : '切回当前版'}
              </button>
            </>
          )}
        </div>
      </div>

      {contextExpanded && hasContextDetails && !editingMeta && (
        <div className="doc-byline-note">
          {version.note && (
            <div className="context-row">
              <span className="context-label">{isEn ? 'Note' : '说明'}</span>
              <span style={{ color: 'var(--text-primary)' }}>{version.note}</span>
            </div>
          )}
          {version.prompt && (
            <div className="context-row">
              <span className="context-label">Prompt</span>
              <span style={{ whiteSpace: 'pre-wrap' }}>{version.prompt}</span>
            </div>
          )}
        </div>
      )}
    </header>
  );

  return (
    <div className="preview-stage">
      <PreviewToolbar
        {...props}
        onChangePreviewFormat={
          props.onChangePreviewFormat
            ? (fmt) => {
                saveCurrentScrollNowRef.current?.();
                props.onChangePreviewFormat?.(fmt);
              }
            : undefined
        }
        renderedHtml={renderedHtml}
        rawMode={rawMode}
        editing={editingContent || editingMeta}
        onRenameDoc={onRenameDocTitle ? startRenameTitle : undefined}
        onToggleRaw={() => {
          saveCurrentScrollNowRef.current?.();
          setRawMode(!rawMode);
        }}
        onEditText={() => editAtTop(startInlineEdit)}
        onEditMeta={() => editAtTop(startEditMeta)}
        onTrack={() => setLiveTracking(true)}
      />

      {isMediaPreview && !editingContent && renderDocHeader(true)}

      <div className={`preview-scroll ${readingPdf ? 'reading-pdf' : ''}`} ref={viewport}>
        <div className="preview-inner">
          {liveTracking && !readingPdf && (
            <div
              className="context-card"
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '8px 12px',
                marginBottom: 14,
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12 }}>
                <span className="pulse-dot on" />
                已在本地程序打开此版本，按 <code>Ctrl + S</code> 保存后墨序将自动生成下一版本
              </span>
            </div>
          )}

          {editingMeta && (
            <div className="context-card" style={{ marginBottom: 20, gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: 12.5, color: 'var(--text-primary)' }}>编辑版本记录信息</strong>
                <button className="btn-icon" style={{ width: 24, height: 24 }} onClick={() => setEditingMeta(false)}>
                  <X size={13} />
                </button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 120px', gap: 8 }}>
                <input
                  className="input"
                  value={metaModel}
                  onChange={(e) => setMetaModel(e.target.value)}
                  placeholder="来源 AI（如 Claude / Gemini / ChatGPT）"
                />
                <input
                  className="input"
                  value={metaLabel}
                  onChange={(e) => setMetaLabel(e.target.value)}
                  placeholder="版本号 (v2)"
                />
              </div>
              <input
                className="input"
                value={metaNote}
                onChange={(e) => setMetaNote(e.target.value)}
                placeholder="一句话版本说明"
              />
              <textarea
                className="textarea"
                rows={2}
                value={metaPrompt}
                onChange={(e) => setMetaPrompt(e.target.value)}
                placeholder="生成该版本时使用的 Prompt（可选）"
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button className="btn-ghost" onClick={() => setEditingMeta(false)}>
                  取消
                </button>
                <button className="btn-solid" onClick={submitMeta}>
                  <Save size={13} />
                  保存修改
                </button>
              </div>
            </div>
          )}

          {/* Unified Editorial Document Heading + Single-Line Metadata Byline */}
          {!isMediaPreview && !editingContent && renderDocHeader(false)}

          {editingContent ? (
            <div className="inline-editor">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <div className="chip-group">
                  {PRESET_MODELS.map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`chip-btn ${draftModel === m ? 'active' : ''}`}
                      onClick={() => setDraftModel(m)}
                    >
                      <span className="model-dot" style={{ background: getModelColor(m) }} />
                      {m}
                    </button>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button className="btn-ghost" onClick={() => setEditingContent(false)}>
                    取消
                  </button>
                  <button className="btn-solid" disabled={savingEdit} onClick={submitInlineEdit}>
                    <Save size={13} />
                    {savingEdit ? '保存中...' : '存为新版本'}
                  </button>
                </div>
              </div>

              <input
                className="input"
                value={draftNote}
                onChange={(e) => setDraftNote(e.target.value)}
                placeholder="本次修改的一句话说明..."
              />

              <textarea
                className="editor-textarea"
                value={draftText}
                onChange={(e) => setDraftText(e.target.value)}
                autoFocus
              />
            </div>
          ) : viewingAttachedPdf ? (
            <iframe
              className="pdf-frame"
              src={getVersionPdfUrl(version.id)}
              title={`${version.file_name || version.version_label} (PDF)`}
            />
          ) : isImg ? (
            <div className="image-stage">
              <img
                src={getRawVersionUrl(version.id)}
                alt={version.file_name}
                style={{ width: `${zoom}%` }}
                onLoad={({ currentTarget: img }) => setDimensions(`${img.naturalWidth} × ${img.naturalHeight} px`)}
              />
              <div style={{ marginTop: 12, fontSize: 12, color: 'var(--text-muted)' }}>
                {version.file_name} · {formatBytes(version.file_size)}
              </div>
            </div>
          ) : isPdf ? (
            <iframe className="pdf-frame" src={getRawVersionUrl(version.id)} title={version.file_name} />
          ) : (isMd || hasRichHtml) && !rawMode && renderedHtml ? (
            <article
              className={`prose-content ${dedupLeadingH1 ? 'dedup-h1' : ''}`}
              onClick={(e) => handleProseCodeAction(e, onToast)}
              dangerouslySetInnerHTML={{ __html: renderedHtml }}
            />
          ) : version.content_text ? (
            <pre className="raw-text-box">{version.content_text}</pre>
          ) : (
            <div className="empty-state" style={{ padding: '64px 20px' }}>
              <div className="empty-title">该文件暂不支持直接在线预览正文</div>
              <div className="empty-desc">原始文件已完整归档在本地快照库中，可随时打开或另存为。</div>
              <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                {isElectronApp() && (
                  <button
                    className="btn-solid"
                    onClick={async () => {
                      await api.openVersionExternally(version.id, true);
                      onToast('已用本地程序打开，保存后自动记录新版本');
                    }}
                  >
                    <ExternalLink size={14} />
                    用本地程序打开
                  </button>
                )}
                <button
                  className="btn-outline"
                  onClick={async () => {
                    const ok = await api.downloadVersion(version.id);
                    if (ok) onToast('已另存原文件');
                  }}
                >
                  <Download size={14} />
                  另存 {version.file_name}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {isImg && !readingPdf && (
        <footer className="reading-footer">
          <div className="image-controls">
            <button className="btn-icon" title="缩小" disabled={zoom <= 25} onClick={() => setZoom(Math.max(25, zoom - 25))}>
              <Minus size={13} />
            </button>
            <button className="btn-ghost" title="适应宽度" onClick={() => setZoom(100)}>
              {zoom}%
            </button>
            <button className="btn-icon" title="放大" disabled={zoom >= 400} onClick={() => setZoom(Math.min(400, zoom + 25))}>
              <Plus size={13} />
            </button>
          </div>
          <span>{dimensions}</span>
        </footer>
      )}
    </div>
  );
}
