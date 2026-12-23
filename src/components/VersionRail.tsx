import React, { useEffect, useMemo, useState } from 'react';
import { Copy, ExternalLink, GitBranch, GripVertical, LockKeyhole, LockKeyholeOpen, ArrowDownUp, ChevronsRight, Network } from 'lucide-react';
import type { AppLocale, VersionItem } from '../types';
import { isElectronApp } from '../api';
import {
  buildVersionTreeOrder,
  formatBytes,
  formatDateTime,
  formatShortClock,
  stripMarkdownPreview,
} from '../utils';

interface VersionRailProps {
  locale?: AppLocale;
  versions: VersionItem[];
  currentVersionId: string | null;
  versionLocked: boolean;
  onCollapse: () => void;
  onCompare: (version: VersionItem) => void;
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
  versions,
  currentVersionId,
  versionLocked,
  onCollapse,
  onCompare,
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

  const newest = useMemo(() => orderMode === 'time' ? items[0]?.version
    : versions.reduce<VersionItem | undefined>((best, v) =>
        !best || byNewest(v, best) < 0 ? v : best, undefined),
  [items, orderMode, versions]);
  const railRef = React.useRef<HTMLElement>(null);
  useEffect(() => {
    railRef.current?.querySelector('.version-node.active')?.scrollIntoView({ block: 'nearest' });
  }, [selectedVersionId, orderMode]);

  return (
    <aside ref={railRef} className="version-rail" aria-label={isEn ? 'Version Timeline' : '版本演进'}>
      <div className="version-rail-header">
        <span className="version-rail-title" title={isEn ? `${versions.length} versions` : `共 ${versions.length} 个版本`}>
          {isEn ? 'Versions' : '版本演进'}
        </span>
        <button className="btn-icon" title={orderMode === 'time' ? (isEn ? 'Newest first · Switch to tree' : '最新在上 · 切换版本树') : (isEn ? 'Branch tree · Switch to newest first' : '版本树 · 切换时间倒序')}
          onClick={() => {
            const next = orderMode === 'time' ? 'tree' : 'time';
            setOrderMode(next);
            localStorage.setItem('moxu_rail_order', next);
          }}>
          {orderMode === 'time' ? <ArrowDownUp size={15} /> : <Network size={15} />}
        </button>
        <button className="btn-icon" title={isEn ? 'Collapse versions' : '收起版本演进栏'} onClick={onCollapse}>
          <ChevronsRight size={16} />
        </button>
      </div>

      <div className="version-rail-scroll">
        <div className="version-spine-list">
          {items.map(({ version: v, depth, parentLabel, isBranch }) => {
            const isCurrent = v.id === currentVersionId;
            const locked = isCurrent && versionLocked;
            const isLatest = v.id === newest?.id;
            const isSelected = v.id === selectedVersionId;
            const showBranch = orderMode === 'tree' && depth > 0;
            const previewNote = v.note || stripMarkdownPreview(v.content_text.slice(0, 512)).slice(0, 68) || v.file_name;
            return (
              <div
                key={v.id}
                className="version-spine-row"
                style={{ '--indent': `${showBranch ? Math.min(depth, 2) * 14 : 0}px`, paddingLeft: 'var(--indent)' } as React.CSSProperties}
              >
                <div className="version-spine-gutter">
                  {showBranch && <span className="version-branch-elbow" />}
                  <span
                    className={`version-spine-dot ${isLatest ? 'current' : ''} ${isSelected ? 'selected' : ''}`}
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
                      <span className="version-id" title={v.version_label}>{v.version_label}</span>
                      {!locked && (isLatest || isCurrent) && (
                        <span className="version-state">{isLatest ? (isEn ? 'Latest' : '最新') : (isEn ? 'Current' : '当前版')}</span>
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
                      onClick={(e) => { e.stopPropagation(); onSetCurrentVersion(v.id); }}
                    >
                      {locked ? <><LockKeyhole size={12} />已锁定</> : <LockKeyholeOpen size={13} />}
                    </button>
                  </div>

                  <div className="version-node-meta">
                    <span title={v.ai_model}>{v.ai_model}</span>
                    <time dateTime={v.created_at} title={formatDateTime(v.created_at)}>· {formatShortClock(v.created_at)}</time>
                  </div>

                  {previewNote && <div className="version-node-note" title={previewNote}>{previewNote}</div>}

                  {parentLabel && (
                    <button className="compare-parent" title={`与 ${parentLabel} 对比`}
                      onDoubleClick={(e) => e.stopPropagation()}
                      onClick={(e) => { e.stopPropagation(); onCompare(v); }}>
                      查看差异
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

      {desktop && showDragHint && (
        <div
          style={{
            padding: '7px 12px',
            fontSize: 11,
            color: 'var(--text-muted)',
            textAlign: 'center',
            opacity: 0.75,
          }}
        >
          双击打开 · 按住拖出可发微信/交作业
        </div>
      )}
    </aside>
  );
};
