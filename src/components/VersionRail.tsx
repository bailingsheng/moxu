import React, { useEffect, useMemo, useState } from 'react';
import {
  Copy,
  ExternalLink,
  GitBranch,
  GripVertical,
  LockKeyhole,
  LockKeyholeOpen,
  ArrowDownUp,
  PanelRightClose,
  Network,
  Columns2,
  GitFork,
  Pin,
} from 'lucide-react';
import type { AppLocale, VersionItem } from '../types';
import type { OutlineState } from './PreviewPane';
import { isElectronApp } from '../api';
import {
  buildVersionTreeOrder,
  formatBytes,
  formatDateTime,
  formatVersionTime,
  getModelColor,
  stripMarkdownPreview,
} from '../utils';

interface VersionRailProps {
  locale?: AppLocale;
  activeTab: 'versions' | 'outline';
  onTabChange: (tab: 'versions' | 'outline') => void;
  outline: OutlineState;
  versions: VersionItem[];
  currentVersionId: string | null;
  collectionFixedVersionId?: string | null;
  versionLocked: boolean;
  diffMode?: boolean;
  onCollapse: () => void;
  onAfterOutlineJump?: () => void;
  onCompare: (version?: VersionItem) => void;
  onOpenGraph: () => void;
  selectedVersionId: string | null;
  previewFormat?: 'source' | 'pdf';
  onSelectVersion: (id: string) => void;
  onSelectVersionPdf?: (id: string) => void;
  onOpenVersionExternally?: (ver: VersionItem) => void;
  onOpenVersionPdfExternally?: (verId: string) => void;
  onCopyVersionPdf?: (verId: string) => void;
  onDragOutVersion?: (verId: string) => void;
  onDragOutVersionPdf?: (verId: string) => void;
  onSetCurrentVersion: (id: string) => void;
}

function byNewest(a: VersionItem, b: VersionItem) {
  return Date.parse(b.created_at) - Date.parse(a.created_at) || b.version_number - a.version_number;
}

