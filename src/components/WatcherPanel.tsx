import React, { useState } from 'react';
import { RefreshCw, Trash2, FolderOpen, ChevronRight } from 'lucide-react';
import type { AppLocale, WatcherFolder } from '../types';
import { api, isElectronApp } from '../api';
import { formatVersionTime } from '../utils';
import { SettingsPaneHead } from './settingsTips';

interface WatcherPanelProps {
  locale: AppLocale;
  watchers: WatcherFolder[];
  showFirstTimeTip?: boolean;
  onDismissTip?: () => void;
  onOpenHelp?: () => void;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

function splitFolderPath(raw: string): { parent: string; sep: string; leaf: string } {
  const trimmed = raw.replace(/[\\/]+$/, '');
  const idx = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'));
  if (idx <= 0 || idx === trimmed.length - 1) return { parent: '', sep: '', leaf: raw };
  return {
    parent: trimmed.slice(0, idx),
    sep: trimmed[idx],
    leaf: trimmed.slice(idx + 1),
  };
}

export const WatcherPanel: React.FC<WatcherPanelProps> = ({
  locale,
  watchers,
  showFirstTimeTip = false,
  onDismissTip,
  onOpenHelp,
  onRefresh,
  onToast,
}) => {
  const isEn = locale === 'en';
  const desktop = isElectronApp();
  const [folderPath, setFolderPath] = useState('');
  const [aiModelDefault, setAiModelDefault] = useState('本地自动捕获');
  const [categoryDefault, setCategoryDefault] = useState('自动收录');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [scanningId, setScanningId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const trimmedPath = folderPath.trim();

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!trimmedPath) {
      setError(isEn ? 'Please select or enter a folder path first' : '请先选择或输入本地文件夹路径');
      return;
    }
    setAdding(true);
    try {
      await api.addWatcher({
        folderPath: trimmedPath,
        aiModelDefault: aiModelDefault.trim() || '本地自动捕获',
        categoryDefault: categoryDefault.trim() || '自动收录',
      });
      setFolderPath('');
      await onRefresh();
      onToast(isEn ? 'Folder watch enabled' : '已开启目录自动监听');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : isEn ? 'Failed to add folder' : '添加失败');
    } finally {
      setAdding(false);
    }
  };

  const handleScan = async (id: string) => {
    setScanningId(id);
    try {
      const res = await api.scanWatcher(id);
      await onRefresh();
      if (isEn) {
        const parts = [`${res.scanned} found`];
        if (res.processed > 0) {
          parts.push(`processed ${res.processed} (${res.imported} imported, ${res.updated} updated)`);
        } else if (res.unchanged > 0) {
          parts.push('all up to date');
        }
        if (res.failed > 0) {
          parts.push(`${res.failed} failed`);
        }
        if (res.skipped > 0) {
          parts.push(`${res.skipped} remaining — click Sync again to continue`);
        }
        onToast(`Scan complete: ${parts.join(', ')}`);
      } else {
        const parts = [`发现 ${res.scanned} 个`];
        if (res.processed > 0) {
          parts.push(`本次处理 ${res.processed} 个（新收录 ${res.imported} 篇，更新 ${res.updated} 版）`);
        } else if (res.unchanged > 0) {
          parts.push('全部已是最新');
        }
        if (res.failed > 0) {
          parts.push(`失败 ${res.failed} 个`);
        }
        if (res.skipped > 0) {
          parts.push(`剩余 ${res.skipped} 个待同步，可再次点击「同步已有」继续`);
        }
        onToast(`扫描完成：${parts.join('，')}`);
      }
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : isEn ? 'Scan failed' : '扫描失败');
    } finally {
      setScanningId(null);
    }
  };

  return (
    <div className="settings-pane-content">
      <SettingsPaneHead
        title={isEn ? 'Folder Watcher' : '目录监听'}
        locale={locale}
        helpTopic="watch"
        onOpenHelp={onOpenHelp ? () => onOpenHelp() : undefined}
        firstTimeTip={
          showFirstTimeTip
            ? isEn
              ? 'Keep old versions even when files are overwritten (rapid saves may merge). Supports Markdown, Word (.docx), PDF, Excel, PowerPoint, code & images.'
              : '覆盖保存也不丢旧版本（保存稳定后自动留版，连续快速保存可能合并）。支持 Markdown、Word (.docx)、PDF、表格、演示稿、代码与图片。'
            : undefined
        }
        onDismissTip={onDismissTip}
      />

      <form className="watcher-add-form" onSubmit={handleAdd}>
        <div className="watcher-add-row">
          <input
            className="input watcher-path-input"
            value={folderPath}
            onChange={(e) => {
              setFolderPath(e.target.value);
              if (error) setError('');
            }}
            placeholder={isEn ? 'Select a folder or enter full path' : '选择文件夹或输入路径'}
          />
          {desktop && (
            <button
              type="button"
              className="btn-outline watcher-pick-btn"
              onClick={async () => {
                const picked = await api.pickFolder();
                if (picked) {
                  setFolderPath(picked);
                  if (error) setError('');
                }
              }}
            >
              <FolderOpen size={14} />
              <span>{isEn ? 'Browse' : '选择目录'}</span>
            </button>
          )}
          <button
            type="submit"
            className="btn-solid watcher-submit-btn"
            disabled={adding || !trimmedPath}
          >
            {adding ? (isEn ? 'Adding...' : '添加中...') : isEn ? 'Add' : '添加'}
          </button>
        </div>

        <div className="watcher-advanced">
          <button
            type="button"
            className={`watcher-advanced-toggle ${advancedOpen ? 'open' : ''}`}
            aria-expanded={advancedOpen}
            onClick={() => setAdvancedOpen((v) => !v)}
          >
            <ChevronRight size={13} className="watcher-advanced-chevron" />
            <span>{isEn ? 'Advanced options' : '高级选项'}</span>
          </button>
          {advancedOpen && (
            <div className="watcher-advanced-grid">
              <div className="field">
                <label className="field-label">{isEn ? 'Default AI source' : '默认来源标识'}</label>
                <input
                  className="input"
                  value={aiModelDefault}
                  onChange={(e) => setAiModelDefault(e.target.value)}
                  placeholder="本地自动捕获"
                />
              </div>
              <div className="field">
                <label className="field-label">{isEn ? 'Default tag' : '默认标签'}</label>
                <input
                  className="input"
                  value={categoryDefault}
                  onChange={(e) => setCategoryDefault(e.target.value)}
                  placeholder="自动收录"
                />
              </div>
            </div>
          )}
        </div>

        {error && <div className="watcher-error-text">{error}</div>}
      </form>

      <div className="settings-section-divider" />

      <div className="watcher-list-section">
        <div className="settings-section-title">
          {isEn ? 'Watched Folders' : '已配置目录'}
          {watchers.length > 0 && <span className="settings-inline-count">{watchers.length}</span>}
        </div>

        {watchers.length === 0 ? (
          <div className="watcher-empty-hint">
            {isEn ? 'No watched folders yet' : '暂未配置监听目录'}
          </div>
        ) : (
          <div className="watcher-folder-list">
            {watchers.map((w) => {
              const isRunning = Boolean(w.enabled && w.active && w.exists);
              const isStarting = Boolean(w.enabled && w.exists && w.starting && !w.active);
              const needsRestart = Boolean(w.enabled && w.exists && !w.active && !w.starting);
              const needsCatchUp = Boolean(w.needs_sync && w.exists);
              const { parent, sep, leaf } = splitFolderPath(w.folder_path);
              const statusText = !w.exists
                ? isEn
                  ? 'Path missing'
                  : '路径不存在'
                : !w.enabled
                  ? isEn
                    ? 'Paused'
                    : '已暂停'
                  : isStarting
                    ? isEn
                      ? 'Connecting...'
                      : '连接中...'
                    : !w.active
                      ? isEn
                        ? 'Watcher inactive'
                        : '监听未启动'
                      : w.last_event_at
                        ? isEn
                          ? `Watching · Last captured ${formatVersionTime(w.last_event_at, locale)}`
                          : `运行中 · 最近捕获 ${formatVersionTime(w.last_event_at, locale)}`
                        : isEn
                          ? 'Watching · Waiting for changes'
                          : '运行中 · 等待文件变动';

              return (
                <div key={w.id} className="watcher-folder-row">
                  <div className="watcher-folder-info">
                    <div className="watcher-folder-path" title={w.folder_path}>
                      {parent && <span className="watcher-folder-parent">{parent}</span>}
                      {sep && <span className="watcher-folder-sep">{sep}</span>}
                      <span className="watcher-folder-leaf">{leaf}</span>
                    </div>
                    <div className="watcher-folder-meta">
                      <span className={`pulse-dot ${isRunning ? 'on' : isStarting ? 'starting' : ''}`} />
                      <span>{statusText}</span>
                      {needsCatchUp && (
                        <>
                          <span className="doc-byline-sep">·</span>
                          <span className="watcher-catchup-hint">
                            {isEn ? 'Sync recommended' : '重连后建议同步'}
                          </span>
                        </>
                      )}
                      <span className="doc-byline-sep">·</span>
                      <span>{w.ai_model_default}</span>
                      <span className="doc-byline-sep">·</span>
                      <span>#{w.category_default}</span>
                    </div>
                  </div>

                  <div className="watcher-folder-actions">
                    <button
                      type="button"
                      className={`btn-ghost watcher-action-btn ${needsCatchUp ? 'is-recommended' : ''}`}
                      disabled={scanningId === w.id || !w.exists}
                      onClick={() => handleScan(w.id)}
                      title={
                        needsCatchUp
                          ? isEn
                            ? 'Folder reconnected — sync files created while disconnected'
                            : '目录已重新接入，点击补收断开期间的新增文件'
                          : isEn
                            ? 'Import existing files in this folder'
                            : '立刻把该目录下已有文件同步入库'
                      }
                    >
                      <RefreshCw size={12} className={scanningId === w.id ? 'generating' : ''} />
                      <span>{scanningId === w.id ? (isEn ? 'Scanning' : '扫描中') : isEn ? 'Sync' : '同步已有'}</span>
                    </button>

                    {needsRestart && (
                      <button
                        type="button"
                        className="btn-ghost watcher-action-btn watcher-retry-btn"
                        onClick={async () => {
                          await api.toggleWatcher(w.id, true);
                          await onRefresh();
                        }}
                      >
                        {isEn ? 'Retry' : '重试'}
                      </button>
                    )}

                    <button
                      type="button"
                      className="btn-outline watcher-action-btn"
                      onClick={async () => {
                        await api.toggleWatcher(w.id, !w.enabled);
                        await onRefresh();
                      }}
                    >
                      {w.enabled ? (isEn ? 'Pause' : '暂停') : isEn ? 'Resume' : '启用'}
                    </button>

                    <button
                      type="button"
                      className="btn-icon danger"
                      style={{ width: 28, height: 28 }}
                      onClick={async () => {
                        await api.deleteWatcher(w.id);
                        await onRefresh();
                        onToast(isEn ? 'Removed watched folder' : '已移除监听目录');
                      }}
                      title={isEn ? 'Remove watcher' : '移除监听'}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
