import React, { useMemo } from 'react';
import { Search, X, Pin, FileText } from 'lucide-react';
import type { DocumentSummary, TimelineItem } from '../types';
import type { NavView } from './Sidebar';
import {
  formatRelativeTime,
  formatShortClock,
  getDateGroupLabel,
  getModelColor,
  STATUS_META,
} from '../utils';

interface ListColumnProps {
  view: NavView;
  documents: DocumentSummary[];
  timeline: TimelineItem[];
  selectedDocId: string | null;
  selectedVersionId: string | null;
  searchText: string;
  onSearchTextChange: (q: string) => void;
  filterModel: string;
  filterStatus: string;
  filterCategory: string;
  onClearFilters: () => void;
  sampleCount: number;
  onClearSamples: () => void;
  onSelectDocument: (docId: string) => void;
  onSelectTimelineItem: (item: TimelineItem) => void;
}

function getOrderedAiModels(doc: DocumentSummary): string[] {
  if (doc.ai_models && doc.ai_models.length > 0) {
    return doc.ai_models;
  }
  const latest = (doc.latest_ai_model || doc.current_ai_model || '未指定').trim() || '未指定';
  return [latest];
}

export const ListColumn: React.FC<ListColumnProps> = ({
  view,
  documents,
  selectedDocId,
  searchText,
  onSearchTextChange,
  filterModel,
  filterStatus,
  filterCategory,
  onClearFilters,
  sampleCount,
  onClearSamples,
  onSelectDocument,
}) => {
  const titleMap: Record<NavView, string> = {
    timeline: '时间流',
    documents: '全部文档',
    final: '已定稿',
  };

  const hasFilters = Boolean(filterModel || filterStatus || filterCategory);

  // Deduplicated chronological document timeline: each document appears once at its latest edit time
  const groupedTimelineDocs = useMemo(() => {
    const sorted = [...documents].sort((a, b) => {
      const ta = new Date(a.latest_created_at || a.updated_at).getTime();
      const tb = new Date(b.latest_created_at || b.updated_at).getTime();
      return tb - ta;
    });

    const groups: { label: string; items: DocumentSummary[] }[] = [];
    for (const doc of sorted) {
      const ts = doc.latest_created_at || doc.updated_at;
      const label = getDateGroupLabel(ts);
      const last = groups[groups.length - 1];
      if (!last || last.label !== label) {
        groups.push({ label, items: [doc] });
      } else {
        last.items.push(doc);
      }
    }
    return groups;
  }, [documents]);

  const countText = `${documents.length} 篇文档`;

  const renderDocCard = (doc: DocumentSummary, mode: 'timeline' | 'list') => {
    const isActive = selectedDocId === doc.id;
    const ts = doc.latest_created_at || doc.updated_at;
    const models = getOrderedAiModels(doc);
    const lastModel = models[models.length - 1];
    const fileExt = doc.latest_file_ext || doc.current_file_ext || '';
    const aiTooltip =
      models.length > 1
        ? `参与 AI：${models.slice(0, -1).join('、')} → 最后修改：${lastModel}`
        : `来源 AI：${lastModel}`;

    return (
      <button
        key={doc.id}
        className={`list-card compact ${isActive ? 'active' : ''}`}
        onClick={() => onSelectDocument(doc.id)}
      >
        <div className="list-card-top">
          <span className="list-card-title" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            {mode === 'list' && doc.pinned ? (
              <Pin size={11} style={{ color: 'var(--gold)', flexShrink: 0 }} />
            ) : null}
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {doc.title}
            </span>
          </span>
          <span className="list-card-time">
            {mode === 'timeline' ? formatShortClock(ts) : formatRelativeTime(ts)}
          </span>
        </div>

        <div className="list-card-meta">
          <span className="meta-pill" title={aiTooltip}>
            <span className="ai-dot-stack">
              {models.map((m) => (
                <span
                  key={m}
                  className="model-dot"
                  style={{ background: getModelColor(m) }}
                />
              ))}
            </span>
            <span>{lastModel}</span>
          </span>

          {fileExt && fileExt !== '.md' && (
            <span style={{ fontSize: 10.5, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
              {fileExt}
            </span>
          )}
        </div>
      </button>
    );
  };

  return (
    <section className="list-column">
      <div className="list-header">
        <div className="list-header-top">
          <span className="list-title">{titleMap[view]}</span>
          <span className="list-subtitle">{countText}</span>
        </div>

        <div className="inline-search-wrap">
          <Search size={13} className="inline-search-icon" />
          <input
            className="inline-search"
            value={searchText}
            onChange={(e) => onSearchTextChange(e.target.value)}
            placeholder="过滤标题、内容、AI 或备注..."
          />
          {searchText && (
            <button
              className="inline-search-clear"
              onClick={() => onSearchTextChange('')}
              aria-label="清除搜索"
            >
              <X size={13} />
            </button>
          )}
        </div>

        {hasFilters && (
          <div className="active-filter-row">
            {filterModel && (
              <span className="filter-chip" onClick={onClearFilters}>
                <span className="model-dot" style={{ background: getModelColor(filterModel) }} />
                {filterModel}
                <X size={11} />
              </span>
            )}
            {filterStatus && (
              <span className="filter-chip" onClick={onClearFilters}>
                {STATUS_META[filterStatus as keyof typeof STATUS_META]?.label || filterStatus}
                <X size={11} />
              </span>
            )}
            {filterCategory && (
              <span className="filter-chip" onClick={onClearFilters}>
                #{filterCategory}
                <X size={11} />
              </span>
            )}
          </div>
        )}
      </div>

      {sampleCount > 0 && (
        <div className="sample-banner">
          <span>当前含 {sampleCount} 份示例文档</span>
          <button className="sample-banner-btn" onClick={onClearSamples}>
            一键清空
          </button>
        </div>
      )}

      <div className="list-scroll">
        {view === 'timeline' ? (
          groupedTimelineDocs.length === 0 ? (
            <div className="empty-state" style={{ padding: '48px 16px' }}>
              <div className="empty-icon">
                <FileText size={18} />
              </div>
              <div className="empty-title">暂无产出记录</div>
              <div className="empty-desc">
                点击左上角「收录草稿」，或直接将文件拖入窗口即可自动归档。
              </div>
            </div>
          ) : (
            groupedTimelineDocs.map((group) => (
              <div key={group.label}>
                <div className="date-group-header">{group.label}</div>
                {group.items.map((doc) => renderDocCard(doc, 'timeline'))}
              </div>
            ))
          )
        ) : documents.length === 0 ? (
          <div className="empty-state" style={{ padding: '48px 16px' }}>
            <div className="empty-icon">
              <FileText size={18} />
            </div>
            <div className="empty-title">没有匹配的文档</div>
            <div className="empty-desc">
              {hasFilters || searchText
                ? '试试放宽筛选条件，或清空搜索词。'
                : '把你的第一个 AI 草稿粘贴或拖拽进来吧。'}
            </div>
          </div>
        ) : (
          documents.map((doc) => renderDocCard(doc, 'list'))
        )}
      </div>
    </section>
  );
};
