import fs from 'node:fs';
import path from 'node:path';
import type { AppSettings } from '../shared/types.js';

const DEFAULT_SETTINGS: Omit<AppSettings, 'dataDir'> = {
  minimizeToTray: true,
  launchAtStartup: false,
  toggleWindowShortcut: 'CommandOrControl+Alt+G',
  quickCaptureShortcut: 'CommandOrControl+Alt+S',
  locale: 'zh-CN',
  stylePreset: 'swiss',
};

export class SettingsStore {
  private readonly filePath: string;
  private readonly dataDir: string;
  private cache: Omit<AppSettings, 'dataDir'>;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    fs.mkdirSync(dataDir, { recursive: true });
    this.filePath = path.join(dataDir, 'settings.json');
    this.cache = this.load();
  }

  private load(): Omit<AppSettings, 'dataDir'> {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        return {
          minimizeToTray:
            typeof parsed.minimizeToTray === 'boolean' ? parsed.minimizeToTray : DEFAULT_SETTINGS.minimizeToTray,
          launchAtStartup:
            typeof parsed.launchAtStartup === 'boolean' ? parsed.launchAtStartup : DEFAULT_SETTINGS.launchAtStartup,
          toggleWindowShortcut:
            typeof parsed.toggleWindowShortcut === 'string'
              ? parsed.toggleWindowShortcut
              : DEFAULT_SETTINGS.toggleWindowShortcut,
          quickCaptureShortcut:
            typeof parsed.quickCaptureShortcut === 'string'
              ? parsed.quickCaptureShortcut
              : DEFAULT_SETTINGS.quickCaptureShortcut,
          locale: parsed.locale === 'en' ? 'en' : 'zh-CN',
          stylePreset: parsed.stylePreset === 'craft' ? 'craft' : 'swiss',
        };
      }
    } catch {
      // fallback to defaults
    }
    return { ...DEFAULT_SETTINGS };
  }

  get(): AppSettings {
    return { ...this.cache, dataDir: this.dataDir };
  }

  update(patch: Partial<Omit<AppSettings, 'dataDir'>>): AppSettings {
    this.cache = {
      minimizeToTray:
        patch.minimizeToTray !== undefined ? Boolean(patch.minimizeToTray) : this.cache.minimizeToTray,
      launchAtStartup:
        patch.launchAtStartup !== undefined ? Boolean(patch.launchAtStartup) : this.cache.launchAtStartup,
      toggleWindowShortcut:
        patch.toggleWindowShortcut !== undefined
          ? String(patch.toggleWindowShortcut).trim()
          : this.cache.toggleWindowShortcut,
      quickCaptureShortcut:
        patch.quickCaptureShortcut !== undefined
          ? String(patch.quickCaptureShortcut).trim()
          : this.cache.quickCaptureShortcut,
      locale: patch.locale === 'en' ? 'en' : patch.locale === 'zh-CN' ? 'zh-CN' : this.cache.locale,
      stylePreset:
        patch.stylePreset === 'craft'
          ? 'craft'
          : patch.stylePreset === 'swiss'
            ? 'swiss'
            : this.cache.stylePreset,
    };
    fs.writeFileSync(this.filePath, JSON.stringify(this.cache, null, 2), 'utf8');
    return this.get();
  }
}
