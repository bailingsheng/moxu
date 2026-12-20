import React, { useEffect, useMemo, useState } from 'react';
import { Copy, ExternalLink, GitBranch, GripVertical, Star } from 'lucide-react';
import type { VersionItem } from '../types';
import { isElectronApp } from '../api';
import {
  buildVersionTreeOrder,
  formatBytes,
  formatDateTime,
  getModelColor,
  stripMarkdownPreview,
} from '../utils';

interface VersionRailProps {
  versions: VersionItem[];
  currentVersionId: string | null;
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

export const VersionRail: React.FC<VersionRailProps> = ({
  versions,
  currentVersionId,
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
  const [orderMode, setOrderMode] = useState<'tree' | 'time'>('tree');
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
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
        .map((v) => ({
          version: v,
          depth: 0,
          parentLabel: v.parent_version_id ? byId.get(v.parent_version_id)?.version_label || null : null,
          isBranch: v.version_label.includes('.'),
        }));
    }
    return buildVersionTreeOrder(versions);
  }, [versions, orderMode]);

  return (
    <aside className="version-rail">
      <div className="version-rail-header">
        <span className="version-rail-title">版本演进 ({versions.length})</span>
        <div className="segmented-mini" title="切换版本树顺序或时间倒序">
          <button className={orderMode === 'tree' ? 'active' : ''} onClick={() => setOrderMode('tree')}>
            版本序
          </button>
          <button className={orderMode === 'time' ? 'active' : ''} onClick={() => setOrderMode('time')}>
            时间序
          </button>
        </div>
      </div>

      <div className="version-rail-scroll">
        <div className="version-spine-list">
          {items.length > 1 && <div className="version-spine-track" />}

          {items.map(({ version: v, depth, parentLabel, isBranch }, idx) => {
            const isCurrent = v.id === currentVersionId;
            const isSelected = v.id === selectedVersionId;
            const showBranch = orderMode === 'tree' && depth > 0;
            const previewNote = v.note || stripMarkdownPreview(v.content_text).slice(0, 68) || v.file_name;
            const prevModel = idx > 0 ? (items[idx - 1].version.ai_model || '').trim() : '';
            const currModel = (v.ai_model || '').trim();
            const showModelName = idx === 0 || currModel !== prevModel;

            return (
              <div
                key={v.id}
                className="version-spine-row"
                style={{ paddingLeft: showBranch ? Math.min(depth, 2) * 16 : 0 }}
              >
                <div className="version-spine-gutter">
                  {showBranch && <span className="version-branch-elbow" />}
                  <span
                    className={`version-spine-dot ${isCurrent ? 'current' : ''} ${isSelected ? 'selected' : ''}`}
                  />
                </div>

                <div
                  className={`version-node ${isSelected ? 'active' : ''}`}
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
                      <span className={`ver-pill ${isCurrent ? 'current' : ''}`}>{v.version_label}</span>
                      {isCurrent && (
                        <span
                          style={{
                            fontSize: 10.5,
                            color: 'var(--gold)',
                            fontWeight: 500,
                            whiteSpace: 'nowrap',
                          }}
                        >
                          当前版
                        </span>
                      )}
                      {parentLabel && isBranch && (
                        <span className="version-branch-tag" title={`从 ${parentLabel} 分叉`}>
                          <GitBranch size={10} />
                          {parentLabel}
                        </span>
                      )}
                    </div>

                    <div
                      className={`version-node-actions ${isCurrent ? 'has-star' : ''}`}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        className={`tiny-icon-btn ${isCurrent ? 'starred' : ''}`}
                        onClick={() => onSetCurrentVersion(v.id)}
                        title={isCurrent ? '已是当前正式版' : '锁定为当前正式版'}
                      >
                        <Star size={12} fill={isCurrent ? 'currentColor' : 'none'} />
                      </button>
                    </div>
                  </div>

                  <div className="version-node-meta">
                    <span className="meta-pill" title={`来源 AI：${v.ai_model}`}>
                      <span className="model-dot" style={{ background: getModelColor(v.ai_model) }} />
                      {showModelName && <span>{v.ai_model}</span>}
                    </span>
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--text-muted)' }}>
                      {formatDateTime(v.created_at)}
                    </span>
                  </div>

                  {previewNote && <div className="version-node-note">{previewNote}</div>}

                  {Boolean(v.pdf_blob_hash) && (
                    <div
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
