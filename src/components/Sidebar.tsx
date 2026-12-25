import React, { useState } from 'react';
import {
  Clock3,
  Workflow,
  PencilLine,
  ChevronRight,
  ChevronsLeft,
  FileText,
  CheckCircle2,
  Star,
  Plus,
  FolderSync,
  Sun,
  Moon,
  Tag,
  Settings,
  Trash2,
  Pause,
  CircleDot,
  LayoutTemplate,
} from 'lucide-react';
import type { AppLocale, Facets } from '../types';
import type { WorkIndex } from '../../shared/workflow';
import { getModelColor } from '../utils';
import { t } from '../i18n';
import { ProjectTree } from './ProjectTree';
import moxuIcon from '../assets/moxu-icon.png';

export type WorkspaceMode = 'docs' | 'collab';
export type CollabView = 'waiting' | 'drafts' | 'active' | 'done' | 'workflows' | 'templates';
export type NavView = 'all' | 'pinned' | 'final' | 'recent' | 'project' | 'collection' | CollabView;

export const COLLAB_VIEWS: ReadonlySet<string> = new Set([
  'waiting',
  'drafts',
  'active',
  'done',
  'workflows',
  'templates',
]);

export function isCollabView(view: NavView): view is CollabView {
  return COLLAB_VIEWS.has(view);
}

