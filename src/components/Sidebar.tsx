import React, { useState } from 'react';
import {
  ChevronRight,
  Clock,
  Layers,
  Star,
  Plus,
  Search,
  FolderSync,
  Sun,
  Moon,
  Tag,
  Settings,
} from 'lucide-react';
import type { AppLocale, Facets } from '../types';
import { getModelColor } from '../utils';
import { t } from '../i18n';
import moxuIcon from '../assets/moxu-icon.png';

export type NavView = 'timeline' | 'documents' | 'final';

interface SidebarProps {
  locale: AppLocale;
  view: NavView;
  onViewChange: (v: NavView) => void;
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
  onOpenSearch: () => void;
  onOpenWatchers: () => void;
  onOpenSettings: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  locale,
  view,
  onViewChange,
  facets,
  filterModel,
  onFilterModel,
  filterCategory,
  onFilterCategory,
  activeWatchersCount,
  theme,
  onToggleTheme,
  onOpenCapture,
  onOpenSearch,
  onOpenWatchers,
  onOpenSettings,
}) => {
  const stats = facets?.stats;
  const [tagsOpen, setTagsOpen] = useState<boolean>(
    () => localStorage.getItem('moxu_tags_open') === '1'
  );
  const showTags = tagsOpen || Boolean(filterCategory);

  const toggleTags = () => {
    setTagsOpen((prev) => {
      const next = !prev;
      localStorage.setItem('moxu_tags_open', next ? '1' : '0');
      return next;
    });
  };

  return (
    <aside className="sidebar">
      <div className="sidebar-header app-drag">
        <div className="brand" title="墨序 · Moxu">
          <img src={moxuIcon} alt="墨序" className="brand-icon-img" />
          <span>{t(locale, 'brand')}</span>
        </div>
        <button
          className="btn-icon app-no-drag"
          onClick={onToggleTheme}
          title={theme === 'light' ? '切换到深色模式' : '切换到浅色模式'}
        >
          {theme === 'light' ? <Moon size={15} /> : <Sun size={15} />}
        </button>
      </div>

      <div className="sidebar-actions">
        <button className="btn-primary-full" onClick={onOpenCapture}>
          <Plus size={15} strokeWidth={2.2} />
          <span>{t(locale, 'captureBtn')}</span>
        </button>

        <button className="search-trigger" onClick={onOpenSearch}>
          <span className="search-trigger-left">
            <Search size={13} />
            <span>{t(locale, 'globalSearch')}</span>
          </span>
          <span className="kbd">Ctrl K</span>
        </button>
      </div>

      <div className="sidebar-scroll">
        <div className="nav-section">
          <div className="nav-section-title">{t(locale, 'views')}</div>
          <button
            className={`nav-item ${view === 'timeline' ? 'active' : ''}`}
            onClick={() => onViewChange('timeline')}
          >
            <span className="nav-item-left">
              <Clock size={14} />
              <span className="nav-item-label">{t(locale, 'timeline')}</span>
            </span>
            <span className="nav-count">{stats?.total_documents ?? 0}</span>
          </button>

          <button
            className={`nav-item ${view === 'documents' ? 'active' : ''}`}
            onClick={() => onViewChange('documents')}
          >
            <span className="nav-item-left">
              <Layers size={14} />
              <span className="nav-item-label">{t(locale, 'documents')}</span>
            </span>
            <span className="nav-count">{stats?.total_documents ?? 0}</span>
          </button>

          <button
            className={`nav-item ${view === 'final' ? 'active' : ''}`}
            onClick={() => onViewChange('final')}
          >
            <span className="nav-item-left">
              <Star size={14} />
              <span className="nav-item-label">{t(locale, 'finalDocs')}</span>
            </span>
            <span className="nav-count">{stats?.final_documents ?? 0}</span>
          </button>
        </div>

        {facets && facets.models.length > 0 && (
          <div className="nav-section">
            <div className="nav-section-title">
              <span>{t(locale, 'sourceAi')}</span>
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
            {facets.models.map((m) => {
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
                  <span style={{ opacity: 0.6, marginLeft: 2 }}>{facets.categories.length}</span>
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

        <button className="btn-icon" onClick={onOpenSettings} title={t(locale, 'settings')}>
          <Settings size={14} />
        </button>
      </div>
    </aside>
  );
};
