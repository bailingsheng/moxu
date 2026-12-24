import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Download, X, Save, ExternalLink, ChevronDown, ChevronUp, Minus, Plus, Check } from 'lucide-react';
import { PreviewToolbar, type DocumentMenuActions } from './PreviewToolbar';
import type { AppLocale, DocStatus, SendNameTemplate, VersionItem } from '../types';
import { api, getRawVersionUrl, getVersionPdfUrl, isElectronApp } from '../api';
import { renderMarkdownWithMath, renderRichHtmlWithMath } from '../mathRender';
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
  renameSignal?: number;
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
    renameSignal = 0,
    isCurrentVersion = true,
    onJumpToCurrentVersion,
    previewFormat,
    onStickyTitleChange,
    onOutlineChange,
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
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
  const statusWrapRef = useRef<HTMLDivElement>(null);

  const [editingMeta, setEditingMeta] = useState(false);
  const [metaModel, setMetaModel] = useState('');
  const [metaLabel, setMetaLabel] = useState('');
  const [metaNote, setMetaNote] = useState('');
  const [metaPrompt, setMetaPrompt] = useState('');
  const [liveTracking, setLiveTracking] = useState(false);
  const [contextExpanded, setContextExpanded] = useState(false);

  const [dedupLeadingH1, setDedupLeadingH1] = useState(false);
  const [countLabel, setCountLabel] = useState('');

  const extLower = (version.file_ext || '').toLowerCase();
  const isImg = isImageExt(version.file_ext);
  const isPdf = isPdfExt(version.file_ext);
  const isMd = isMarkdownExt(version.file_ext) || (!version.is_binary && !version.file_ext);
  const hasRichHtml = Boolean(version.rendered_html);
  const hasAttachedPdf = Boolean(version.pdf_blob_hash) && !isPdf;
  const viewingAttachedPdf = hasAttachedPdf && previewFormat === 'pdf';
  const readingPdf = viewingAttachedPdf || isPdf;
  const readingText = !readingPdf && !isImg && !editingContent && Boolean(version.content_text || version.rendered_html);

  const renderedHtml = useMemo(() => {
    if (hasRichHtml && version.rendered_html) {
      return renderRichHtmlWithMath(version.rendered_html);
    }
    if (isMd && version.content_text) {
      return renderMarkdownWithMath(version.content_text);
    }
    return '';
  }, [hasRichHtml, isMd, version.rendered_html, version.content_text]);

  useEffect(() => {
    setTitleDraft(docTitle);
  }, [docTitle]);

  useEffect(() => {
    if (renameSignal > 0 && !readingPdf && !isImg) {
      setTitleDraft(docTitle);
      setEditingTitle(true);
      requestAnimationFrame(() => {
        viewport.current?.scrollTo({ top: 0 });
        titleInputRef.current?.focus();
        titleInputRef.current?.select();
      });
    }
  }, [renameSignal, readingPdf, isImg, docTitle]);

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

  // Observe inline document heading so top window bar fades in sticky doc title once heading scrolls out of view
  useEffect(() => {
    if (readingPdf || isImg || editingContent) {
      onStickyTitleChange?.(true);
      return;
    }
    const root = viewport.current;
    const target = headingRef.current;
    if (!root || !target || typeof IntersectionObserver === 'undefined') {
      onStickyTitleChange?.(false);
      return;
    }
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
  }, [readingPdf, isImg, editingContent, version.id, onStickyTitleChange]);

  // Restore reading scroll position
  useLayoutEffect(() => {
    const pane = viewport.current;
    if (!pane || !readingText || editingMeta) return;
    const key = `moxu:reading:${version.id}:${rawMode ? 'raw' : 'rendered'}`;
    pane.scrollTop = Number(sessionStorage.getItem(key)) || 0;
    return () => {
      sessionStorage.setItem(key, String(pane.scrollTop));
    };
  }, [version.id, readingText, rawMode, editingMeta]);

  // Extract headings, dedup leading H1 (render-only), compute word/sheet/slide count, and report outline to shared right rail
  const activeIndexRef = useRef(0);
  const manualJumpUntilRef = useRef(0);
  const headingsRef = useRef<OutlineHeading[]>([]);
  const outlineLabelRef = useRef<string>(isEn ? 'Outline' : '目录');

  useLayoutEffect(() => {
    const pane = viewport.current;
    if (!pane || !readingText) {
      setDedupLeadingH1(false);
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

    // Render-only deduplication when the very first element in rendered prose is an <h1> matching docTitle
    let shouldDedup = false;
    if (article && !rawMode && !sheets && !slides) {
      const firstEl = article.firstElementChild;
      if (firstEl && firstEl.tagName === 'H1' && isDuplicateHeadingTitle(docTitle, firstEl.textContent || '')) {
        shouldDedup = true;
      }
    }
    setDedupLeadingH1(shouldDedup);

    const selector = sheets ? '.moxu-sheet-title' : slides ? '.moxu-slide-card' : 'h1,h2,h3';
    const allNodes = Array.from(article?.querySelectorAll<HTMLElement>(selector) ?? []);
    const visibleNodes = allNodes.filter((node) => {
      if (shouldDedup && node === article?.firstElementChild && node.tagName === 'H1') return false;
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
    activeIndexRef.current = 0;

    if (sheets) {
      setCountLabel(isEn ? `${extracted.length} sheets` : `${extracted.length} 张工作表`);
    } else if (slides) {
      setCountLabel(isEn ? `${extracted.length} slides` : `${extracted.length} 张幻灯片`);
    } else {
      const visible = article?.innerText ?? version.content_text ?? '';
      const chars = Array.from(visible.replace(/\s/g, '')).length;
      setCountLabel(isEn ? `${chars.toLocaleString('en-US')} chars` : `${chars.toLocaleString('zh-CN')} 字`);
    }

    const jumpTo = (targetIdx: number) => {
      const targetNode = visibleNodes[targetIdx];
      if (!targetNode) return;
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
      activeIndex: 0,
      jumpTo,
    });

    if (extracted.length === 0) return;

    const onScroll = () => {
      if (Date.now() < manualJumpUntilRef.current) return;
      const top = pane.getBoundingClientRect().top + 48;
      let current = 0;
      for (let i = 0; i < visibleNodes.length; i++) {
        if (visibleNodes[i].getBoundingClientRect().top <= top) {
          current = i;
        } else {
          break;
        }
      }
      if (current !== activeIndexRef.current) {
        activeIndexRef.current = current;
        onOutlineChange?.({
          headings: extracted,
          label: outlineLabel,
          activeIndex: current,
          jumpTo,
        });
      }
    };
    pane.addEventListener('scroll', onScroll, { passive: true });
    return () => pane.removeEventListener('scroll', onScroll);
  }, [version.id, readingText, rawMode, renderedHtml, docTitle, extLower, isEn, version.content_text, onOutlineChange]);

  const commitInlineTitle = async () => {
    setEditingTitle(false);
    const trimmed = titleDraft.trim();
    if (!trimmed || trimmed === docTitle) {
      setTitleDraft(docTitle);
      return;
    }
    await onRenameDocTitle?.(trimmed);
  };

  const startInlineEdit = () => {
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

  return (
    <div className="preview-stage">
      <PreviewToolbar
        {...props}
        renderedHtml={renderedHtml}
        rawMode={rawMode}
        editing={editingContent || editingMeta}
        onToggleRaw={() => setRawMode(!rawMode)}
        onEditText={() => editAtTop(startInlineEdit)}
        onEditMeta={() => editAtTop(startEditMeta)}
        onTrack={() => setLiveTracking(true)}
      />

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
          {!readingPdf && !isImg && !editingContent && (
            <header className="doc-reading-header" ref={headingRef}>
              {editingTitle ? (
                <input
                  ref={titleInputRef}
                  className="doc-reading-title-input"
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={() => void commitInlineTitle()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                    if (e.key === 'Escape') {
                      setTitleDraft(docTitle);
                      setEditingTitle(false);
                    }
                  }}
                />
              ) : (
                <h1
                  className="doc-reading-title"
                  onClick={() => {
                    if (!onRenameDocTitle) return;
                    setTitleDraft(docTitle);
                    setEditingTitle(true);
                    requestAnimationFrame(() => titleInputRef.current?.focus());
                  }}
                  title={isEn ? 'Click to rename document' : '点击可直接重命名文档'}
                >
                  {docTitle}
                </h1>
              )}

              <div className="doc-byline">
                <span className="doc-byline-item">
                  <span className="model-dot" style={{ background: getModelColor(version.ai_model) }} />
                  <span>{version.ai_model}</span>
                </span>
                <span className="doc-byline-sep">·</span>
                <time className="doc-byline-item" dateTime={version.created_at} title={formatDateTime(version.created_at)}>
                  {formatVersionTime(version.created_at, locale)}
                </time>
                {countLabel && (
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
                        <div className="popover-menu status-popover">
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
          )}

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
