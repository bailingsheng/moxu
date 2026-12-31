import React, { useMemo, useState, useRef, useEffect } from 'react';
import {
  Search,
  X,
  FileText,
  ChevronsRight,
  Plus,
  MoreHorizontal,
  Pin,
  ArrowUpDown,
  CheckSquare,
  ListFilter,
  CheckCircle2,
  Check,
} from 'lucide-react';
import { useLibrary } from '../library';
import { startLibraryDrag } from '../libraryDrag';
import type { AppLocale, CollectionSort, DocumentSummary } from '../types';
import {
  formatListTime,
  getDateGroupLabel,
  getModelColor,
  STATUS_META,
} from '../utils';

const sortNames: Record<CollectionSort, string> = {
  manual: '手动排序', updated: '最近更新', added: '添加时间', name: '文档名称',
};

interface ListColumnProps {
  locale?: AppLocale;
  showProjects?: boolean;
  hasSuitePeer?: boolean;
  isFavoritesView?: boolean;
  showStatusFilter?: boolean;
  hideFinalBadge?: boolean;
  iteratingCount?: number;
  finalCount?: number;
  recent: boolean;
  onExpandNav?: () => void;
  documents: DocumentSummary[];
  selectedDocId: string | null;
  searchText: string;
  onSearchTextChange: (q: string) => void;
  onOpenGlobalSearch: () => void;
  filterModel: string;
  filterStatus: string;
  onFilterStatusChange?: (status: string) => void;
  filterCategory: string;
  onClearFilters: () => void;
  sampleCount: number;
  onClearSamples: () => void;
  onSelectDocument: (docId: string) => void;
}

function getOrderedAiModels(doc: DocumentSummary): string[] {
  if (doc.ai_models && doc.ai_models.length > 0) {
    return doc.ai_models;
  }
  const latest = (doc.latest_ai_model || doc.current_ai_model || '未指定').trim() || '未指定';
  return [latest];
}

