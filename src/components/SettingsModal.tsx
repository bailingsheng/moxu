import React, { useEffect, useState } from 'react';
import { X, Settings, FolderOpen, Download, Keyboard, Globe } from 'lucide-react';
import type { AppLocale, AppSettings } from '../types';
import { api, isElectronApp } from '../api';

interface SettingsModalProps {
  open: boolean;
  locale: AppLocale;
  onLocaleChange: (loc: AppLocale) => void;
  onClose: () => void;
  onToast: (msg: string) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  locale,
  onLocaleChange,
  onClose,
  onToast,
}) => {
  const [settings, setSettings] = useState<AppSettings | null>(null);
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
                      {locale === 'en' ? 'Summon / Hide Window' : '呼出 / 隐藏稿台'}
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
