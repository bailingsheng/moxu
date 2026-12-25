import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  GitBranch,
  Maximize2,
  Star,
  X,
  ZoomIn,
  ZoomOut,
  GripVertical,
} from 'lucide-react';
import type { VersionItem } from '../types';
import { computeVersionGraphLayout, type GraphLayoutMode } from '../../shared/graphLayout';
import { isElectronApp } from '../api';
import { formatBytes, formatDateTime, getModelColor, stripMarkdownPreview } from '../utils';

interface GraphViewProps {
  versions: VersionItem[];
  currentVersionId: string | null;
  versionLocked: boolean;
  selectedVersionId: string | null;
  onOpenVersion: (verId: string) => void;
  onSetCurrentVersion: (verId: string) => void;
  onComparePair: (leftId: string, rightId: string) => void;
  onDragOutVersion?: (verId: string) => void;
  onClose: () => void;
}

export const GraphView: React.FC<GraphViewProps> = ({
  versions,
  currentVersionId,
  versionLocked,
  selectedVersionId,
  onOpenVersion,
  onSetCurrentVersion,
  onComparePair,
  onDragOutVersion,
  onClose,
}) => {
  const [layoutMode, setLayoutMode] = useState<GraphLayoutMode>('ai-lanes');
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [comparePick, setComparePick] = useState<string[]>([]);
  const [panning, setPanning] = useState(false);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const panStartRef = useRef<{ mx: number; my: number; px: number; py: number } | null>(null);
  const desktop = isElectronApp();

  const layout = useMemo(
    () => computeVersionGraphLayout(versions, layoutMode),
    [versions, layoutMode]
  );

  // Highlight ancestry chain leading to the current starred version
  const activePathEdges = useMemo(() => {
    const byId = new Map(versions.map((v) => [v.id, v]));
    const edgeSet = new Set<string>();
    let cur = currentVersionId ? byId.get(currentVersionId) : null;
    const guard = new Set<string>();
    while (cur && cur.parent_version_id && !guard.has(cur.id)) {
      guard.add(cur.id);
      edgeSet.add(`${cur.parent_version_id}->${cur.id}`);
      cur = byId.get(cur.parent_version_id) || null;
    }
    return edgeSet;
  }, [versions, currentVersionId]);

  const toggleComparePick = (verId: string) => {
    setComparePick((prev) => {
      if (prev.includes(verId)) return prev.filter((id) => id !== verId);
      if (prev.length >= 2) return [prev[1], verId];
      return [...prev, verId];
    });
  };

  const resetCamera = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const fitToView = () => {
    const vp = viewportRef.current;
    if (!vp || layout.width <= 0 || layout.height <= 0) {
      resetCamera();
      return;
    }
    const vw = vp.clientWidth - 28;
    const vh = vp.clientHeight - 28;
    const nextZoom = Math.min(1, Math.max(0.45, Math.min(vw / layout.width, vh / layout.height)));
    setZoom(Number(nextZoom.toFixed(2)));
    setPan({ x: 0, y: 0 });
  };

  const onCanvasMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('.graph-node')) return;
    setPanning(true);
    panStartRef.current = { mx: e.clientX, my: e.clientY, px: pan.x, py: pan.y };
  };

  const onCanvasMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!panning || !panStartRef.current) return;
    const dx = e.clientX - panStartRef.current.mx;
    const dy = e.clientY - panStartRef.current.my;
    setPan({ x: panStartRef.current.px + dx, y: panStartRef.current.py + dy });
  };

  const onCanvasMouseUp = () => {
    setPanning(false);
    panStartRef.current = null;
  };

  const onCanvasWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const delta = e.deltaY > 0 ? -0.08 : 0.08;
      setZoom((z) => Math.max(0.55, Math.min(1.45, Number((z + delta).toFixed(2)))));
    }
  };

  return (
    <div className="graph-stage">
      <div className="graph-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div className="segmented-mini" title="切换按 AI 泳道或按分支树排布">
            <button
              className={layoutMode === 'ai-lanes' ? 'active' : ''}
              onClick={() => {
                setLayoutMode('ai-lanes');
                resetCamera();
              }}
            >
              按 AI 泳道
            </button>
            <button
              className={layoutMode === 'branch-tree' ? 'active' : ''}
              onClick={() => {
                setLayoutMode('branch-tree');
                resetCamera();
              }}
            >
              按分支树
            </button>
          </div>

          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            共 {versions.length} 个版本 · 双击节点阅读 · 勾选两版直接对比
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {comparePick.length === 2 && (
            <button
              className="btn-solid"
              style={{ height: 28, fontSize: 12 }}
              onClick={() => onComparePair(comparePick[0], comparePick[1])}
            >
              <ArrowLeftRight size={12.5} />
              对比选中 2 版
            </button>
          )}
          {comparePick.length === 1 && (
            <span style={{ fontSize: 12, color: 'var(--gold)' }}>
              已选 1 版，再选 1 版即可对比
            </span>
          )}

          <div className="segmented-mini" style={{ alignItems: 'center' }}>
            <button
              onClick={() => setZoom((z) => Math.max(0.45, Number((z - 0.1).toFixed(2))))}
              title="缩小"
            >
              <ZoomOut size={12} />
            </button>
            <button onClick={resetCamera} title="重置为 100%">
              {Math.round(zoom * 100)}%
            </button>
            <button
              onClick={() => setZoom((z) => Math.min(1.45, Number((z + 0.1).toFixed(2))))}
              title="放大"
            >
              <ZoomIn size={12} />
            </button>
            <button onClick={fitToView} title="适应视图（完整展示所有版本）">
              <Maximize2 size={11} />
            </button>
          </div>

          <button className="btn-ghost" onClick={onClose}>
            <X size={14} />
            退出脉络图
          </button>
        </div>
      </div>

      <div
        ref={viewportRef}
        className={`graph-viewport ${panning ? 'panning' : ''}`}
        onMouseDown={onCanvasMouseDown}
        onMouseMove={onCanvasMouseMove}
        onMouseUp={onCanvasMouseUp}
        onMouseLeave={onCanvasMouseUp}
        onWheel={onCanvasWheel}
      >
        <div
          className="graph-world"
          style={{
            width: layout.width,
            height: layout.height,
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: '0 0',
          }}
        >
          {/* Horizontal AI Swimlanes */}
          {layoutMode === 'ai-lanes' &&
            layout.lanes.map((lane) => (
              <div
                key={lane.label}
                className="graph-lane"
                style={{ top: lane.y, height: lane.height, width: Math.max(layout.width - 24, 620) }}
              >
                <div className="graph-lane-label">
                  <span className="model-dot" style={{ background: getModelColor(lane.label) }} />
                  <span>{lane.label}</span>
                </div>
              </div>
            ))}

          {/* SVG Cubic Bézier Edges */}
          <svg
            className="graph-edges-svg"
            width={layout.width}
            height={layout.height}
            viewBox={`0 0 ${layout.width} ${layout.height}`}
          >
            <defs>
              <marker
                id="moxu-arrow"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="5.5"
                markerHeight="5.5"
                orient="auto-start-reverse"
              >
                <path d="M 1 1.5 L 8.5 5 L 1 8.5" fill="none" stroke="var(--spine-line)" strokeWidth="1.8" />
              </marker>
              <marker
                id="moxu-arrow-active"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="5.5"
                markerHeight="5.5"
                orient="auto-start-reverse"
              >
                <path d="M 1 1.5 L 8.5 5 L 1 8.5" fill="none" stroke="var(--gold)" strokeWidth="1.8" />
              </marker>
            </defs>

            {layout.edges.map((e) => {
              const dx = Math.max(36, (e.x2 - e.x1) * 0.48);
              const d = `M ${e.x1} ${e.y1} C ${e.x1 + dx} ${e.y1}, ${e.x2 - dx} ${e.y2}, ${e.x2 - 2} ${e.y2}`;
              const isHighlighted = activePathEdges.has(e.id);
              return (
                <path
                  key={e.id}
                  d={d}
                  fill="none"
                  stroke={isHighlighted ? 'var(--gold)' : 'var(--spine-line)'}
                  strokeWidth={isHighlighted ? 2 : 1.5}
                  strokeDasharray={e.isBranchEdge && !isHighlighted ? '4 3' : undefined}
                  markerEnd={isHighlighted ? 'url(#moxu-arrow-active)' : 'url(#moxu-arrow)'}
                />
              );
            })}
          </svg>

          {/* Version Node Cards */}
          {layout.nodes.map((node) => {
            const v = node.version;
            const isCurrent = v.id === currentVersionId;
            const isSelected = v.id === selectedVersionId;
            const isPicked = comparePick.includes(v.id);
            const summary = v.note || stripMarkdownPreview(v.content_text).slice(0, 62) || v.file_name;

            return (
              <div
                key={v.id}
                className={`graph-node ${isCurrent ? 'current' : ''} ${isSelected ? 'selected' : ''} ${isPicked ? 'picked' : ''}`}
                style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
                draggable={desktop}
                onDragStart={(e) => {
                  if (!desktop || !onDragOutVersion) return;
                  e.preventDefault();
                  onDragOutVersion(v.id);
                }}
                onDoubleClick={() => onOpenVersion(v.id)}
              >
                <div className="graph-node-head">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                    <span className={`ver-pill ${isCurrent ? 'current' : ''}`}>{v.version_label}</span>
                    {isCurrent && (
                      <span style={{ fontSize: 10.5, color: 'var(--gold)', fontWeight: 500 }}>{versionLocked ? '已锁定' : '当前版'}</span>
                    )}
                    {node.isBranch && (
                      <GitBranch size={10.5} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                    )}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                    {versions.length >= 2 && (
                      <button
                        type="button"
                        className={`graph-pick-btn ${isPicked ? 'active' : ''}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleComparePick(v.id);
                        }}
                        title="选中用于对比 Diff"
                      >
                        {isPicked ? '已选' : '对比'}
                      </button>
                    )}
                    <button
                      type="button"
                      className={`tiny-icon-btn ${isCurrent ? 'starred' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSetCurrentVersion(v.id);
                      }}
                      title={isCurrent && versionLocked ? '解除版本锁定' : '锁定为当前正式版'}
                    >
                      <Star size={11.5} fill={isCurrent && versionLocked ? 'currentColor' : 'none'} />
                    </button>
                  </div>
                </div>

                <div className="graph-node-meta">
                  <span className="meta-pill">
                    <span className="model-dot" style={{ background: getModelColor(v.ai_model) }} />
                    <span>{v.ai_model}</span>
                  </span>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--text-muted)' }}>
                    {formatDateTime(v.created_at)}
                  </span>
                </div>

                <div className="graph-node-note">{summary}</div>

                <div className="graph-node-foot">
                  <span
                    style={{
                      fontFamily: 'var(--font-mono)',
                      fontSize: 10.5,
                      color: 'var(--text-muted)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 2,
                    }}
                    title={desktop ? '按住节点直接拖出到微信 / 邮箱 / 桌面' : undefined}
                  >
                    {desktop && <GripVertical size={10} style={{ opacity: 0.55 }} />}
                    {v.file_ext || '.md'} · {formatBytes(v.file_size)}
                  </span>
                  <button
                    type="button"
                    className="sample-banner-btn"
                    style={{ fontSize: 11, padding: '1px 5px' }}
                    onClick={() => onOpenVersion(v.id)}
                  >
                    阅读
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
