import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  FolderOpen,
  Download,
  Keyboard,
  Globe,
  Plug,
  Copy,
  Check,
  Palette,
  Send,
  Plus,
  LogOut,
  AlertTriangle,
  Archive,
  Upload,
  Sun,
  Moon,
  Monitor,
  PanelsTopLeft,
  FolderSync,
  Trash2,
  Database,
  RotateCcw,
  HelpCircle,
} from 'lucide-react';
import type {
  AppLocale,
  AppSettings,
  AppStylePreset,
  AppThemePreference,
  IntegrationInfo,
  SendNameTemplate,
  ShortcutRegistrationInfo,
  WatcherFolder,
} from '../types';
import { api, isElectronApp } from '../api';
import {
  applySendNameTemplate,
  DEFAULT_SEND_NAME_TEMPLATES,
  finalizeExportFileName,
  SEND_TEMPLATE_PLACEHOLDERS,
} from '../../shared/sendName';
import { WatcherPanel } from './WatcherPanel';
import { TrashPanel } from './TrashModal';
import { HelpPanel } from './HelpPanel';
import {
  hasSeenSettingsTip,
  isSettingsTipKey,
  markSettingsTipSeen,
  resetSettingsTips,
  SettingsPaneHead,
  type SettingsTipKey,
} from './settingsTips';

export type SettingsCategory = 'watch' | 'appearance' | 'workspace' | 'templates' | 'trash' | 'data' | 'help';