export const VersionRail: React.FC<VersionRailProps> = ({
  locale = 'zh-CN',
  activeTab,
  onTabChange,
  outline,
  versions,
  currentVersionId,
  collectionFixedVersionId = null,
  versionLocked,
  diffMode = false,
  onCollapse,
  onAfterOutlineJump,
  onCompare,
  onOpenGraph,
  selectedVersionId,
  previewFormat = 'source',
  onSelectVersion,
  onSelectVersionPdf,
  onOpenVersionExternally,
  onOpenVersionPdfExternally,
  onCopyVersionPdf,
  onDragOutVersion,
  onDragOutVersionPdf,
  onSetCurrentVersion,
}) => {
  const isEn = locale === 'en';
  const [orderMode, setOrderMode] = useState<'tree' | 'time'>(() =>
    localStorage.getItem('moxu_rail_order') === 'tree' ? 'tree' : 'time'
  );
  const desktop = isElectronApp();
  const [showDragHint, setShowDragHint] = useState<boolean>(() => {
    if (!desktop) return false;
    try {
      if (localStorage.getItem('moxu_rail_hint_used') === '1') return false;
      const seen = Number(localStorage.getItem('moxu_rail_hint_sessions') || '0');
      return seen < 3;
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (!desktop || !showDragHint) return;
    try {
      if (!sessionStorage.getItem('moxu_rail_hint_counted')) {
        const next = Number(localStorage.getItem('moxu_rail_hint_sessions') || '0') + 1;
        localStorage.setItem('moxu_rail_hint_sessions', String(next));
        sessionStorage.setItem('moxu_rail_hint_counted', '1');
      }
    } catch {
      // ignore storage errors
    }
  }, [desktop, showDragHint]);

  const markHintLearned = () => {
    if (!showDragHint) return;
    setShowDragHint(false);
    try {
      localStorage.setItem('moxu_rail_hint_used', '1');
    } catch {
      // ignore
    }
  };

  const items = useMemo(() => {
    if (orderMode === 'time') {
      const byId = new Map(versions.map((v) => [v.id, v]));
      return [...versions]
        .sort(byNewest)
        .map((v) => ({
          version: v,
          depth: 0,
          parentLabel: v.parent_version_id ? byId.get(v.parent_version_id)?.version_label || null : null,
          isBranch: v.version_label.includes('.'),
        }));
    }
    return buildVersionTreeOrder(versions);
  }, [versions, orderMode]);

  const newest = useMemo(
    () =>
      orderMode === 'time'
        ? items[0]?.version
        : versions.reduce<VersionItem | undefined>((best, v) => (!best || byNewest(v, best) < 0 ? v : best), undefined),
    [items, orderMode, versions]
  );

  const railRef = React.useRef<HTMLElement>(null);
  useEffect(() => {
    if (activeTab === 'versions') {
      railRef.current?.querySelector('.version-node.active')?.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedVersionId, orderMode, activeTab]);

  const effectiveTab = diffMode ? 'versions' : activeTab;

  return (
    <aside ref={railRef} className="version-rail" aria-label={isEn ? 'Versions & Outline' : '版本与目录'}>
      <div className="version-rail-header">
        <div className="rail-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={effectiveTab === 'versions'}
            className={`rail-tab-btn ${effectiveTab === 'versions' ? 'active' : ''}`}
            onClick={() => onTabChange('versions')}
          >
            <span>{isEn ? 'Versions' : '版本'}</span>
            {versions.length > 0 && <span className="rail-tab-count">{versions.length}</span>}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={effectiveTab === 'outline'}
            disabled={diffMode}
            className={`rail-tab-btn ${effectiveTab === 'outline' ? 'active' : ''}`}
            onClick={() => onTabChange('outline')}
          >
            <span>{outline.label || (isEn ? 'Outline' : '目录')}</span>
          </button>
        </div>

        <div className="rail-header-tools">
          {effectiveTab === 'versions' && versions.length > 1 && (
            <button
              className="btn-icon"
              title={
                orderMode === 'time'
                  ? isEn
                    ? 'Newest first · Switch to tree'
                    : '最新在上 · 切换版本树'
                  : isEn
                    ? 'Branch tree · Switch to newest first'
                    : '版本树 · 切换时间倒序'
              }
              onClick={() => {
                const next = orderMode === 'time' ? 'tree' : 'time';
                setOrderMode(next);
                localStorage.setItem('moxu_rail_order', next);
              }}
            >
              {orderMode === 'time' ? <ArrowDownUp size={14} /> : <Network size={14} />}
            </button>
          )}
          <button className="btn-icon" title={isEn ? 'Collapse side panel' : '收起右栏'} onClick={onCollapse}>
            <PanelRightClose size={15} />
          </button>
        </div>
      </div>

      {effectiveTab === 'outline' ? (
        <div className="version-rail-scroll rail-outline-scroll">
          {outline.headings.length === 0 ? (
            <div className="rail-outline-empty">
              {isEn ? 'No headings detected in this document.' : '当前文档未识别到章节标题。'}
            </div>
          ) : (
            <nav className="rail-outline-list" aria-label={outline.label}>
              {outline.headings.map((h) => (
                <button
                  key={`${h.index}-${h.label}`}
                  type="button"
                  className={`rail-outline-item level-${Math.min(3, Math.max(1, h.level))} ${
                    outline.activeIndex === h.index ? 'active' : ''
                  }`}
                  title={h.label}
                  onClick={() => {
                    outline.jumpTo(h.index);
                    onAfterOutlineJump?.();
                  }}
                >
                  {h.label}
                </button>
              ))}
            </nav>
          )}
        </div>
      ) : (
        <div className="version-rail-scroll">
          <div className="version-spine-list">
            {items.map(({ version: v, depth, parentLabel, isBranch }) => {
              const isCurrent = v.id === currentVersionId;
              const locked = isCurrent && versionLocked;
              const isLatest = v.id === newest?.id;
              const isFixed = Boolean(collectionFixedVersionId && v.id === collectionFixedVersionId);
              const isSelected = v.id === selectedVersionId;
              const showBranch = orderMode === 'tree' && depth > 0;
              const previewNote =
                v.note || stripMarkdownPreview(v.content_text.slice(0, 512)).slice(0, 68) || v.file_name;

              const stateBadge = locked
                ? null
                : isCurrent
                  ? isEn
                    ? 'Current'
                    : '当前版'
                  : isLatest
                    ? isEn
                      ? 'Latest'
                      : '最新'
                    : null;

              return (
                <div
                  key={v.id}
                  className="version-spine-row"
                  style={
                    {
                      '--indent': `${showBranch ? Math.min(depth, 2) * 14 : 0}px`,
                      paddingLeft: 'var(--indent)',
                    } as React.CSSProperties
                  }
                >
                  <div className="version-spine-gutter">
                    {showBranch && <span className="version-branch-elbow" />}
                    <span
                      className={`version-spine-dot ${isCurrent || isLatest ? 'current' : ''} ${
                        isSelected ? 'selected' : ''
                      }`}
                    />
                  </div>

                  <div
                    className={`version-node ${isSelected ? 'active' : ''}`}
                    tabIndex={0}
                    aria-current={isSelected ? 'true' : undefined}
                    aria-label={`预览 ${v.version_label}`}
                    onKeyDown={(e) => {
                      if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault();
                        onSelectVersion(v.id);
                      }
                    }}
                    draggable={desktop}
                    onDragStart={(e) => {
                      if (!desktop || !onDragOutVersion) return;
                      e.preventDefault();
                      markHintLearned();
                      onDragOutVersion(v.id);
                    }}
                    onClick={() => onSelectVersion(v.id)}
                    onDoubleClick={() => {
                      if (desktop && onOpenVersionExternally) {
                        markHintLearned();
                        onOpenVersionExternally(v);
                      }
                    }}
                    title={desktop ? '单击预览 · 双击打开 · 按住拖出可直接发微信/提交网页' : undefined}
                  >
                    <div className="version-node-top">
                      <div className="version-node-left">
                        <span className="version-id" title={v.version_label}>
                          {v.version_label}
                        </span>
                        {stateBadge && <span className="version-state">{stateBadge}</span>}
                        {isFixed && (
                          <span className="version-fixed-chip" title={isEn ? 'Fixed in current collection' : '当前资料集固定版'}>
                            <Pin size={9.5} />
                            {isEn ? 'Fixed' : '固定'}
                          </span>
                        )}
                        {parentLabel && isBranch && (
                          <span className="version-branch-tag" title={`从 ${parentLabel} 分叉`}>
                            <GitBranch size={10} />
                            {parentLabel}
                          </span>
                        )}
                      </div>

                      <button
                        className={`version-lock ${locked ? 'locked' : ''}`}
                        aria-pressed={locked}
                        title={locked ? '解除锁定' : '锁定为当前正式版'}
                        onDoubleClick={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSetCurrentVersion(v.id);
                        }}
                      >
                        {locked ? (
                          <>
                            <LockKeyhole size={11.5} />
                            {isEn ? 'Locked' : '已锁定'}
                          </>
                        ) : (
                          <LockKeyholeOpen size={12.5} />
                        )}
                      </button>
                    </div>

                    <div className="version-node-meta">
                      <span className="model-dot" style={{ background: getModelColor(v.ai_model) }} />
                      <span title={v.ai_model}>{v.ai_model}</span>
                      <time dateTime={v.created_at} title={formatDateTime(v.created_at)}>
                        · {formatVersionTime(v.created_at, locale)}
                      </time>
                    </div>

                    {previewNote && (
                      <div className="version-node-note" title={previewNote}>
                        {previewNote}
                      </div>
                    )}

                    {parentLabel && (
                      <button
                        className="compare-parent"
                        title={`与 ${parentLabel} 对比`}
                        onDoubleClick={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          onCompare(v);
                        }}
                      >
                        {isEn ? 'View Diff' : '查看差异'}
                      </button>
                    )}

                    {Boolean(v.pdf_blob_hash) && (
                      <div
                        role="button"
                        tabIndex={0}
                        aria-label={`预览 ${v.version_label} 附属 PDF`}
                        onKeyDown={(event) => {
                          if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                            event.preventDefault();
                            onSelectVersionPdf?.(v.id);
                          }
                        }}
                        className={`version-pdf-strip ${isSelected && previewFormat === 'pdf' ? 'active' : ''}`}
                        draggable={desktop}
                        onDragStart={(e) => {
                          e.stopPropagation();
                          if (!desktop || !onDragOutVersionPdf) return;
                          e.preventDefault();
                          markHintLearned();
                          onDragOutVersionPdf(v.id);
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectVersionPdf?.(v.id);
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          if (desktop) onOpenVersionPdfExternally?.(v.id);
                        }}
                        title={
                          desktop
                            ? '单击预览 PDF · 双击打开打印 · 按住拖出直发微信'
                            : '单击预览已生成的 PDF'
                        }
                      >
                        <span className="version-pdf-label">
                          <GripVertical size={10.5} className="version-pdf-grip" />
                          <span>PDF</span>
                          {v.pdf_size ? <span className="version-pdf-size">· {formatBytes(v.pdf_size)}</span> : null}
                        </span>
                        {desktop && (
                          <span className="version-pdf-actions" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              className="tiny-icon-btn"
                              onClick={() => onCopyVersionPdf?.(v.id)}
                              title="复制 PDF 文件（切微信 Ctrl+V 直接发送）"
                            >
                              <Copy size={11} />
                            </button>
                            <button
                              type="button"
                              className="tiny-icon-btn"
                              onClick={() => onOpenVersionPdfExternally?.(v.id)}
                              title="用本地 PDF 软件打开 / 打印"
                            >
                              <ExternalLink size={11} />
                            </button>
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {desktop && showDragHint && effectiveTab === 'versions' && (
        <div className="rail-drag-hint">双击打开 · 按住拖出可发微信/交作业</div>
      )}

      <footer className="rail-footer-actions">
        <button
          type="button"
          className={`btn-ghost rail-footer-btn ${diffMode ? 'active' : ''}`}
          disabled={versions.length < 2}
          onClick={() => onCompare()}
          title={
            versions.length < 2
              ? isEn
                ? 'Needs at least 2 versions to compare'
                : '至少需要 2 个版本才可对比'
              : isEn
                ? 'Compare versions'
                : '对比任意两个版本差异'
          }
        >
          <Columns2 size={14} />
          <span>{isEn ? 'Compare' : '对比'}</span>
        </button>
        <button
          type="button"
          className="btn-ghost rail-footer-btn"
          onClick={onOpenGraph}
          title={isEn ? 'Evolution graph' : '查看单文档演进脉络图'}
        >
          <GitFork size={14} />
          <span>{isEn ? 'Graph' : '脉络图'}</span>
        </button>
      </footer>
    </aside>
  );
};
