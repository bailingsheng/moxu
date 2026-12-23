import React, { useCallback, useEffect, useState } from 'react';
import {
  X,
  Settings,
  FolderOpen,
  Download,
  Keyboard,
  Globe,
  Plug,
  Copy,
  Check,
  Palette,
  Trash2,
  RotateCcw,
  Send,
  Plus,
  LogOut,
  AlertTriangle,
  Archive,
  Upload,
} from 'lucide-react';
import type {
  AppLocale,
  AppSettings,
  AppStylePreset,
  IntegrationInfo,
  SendNameTemplate,
  ShortcutRegistrationInfo,
  TrashItem,
} from '../types';
import { api, isElectronApp } from '../api';
import { formatDateTime, formatRelativeTime, getModelColor } from '../utils';
import { DEFAULT_SEND_NAME_TEMPLATES, SEND_TEMPLATE_PLACEHOLDERS } from '../../shared/sendName';

type SettingsTab = 'general' | 'trash';

interface SettingsModalProps {
  open: boolean;
  locale: AppLocale;
  stylePreset: AppStylePreset;
  sendTemplates?: SendNameTemplate[];
  onUpdateSendTemplates?: (next: SendNameTemplate[]) => Promise<void> | void;
  authEnabled?: boolean;
  onLogout?: () => Promise<void> | void;
  onLocaleChange: (loc: AppLocale) => void;
  onStylePresetChange: (preset: AppStylePreset) => void;
  showProjects: boolean;
  showWorkflow: boolean;
  onToggleShowProjects: (enabled: boolean) => void;
  onToggleShowWorkflow: (enabled: boolean) => void;
  onTrashChanged?: (restored?: { docId?: string; versionId?: string }) => Promise<void> | void;
  onBackupRestored?: () => Promise<void> | void;
  onClose: () => void;
  onToast: (msg: string) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  locale,
  stylePreset,
  sendTemplates = [],
  onUpdateSendTemplates,
  authEnabled = false,
  onLogout,
  onLocaleChange,
  onStylePresetChange,
  showProjects,
  showWorkflow,
  onToggleShowProjects,
  onToggleShowWorkflow,
  onTrashChanged,
  onBackupRestored,
  onClose,
  onToast,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>('general');
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [integration, setIntegration] = useState<IntegrationInfo | null>(null);
  const [copiedMcp, setCopiedMcp] = useState(false);
  const [toggleKey, setToggleKey] = useState('CommandOrControl+Alt+G');
  const [captureKey, setCaptureKey] = useState('CommandOrControl+Alt+S');
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const backupFileInputRef = React.useRef<HTMLInputElement>(null);
  const [newTplLabel, setNewTplLabel] = useState('');
  const [newTplPattern, setNewTplPattern] = useState('');
  const [trashItems, setTrashItems] = useState<TrashItem[]>([]);
  const [trashLoading, setTrashLoading] = useState(false);
  const [busyTrashKey, setBusyTrashKey] = useState<string | null>(null);
  const desktop = isElectronApp();

  const loadTrash = useCallback(async () => {
    setTrashLoading(true);
    try {
      const items = await api.listTrash();
      setTrashItems(items);
    } catch {
      setTrashItems([]);
    } finally {
      setTrashLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      setActiveTab('general');
      return;
    }
    loadTrash();
    if (!desktop) return;
    api.getSettings().then((s) => {
      if (s) {
        setSettings(s);
        setToggleKey(s.toggleWindowShortcut);
        setCaptureKey(s.quickCaptureShortcut);
      }
    });
    api.getIntegrationInfo().then((info) => {
      if (info) setIntegration(info);
    });
  }, [open, desktop, loadTrash]);

  if (!open) return null;

  const formatShortcutWarning = (info?: ShortcutRegistrationInfo): string | null => {
    if (!info || info.status === 'registered' || info.status === 'disabled') return null;
    if (info.status === 'invalid') {
      return locale === 'en'
        ? 'Invalid shortcut format (e.g. CommandOrControl+Alt+G)'
        : '快捷键格式无效（示例：CommandOrControl+Alt+G）';
    }
    if (info.reason === 'duplicate') {
      return locale === 'en'
        ? 'Duplicates the other Moxu shortcut'
        : '与另一项墨序快捷键重复，请更换组合键';
    }
    return locale === 'en'
      ? 'Shortcut is already occupied by another app'
      : '快捷键已被其他程序占用，请更换组合键';
  };

