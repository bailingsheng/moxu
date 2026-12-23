import React, { useState } from 'react';
import {
  Clock3, Workflow, PencilLine, RefreshCw,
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
} from 'lucide-react';
import type { AppLocale, Facets } from '../types';
import { getModelColor } from '../utils';
import { t } from '../i18n';
import { ProjectTree } from './ProjectTree';
import moxuIcon from '../assets/moxu-icon.png';

export type NavView = 'work' | 'drafts' | 'iterating' | 'all' | 'final' | 'pinned' | 'recent' | 'project' | 'collection';

interface SidebarProps {
  locale: AppLocale;
  onCollapse: () => void;
  view: NavView;
  onViewChange: (v: NavView) => void;
  draftCount: number;
  facets: Facets | null;
  filterModel: string;
  onFilterModel: (m: string) => void;
  filterStatus?: string;
  onFilterStatus?: (s: string) => void;
  filterCategory: string;
  onFilterCategory: (c: string) => void;
  activeWatchersCount: number;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onOpenCapture: () => void;
  onOpenWatchers: () => void;
  onOpenSettings: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  locale,
  onCollapse,
  view,
  onViewChange,
  draftCount,
  facets,
  filterModel,
  onFilterModel,
  filterCategory,
  onFilterCategory,
  activeWatchersCount,
  theme,
  onToggleTheme,
  onOpenCapture,
  onOpenWatchers,
  onOpenSettings,
}) => {
  const stats = facets?.stats;
  const [modelsOpen, setModelsOpen] = useState(() => localStorage.getItem('moxu_models_open') === '1');
  const [tagsOpen, setTagsOpen] = useState(() => localStorage.getItem('moxu_tags_open'));
  const showTags = tagsOpen === '1';
  const toggleTags = () => {
    const value = showTags ? '0' : '1';
    localStorage.setItem('moxu_tags_open', value);
    setTagsOpen(value);
  };

  return (
    <aside className="sidebar">
      <div className="sidebar-header app-drag">
        <div className="brand" title="墨序 · Moxu">
          <img src={moxuIcon} alt="墨序" className="brand-icon-img" />
          <span>{t(locale, 'brand')}</span>
        </div>
        <button className="btn-icon app-no-drag" onClick={onCollapse} title="收起导航栏">
          <ChevronsLeft size={16} />
        </button>
      </div>

      <div className="sidebar-actions">
        <button className="btn-primary-full" onClick={onOpenCapture} title="收录文档或导入文件">
          <Plus size={15} strokeWidth={2.2} />
          <span>{t(locale, 'captureBtn')}</span>
        </button>
      </div>

      <div className="sidebar-scroll">
        <div className="nav-section nav-primary" data-view={view} aria-label={t(locale, 'views')}>
          <button className={`nav-item ${view === 'work' ? 'active' : ''}`} onClick={() => onViewChange('work')}>
            <span className="nav-item-left"><Workflow size={15}/>{locale === 'en' ? 'Workflows' : '工作流'}</span>
          </button>
          <button className={`nav-item ${view === 'drafts' ? 'active' : ''}`} onClick={() => onViewChange('drafts')}>
            <span className="nav-item-left"><PencilLine size={15}/>{t(locale,'draft')}</span>
            <span className="nav-count">{draftCount}</span>
          </button>
          <button
            className={`nav-item ${view === 'all' ? 'active' : ''}`}
            onClick={() => onViewChange('all')}
          >
            <span className="nav-item-left">
              <FileText size={15} />
              <span className="nav-item-label">{t(locale, 'allDocs')}</span>
            </span>
            <span className="nav-count">{stats?.total_documents ?? 0}</span>
          </button>

          <button className={`nav-item ${view === 'iterating' ? 'active' : ''}`} onClick={() => onViewChange('iterating')}>
            <span className="nav-item-left"><RefreshCw size={14}/>{t(locale,'iterating')}</span>
            <span className="nav-count">{stats ? stats.total_documents - stats.final_documents : 0}</span>
          </button>
          <button
            className={`nav-item ${view === 'final' ? 'active' : ''}`}
            onClick={() => onViewChange('final')}
          >
            <span className="nav-item-left">
              <CheckCircle2 size={14} />
              <span className="nav-item-label">{t(locale, 'finalDocs')}</span>
            </span>
            <span className="nav-count">{stats?.final_documents ?? 0}</span>
          </button>

          <button
            className={`nav-item ${view === 'pinned' ? 'active' : ''}`}
            onClick={() => onViewChange('pinned')}
          >
            <span className="nav-item-left">
              <Star size={15} />
              <span className="nav-item-label">{t(locale, 'pinnedDocs')}</span>
            </span>
            <span className="nav-count">{stats?.pinned_documents ?? 0}</span>
          </button>
          <button className={`nav-item ${view === 'recent' ? 'active' : ''}`} onClick={() => onViewChange('recent')}>
            <span className="nav-item-left"><Clock3 size={15}/><span>{locale === 'en' ? 'Recently opened' : '最近使用'}</span></span>
          </button>
        </div>

        <ProjectTree />

        {facets && facets.models.length > 0 && (
          <div className="nav-section">
            <div className="nav-section-title">
              <button type="button" className={`nav-section-toggle ${modelsOpen ? 'open' : ''}`}
                aria-expanded={modelsOpen} onClick={() => {
                  localStorage.setItem('moxu_models_open', modelsOpen ? '0' : '1');
                  setModelsOpen(!modelsOpen);
                }}>
                <ChevronRight size={11} className="nav-section-chevron" />{t(locale, 'sourceAi')}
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
            {modelsOpen && facets.models.map((m) => {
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

        {facets && facets.categories.length > 1 && (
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
                title={showTags ? '收起标签' : '展开标签'}
              >
                <ChevronRight size={11} className="nav-section-chevron" />
                <span>{t(locale, 'tags')}</span>
                {!showTags && (
                  <span style={{ opacity: 0.78, marginLeft: 2 }}>{facets.categories.length}</span>
                )}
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
            {showTags && facets.categories.map((cat) => {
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
        <button className="watcher-pill" onClick={onOpenWatchers} title="配置本地目录自动监听防覆盖">
          <span className={`pulse-dot ${activeWatchersCount > 0 ? 'on' : ''}`} />
          <FolderSync size={13} />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {activeWatchersCount > 0
              ? `${t(locale, 'watchersOn')} (${activeWatchersCount})`
              : t(locale, 'watchersOff')}
          </span>
        </button>

        <div className="sidebar-bottom-row">
          <button className="btn-ghost" onClick={onOpenSettings} title={t(locale, 'settings')}>
            <Settings size={15} />{t(locale, 'settings')}
          </button>
          <button
            className="btn-icon app-no-drag"
            onClick={onToggleTheme}
            title={theme === 'light' ? '切换到深色模式' : '切换到浅色模式'}
          >
            {theme === 'light' ? <Moon size={15} /> : <Sun size={15} />}
          </button>
        </div>
      </div>
    </aside>
  );
};
