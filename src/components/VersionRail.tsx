import React, { useMemo, useState } from 'react';
import { GitBranch, Star, ArrowLeftRight, CornerDownRight, ExternalLink } from 'lucide-react';
import type { VersionItem } from '../types';
import { isElectronApp } from '../api';
import {
  buildVersionTreeOrder,
  formatDateTime,
  getModelColor,
  stripMarkdownPreview,
} from '../utils';

interface VersionRailProps {
  versions: VersionItem[];
  currentVersionId: string | null;
  selectedVersionId: string | null;
  onSelectVersion: (id: string) => void;
  onOpenVersionExternally?: (ver: VersionItem) => void;
  onSetCurrentVersion: (id: string) => void;
  onBranchFromVersion: (ver: VersionItem) => void;
  onCompareVersion: (ver: VersionItem) => void;
}

export const VersionRail: React.FC<VersionRailProps> = ({
  versions,
  currentVersionId,
  selectedVersionId,
  onSelectVersion,
  onOpenVersionExternally,
  onSetCurrentVersion,
  onBranchFromVersion,
  onCompareVersion,
}) => {
  const [orderMode, setOrderMode] = useState<'tree' | 'time'>('tree');
  const desktop = isElectronApp();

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
        {items.map(({ version: v, depth, parentLabel, isBranch }) => {
          const isCurrent = v.id === currentVersionId;
          const isSelected = v.id === selectedVersionId;
          const previewNote = v.note || stripMarkdownPreview(v.content_text).slice(0, 68) || v.file_name;

          return (
            <div
              key={v.id}
              className={`version-node ${isSelected ? 'active' : ''}`}
              style={{
                marginLeft: orderMode === 'tree' ? depth * 14 : 0,
                borderLeft:
                  orderMode === 'tree' && depth > 0 ? '2px solid var(--border-strong)' : undefined,
              }}
              onClick={() => onSelectVersion(v.id)}
              onDoubleClick={() => {
                if (desktop && onOpenVersionExternally) {
                  onOpenVersionExternally(v);
                }
              }}
              title={desktop ? '单击预览 · 双击直接用本地软件打开原文件' : undefined}
            >
              <div className="version-node-top">
                <div className="version-node-left">
                  {orderMode === 'tree' && depth > 0 && (
                    <CornerDownRight size={11} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                  )}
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

                <div className="version-node-actions" onClick={(e) => e.stopPropagation()}>
                  {desktop && onOpenVersionExternally && (
                    <button
                      className="tiny-icon-btn"
                      onClick={() => onOpenVersionExternally(v)}
                      title={`直接打开 ${v.file_name || v.version_label}（保存自动生成新版）`}
                    >
                      <ExternalLink size={12} />
                    </button>
                  )}
                  <button
                    className={`tiny-icon-btn ${isCurrent ? 'starred' : ''}`}
                    onClick={() => onSetCurrentVersion(v.id)}
                    title={isCurrent ? '已是当前正式版' : '锁定为当前正式版'}
                  >
                    <Star size={12} fill={isCurrent ? 'currentColor' : 'none'} />
                  </button>
                  <button
                    className="tiny-icon-btn"
                    onClick={() => onBranchFromVersion(v)}
                    title={`基于 ${v.version_label} 新建分支版本`}
                  >
                    <GitBranch size={12} />
                  </button>
                  {versions.length >= 2 && (
                    <button
                      className="tiny-icon-btn"
                      onClick={() => onCompareVersion(v)}
                      title={`将 ${v.version_label} 加入对比`}
                    >
                      <ArrowLeftRight size={12} />
                    </button>
                  )}
                </div>
              </div>

              <div className="version-node-meta">
                <span className="meta-pill">
                  <span className="model-dot" style={{ background: getModelColor(v.ai_model) }} />
                  <span>{v.ai_model}</span>
                </span>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--text-muted)' }}>
                  {formatDateTime(v.created_at)}
                </span>
              </div>

              {previewNote && <div className="version-node-note">{previewNote}</div>}
            </div>
          );
        })}
      </div>

      {desktop && (
        <div
          style={{
            padding: '7px 12px',
            borderTop: '1px solid var(--border-subtle)',
            fontSize: 11,
            color: 'var(--text-muted)',
            textAlign: 'center',
          }}
        >
          双击任意版本可直接打开原文件
        </div>
      )}
    </aside>
  );
};
