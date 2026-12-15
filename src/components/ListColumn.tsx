import React, { useMemo } from 'react';
import { Search, X, Star, Pin, FileText } from 'lucide-react';
import type { DocumentSummary, TimelineItem } from '../types';
import type { NavView } from './Sidebar';
import {
  formatRelativeTime,
  formatShortClock,
  getDateGroupLabel,
  getModelColor,
  STATUS_META,
  stripMarkdownPreview,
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

export const ListColumn: React.FC<ListColumnProps> = ({
  view,
  documents,
  timeline,
  selectedDocId,
  selectedVersionId,
  searchText,
  onSearchTextChange,
  filterModel,
  filterStatus,
  filterCategory,
  onClearFilters,
  sampleCount,
  onClearSamples,
  onSelectDocument,
  onSelectTimelineItem,
}) => {
  const titleMap: Record<NavView, string> = {
    timeline: '全部时间轴',
    documents: '文档主题库',
    final: '星标与定稿',
  };

  const hasFilters = Boolean(filterModel || filterStatus || filterCategory);

  const groupedTimeline = useMemo(() => {
    const groups: { label: string; items: TimelineItem[] }[] = [];
    for (const item of timeline) {
      const label = getDateGroupLabel(item.created_at);
      const last = groups[groups.length - 1];
      if (!last || last.label !== label) {
        groups.push({ label, items: [item] });
      } else {
        last.items.push(item);
      }
    }
    return groups;
  }, [timeline]);

  const countText =
    view === 'timeline' ? `${timeline.length} 次输出` : `${documents.length} 篇文档`;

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
          groupedTimeline.length === 0 ? (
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
            groupedTimeline.map((group) => (
              <div key={group.label}>
                <div className="date-group-header">{group.label}</div>
                {group.items.map((item) => {
                  const isCurrent = item.document_current_version_id === item.id;
                  const isActive = selectedVersionId === item.id;
                  const summary = item.note || stripMarkdownPreview(item.excerpt) || item.file_name;

                  return (
                    <button
                      key={item.id}
                      className={`list-card ${isActive ? 'active' : ''}`}
                      onClick={() => onSelectTimelineItem(item)}
                    >
                      <div className="list-card-top">
                        <span className="list-card-title">{item.document_title}</span>
                        <span className="list-card-time">{formatShortClock(item.created_at)}</span>
                      </div>

                      <div className="list-card-meta">
                        <span className={`ver-pill ${isCurrent ? 'current' : ''}`}>
                          {item.version_label}
                          {isCurrent ? ' ★' : ''}
                        </span>
                        <span className="meta-pill">
                          <span
                            className="model-dot"
                            style={{ background: getModelColor(item.ai_model) }}
                          />
                          {item.ai_model}
                        </span>
                        {item.file_ext && item.file_ext !== '.md' && (
                          <span style={{ fontSize: 10.5, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                            {item.file_ext}
                          </span>
                        )}
                      </div>

                      {summary && <div className="list-card-excerpt">{summary}</div>}
                    </button>
                  );
                })}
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
          documents.map((doc) => {
            const isActive = selectedDocId === doc.id;
            const st = STATUS_META[doc.status] || STATUS_META.draft;
            const summary =
              doc.current_note || stripMarkdownPreview(doc.current_excerpt) || '无正文预览';

            return (
              <button
                key={doc.id}
                className={`list-card ${isActive ? 'active' : ''}`}
                onClick={() => onSelectDocument(doc.id)}
              >
                <div className="list-card-top">
                  <span className="list-card-title" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                    {doc.pinned ? (
                      <Pin size={11} style={{ color: 'var(--gold)', flexShrink: 0 }} />
                    ) : null}
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {doc.title}
                    </span>
                  </span>
                  <span className="list-card-time">{formatRelativeTime(doc.updated_at)}</span>
                </div>

                <div className="list-card-meta">
                  <span className="ver-pill current">
                    {doc.current_version_label || 'v1'}
                    {doc.version_count > 1 ? ` / ${doc.version_count}版` : ''}
                  </span>
                  <span className="meta-pill">
                    <span
                      className="model-dot"
                      style={{ background: getModelColor(doc.current_ai_model || doc.latest_ai_model) }}
                    />
                    {doc.current_ai_model || doc.latest_ai_model || '未指定'}
                  </span>
                  <span className="meta-pill" style={{ color: 'var(--text-muted)' }}>
                    {doc.status === 'final' ? (
                      <Star size={11} style={{ color: 'var(--gold)' }} />
                    ) : (
                      <span className="model-dot" style={{ width: 5, height: 5, background: st.dot }} />
                    )}
                    {st.label}
                  </span>
                </div>

                <div className="list-card-excerpt">{summary}</div>
              </button>
            );
          })
        )}
      </div>
    </section>
  );
};