interface SettingsModalProps {
  open: boolean;
  initialTab?: SettingsCategory;
  locale: AppLocale;
  themePreference: AppThemePreference;
  stylePreset: AppStylePreset;
  sendTemplates?: SendNameTemplate[];
  previewDocSample?: {
    title: string;
    fileName?: string | null;
    versionLabel: string;
    aiModel: string;
    fileExt: string;
  };
  watchers: WatcherFolder[];
  trashCount?: number;
  onRefreshWatchers: () => Promise<void>;
  onTrashChanged?: (restored?: { docId?: string; versionId?: string }) => Promise<void> | void;
  onOpenRestored?: (target: { docId: string; versionId?: string }) => void;
  onUpdateSendTemplates?: (next: SendNameTemplate[]) => Promise<void> | void;
  authEnabled?: boolean;
  onLogout?: () => Promise<void> | void;
  onLocaleChange: (loc: AppLocale) => void;
  onThemePreferenceChange: (pref: AppThemePreference) => void;
  onStylePresetChange: (preset: AppStylePreset) => void;
  showProjects: boolean;
  showWorkflow: boolean;
  suitePeerName?: string | null;
  onToggleShowProjects: (enabled: boolean) => boolean | void;
  onToggleShowWorkflow: (enabled: boolean) => boolean | void;
  onBackupRestored?: () => Promise<void> | void;
  onClose: () => void;
  onToast: (msg: string, action?: { label: string; onClick: () => void }) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  initialTab = 'watch',
  locale,
  themePreference,
  stylePreset,
  sendTemplates = [],
  previewDocSample,
  watchers,
  trashCount = 0,
  onRefreshWatchers,
  onTrashChanged,
  onOpenRestored,
  onUpdateSendTemplates,
  authEnabled = false,
  onLogout,
  onLocaleChange,
  onThemePreferenceChange,
  onStylePresetChange,
  showProjects,
  showWorkflow,
  suitePeerName = null,
  onToggleShowProjects,
  onToggleShowWorkflow,
  onBackupRestored,
  onClose,
  onToast,
}) => {
  const isEn = locale === 'en';
  const [activeTab, setActiveTab] = useState<SettingsCategory>(initialTab);
  const [visibleTip, setVisibleTip] = useState<SettingsTipKey | null>(null);
  const [helpAnchor, setHelpAnchor] = useState<SettingsTipKey | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [integration, setIntegration] = useState<IntegrationInfo | null>(null);
  const [copiedMcp, setCopiedMcp] = useState(false);
  const [toggleKey, setToggleKey] = useState('CommandOrControl+Alt+G');
  const [captureKey, setCaptureKey] = useState('CommandOrControl+Alt+S');
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const backupFileInputRef = useRef<HTMLInputElement>(null);

  // Send template live editor state
  const [selectedTplId, setSelectedTplId] = useState<string | null>(null);
  const [tplLabel, setTplLabel] = useState('');
  const [tplPattern, setTplPattern] = useState('{标题}_{日期}');
  const patternInputRef = useRef<HTMLInputElement>(null);
  const settingsScrollRef = useRef<HTMLDivElement>(null);
  const wasOpenRef = useRef(false);
  const prevTabRef = useRef<SettingsCategory | null>(null);
  const desktop = isElectronApp();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      prevTabRef.current = null;
      setVisibleTip(null);
      setHelpAnchor(null);
      return;
    }

    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      prevTabRef.current = null;
      setHelpAnchor(null);
      if (activeTab !== initialTab) {
        setActiveTab(initialTab);
        return;
      }
    }

    if (prevTabRef.current === activeTab) return;
    prevTabRef.current = activeTab;

    if (isSettingsTipKey(activeTab) && !hasSeenSettingsTip(activeTab)) {
      markSettingsTipSeen(activeTab);
      setVisibleTip(activeTab);
    } else {
      setVisibleTip(null);
    }
  }, [open, activeTab, initialTab]);

  useLayoutEffect(() => {
    if (!open || !settingsScrollRef.current) return;
    if (activeTab === 'help' && helpAnchor) {
      const el = settingsScrollRef.current.querySelector(
        `[data-help-topic="${helpAnchor}"]`
      ) as HTMLElement | null;
      if (el) {
        settingsScrollRef.current.scrollTop = el.offsetTop < 100 ? 0 : Math.max(0, el.offsetTop - 20);
        return;
      }
    }
    settingsScrollRef.current.scrollTop = 0;
  }, [activeTab, open, helpAnchor]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (sendTemplates.length > 0) {
      const current = sendTemplates.find((t) => t.id === selectedTplId) || sendTemplates[0];
      setSelectedTplId(current.id);
      setTplLabel(current.label);
      setTplPattern(current.pattern);
    } else {
      setSelectedTplId(null);
      setTplLabel('');
      setTplPattern('{标题}_{日期}');
    }
  }, [open]);

  useEffect(() => {
    if (!open || !desktop) return;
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
  }, [open, desktop]);

  const livePreviewName = useMemo(() => {
    const sampleTitle = previewDocSample?.title || '传热学期末复习笔记';
    const sampleFileName = previewDocSample?.fileName ?? null;
    const sampleVer = previewDocSample?.versionLabel || 'v4';
    const sampleAi = previewDocSample?.aiModel || 'Antigravity';
    const sampleExt = previewDocSample?.fileExt || '.md';
    const effectivePattern = tplPattern.trim().slice(0, 120) || '{标题}';
    const stem = applySendNameTemplate(effectivePattern, {
      title: sampleTitle,
      fileName: sampleFileName,
      versionLabel: sampleVer,
      aiModel: sampleAi,
    });
    return finalizeExportFileName(stem, sampleExt, sampleTitle);
  }, [tplPattern, previewDocSample]);

  if (!open) return null;

  const formatShortcutWarning = (info?: ShortcutRegistrationInfo): string | null => {
    if (!info || info.status === 'registered' || info.status === 'disabled') return null;
    if (info.status === 'invalid') {
      return isEn
        ? 'Invalid shortcut format (e.g. CommandOrControl+Alt+G)'
        : '快捷键格式无效（示例：CommandOrControl+Alt+G）';
    }
    if (info.reason === 'duplicate') {
      return isEn ? 'Duplicates the other Moxu shortcut' : '与另一项墨序快捷键重复，请更换组合键';
    }
    return isEn ? 'Shortcut is already occupied by another app' : '快捷键已被其他程序占用，请更换组合键';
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
            isEn
              ? 'Shortcut is occupied by another app — please pick another key combo'
              : '快捷键已被其他程序占用，请更换组合键'
          );
        } else if (statuses.some((s) => s.status === 'invalid')) {
          onToast(isEn ? 'Invalid shortcut format' : '快捷键格式无效，请检查按键名称');
        } else {
          onToast(isEn ? 'Global shortcuts applied' : '全局快捷键已生效');
        }
      }
    } finally {
      setSaving(false);
    }
  };

  const insertTokenAtCursor = (token: string) => {
    const input = patternInputRef.current;
    const start = input?.selectionStart ?? tplPattern.length;
    const end = input?.selectionEnd ?? tplPattern.length;
    const next = `${tplPattern.slice(0, start)}${token}${tplPattern.slice(end)}`;
    if (next.length > 120) {
      onToast(isEn ? 'Pattern limit is 120 characters' : '文件名模板最多 120 个字符');
      return;
    }
    setTplPattern(next);
    if (input) {
      requestAnimationFrame(() => {
        input.focus();
        const caret = start + token.length;
        input.setSelectionRange(caret, caret);
      });
    }
  };

  const handleSaveTemplate = async () => {
    const cleanLabel = tplLabel.trim().slice(0, 24);
    const cleanPattern = tplPattern.trim().slice(0, 120);
    if (!cleanLabel || !cleanPattern) {
      onToast(isEn ? 'Enter template name and pattern' : '请填写模板名称与规则');
      return;
    }
    if (selectedTplId && sendTemplates.some((t) => t.id === selectedTplId)) {
      const next = sendTemplates.map((t) =>
        t.id === selectedTplId ? { ...t, label: cleanLabel, pattern: cleanPattern } : t
      );
      await onUpdateSendTemplates?.(next);
      onToast(isEn ? `Updated "${cleanLabel}"` : `已保存模板「${cleanLabel}」`);
    } else {
      const created: SendNameTemplate = {
        id: `tpl_${Date.now().toString(36)}`,
        label: cleanLabel,
        pattern: cleanPattern,
      };
      await onUpdateSendTemplates?.([...sendTemplates, created]);
      setSelectedTplId(created.id);
      onToast(isEn ? `Added "${cleanLabel}"` : `已新增模板「${cleanLabel}」`);
    }
  };

  const handleSelectTemplate = (tpl: SendNameTemplate) => {
    setSelectedTplId(tpl.id);
    setTplLabel(tpl.label);
    setTplPattern(tpl.pattern);
  };

  const handleRemoveTemplate = async (id: string) => {
    const next = sendTemplates.filter((item) => item.id !== id);
    await onUpdateSendTemplates?.(next);
    if (selectedTplId === id) {
      if (next.length > 0) {
        handleSelectTemplate(next[0]);
      } else {
        setSelectedTplId(null);
        setTplLabel('');
        setTplPattern('{标题}_{日期}');
      }
    }
  };

  const categories: { id: SettingsCategory; icon: React.ReactNode; label: string }[] = [
    { id: 'watch', icon: <FolderSync size={15} />, label: isEn ? 'Folder Watcher' : '目录监听' },
    { id: 'appearance', icon: <Palette size={15} />, label: isEn ? 'Appearance' : '外观' },
    { id: 'workspace', icon: <PanelsTopLeft size={15} />, label: isEn ? 'Workspace' : '工作区' },
    { id: 'templates', icon: <Send size={15} />, label: isEn ? 'Templates' : '发送模板' },
    { id: 'trash', icon: <Trash2 size={15} />, label: isEn ? 'Trash' : '回收站' },
    { id: 'data', icon: <Database size={15} />, label: isEn ? 'Data & Backup' : '数据与备份' },
  ];

  const openHelpTopic = (topic: SettingsTipKey) => {
    setHelpAnchor(topic);
    setActiveTab('help');
  };

  const handleResetFirstTimeTips = () => {
    resetSettingsTips();
    onToast(
      isEn
        ? 'First-time tips reset — they will appear once on next visit'
        : '已重置初次提示，下次进入各设置页时将重新显示一次'
    );
  };

  const activeWatchersCount = watchers.filter((w) => w.enabled && w.active).length;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={isEn ? 'Settings' : '设置'}
        onClick={(e) => e.stopPropagation()}
      >
        <aside className="settings-nav" role="tablist" aria-label={isEn ? 'Settings' : '设置'}>
          <div className="settings-nav-title">{isEn ? 'Settings' : '设置'}</div>
          <div className="settings-nav-list">
            {categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={activeTab === cat.id}
                className={`settings-nav-btn ${activeTab === cat.id ? 'active' : ''}`}
                onClick={() => {
                  setHelpAnchor(null);
                  setActiveTab(cat.id);
                }}
              >
                {cat.icon}
                <span className="settings-nav-label">{cat.label}</span>
                {cat.id === 'watch' && (
                  <span
                    className={`pulse-dot ${activeWatchersCount > 0 ? 'on' : ''}`}
                    style={{ marginLeft: 'auto' }}
                  />
                )}
                {cat.id === 'trash' && trashCount > 0 && (
                  <span className="settings-inline-count" style={{ marginLeft: 'auto' }}>
                    {trashCount}
                  </span>
                )}
              </button>
            ))}

            <div className="settings-nav-help-wrap">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'help'}
                className={`settings-nav-btn ${activeTab === 'help' ? 'active' : ''}`}
                onClick={() => {
                  setHelpAnchor(null);
                  setActiveTab('help');
                }}
              >
                <HelpCircle size={15} />
                <span className="settings-nav-label">{isEn ? 'Help' : '帮助'}</span>
              </button>
            </div>
          </div>
        </aside>

        <div className="settings-main">
          <button
            type="button"
            className="btn-icon settings-close-btn"
            onClick={onClose}
            aria-label={isEn ? 'Close' : '关闭'}
          >
            <X size={16} />
          </button>

          <div className="settings-scroll" ref={settingsScrollRef}>
            {activeTab === 'appearance' && (
              <div className="settings-pane-content">
                <div className="settings-pane-head">
                  <h3>{isEn ? 'Appearance' : '外观'}</h3>
                </div>

                {/* Color Mode (Light / Dark / System) */}
                <div className="settings-flat-row">
                  <div className="settings-label">{isEn ? 'Theme Mode' : '色彩模式'}</div>
                  <div className="segmented-mini settings-theme-seg">
                    {(
                      [
                        { id: 'light', icon: <Sun size={12} />, label: isEn ? 'Light' : '浅色' },
                        { id: 'dark', icon: <Moon size={12} />, label: isEn ? 'Dark' : '深色' },
                        { id: 'system', icon: <Monitor size={12} />, label: isEn ? 'System' : '跟随系统' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={themePreference === opt.id ? 'active' : ''}
                        onClick={() => {
                          onThemePreferenceChange(opt.id);
                          updatePatch({ themePreference: opt.id });
                        }}
                      >
                        {opt.icon}
                        <span>{opt.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="settings-section-divider" />

                {/* Visual Style Preset Cards */}
                <div className="settings-flat-section">
                  <div className="settings-section-title">{isEn ? 'Visual Style' : '视觉风格'}</div>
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
                      <div className="style-card-foot">
                        <div>
                          <div className="style-card-name">{isEn ? 'Swiss Editorial' : '瑞士编辑部'}</div>
                          <div className="style-card-sub">{isEn ? 'Crisp 1px grid · Cobalt' : '纯粹 1px 网格 · 钴蓝秩序'}</div>
                        </div>
                        {stylePreset === 'swiss' && <Check size={15} style={{ color: 'var(--gold)' }} />}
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
                      <div className="style-card-foot">
                        <div>
                          <div className="style-card-name">{isEn ? 'Tactile Craft' : '柔砂浮纸'}</div>
                          <div className="style-card-sub">{isEn ? 'Warm sand · Floating paper' : '暖砂画布 · 浮起纸页'}</div>
                        </div>
                        {stylePreset === 'craft' && <Check size={15} style={{ color: 'var(--gold)' }} />}
                      </div>
                    </button>
                  </div>
                </div>

                <div className="settings-section-divider" />

                {/* Interface Language */}
                <div className="settings-flat-row">
                  <div className="settings-label">
                    <Globe size={14} />
                    {isEn ? 'Interface Language' : '界面语言'}
                  </div>
                  <div className="segmented-mini">
                    <button
                      type="button"
                      className={locale === 'zh-CN' ? 'active' : ''}
                      onClick={() => {
                        onLocaleChange('zh-CN');
                        updatePatch({ locale: 'zh-CN' });
                      }}
                    >
                      中文
                    </button>
                    <button
                      type="button"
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
              </div>
            )}

            {activeTab === 'workspace' && (
              <div className="settings-pane-content">
                <SettingsPaneHead
                  title={isEn ? 'Workspace' : '工作区'}
                  locale={locale}
                  helpTopic="workspace"
                  onOpenHelp={openHelpTopic}
                  firstTimeTip={
                    visibleTip === 'workspace'
                      ? isEn
                        ? 'Hiding a module only simplifies the sidebar — all projects, collections, and tasks remain safely stored.'
                        : '关闭模块仅隐藏侧栏入口，所有项目、资料集与任务数据都会完整保留。'
                      : undefined
                  }
                  onDismissTip={() => setVisibleTip(null)}
                />

                <div className="settings-flat-row">
                  <div className="settings-label">{isEn ? 'Show Project Space' : '显示项目空间'}</div>
                  <input
                    type="checkbox"
                    role="switch"
                    className="moxu-toggle"
                    aria-label={isEn ? 'Show Project Space' : '显示项目空间'}
                    checked={showProjects}
                    onChange={(e) => {
                      const next = e.target.checked;
                      if (onToggleShowProjects(next) === false) return;
                      updatePatch({ showProjects: next });
                    }}
                  />
                </div>

                <div className="settings-flat-row">
                  <div className="settings-label">{isEn ? 'Show AI Collaboration' : '显示 AI 协作'}</div>
                  <input
                    type="checkbox"
                    role="switch"
                    className="moxu-toggle"
                    aria-label={isEn ? 'Show AI Collaboration' : '显示 AI 协作'}
                    checked={showWorkflow}
                    onChange={(e) => {
                      const next = e.target.checked;
                      if (onToggleShowWorkflow(next) === false) return;
                      updatePatch({ showWorkflow: next });
                    }}
                  />
                </div>

                {desktop && settings && (
                  <>
                    <div className="settings-section-divider" />
                    <div className="settings-section-title">{isEn ? 'Desktop Behavior' : '桌面端行为'}</div>

                    <div className="settings-flat-row">
                      <div className="settings-label">
                        {isEn ? 'Minimize to System Tray on Close' : '关闭窗口时最小化到系统托盘'}
                      </div>
                      <input
                        type="checkbox"
                        role="switch"
                        className="moxu-toggle"
                        checked={settings.minimizeToTray}
                        onChange={(e) => updatePatch({ minimizeToTray: e.target.checked })}
                      />
                    </div>

                    <div className="settings-flat-row">
                      <div className="settings-label">{isEn ? 'Launch at System Startup' : '开机自动启动'}</div>
                      <input
                        type="checkbox"
                        role="switch"
                        className="moxu-toggle"
                        checked={settings.launchAtStartup}
                        onChange={(e) => updatePatch({ launchAtStartup: e.target.checked })}
                      />
                    </div>

                    <div className="settings-section-divider" />

                    {(() => {
                      const toggleWarn = formatShortcutWarning(settings.shortcutStatus?.toggleWindowShortcut);
                      const captureWarn = formatShortcutWarning(settings.shortcutStatus?.quickCaptureShortcut);
                      return (
                        <div className="settings-flat-section">
                          <div className="settings-section-title">
                            <Keyboard size={14} />
                            <span>{isEn ? 'Global Shortcuts' : '全局快捷键'}</span>
                          </div>
                          <div className="settings-shortcut-grid">
                            <div className="field">
                              <label className="field-label">
                                {isEn ? 'Summon / Hide Window' : '呼出 / 隐藏墨序'}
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
                                {isEn ? 'Quick Capture Clipboard' : '剪贴板一键收录'}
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
                          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
                            <button
                              type="button"
                              className="btn-outline"
                              disabled={saving}
                              onClick={() =>
                                updatePatch({
                                  toggleWindowShortcut: toggleKey,
                                  quickCaptureShortcut: captureKey,
                                })
                              }
                            >
                              {isEn ? 'Apply Shortcuts' : '应用快捷键'}
                            </button>
                          </div>
                        </div>
                      );
                    })()}
                  </>
                )}
              </div>
            )}

            {activeTab === 'templates' && (
              <div className="settings-pane-content">
                <SettingsPaneHead
                  title={isEn ? 'Send Filename Templates' : '发送模板'}
                  locale={locale}
                  helpTopic="templates"
                  onOpenHelp={openHelpTopic}
                  firstTimeTip={
                    visibleTip === 'templates'
                      ? isEn
                        ? 'Apply temporary naming patterns when sending or exporting — your original file names never change.'
                        : '改名发送时按模板生成临时文件名，本地原文件名保持不变。点击下方变量标签可插入到光标处。'
                      : undefined
                  }
                  onDismissTip={() => setVisibleTip(null)}
                />

                {/* Existing Template Selector Chips */}
                <div className="tpl-chip-bar">
                  {sendTemplates.map((tpl) => {
                    const isSelected = tpl.id === selectedTplId;
                    return (
                      <div
                        key={tpl.id}
                        className={`tpl-select-chip ${isSelected ? 'active' : ''}`}
                        onClick={() => handleSelectTemplate(tpl)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleSelectTemplate(tpl);
                          }
                        }}
                      >
                        <span>{tpl.label}</span>
                        <button
                          type="button"
                          className="tpl-chip-remove"
                          title={isEn ? 'Delete template' : '删除模板'}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleRemoveTemplate(tpl.id);
                          }}
                        >
                          <X size={11} />
                        </button>
                      </div>
                    );
                  })}
                  <button
                    type="button"
                    className={`tpl-add-chip ${selectedTplId === null ? 'active' : ''}`}
                    onClick={() => {
                      setSelectedTplId(null);
                      setTplLabel('');
                      setTplPattern('{标题}_{日期}');
                      requestAnimationFrame(() => patternInputRef.current?.focus());
                    }}
                  >
                    <Plus size={12} />
                    <span>{isEn ? 'New' : '新建模板'}</span>
                  </button>
                </div>

                {/* Live Template Editor */}
                <div className="tpl-editor-grid">
                  <div className="field">
                    <label className="field-label">{isEn ? 'Template Name' : '模板名称'}</label>
                    <input
                      className="input"
                      maxLength={24}
                      value={tplLabel}
                      onChange={(e) => setTplLabel(e.target.value.slice(0, 24))}
                      placeholder={isEn ? 'e.g. Homework' : '例如：交作业'}
                    />
                  </div>
                  <div className="field">
                    <label className="field-label tpl-pattern-label-row">
                      <span>{isEn ? 'Filename Pattern' : '文件名模板'}</span>
                      {tplPattern.length >= 90 && (
                        <span className={`tpl-char-count ${tplPattern.length >= 120 ? 'at-limit' : ''}`}>
                          {tplPattern.length}/120
                        </span>
                      )}
                    </label>
                    <input
                      ref={patternInputRef}
                      className="input"
                      maxLength={120}
                      style={{ fontFamily: 'var(--font-mono)' }}
                      value={tplPattern}
                      onChange={(e) => setTplPattern(e.target.value.slice(0, 120))}
                      placeholder={isEn ? '{title}_{date}' : '{标题}_{日期}'}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleSaveTemplate();
                        }
                      }}
                    />
                  </div>
                </div>

                <div className="tpl-tokens-row">
                  {SEND_TEMPLATE_PLACEHOLDERS.map((p) => (
                    <button
                      key={p.token}
                      type="button"
                      className="tpl-token-pill"
                      title={p.hint}
                      onClick={() => insertTokenAtCursor(p.token)}
                    >
                      {p.token}
                    </button>
                  ))}
                </div>

                {/* Real-time Filename Preview */}
                <div className="tpl-live-preview">
                  <div className="tpl-live-preview-label">{isEn ? 'Filename Preview' : '文件名预览'}</div>
                  <div className="tpl-live-preview-value">{livePreviewName}</div>
                </div>

                <div className="tpl-editor-actions">
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={async () => {
                      const defaults = DEFAULT_SEND_NAME_TEMPLATES.map((t) => ({ ...t }));
                      await onUpdateSendTemplates?.(defaults);
                      handleSelectTemplate(defaults[0]);
                      onToast(isEn ? 'Reset templates to defaults' : '已恢复默认命名模板');
                    }}
                  >
                    <RotateCcw size={13} />
                    <span>{isEn ? 'Reset defaults' : '恢复默认'}</span>
                  </button>
                  <button
                    type="button"
                    className="btn-solid"
                    disabled={!tplLabel.trim() || !tplPattern.trim()}
                    onClick={() => void handleSaveTemplate()}
                  >
                    <Check size={14} />
                    <span>
                      {selectedTplId
                        ? isEn
                          ? 'Save Template'
                          : '保存模板'
                        : isEn
                          ? 'Add Template'
                          : '添加模板'}
                    </span>
                  </button>
                </div>
              </div>
            )}

            {activeTab === 'watch' && (
              <WatcherPanel
                locale={locale}
                watchers={watchers}
                showFirstTimeTip={visibleTip === 'watch'}
                onDismissTip={() => setVisibleTip(null)}
                onOpenHelp={() => openHelpTopic('watch')}
                onRefresh={onRefreshWatchers}
                onToast={onToast}
              />
            )}

            {activeTab === 'trash' && (
              <TrashPanel
                active={open && activeTab === 'trash'}
                embedded
                locale={locale}
                showFirstTimeTip={visibleTip === 'trash'}
                onDismissTip={() => setVisibleTip(null)}
                onOpenHelp={() => openHelpTopic('trash')}
                onTrashChanged={onTrashChanged}
                onOpenRestored={onOpenRestored}
                onToast={onToast}
              />
            )}

            {activeTab === 'data' && (
              <div className="settings-pane-content">
                <SettingsPaneHead
                  title={isEn ? 'Data & Backup' : '数据与备份'}
                  locale={locale}
                  helpTopic="data"
                  onOpenHelp={openHelpTopic}
                  firstTimeTip={
                    visibleTip === 'data'
                      ? isEn
                        ? 'Everything stays stored locally. Full restore automatically saves a safety snapshot of your current data first.'
                        : '所有文档、历史版本、PDF、项目资料集与工作流附件均本地存储；从备份恢复前会自动保留当前数据的安全副本。'
                      : undefined
                  }
                  onDismissTip={() => setVisibleTip(null)}
                />

                {desktop && settings ? (
                  <>
                    <div className="settings-flat-section">
                      <div className="settings-section-title">
                        {isEn ? 'Local Storage Folder' : '本地数据目录'}
                      </div>
                      <div className="settings-mono-path">{settings.dataDir}</div>
                      <div className="settings-btn-row">
                        <button type="button" className="btn-outline" onClick={() => api.openDataDir()}>
                          <FolderOpen size={13} />
                          <span>{isEn ? 'Open Data Folder' : '打开数据目录'}</span>
                        </button>
                        <button
                          type="button"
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
                                  isEn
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
                          <span>
                            {exporting
                              ? isEn
                                ? 'Exporting...'
                                : '正在导出...'
                              : isEn
                                ? 'Export Readable Folder'
                                : '导出可读归档目录'}
                          </span>
                        </button>
                      </div>
                    </div>

                    <div className="settings-section-divider" />

                    <div className="settings-flat-section">
                      <div className="settings-section-title">
                        <Archive size={14} />
                        <span>{isEn ? 'Full Backup & Restore' : '完整快照备份与恢复'}</span>
                      </div>
                      <div className="settings-btn-row">
                        <button
                          type="button"
                          className="btn-outline"
                          disabled={backingUp || restoring}
                          onClick={async () => {
                            setBackingUp(true);
                            try {
                              const res = await api.createFullBackup();
                              if (res.saved) {
                                onToast(
                                  isEn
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
                          <span>
                            {backingUp
                              ? isEn
                                ? 'Backing up...'
                                : '正在备份...'
                              : isEn
                                ? 'Create Full Backup (.zip)'
                                : '创建完整备份'}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="btn-outline"
                          disabled={backingUp || restoring}
                          onClick={async () => {
                            const ok = window.confirm(
                              isEn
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
                                  isEn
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
                          <span>
                            {restoring
                              ? isEn
                                ? 'Restoring...'
                                : '正在恢复...'
                              : isEn
                                ? 'Restore Backup'
                                : '从备份恢复'}
                          </span>
                        </button>
                      </div>
                    </div>

                    {integration && (
                      <>
                        <div className="settings-section-divider" />
                        <div className="settings-flat-section">
                          <div className="settings-section-title">
                            <Plug size={14} />
                            <span>{isEn ? 'AI Direct Output (MCP & Inbox)' : 'AI 工具直出接入（MCP / 直出目录）'}</span>
                          </div>
                          <div className="settings-btn-row" style={{ marginBottom: 8 }}>
                            <button
                              type="button"
                              className="btn-outline"
                              onClick={async () => {
                                await navigator.clipboard.writeText(integration.mcpConfigJson);
                                setCopiedMcp(true);
                                onToast(isEn ? 'Copied MCP JSON config' : '已复制 MCP 配置 JSON');
                                setTimeout(() => setCopiedMcp(false), 1800);
                              }}
                            >
                              {copiedMcp ? <Check size={13} style={{ color: 'var(--ok)' }} /> : <Copy size={13} />}
                              <span>{isEn ? 'Copy MCP JSON' : '复制 MCP 配置'}</span>
                            </button>
                            <button type="button" className="btn-outline" onClick={() => api.openInboxDir()}>
                              <FolderOpen size={13} />
                              <span>{isEn ? 'Open Output Inbox' : '打开内置直出目录'}</span>
                            </button>
                          </div>
                          <div className="settings-mono-path">Inbox: {integration.inboxDir}</div>
                        </div>
                      </>
                    )}
                  </>
                ) : (
                  <div className="settings-flat-section">
                    <div className="settings-section-title">
                      <Archive size={14} />
                      <span>{isEn ? 'Full Backup & Restore' : '完整备份与恢复'}</span>
                    </div>
                    <div className="settings-btn-row">
                      <button
                        type="button"
                        className="btn-outline"
                        disabled={backingUp || restoring}
                        onClick={async () => {
                          setBackingUp(true);
                          try {
                            const res = await api.createFullBackup();
                            if (res.saved) {
                              onToast(isEn ? 'Backup download started' : '已开始下载完整备份包');
                            }
                          } catch (err) {
                            onToast(err instanceof Error ? err.message : '备份失败');
                          } finally {
                            setBackingUp(false);
                          }
                        }}
                      >
                        <Archive size={13} />
                        <span>
                          {backingUp
                            ? isEn
                              ? 'Backing up...'
                              : '正在备份...'
                            : isEn
                              ? 'Download Full Backup'
                              : '下载完整备份'}
                        </span>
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
                            isEn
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
                                isEn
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
                        <span>
                          {restoring
                            ? isEn
                              ? 'Restoring...'
                              : '正在恢复...'
                            : isEn
                              ? 'Restore from Backup'
                              : '上传备份恢复'}
                        </span>
                      </button>
                    </div>

                    {authEnabled && onLogout && (
                      <>
                        <div className="settings-section-divider" />
                        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                          <button type="button" className="btn-outline" onClick={() => onLogout()}>
                            <LogOut size={13} />
                            <span>{isEn ? 'Sign Out' : '退出当前登录'}</span>
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}

            {activeTab === 'help' && (
              <HelpPanel
                locale={locale}
                peerName={suitePeerName}
                highlightedTopic={helpAnchor}
                onResetFirstTimeTips={handleResetFirstTimeTips}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