export const ListColumn: React.FC<ListColumnProps> = ({
  locale = 'zh-CN',
  showProjects = true,
  isFavoritesView = false,
  showStatusFilter = false,
  hideFinalBadge = false,
  iteratingCount = 0,
  finalCount = 0,
  documents,
  recent,
  onExpandNav,
  selectedDocId,
  searchText,
  onSearchTextChange,
  onOpenGlobalSearch,
  filterModel,
  filterStatus,
  onFilterStatusChange,
  filterCategory,
  onClearFilters,
  sampleCount,
  onClearSamples,
  onSelectDocument,
}) => {
  const isEn = locale === 'en';
  const { collection, data, members, go, setDialog, itemMenu, showMenu, docMenu, perform, capture } = useLibrary();
  const parent = data.projects.find(p => p.id === collection?.project_id);
  const [selected, setSelected] = useState<string[]>([]);
  const [filterOpen, setFilterOpen] = useState(false);
  const filterWrapRef = useRef<HTMLDivElement>(null);
  const anchor = useRef<string | null>(null);
  const chosen = useMemo(() => selected.filter(id => documents.some(d => d.id === id)), [selected,documents]);

  useEffect(() => {
    if (!filterOpen) return;
    const onOutside = (e: Event) => {
      if (!filterWrapRef.current?.contains(e.target as Node)) setFilterOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFilterOpen(false);
    };
    document.addEventListener('pointerdown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [filterOpen]);

  // Identify dominant single-AI source across current list (data-driven, no hardcoded brand bias):
  // when >= 60% of docs share one single source, drop repetitive dots for that source while keeping dots for multi-AI or minority sources.
  const dominantSingleModel = useMemo(() => {
    if (documents.length < 3) return null;
    const counts = new Map<string, number>();
    for (const d of documents) {
      const ms = getOrderedAiModels(d);
      if (ms.length === 1) {
        counts.set(ms[0], (counts.get(ms[0]) || 0) + 1);
      }
    }
    let topModel: string | null = null;
    let topCount = 0;
    for (const [m, c] of counts) {
      if (c > topCount) {
        topModel = m;
        topCount = c;
      }
    }
    return topModel && topCount >= 3 && topCount / documents.length >= 0.6 ? topModel : null;
  }, [documents]);
  const add = (e: React.MouseEvent) => {
    if (collection) showMenu(e, [
      { label: '从已有文档添加', run: () => setDialog({ type: 'pick', collection }) },
      { label: '收录新文档或文件', run: capture },
    ]);
  };
  useEffect(() => {
    if (!chosen.length) return;
    const clear = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) setSelected([]); };
    window.addEventListener('keydown',clear);
    return () => window.removeEventListener('keydown',clear);
  },[chosen.length]);
  const hasFilters = Boolean(filterModel || filterStatus || filterCategory);

  // Pinning only floats items to the top inside the Favorites view ("置顶收藏" / "收藏");
  // all other chronological views (All / Finalized / etc.) stay purely date-ordered.
  const groupedDocs = useMemo(() => {
    if (collection || recent) return documents.length ? [{label: recent ? '最近使用' : '', items: documents}] : [];

    const byLatestDesc = (a: DocumentSummary, b: DocumentSummary) => {
      const ta = new Date(a.latest_created_at || a.updated_at).getTime();
      const tb = new Date(b.latest_created_at || b.updated_at).getTime();
      return tb - ta;
    };

    if (isFavoritesView) {
      const pinned: DocumentSummary[] = [];
      const regular: DocumentSummary[] = [];
      for (const doc of documents) {
        if (doc.pinned) pinned.push(doc);
        else regular.push(doc);
      }
      pinned.sort(byLatestDesc);
      regular.sort(byLatestDesc);
      const groups: { label: string; items: DocumentSummary[] }[] = [];
      if (pinned.length > 0) {
        groups.push({ label: isEn ? 'Pinned Favorites' : '置顶收藏', items: pinned });
      }
      if (regular.length > 0) {
        groups.push({ label: isEn ? 'Favorites' : '收藏', items: regular });
      }
      return groups;
    }

    const sorted = [...documents].sort(byLatestDesc);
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
  }, [documents, collection, recent, isFavoritesView, isEn]);

  const ordered = useMemo(() => groupedDocs.flatMap(g => g.items.map(doc => doc.id)),[groupedDocs]);
  function choose(e: React.MouseEvent, id: string) {
    const start = ordered.indexOf(anchor.current || selectedDocId || '');
    const end = ordered.indexOf(id);
    if (e.shiftKey && start >= 0) {
      setSelected(ordered.slice(Math.min(start,end), Math.max(start,end)+1));
    } else if (e.ctrlKey || e.metaKey) {
      const current = chosen.length ? chosen : selectedDocId && selectedDocId !== id && ordered.includes(selectedDocId) ? [selectedDocId] : [];
      setSelected(current.includes(id) ? current.filter(key => key !== id) : [...current,id]);
      anchor.current = id;
    } else {
      setSelected([]);
      anchor.current = id;
      onSelectDocument(id);
    }
  }
  const renderDocCard = (doc: DocumentSummary, isDateGrouped: boolean) => {
    const member = members.get(doc.id);
    const ids = chosen.includes(doc.id) ? chosen : [doc.id];
    const canSort = collection?.sort_mode === 'manual' && !hasFilters && !searchText;
    const more = (e: React.MouseEvent) => docMenu(e, ids);
    const isActive = selectedDocId === doc.id;
    const ts = doc.latest_created_at || doc.updated_at;
    const models = getOrderedAiModels(doc);
    const displayModel = member?.ai_model || models[models.length - 1];
    const showDots = models.length > 1 || (dominantSingleModel !== null ? displayModel !== dominantSingleModel : true);
    const fileExt = (member?.file_ext || doc.current_file_ext || doc.latest_file_ext || '').replace(/^\./, '').toUpperCase();
    const isFinal = doc.status === 'final' && !hideFinalBadge;
    const aiTooltip = member
      ? `${member.fixed_label ? '固定版 ' + member.fixed_label : '当前版'}来源：${displayModel} · 参与 AI：${models.join('、')}`
      : models.length > 1
        ? `参与 AI：${models.slice(0, -1).join('、')} → 最后修改：${displayModel}`
        : `来源 AI：${displayModel}`;

    return (
      <div key={doc.id} className="doc-row" onContextMenu={more}
        data-drop-kind={canSort ? 'documents' : undefined} data-drop-id={doc.id} data-parent={collection?.id}>
      <button
        aria-current={isActive ? 'true' : undefined}
        aria-pressed={chosen.includes(doc.id)}
        className={`list-card ${(chosen.length ? chosen.includes(doc.id) : isActive) ? 'active' : ''}`}
        onPointerDown={showProjects ? (e => startLibraryDrag(e, {kind:'documents', ids, source:collection?.id},
          ids.length > 1 ? `${ids.length} 篇文档` : doc.title, perform)) : undefined}
        onClick={e => choose(e,doc.id)}
      >
        <div className="list-card-top">
          <span className="list-card-title" title={doc.title}>{doc.title}</span>
          <span className="list-card-time">
            {chosen.includes(doc.id) ? <CheckSquare size={14}/> : formatListTime(ts, { grouped: isDateGrouped, locale })}
          </span>
        </div>

        <div className="list-card-meta">
          <span className="meta-pill" title={aiTooltip}>
            {showDots && (
              <span className="ai-dot-stack">
                {models.map((m) => (
                  <span
                    key={m}
                    className="model-dot"
                    style={{ background: getModelColor(m) }}
                  />
                ))}
              </span>
            )}
            <span>{displayModel}</span>
          </span>

          <span className="list-file-type">
            · {fileExt}{(member?.has_pdf ?? doc.current_has_pdf) && fileExt !== 'PDF' ? ' · PDF' : ''}
          </span>

          {member?.fixed_version_id && <span className="fixed-tag" title={member.fixed_label
            ? '此资料集使用固定版本' : '固定版已在回收站，暂时使用当前版'}>
            <Pin size={11}/>{member.fixed_label || '已移除'}
          </span>}

          {isFinal && (
            <span className="list-final-badge" title={isEn ? 'Finalized' : '已定稿'}>
              <CheckCircle2 size={11.5} />
              <span>{isEn ? 'Final' : '已定稿'}</span>
            </span>
          )}
        </div>
      </button>
      <button className="btn-icon doc-row-more" title={doc.title + (isEn ? ' actions' : ' 的操作')} onClick={more}><MoreHorizontal size={15}/></button>
      </div>
    );
  };

  return (
    <section className="list-column">
      <div className="list-header">
        {collection && <>
          <div className="collection-crumb">
            {parent ? <button onClick={() => go('project',parent.id)}>{parent.name}</button> : '独立资料集'}
            <span>/</span><strong>{collection.name}</strong>
          </div>
          <div className="collection-title">
            <strong title={collection.description || collection.name}>{collection.name}</strong>
            <span>{members.size} 篇文档</span>
            <button className="btn-icon" title="资料集操作" onClick={e => itemMenu(e,'collection',collection)}>
              <MoreHorizontal size={16}/>
            </button>
          </div>
        </>}
        <div className="list-search-row">
          {onExpandNav && <button className="btn-icon" title={isEn ? 'Expand sidebar' : '展开导航栏'} onClick={onExpandNav}><ChevronsRight size={16} /></button>}
          <div className="inline-search-wrap" ref={filterWrapRef}>
            <Search size={13} className="inline-search-icon" />
            <input
              className="inline-search"
              value={searchText}
              onChange={(e) => onSearchTextChange(e.target.value)}
              placeholder={collection ? (isEn ? 'Filter collection' : '在资料集中搜索') : (isEn ? 'Search docs…' : '搜索文档或内容')}
            />
            {searchText ? (
              <button
                type="button"
                className="inline-search-clear"
                onClick={() => onSearchTextChange('')}
                aria-label="清除搜索"
              >
                <X size={13} />
              </button>
            ) : !collection && (
              <button
                type="button"
                className="inline-search-kbd"
                onClick={onOpenGlobalSearch}
                title="打开全局历史版本检索 (Ctrl+K)"
              >
                Ctrl K
              </button>
            )}
            {showStatusFilter && onFilterStatusChange && (
              <div className="popover-wrap inline-filter-wrap">
                <button
                  type="button"
                  className={`inline-filter-btn ${filterStatus ? 'active' : ''}`}
                  aria-label={isEn ? 'Filter status' : '按状态筛选'}
                  aria-expanded={filterOpen}
                  title={isEn ? 'Filter by status' : '筛选状态（全部 / 迭代中 / 已定稿）'}
                  onClick={() => setFilterOpen((v) => !v)}
                >
                  <ListFilter size={13} />
                </button>
                {filterOpen && (
                  <div className="popover-menu list-filter-popover">
                    <button
                      type="button"
                      className={`popover-item ${!filterStatus ? 'selected' : ''}`}
                      onClick={() => {
                        onFilterStatusChange('');
                        setFilterOpen(false);
                      }}
                    >
                      <span style={{ flex: 1 }}>{isEn ? 'All documents' : '全部文档'}</span>
                      {!filterStatus && <Check size={12} />}
                    </button>
                    <button
                      type="button"
                      className={`popover-item ${filterStatus === 'iterating' ? 'selected' : ''}`}
                      onClick={() => {
                        onFilterStatusChange(filterStatus === 'iterating' ? '' : 'iterating');
                        setFilterOpen(false);
                      }}
                    >
                      <span style={{ flex: 1 }}>{isEn ? 'Iterating' : '迭代中'}</span>
                      {iteratingCount > 0 && <span className="popover-count">{iteratingCount}</span>}
                      {filterStatus === 'iterating' && <Check size={12} />}
                    </button>
                    <button
                      type="button"
                      className={`popover-item ${filterStatus === 'final' ? 'selected' : ''}`}
                      onClick={() => {
                        onFilterStatusChange(filterStatus === 'final' ? '' : 'final');
                        setFilterOpen(false);
                      }}
                    >
                      <span style={{ flex: 1 }}>{isEn ? 'Finalized' : '已定稿'}</span>
                      {finalCount > 0 && <span className="popover-count">{finalCount}</span>}
                      {filterStatus === 'final' && <Check size={12} />}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
        {chosen.length ? <div className="collection-actions">
          <button className="btn-ghost" onClick={e => docMenu(e,chosen)}>已选 {chosen.length} 篇 <MoreHorizontal size={15}/></button>
          <button className="btn-ghost" onClick={() => setSelected([])}>取消</button>
        </div> : collection && <div className="collection-actions">
          <button className="btn-ghost" onClick={add}><Plus size={15}/>添加文档</button>
          <button className="btn-ghost" title="手动排序时可拖动文档调整顺序"
            onClick={e => showMenu(e,(Object.keys(sortNames) as CollectionSort[]).map(mode => ({
              label: sortNames[mode], run: () => perform({type:'sort',collectionId:collection.id,mode}),
            })))}>
            <ArrowUpDown size={13}/>{sortNames[collection.sort_mode]}
          </button>
        </div>}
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

      {!collection && !recent && sampleCount > 0 && (
        <div className="sample-banner">
          <span className="sample-banner-text">
            {isEn ? `${sampleCount} sample docs` : `含 ${sampleCount} 份示例文档`}
          </span>
          <button className="sample-banner-btn" onClick={onClearSamples}>
            {isEn ? 'Clear' : '一键清空'}
          </button>
        </div>
      )}

      <div className="list-scroll">
        {groupedDocs.length === 0 ? (
          <div className="empty-state" style={{ padding: '48px 16px' }}>
            <div className="empty-icon">
              <FileText size={18} />
            </div>
            <div className="empty-title">
              {hasFilters || searchText
                ? '没有匹配的文档'
                : isFavoritesView
                  ? isEn ? 'No favorites yet' : '暂无收藏文档'
                  : collection
                    ? '资料集还是空的'
                    : recent
                      ? '暂无最近使用记录'
                      : '暂无产出记录'}
            </div>
            <div className="empty-desc">
              {hasFilters || searchText
                ? '试试放宽筛选条件，或清空搜索词。'
                : isFavoritesView
                  ? isEn
                    ? 'Click ··· on any document to Favorite it; favorited items can then be Pinned to the top here.'
                    : '在文档列表右侧点 ··· 选择「收藏」，已收藏的文档可进一步设为「置顶收藏」。'
                  : collection
                    ? '点击「添加文档」或将文档拖到侧栏的资料集。'
                    : recent
                      ? '打开一篇文档后，它会出现在这里。'
                      : '点击左上角「收录文档」，或直接将文件拖入窗口即可自动归档。'}
            </div>
          </div>
        ) : (
          groupedDocs.map((group) => {
            const isDateGrouped =
              !collection &&
              !recent &&
              !isFavoritesView &&
              group.label !== '';
            return (
              <div key={group.label}>
                {group.label && <div className="date-group-header">{group.label}</div>}
                {group.items.map((doc) => renderDocCard(doc, isDateGrouped))}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
};