interface SidebarProps {
  locale: AppLocale;
  onCollapse: () => void;
  workspaceMode: WorkspaceMode;
  onSwitchMode: (mode: WorkspaceMode) => void;
  showProjects: boolean;
  showWorkflow: boolean;
  view: NavView;
  onViewChange: (v: NavView) => void;
  work: WorkIndex;
  facets: Facets | null;
  filterModel: string;
  onFilterModel: (m: string) => void;
  filterStatus?: string;
  onFilterStatus?: (s: string) => void;
  filterCategory: string;
  onFilterCategory: (c: string) => void;
  activeWatchersCount: number;
  trashCount?: number;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onOpenCapture: () => void;
  onOpenNewTask: () => void;
  onOpenTrash: () => void;
  onOpenWatchers: () => void;
  onOpenSettings: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  locale,
  onCollapse,
  workspaceMode,
  onSwitchMode,
  showProjects,
  showWorkflow,
  view,
  onViewChange,
  work,
  facets,
  filterModel,
  onFilterModel,
  filterCategory,
  onFilterCategory,
  activeWatchersCount,
  trashCount = 0,
  theme,
  onToggleTheme,
  onOpenCapture,
  onOpenNewTask,
  onOpenTrash,
  onOpenWatchers,
  onOpenSettings,
}) => {
  const isEn = locale === 'en';
  const stats = facets?.stats;
  const [modelsOpen, setModelsOpen] = useState(() => localStorage.getItem('moxu_models_open') === '1');
  const [tagsOpen, setTagsOpen] = useState(() => localStorage.getItem('moxu_tags_open'));
  const showTags = tagsOpen === '1';
  const toggleTags = () => {
    const value = showTags ? '0' : '1';
    localStorage.setItem('moxu_tags_open', value);
    setTagsOpen(value);
  };

  const waitingCount = work.tasks.filter((item) => !item.finished && item.phase === '等待接力').length;
  const draftCount = work.tasks.filter((item) => !item.docId && !item.finished).length;
  const activeCount = work.tasks.filter((item) => Boolean(item.docId) && !item.finished).length;
  const doneCount = work.tasks.filter((item) => item.finished).length;

  const effectiveMode: WorkspaceMode = showWorkflow ? workspaceMode : 'docs';

  const docNavItems: { key: NavView; icon: React.ReactNode; label: string; count?: number; title?: string }[] = [
    { key: 'all', icon: <FileText size={15} />, label: t(locale, 'allDocs'), count: stats?.total_documents ?? 0 },
    { key: 'pinned', icon: <Star size={15} />, label: t(locale, 'pinnedDocs'), count: stats?.pinned_documents ?? 0 },
    { key: 'final', icon: <CheckCircle2 size={14} />, label: t(locale, 'finalDocs'), count: stats?.final_documents ?? 0 },
    { key: 'recent', icon: <Clock3 size={15} />, label: isEn ? 'Recent' : '最近使用' },
  ];

  const collabPrimaryItems: { key: CollabView; icon: React.ReactNode; label: string; count: number; title?: string }[] = [
    {
      key: 'waiting',
      icon: <Pause size={14} />,
      label: isEn ? 'Waiting Handoff' : '等待接力',
      count: waitingCount,
      title: isEn ? 'Priority queue of tasks waiting for another AI' : '所有标记为「等待接力」的待办任务（含草稿与进行中）',
    },
    {
      key: 'drafts',
      icon: <PencilLine size={14} />,
      label: t(locale, 'draft'),
      count: draftCount,
      title: isEn ? 'Pre-output exploration tasks without a document yet' : '尚未产出正式文档的前置讨论与探索任务',
    },
    {
      key: 'active',
      icon: <CircleDot size={14} />,
      label: isEn ? 'In Progress' : '进行中',
      count: activeCount,
      title: isEn ? 'Tasks already linked to an iterating document' : '已关联文档、正在修订推进中的协作任务',
    },
    {
      key: 'done',
      icon: <CheckCircle2 size={14} />,
      label: isEn ? 'Completed' : '已完成',
      count: doneCount,
    },
  ];

  const primaryList = effectiveMode === 'docs' ? docNavItems : collabPrimaryItems;
  const activePrimaryIndex = primaryList.findIndex((item) => item.key === view);

  return (
    <aside className="sidebar">
      <div className="sidebar-header app-drag">
        <div className="brand" title="墨序 · Moxu">
          <img src={moxuIcon} alt="墨序" className="brand-icon-img" />
          <span>{t(locale, 'brand')}</span>
        </div>
        <button className="btn-icon app-no-drag" onClick={onCollapse} title={isEn ? 'Collapse sidebar' : '收起导航栏'}>
          <ChevronsLeft size={16} />
        </button>
      </div>

      {showWorkflow && (
        <div className="mode-switcher-wrap">
          <div className="mode-switcher" data-mode={effectiveMode} role="tablist" aria-label={isEn ? 'Workspace Mode' : '工作模式'}>
            <button
              type="button"
              role="tab"
              aria-selected={effectiveMode === 'docs'}
              className={`mode-switcher-btn ${effectiveMode === 'docs' ? 'active' : ''}`}
              onClick={() => onSwitchMode('docs')}
            >
              {isEn ? 'Docs' : '文档'}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={effectiveMode === 'collab'}
              className={`mode-switcher-btn ${effectiveMode === 'collab' ? 'active' : ''}`}
              onClick={() => onSwitchMode('collab')}
            >
              <span>{isEn ? 'Collab' : 'AI 协作'}</span>
              {waitingCount > 0 && effectiveMode === 'docs' && (
                <span className="mode-badge" title={isEn ? `${waitingCount} waiting handoff` : `${waitingCount} 项等待接力`}>
                  {waitingCount}
                </span>
              )}
            </button>
          </div>
        </div>
      )}

      <div className="sidebar-actions">
        {effectiveMode === 'docs' ? (
          <button
            className="btn-primary-full"
            onClick={onOpenCapture}
            title={isEn ? 'Capture draft or import file' : '收录文档或导入文件'}
          >
            <Plus size={15} strokeWidth={2.2} />
            <span>{t(locale, 'captureBtn')}</span>
          </button>
        ) : (
          <button
            className="btn-primary-full"
            onClick={onOpenNewTask}
            title={isEn ? 'Create a new AI task or workflow' : '新建 AI 协作任务或工作流'}
          >
            <Plus size={15} strokeWidth={2.2} />
            <span>{isEn ? 'New Task' : '新建任务'}</span>
          </button>
        )}
      </div>

      <div className="sidebar-scroll" key={effectiveMode}>
        <div
          className="nav-section nav-primary mode-panel-enter"
          data-has-active={activePrimaryIndex >= 0 ? 'true' : 'false'}
          style={{ '--nav-index': Math.max(0, activePrimaryIndex) } as React.CSSProperties}
          aria-label={t(locale, 'views')}
        >
          {primaryList.map((item) => (
            <button
              key={item.key}
              className={`nav-item ${view === item.key ? 'active' : ''}`}
              onClick={() => onViewChange(item.key)}
              title={item.title}
            >
              <span className="nav-item-left">
                {item.icon}
                <span className="nav-item-label">{item.label}</span>
              </span>
              {item.count !== undefined && item.count > 0 && <span className="nav-count">{item.count}</span>}
            </button>
          ))}
        </div>

        {effectiveMode === 'collab' && (
          <div className="nav-section mode-panel-enter">
            <div className="nav-section-title">{isEn ? 'Workflows' : '工作流'}</div>
            <button
              className={`nav-item ${view === 'workflows' ? 'active' : ''}`}
              onClick={() => onViewChange('workflows')}
            >
              <span className="nav-item-left">
                <Workflow size={15} />
                <span className="nav-item-label">{isEn ? 'All Workflows' : '全部工作流'}</span>
              </span>
              {work.tasks.length > 0 && <span className="nav-count">{work.tasks.length}</span>}
            </button>
            <button
              className={`nav-item ${view === 'templates' ? 'active' : ''}`}
              onClick={() => onViewChange('templates')}
            >
              <span className="nav-item-left">
                <LayoutTemplate size={14} />
                <span className="nav-item-label">{isEn ? 'My Templates' : '我的模板'}</span>
              </span>
              {work.templates.length > 0 && <span className="nav-count">{work.templates.length}</span>}
            </button>
          </div>
        )}

        {showProjects && <ProjectTree locale={locale} />}

        {effectiveMode === 'docs' && facets && facets.models.length > 0 && (
          <div className="nav-section">
            <div className="nav-section-title">
              <button
                type="button"
                className={`nav-section-toggle ${modelsOpen ? 'open' : ''}`}
                aria-expanded={modelsOpen}
                onClick={() => {
                  localStorage.setItem('moxu_models_open', modelsOpen ? '0' : '1');
                  setModelsOpen(!modelsOpen);
                }}
              >
                <ChevronRight size={11} className="nav-section-chevron" />
                {t(locale, 'sourceAi')}
              </button>
              {filterModel && (
                <button
                  className="sample-banner-btn"
                  style={{ fontSize: 10.5, padding: '0 4px' }}
                  onClick={() => onFilterModel('')}
                >
                  {t(locale, 'reset')}
                </button>
              )}
            </div>
            {modelsOpen &&
              facets.models.map((m) => {
                const isActive = filterModel === m.name;
                return (
                  <button
                    key={m.name}
                    className={`nav-item ${isActive ? 'active' : ''}`}
                    onClick={() => onFilterModel(isActive ? '' : m.name)}
                  >
                    <span className="nav-item-left">
                      <span className="model-dot" style={{ background: getModelColor(m.name) }} />
                      <span className="nav-item-label">{m.name}</span>
                    </span>
                    <span className="nav-count">{m.count}</span>
                  </button>
                );
              })}
          </div>
        )}

        {effectiveMode === 'docs' && facets && facets.categories.length > 1 && (
          <div className="nav-section">
            <div className="nav-section-title">
              <button
                type="button"
                className={`nav-section-toggle ${showTags ? 'open' : ''}`}
                onClick={toggleTags}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: 0,
                  font: 'inherit',
                  color: 'inherit',
                  letterSpacing: 'inherit',
                  textTransform: 'inherit',
                }}
                title={showTags ? (isEn ? 'Collapse tags' : '收起标签') : isEn ? 'Expand tags' : '展开标签'}
              >
                <ChevronRight size={11} className="nav-section-chevron" />
                <span>{t(locale, 'tags')}</span>
              </button>
              {filterCategory && (
                <button
                  className="sample-banner-btn"
                  style={{ fontSize: 10.5, padding: '0 4px' }}
                  onClick={() => onFilterCategory('')}
                >
                  {t(locale, 'reset')}
                </button>
              )}
            </div>
            {showTags &&
              facets.categories.map((cat) => {
                const isActive = filterCategory === cat.name;
                return (
                  <button
                    key={cat.name}
                    className={`nav-item ${isActive ? 'active' : ''}`}
                    onClick={() => onFilterCategory(isActive ? '' : cat.name)}
                  >
                    <span className="nav-item-left">
                      <Tag size={12} style={{ opacity: 0.65 }} />
                      <span className="nav-item-label">{cat.name}</span>
                    </span>
                    <span className="nav-count">{cat.count}</span>
                  </button>
                );
              })}
          </div>
        )}
      </div>

      <div className="sidebar-footer">
        <button
          type="button"
          className="sidebar-foot-item"
          onClick={onOpenTrash}
          title={isEn ? 'View deleted documents & versions' : '查看已删除的文档与历史版本'}
        >
          <Trash2 size={14} />
          <span className="sidebar-foot-label">{t(locale, 'trash')}</span>
          {trashCount > 0 && <span className="nav-count">{trashCount}</span>}
        </button>

        <button
          type="button"
          className="sidebar-foot-item watcher-pill"
          onClick={onOpenWatchers}
          title={isEn ? 'Configure local folder auto-watch' : '配置本地目录自动监听防覆盖'}
        >
          <FolderSync size={14} />
          <span className="sidebar-foot-label">
            {activeWatchersCount > 0
              ? `${t(locale, 'watchersOn')} (${activeWatchersCount})`
              : t(locale, 'watchersOff')}
          </span>
          {activeWatchersCount > 0 && <span className="pulse-dot on" />}
        </button>

        <div className="sidebar-bottom-row">
          <button className="btn-ghost sidebar-settings-btn" onClick={onOpenSettings} title={t(locale, 'settings')}>
            <Settings size={14} />
            <span>{t(locale, 'settings')}</span>
          </button>
          <button
            className="btn-icon app-no-drag"
            onClick={onToggleTheme}
            title={
              theme === 'light'
                ? isEn
                  ? 'Switch to dark mode'
                  : '切换到深色模式'
                : isEn
                  ? 'Switch to light mode'
                  : '切换到浅色模式'
            }
          >
            {theme === 'light' ? <Moon size={15} /> : <Sun size={15} />}
          </button>
        </div>
      </div>
    </aside>
  );
};