  const updatePatch = async (patch: Partial<Omit<AppSettings, 'dataDir'>>) => {
    if (!desktop) return;
    setSaving(true);
    try {
      const updated = await api.updateSettings(patch);
      if (updated) setSettings(updated);
      const isShortcutPatch =
        patch.toggleWindowShortcut !== undefined || patch.quickCaptureShortcut !== undefined;
      if (isShortcutPatch && updated?.shortcutStatus) {
        const statuses = [
          updated.shortcutStatus.toggleWindowShortcut,
          updated.shortcutStatus.quickCaptureShortcut,
        ];
        if (statuses.some((s) => s.status === 'conflict')) {
          onToast(
            locale === 'en'
              ? 'Shortcut is occupied by another app — please pick another key combo'
              : '快捷键已被其他程序占用，请更换组合键'
          );
        } else if (statuses.some((s) => s.status === 'invalid')) {
          onToast(
            locale === 'en' ? 'Invalid shortcut format' : '快捷键格式无效，请检查按键名称'
          );
        } else {
          onToast(locale === 'en' ? 'Global shortcuts applied' : '全局快捷键已生效');
        }
      } else {
        onToast(locale === 'en' ? 'Settings saved' : '偏好设置已保存');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleRestoreItem = async (item: TrashItem) => {
    const key = `${item.kind}:${item.id}`;
    setBusyTrashKey(key);
    try {
      if (item.kind === 'document') {
        await api.restoreDocument(item.id);
        await loadTrash();
        await onTrashChanged?.({ docId: item.id });
        onToast(
          locale === 'en' ? `Restored "${item.title}"` : `已恢复文档「${item.title}」`
        );
      } else {
        await api.restoreVersion(item.id);
        await loadTrash();
        await onTrashChanged?.({ docId: item.document_id, versionId: item.id });
        onToast(
          locale === 'en'
            ? `Restored ${item.version_label || 'version'}`
            : `已恢复版本 ${item.version_label || ''}`
        );
      }
    } finally {
      setBusyTrashKey(null);
    }
  };

  const handlePurgeItem = async (item: TrashItem) => {
    const confirmMsg =
      item.kind === 'document'
        ? locale === 'en'
          ? `Permanently delete "${item.title}" and all its versions? This cannot be undone.`
          : `确定彻底删除文档「${item.title}」及其全部版本？此操作不可撤销。`
        : locale === 'en'
          ? `Permanently delete ${item.version_label || 'this version'} of "${item.title}"? This cannot be undone.`
          : `确定彻底删除「${item.title}」的版本 ${item.version_label || ''}？此操作不可撤销。`;
    if (!window.confirm(confirmMsg)) return;

    const key = `${item.kind}:${item.id}`;
    setBusyTrashKey(key);
    try {
      if (item.kind === 'document') {
        await api.permanentlyDeleteDocument(item.id);
      } else {
        await api.permanentlyDeleteVersion(item.id);
      }
      await loadTrash();
      await onTrashChanged?.();
      onToast(locale === 'en' ? 'Permanently deleted' : '已彻底删除');
    } finally {
      setBusyTrashKey(null);
    }
  };

  const handleEmptyTrash = async () => {
    if (trashItems.length === 0) return;
    const confirmMsg =
      locale === 'en'
        ? `Permanently delete all ${trashItems.length} item(s) in Trash? This cannot be undone.`
        : `确定清空回收站中的全部 ${trashItems.length} 项记录？此操作不可撤销。`;
    if (!window.confirm(confirmMsg)) return;

    setBusyTrashKey('__empty__');
    try {
      const res = await api.emptyTrash();
      await loadTrash();
      await onTrashChanged?.();
      onToast(
        locale === 'en'
          ? `Emptied Trash (${res.removed} removed)`
          : `已清空回收站（彻底清理 ${res.removed} 项）`
      );
    } finally {
      setBusyTrashKey(null);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-tab-strip" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'general'}
              className={`modal-tab-btn ${activeTab === 'general' ? 'active' : ''}`}
              onClick={() => setActiveTab('general')}
            >
              <Settings size={14} />
              <span>{locale === 'en' ? 'Preferences' : '偏好设置'}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'trash'}
              className={`modal-tab-btn ${activeTab === 'trash' ? 'active' : ''}`}
              onClick={() => {
                setActiveTab('trash');
                loadTrash();
              }}
            >
              <Trash2 size={14} />
              <span>{locale === 'en' ? 'Trash' : '回收站'}</span>
              {trashItems.length > 0 && (
                <span className="trash-count-badge">{trashItems.length}</span>
              )}
            </button>
          </div>
          <button className="btn-icon" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          {activeTab === 'general' ? (
            <>
              {/* Visual Style Preset Picker */}
              <div className="settings-block">
                <div className="settings-label" style={{ marginBottom: 8 }}>
                  <Palette size={13} />
                  {locale === 'en' ? 'Visual Style' : '界面美术风格'}
                </div>
                <div className="style-picker-grid">
                  <button
                    type="button"
                    className={`style-option-card ${stylePreset === 'swiss' ? 'active' : ''}`}
                    onClick={() => {
                      onStylePresetChange('swiss');
                      updatePatch({ stylePreset: 'swiss' });
                    }}
                  >
                    <div
                      className="style-mini-preview"
                      style={{ background: '#ffffff', border: '1px solid #d4d4d8' }}
                    >
                      <div style={{ background: '#f6f6f6', borderRight: '1px solid #e4e4e7', padding: 6 }}>
                        <div style={{ width: 10, height: 10, borderRadius: 2, background: '#09090b', marginBottom: 5 }} />
                        <div style={{ height: 4, width: '100%', background: '#d4d4d8', marginBottom: 3 }} />
                        <div style={{ height: 4, width: '70%', background: '#e4e4e7' }} />
                      </div>
                      <div style={{ background: '#fafafa', borderRight: '1px solid #e4e4e7', padding: 6 }}>
                        <div style={{ height: 12, borderRadius: 2, border: '1px solid #1d4ed8', background: 'rgba(29,78,216,0.08)', marginBottom: 4 }} />
                        <div style={{ height: 10, borderRadius: 2, background: '#f1f1f2' }} />
                      </div>
                      <div style={{ background: '#ffffff', padding: 6 }}>
                        <div style={{ height: 5, width: '72%', background: '#09090b', marginBottom: 5 }} />
                        <div style={{ height: 3, width: '100%', background: '#d4d4d8', marginBottom: 3 }} />
                        <div style={{ height: 3, width: '82%', background: '#e4e4e7' }} />
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <div>
                        <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-primary)' }}>
                          {locale === 'en' ? 'Swiss Editorial' : '瑞士编辑部'}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          {locale === 'en' ? 'Crisp 1px grid · Cobalt' : '纯粹 1px 网格 · 钴蓝秩序'}
                        </div>
                      </div>
                      {stylePreset === 'swiss' && <Check size={14} style={{ color: 'var(--gold)' }} />}
                    </div>
                  </button>

                  <button
                    type="button"
                    className={`style-option-card ${stylePreset === 'craft' ? 'active' : ''}`}
                    onClick={() => {
                      onStylePresetChange('craft');
                      updatePatch({ stylePreset: 'craft' });
                    }}
                  >
                    <div
                      className="style-mini-preview"
                      style={{ background: '#edeae4', border: '1px solid rgba(34,32,29,0.14)', padding: 4, gap: 4 }}
                    >
                      <div style={{ background: '#edeae4', padding: 3 }}>
                        <div style={{ width: 10, height: 10, borderRadius: 3, background: '#22201d', marginBottom: 4 }} />
                        <div style={{ height: 4, width: '100%', borderRadius: 2, background: '#d7d1c6', marginBottom: 3 }} />
                        <div style={{ height: 4, width: '70%', borderRadius: 2, background: '#dfd9cf' }} />
                      </div>
                      <div style={{ background: '#edeae4', padding: 3 }}>
                        <div style={{ height: 12, borderRadius: 4, background: '#ffffff', border: '1px solid rgba(194,120,3,0.35)', marginBottom: 4 }} />
                        <div style={{ height: 10, borderRadius: 4, background: '#e4e0d8' }} />
                      </div>
                      <div style={{ background: '#ffffff', borderRadius: 6, padding: 5, boxShadow: '0 2px 6px rgba(34,32,29,0.08)' }}>
                        <div style={{ height: 5, width: '72%', borderRadius: 2, background: '#22201d', marginBottom: 5 }} />
                        <div style={{ height: 3, width: '100%', borderRadius: 2, background: '#d7d1c6', marginBottom: 3 }} />
                        <div style={{ height: 3, width: '82%', borderRadius: 2, background: '#e4e0d8' }} />
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <div>
                        <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-primary)' }}>
                          {locale === 'en' ? 'Tactile Craft' : '柔砂浮纸'}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          {locale === 'en' ? 'Warm sand · Floating paper' : '暖砂画布 · 浮起纸页'}
                        </div>
                      </div>
                      {stylePreset === 'craft' && <Check size={14} style={{ color: 'var(--gold)' }} />}
                    </div>
                  </button>
                </div>
              </div>

              {/* Language */}
              <div className="settings-row">
                <div>
                  <div className="settings-label">
                    <Globe size={13} />
                    {locale === 'en' ? 'Interface Language' : '界面语言'}
                  </div>
                  <div className="settings-desc">
                    {locale === 'en' ? 'Switch between Simplified Chinese and English' : '支持中英文界面无缝切换'}
                  </div>
                </div>
                <div className="segmented-mini">
                  <button
                    className={locale === 'zh-CN' ? 'active' : ''}
                    onClick={() => {
                      onLocaleChange('zh-CN');
                      updatePatch({ locale: 'zh-CN' });
                    }}
                  >
                    中文
                  </button>
                  <button
                    className={locale === 'en' ? 'active' : ''}
                    onClick={() => {
                      onLocaleChange('en');
                      updatePatch({ locale: 'en' });
                    }}
                  >
                    English
                  </button>
                </div>
              </div>

              {/* Workspace Modules (2 independent switches) */}
              <div className="settings-block">
                <div className="settings-label" style={{ marginBottom: 4 }}>
                  {locale === 'en' ? 'Workspace Modules' : '工作区模块'}
                </div>
                <div className="settings-desc" style={{ marginBottom: 10 }}>
                  {locale === 'en'
                    ? 'Hiding a module only simplifies the sidebar — all projects, collections, and tasks remain safely stored.'
                    : '关闭模块仅隐藏界面入口，所有项目、资料集与任务数据都会完整保留。'}
                </div>
                <div className="settings-row" style={{ padding: '6px 0', borderBottom: '1px solid var(--border-subtle)' }}>
                  <div>
                    <div className="settings-label" style={{ fontSize: 12.5 }}>
                      {locale === 'en' ? 'Show Project Space' : '显示项目空间'}
                    </div>
                    <div className="settings-desc">
                      {locale === 'en'
                        ? 'Organize knowledge across multi-collection projects and pinned versions'
                        : '用项目与资料集整理长期知识体系，支持一篇文档多处归类与固定版本'}
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={showProjects}
                    onChange={(e) => {
                      onToggleShowProjects(e.target.checked);
                      updatePatch({ showProjects: e.target.checked });
                    }}
                  />
                </div>
                <div className="settings-row" style={{ padding: '8px 0 2px', borderBottom: 'none' }}>
                  <div>
                    <div className="settings-label" style={{ fontSize: 12.5 }}>
                      {locale === 'en' ? 'Show AI Collaboration' : '显示 AI 协作'}
                    </div>
                    <div className="settings-desc">
                      {locale === 'en'
                        ? 'Enable Documents ⇄ AI Collab switcher for drafts, handoffs, and multi-step workflows'
                        : '开启顶部「文档 ⇄ AI 协作」切换，用于草稿存档、换 AI 接力与多步骤工作流'}
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={showWorkflow}
                    onChange={(e) => {
                      onToggleShowWorkflow(e.target.checked);
                      updatePatch({ showWorkflow: e.target.checked });
                    }}
                  />
                </div>
              </div>

              {/* Send Filename Templates */}
              <div className="settings-block">
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    marginBottom: 4,
                  }}
                >
                  <div className="settings-label">
                    <Send size={13} />
                    {locale === 'en' ? 'Send Filename Templates' : '改名发送快捷模板'}
                  </div>
                  <button
                    type="button"
                    className="sample-banner-btn"
                    style={{ fontSize: 11 }}
                    onClick={async () => {
                      await onUpdateSendTemplates?.(DEFAULT_SEND_NAME_TEMPLATES.map((t) => ({ ...t })));
                      onToast(locale === 'en' ? 'Reset templates to defaults' : '已恢复默认命名模板');
                    }}
                  >
                    {locale === 'en' ? 'Reset defaults' : '恢复默认'}
                  </button>
                </div>
                <div className="settings-desc" style={{ marginBottom: 10 }}>
                  {locale === 'en'
                    ? 'Apply one-click templates when sending files with a temporary custom name (never renames local files).'
                    : '点击预览栏「改名发送」可一键套用以下模板，发给老师/微信时自动改名，不改动原文件。'}
                </div>

                {sendTemplates.length > 0 && (
                  <div className="settings-tpl-list">
                    {sendTemplates.map((tpl) => (
                      <div key={tpl.id} className="settings-tpl-row">
                        <span className="settings-tpl-label">{tpl.label}</span>
                        <code className="settings-tpl-pattern">{tpl.pattern}</code>
                        <button
                          type="button"
                          className="tiny-icon-btn"
                          title={locale === 'en' ? 'Remove template' : '删除模板'}
                          onClick={() =>
                            onUpdateSendTemplates?.(sendTemplates.filter((item) => item.id !== tpl.id))
                          }
                        >
                          <X size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="settings-tpl-add">
                  <input
                    className="input"
                    style={{ width: 118, flexShrink: 0, height: 30, fontSize: 12 }}
                    placeholder={locale === 'en' ? 'Name (e.g. Lab)' : '名称，如交作业'}
                    value={newTplLabel}
                    onChange={(e) => setNewTplLabel(e.target.value)}
                  />
                  <input
                    className="input"
                    style={{ flex: 1, height: 30, fontSize: 12, fontFamily: 'var(--font-mono)' }}
                    placeholder={locale === 'en' ? 'Pattern e.g. ID_Name_{title}' : '规则，如 2023XXXX_姓名_{标题}'}
                    value={newTplPattern}
                    onChange={(e) => setNewTplPattern(e.target.value)}
                    onKeyDown={async (e) => {
                      if (e.key === 'Enter' && newTplLabel.trim() && newTplPattern.trim()) {
                        e.preventDefault();
                        const created: SendNameTemplate = {
                          id: `tpl_${Date.now().toString(36)}`,
                          label: newTplLabel.trim().slice(0, 24),
                          pattern: newTplPattern.trim().slice(0, 120),
                        };
                        await onUpdateSendTemplates?.([...sendTemplates, created]);
                        setNewTplLabel('');
                        setNewTplPattern('');
                        onToast(`已新增模板「${created.label}」`);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn-outline"
                    style={{ height: 30, padding: '0 10px', fontSize: 12, flexShrink: 0 }}
                    onClick={async () => {
                      if (!newTplLabel.trim() || !newTplPattern.trim()) {
                        onToast(locale === 'en' ? 'Enter name and pattern' : '请填写模板名称与规则');
                        return;
                      }
                      const created: SendNameTemplate = {
                        id: `tpl_${Date.now().toString(36)}`,
                        label: newTplLabel.trim().slice(0, 24),
                        pattern: newTplPattern.trim().slice(0, 120),
                      };
                      await onUpdateSendTemplates?.([...sendTemplates, created]);
                      setNewTplLabel('');
                      setNewTplPattern('');
                      onToast(`已新增模板「${created.label}」`);
                    }}
                  >
                    <Plus size={12} />
                    {locale === 'en' ? 'Add' : '添加'}
                  </button>
                </div>
                <div className="rename-tpl-tokens" style={{ marginTop: 7 }}>
                  {SEND_TEMPLATE_PLACEHOLDERS.map((p) => (
                    <button
                      key={p.token}
                      type="button"
                      className="rename-token-btn"
                      title={p.hint}
                      onClick={() => setNewTplPattern((cur) => `${cur}${p.token}`)}
                    >
                      {p.token}
                    </button>
                  ))}
                </div>
              </div>

              {desktop && settings && (
                <>
                  {/* System Tray */}
                  <div className="settings-row">
                    <div>
                      <div className="settings-label">
                        {locale === 'en' ? 'Minimize to System Tray on Close' : '关闭窗口时最小化到系统托盘'}
                      </div>
                      <div className="settings-desc">
                        {locale === 'en'
                          ? 'Keep folder watchers and global shortcuts active in the background'
                          : '保持后台目录监听与全局快捷键持续生效'}
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.minimizeToTray}
                      onChange={(e) => updatePatch({ minimizeToTray: e.target.checked })}
                    />
                  </div>

                  {/* Startup */}
                  <div className="settings-row">
                    <div>
                      <div className="settings-label">
                        {locale === 'en' ? 'Launch at System Startup' : '开机自动启动'}
                      </div>
                      <div className="settings-desc">
                        {locale === 'en'
                          ? 'Applies when running the packaged desktop installer'
                          : '打包安装正式版后随系统启动自动后台驻留'}
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.launchAtStartup}
                      onChange={(e) => updatePatch({ launchAtStartup: e.target.checked })}
                    />
                  </div>

                  {/* Shortcuts */}
                  {(() => {
                    const toggleWarn = formatShortcutWarning(settings.shortcutStatus?.toggleWindowShortcut);
                    const captureWarn = formatShortcutWarning(settings.shortcutStatus?.quickCaptureShortcut);
                    return (
                      <div className="settings-block">
                        <div className="settings-label" style={{ marginBottom: 8 }}>
                          <Keyboard size={13} />
                          {locale === 'en' ? 'Global Shortcuts' : '全局快捷键'}
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                          <div className="field">
                            <label className="field-label">
                              {locale === 'en' ? 'Summon / Hide Window' : '呼出 / 隐藏墨序'}
                            </label>
                            <input
                              className={`input ${toggleWarn ? 'input-error' : ''}`}
                              style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}
                              value={toggleKey}
                              onChange={(e) => setToggleKey(e.target.value)}
                            />
                            {toggleWarn && (
                              <div className="shortcut-warning">
                                <AlertTriangle size={12} />
                                <span>{toggleWarn}</span>
                              </div>
                            )}
                          </div>
                          <div className="field">
                            <label className="field-label">
                              {locale === 'en' ? 'Quick Capture Clipboard' : '剪贴板一键收录'}
                            </label>
                            <input
                              className={`input ${captureWarn ? 'input-error' : ''}`}
                              style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}
                              value={captureKey}
                              onChange={(e) => setCaptureKey(e.target.value)}
                            />
                            {captureWarn && (
                              <div className="shortcut-warning">
                                <AlertTriangle size={12} />
                                <span>{captureWarn}</span>
                              </div>
                            )}
                          </div>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
                          <button
                            className="btn-outline"
                            disabled={saving}
                            onClick={() =>
                              updatePatch({
                                toggleWindowShortcut: toggleKey,
                                quickCaptureShortcut: captureKey,
                              })
                            }
                          >
                            {locale === 'en' ? 'Apply Shortcuts' : '应用快捷键'}
                          </button>
                        </div>
                      </div>
                    );
                  })()}

                  {/* AI Direct Output Integration (MCP + Inbox) */}
                  {integration && (
                    <div className="settings-block">
                      <div className="settings-label" style={{ marginBottom: 4 }}>
                        <Plug size={13} />
                        {locale === 'en' ? 'AI Direct Output (MCP & Output Inbox)' : 'AI 工具直出接入（MCP / 直出目录）'}
                      </div>
                      <div className="settings-desc" style={{ marginBottom: 10, lineHeight: 1.55 }}>
                        {locale === 'en'
                          ? 'Connect Antigravity, Claude Code, Cursor, or Codex via MCP, or drop generated files into the built-in Output Inbox to archive directly into Moxu.'
                          : '将下方 MCP 配置接入 Antigravity / Claude Code / Cursor / Codex，或让脚本直接输出到内置「直出目录」，每次产出都会实时归档进墨序。'}
                      </div>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                        <button
                          className="btn-outline"
                          onClick={async () => {
                            await navigator.clipboard.writeText(integration.mcpConfigJson);
                            setCopiedMcp(true);
                            onToast(locale === 'en' ? 'Copied MCP JSON config' : '已复制 MCP 配置 JSON');
                            setTimeout(() => setCopiedMcp(false), 1800);
                          }}
                        >
                          {copiedMcp ? <Check size={13} style={{ color: '#10b981' }} /> : <Copy size={13} />}
                          {locale === 'en' ? 'Copy MCP JSON' : '复制 MCP 配置'}
                        </button>
                        <button className="btn-outline" onClick={() => api.openInboxDir()}>
                          <FolderOpen size={13} />
                          {locale === 'en' ? 'Open AI Output Inbox' : '打开内置直出目录'}
                        </button>
                      </div>
                      <div
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontSize: 11,
                          color: 'var(--text-muted)',
                          wordBreak: 'break-all',
                        }}
                      >
                        Inbox: {integration.inboxDir}
                      </div>
                    </div>
                  )}

                  {/* Local Data & Export */}
                  <div className="settings-block">
                    <div className="settings-label" style={{ marginBottom: 4 }}>
                      {locale === 'en' ? 'Local-First Storage & Data Freedom' : '本地数据存储与自由导出'}
                    </div>
                    <div
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: 11.5,
                        color: 'var(--text-muted)',
                        wordBreak: 'break-all',
                        marginBottom: 10,
                      }}
                    >
                      {settings.dataDir}
                    </div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <button className="btn-outline" onClick={() => api.openDataDir()}>
                        <FolderOpen size={13} />
                        {locale === 'en' ? 'Open Data Folder' : '打开数据目录'}
                      </button>
                      <button
                        className="btn-outline"
                        disabled={exporting}
                        onClick={async () => {
                          setExporting(true);
                          try {
                            const res = await api.exportAllArchive();
                            if (res.exported) {
                              const extras = [
                                res.pdfs ? `${res.pdfs} 份 PDF` : '',
                                res.projects ? `${res.projects} 个项目` : '',
                                res.tasks ? `${res.tasks} 项任务` : '',
                                res.missingFiles ? `缺失 ${res.missingFiles} 份原件，详见 _export-warnings.json` : '',
                              ].filter(Boolean);
                              onToast(
                                locale === 'en'
                                  ? `Exported ${res.count || 0} docs${res.tasks ? `, ${res.tasks} tasks` : ''}${res.missingFiles ? ` (${res.missingFiles} missing — see _export-warnings.json)` : ''}`
                                  : `已导出 ${res.count || 0} 篇文档${extras.length ? `（含 ${extras.join('、')}）` : ''}`
                              );
                            }
                          } catch (err) {
                            onToast(err instanceof Error ? err.message : '导出失败');
                          } finally {
                            setExporting(false);
                          }
                        }}
                      >
                        <Download size={13} />
                        {exporting
                          ? locale === 'en'
                            ? 'Exporting...'
                            : '正在导出...'
                          : locale === 'en'
                            ? 'Export Readable Folder'
                            : '导出可读归档目录'}
                      </button>
                      <button
                        className="btn-outline"
                        disabled={backingUp || restoring}
                        onClick={async () => {
                          setBackingUp(true);
                          try {
                            const res = await api.createFullBackup();
                            if (res.saved) {
                              onToast(
                                locale === 'en'
                                  ? 'Full backup snapshot saved'
                                  : '完整备份包已保存（含数据库、全部版本、PDF 与工作流资料）'
                              );
                            }
                          } catch (err) {
                            onToast(err instanceof Error ? err.message : '创建完整备份失败');
                          } finally {
                            setBackingUp(false);
                          }
                        }}
                      >
                        <Archive size={13} />
                        {backingUp
                          ? locale === 'en'
                            ? 'Backing up...'
                            : '正在备份...'
                          : locale === 'en'
                            ? 'Create Full Backup (.zip)'
                            : '创建完整备份'}
                      </button>
                      <button
                        className="btn-outline"
                        disabled={backingUp || restoring}
                        onClick={async () => {
                          const ok = window.confirm(
                            locale === 'en'
                              ? 'Restore from a Moxu full backup? Current data will be safely backed up first before replacing.'
                              : '确定从完整备份包恢复？恢复前会自动保留当前数据的安全副本。'
                          );
                          if (!ok) return;
                          setRestoring(true);
                          try {
                            const res = await api.restoreFullBackup();
                            if (res.restored) {
                              await onBackupRestored?.();
                              const warnSuffix = res.warnings?.length ? `（提示：${res.warnings[0]}）` : '';
                              onToast(
                                locale === 'en'
                                  ? `Backup restored cleanly${res.warnings?.length ? ` (${res.warnings[0]})` : ''}`
                                  : `已恢复备份（${res.manifest?.counts.documents ?? 0} 篇文档，${res.manifest?.counts.tasks ?? 0} 项任务）${warnSuffix}`
                              );
                              onClose();
                            }
                          } catch (err) {
                            onToast(err instanceof Error ? err.message : '恢复备份失败');
                          } finally {
                            setRestoring(false);
                          }
                        }}
                      >
                        <Upload size={13} />
                        {restoring
                          ? locale === 'en'
                            ? 'Restoring...'
                            : '正在恢复...'
                          : locale === 'en'
                            ? 'Restore Backup'
                            : '从备份恢复'}
                      </button>
                    </div>
                  </div>
                </>
              )}

              {!desktop && (
                <div className="settings-block" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div className="settings-label">
                    <Archive size={13} />
                    {locale === 'en' ? 'Full Backup & Restore' : '完整备份与恢复'}
                  </div>
                  <div className="settings-desc" style={{ lineHeight: 1.55 }}>
                    {locale === 'en'
                      ? 'Download a full snapshot (.zip) of SQLite, versions, PDFs, projects, and workflow sources, or restore one safely. Web upload defaults to 1 GiB (adjust MOXU_MAX_BACKUP_MB or use the Desktop app for larger archives).'
                      : '导出包含数据库、全部版本、PDF、项目资料集与工作流附件的完整快照（.zip），或随时安全恢复。Web 端默认上传恢复上限为 1 GiB，更大归档可通过服务端 MOXU_MAX_BACKUP_MB 调高上限或改用桌面端直接恢复。'}
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn-outline"
                      disabled={backingUp || restoring}
                      onClick={async () => {
                        setBackingUp(true);
                        try {
                          const res = await api.createFullBackup();
                          if (res.saved) {
                            onToast(locale === 'en' ? 'Backup download started' : '已开始下载完整备份包');
                          }
                        } catch (err) {
                          onToast(err instanceof Error ? err.message : '备份失败');
                        } finally {
                          setBackingUp(false);
                        }
                      }}
                    >
                      <Archive size={13} />
                      {backingUp
                        ? locale === 'en' ? 'Backing up...' : '正在备份...'
                        : locale === 'en' ? 'Download Full Backup' : '下载完整备份'}
                    </button>
                    <input
                      ref={backupFileInputRef}
                      type="file"
                      accept=".zip"
                      hidden
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        const ok = window.confirm(
                          locale === 'en'
                            ? `Restore backup "${file.name}"? Current data will be backed up automatically first.`
                            : `确定从「${file.name}」恢复数据？恢复前会自动保留当前数据安全副本。`
                        );
                        if (!ok) return;
                        setRestoring(true);
                        try {
                          const res = await api.restoreFullBackup(file);
                          if (res.restored) {
                            await onBackupRestored?.();
                            const warnSuffix = res.warnings?.length ? `（提示：${res.warnings[0]}）` : '';
                            onToast(
                              locale === 'en'
                                ? `Backup restored cleanly${res.warnings?.length ? ` (${res.warnings[0]})` : ''}`
                                : `已恢复备份（${res.manifest?.counts.documents ?? 0} 篇文档，${res.manifest?.counts.tasks ?? 0} 项任务）${warnSuffix}`
                            );
                            onClose();
                          }
                        } catch (err) {
                          onToast(err instanceof Error ? err.message : '恢复备份失败');
                        } finally {
                          setRestoring(false);
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="btn-outline"
                      disabled={backingUp || restoring}
                      onClick={() => backupFileInputRef.current?.click()}
                    >
                      <Upload size={13} />
                      {restoring
                        ? locale === 'en' ? 'Restoring...' : '正在恢复...'
                        : locale === 'en' ? 'Restore from Backup' : '上传备份恢复'}
                    </button>
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--text-muted)', lineHeight: 1.6 }}>
                    {locale === 'en'
                      ? 'Running in Web mode. Install the desktop app (Electron) for system tray, global shortcuts, native drag-out, and Word live auto-versioning.'
                      : '当前运行在 Web 模式。下载独立桌面客户端（Electron）可进一步启用系统托盘、全局快捷键、原生文件拖出与 Word 直开自动存版。'}
                  </div>
                  {authEnabled && onLogout && (
                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <button
                        type="button"
                        className="btn-outline"
                        onClick={() => onLogout()}
                      >
                        <LogOut size={13} />
                        {locale === 'en' ? 'Sign Out' : '退出当前登录'}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="trash-panel">
              <div className="trash-toolbar">
                <span className="trash-summary">
                  {trashItems.length > 0
                    ? locale === 'en'
                      ? `${trashItems.length} item(s) · Restore anytime`
                      : `共 ${trashItems.length} 项 · 可随时恢复至原列表`
                    : locale === 'en'
                      ? 'Deleted documents and versions are kept here until purged.'
                      : '删除的文档与历史版本会暂存在此，可随时恢复。'}
                </span>
                {trashItems.length > 0 && (
                  <button
                    type="button"
                    className="btn-outline trash-empty-btn"
                    disabled={busyTrashKey !== null}
                    onClick={handleEmptyTrash}
                  >
                    <Trash2 size={13} />
                    <span>{locale === 'en' ? 'Empty Trash' : '清空回收站'}</span>
                  </button>
                )}
              </div>

              {trashLoading && trashItems.length === 0 ? (
                <div className="trash-empty">
                  <div className="trash-empty-desc">
                    {locale === 'en' ? 'Loading...' : '正在加载...'}
                  </div>
                </div>
              ) : trashItems.length === 0 ? (
                <div className="trash-empty">
                  <div className="empty-icon" style={{ width: 40, height: 40 }}>
                    <Trash2 size={17} />
                  </div>
                  <div className="empty-title" style={{ fontSize: 13.5 }}>
                    {locale === 'en' ? 'Trash is empty' : '回收站为空'}
                  </div>
                  <div className="trash-empty-desc">
                    {locale === 'en'
                      ? 'When you delete a document or version, it moves here first so nothing is lost by accident.'
                      : '误删的文档或历史版本会先移入这里，不会立即彻底清除。'}
                  </div>
                </div>
              ) : (
                <div className="trash-list">
                  {trashItems.map((item) => {
                    const key = `${item.kind}:${item.id}`;
                    const isBusy = busyTrashKey === key || busyTrashKey === '__empty__';
                    const kindLabel =
                      item.kind === 'document'
                        ? (item.version_count || 1) > 1
                          ? locale === 'en'
                            ? `Doc · ${item.version_count}v`
                            : `整篇 · ${item.version_count}版`
                          : locale === 'en'
                            ? 'Document'
                            : '整篇文档'
                        : item.version_label || 'v1';

                    return (
                      <div key={key} className="trash-item">
                        <div className="trash-item-main">
                          <div className="trash-item-head">
                            <span className="trash-item-title" title={item.title}>
                              {item.title}
                            </span>
                            <span
                              className={`trash-kind-badge ${item.kind === 'version' ? 'is-version' : ''}`}
                            >
                              {kindLabel}
                            </span>
                          </div>
                          <div className="trash-item-meta">
                            <span className="trash-meta-ai">
                              <span
                                className="model-dot"
                                style={{ background: getModelColor(item.ai_model) }}
                              />
                              <span>{item.ai_model}</span>
                            </span>
                            {item.file_ext && <span className="trash-meta-ext">{item.file_ext}</span>}
                            <span
                              className="trash-meta-time"
                              title={formatDateTime(item.deleted_at)}
                            >
                              {locale === 'en'
                                ? `Deleted ${formatRelativeTime(item.deleted_at)}`
                                : `删除于 ${formatRelativeTime(item.deleted_at)}`}
                            </span>
                          </div>
                          {item.note && (
                            <div className="trash-item-note" title={item.note}>
                              {item.note}
                            </div>
                          )}
                        </div>

                        <div className="trash-item-actions">
                          <button
                            type="button"
                            className="btn-outline trash-restore-btn"
                            disabled={isBusy}
                            onClick={() => handleRestoreItem(item)}
                          >
                            <RotateCcw size={12} />
                            <span>{locale === 'en' ? 'Restore' : '恢复'}</span>
                          </button>
                          <button
                            type="button"
                            className="btn-icon trash-purge-btn"
                            disabled={isBusy}
                            title={locale === 'en' ? 'Delete permanently' : '彻底删除'}
                            onClick={() => handlePurgeItem(item)}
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
          )}
        </div>
      </div>
    </div>
  );
};
