import React, { useEffect, useState } from 'react';
import { X, Settings, FolderOpen, Download, Keyboard, Globe, Plug, Copy, Check, Palette } from 'lucide-react';
import type { AppLocale, AppSettings, AppStylePreset, IntegrationInfo } from '../types';
import { api, isElectronApp } from '../api';

interface SettingsModalProps {
  open: boolean;
  locale: AppLocale;
  stylePreset: AppStylePreset;
  onLocaleChange: (loc: AppLocale) => void;
  onStylePresetChange: (preset: AppStylePreset) => void;
  onClose: () => void;
  onToast: (msg: string) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  locale,
  stylePreset,
  onLocaleChange,
  onStylePresetChange,
  onClose,
  onToast,
}) => {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [integration, setIntegration] = useState<IntegrationInfo | null>(null);
  const [copiedMcp, setCopiedMcp] = useState(false);
  const [toggleKey, setToggleKey] = useState('CommandOrControl+Alt+G');
  const [captureKey, setCaptureKey] = useState('CommandOrControl+Alt+S');
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const desktop = isElectronApp();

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

  if (!open) return null;

  const updatePatch = async (patch: Partial<Omit<AppSettings, 'dataDir'>>) => {
    if (!desktop) return;
    setSaving(true);
    try {
      const updated = await api.updateSettings(patch);
      if (updated) setSettings(updated);
      onToast(locale === 'en' ? 'Settings saved' : '偏好设置已保存');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Settings size={16} />
            <span className="modal-title">{locale === 'en' ? 'Preferences' : '偏好设置'}</span>
          </div>
          <button className="btn-icon" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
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
                      className="input"
                      style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}
                      value={toggleKey}
                      onChange={(e) => setToggleKey(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label className="field-label">
                      {locale === 'en' ? 'Quick Capture Clipboard' : '剪贴板一键收录'}
                    </label>
                    <input
                      className="input"
                      style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}
                      value={captureKey}
                      onChange={(e) => setCaptureKey(e.target.value)}
                    />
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
                          onToast(
                            locale === 'en'
                              ? `Exported ${res.count} documents to standard folders`
                              : `已导出 ${res.count} 篇文档及全部历史版本`
                          );
                        }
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
                        ? 'Export Standard Archive'
                        : '一键导出全部归档包'}
                  </button>
                </div>
              </div>
            </>
          )}

          {!desktop && (
            <div style={{ fontSize: 12.5, color: 'var(--text-muted)', lineHeight: 1.6 }}>
              当前运行在浏览器预览模式。运行独立桌面客户端（Electron）即可启用系统托盘、全局快捷键、原生文件夹选择、Word 直开自动存版与一键归档导出。
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
