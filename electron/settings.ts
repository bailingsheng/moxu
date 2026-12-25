import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { AppSettings } from '../shared/types.js';
import { DEFAULT_SEND_NAME_TEMPLATES, normalizeSendNameTemplates } from '../shared/sendName.js';
import { assertDataDirWritable } from '../core/database.js';

const DEFAULT_SETTINGS: Omit<AppSettings, 'dataDir'> = {
  minimizeToTray: true,
  launchAtStartup: false,
  toggleWindowShortcut: 'CommandOrControl+Alt+G',
  quickCaptureShortcut: 'CommandOrControl+Alt+S',
  locale: 'zh-CN',
  stylePreset: 'swiss',
  showProjects: true,
  showWorkflow: true,
  sendNameTemplates: DEFAULT_SEND_NAME_TEMPLATES.map((t) => ({ ...t })),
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
          themePreference:
            parsed.themePreference === 'light' ||
            parsed.themePreference === 'dark' ||
            parsed.themePreference === 'system'
              ? parsed.themePreference
              : undefined,
          showProjects: typeof parsed.showProjects === 'boolean' ? parsed.showProjects : true,
          showWorkflow: typeof parsed.showWorkflow === 'boolean' ? parsed.showWorkflow : true,
          sendNameTemplates:
            parsed.sendNameTemplates !== undefined
              ? normalizeSendNameTemplates(parsed.sendNameTemplates)
              : DEFAULT_SEND_NAME_TEMPLATES.map((t) => ({ ...t })),
        };
      }
    } catch {
      // fallback to defaults
    }
    return {
      ...DEFAULT_SETTINGS,
      sendNameTemplates: DEFAULT_SEND_NAME_TEMPLATES.map((t) => ({ ...t })),
    };
  }

  get(): AppSettings {
    return {
      ...this.cache,
      sendNameTemplates: (this.cache.sendNameTemplates || DEFAULT_SEND_NAME_TEMPLATES).map((t) => ({ ...t })),
      dataDir: this.dataDir,
    };
  }

  update(patch: Partial<Omit<AppSettings, 'dataDir'>>): AppSettings {
    assertDataDirWritable(this.dataDir);
    const nextCache: Omit<AppSettings, 'dataDir'> = {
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
      themePreference:
        patch.themePreference === 'light' ||
        patch.themePreference === 'dark' ||
        patch.themePreference === 'system'
          ? patch.themePreference
          : this.cache.themePreference,
      showProjects:
        patch.showProjects !== undefined ? Boolean(patch.showProjects) : (this.cache.showProjects ?? true),
      showWorkflow:
        patch.showWorkflow !== undefined ? Boolean(patch.showWorkflow) : (this.cache.showWorkflow ?? true),
      sendNameTemplates:
        patch.sendNameTemplates !== undefined
          ? normalizeSendNameTemplates(patch.sendNameTemplates)
          : this.cache.sendNameTemplates,
    };
    const tmpPath = `${this.filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      fs.writeFileSync(tmpPath, JSON.stringify(nextCache, null, 2), 'utf8');
      fs.renameSync(tmpPath, this.filePath);
    } finally {
      if (fs.existsSync(tmpPath)) {
        try {
          fs.rmSync(tmpPath, { force: true });
        } catch {
          // ignore
        }
      }
    }
    this.cache = nextCache;
    return this.get();
  }
}
