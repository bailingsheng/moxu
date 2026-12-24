import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { SettingsStore } from '../electron/settings';

test('SettingsStore preserves undefined themePreference for legacy settings.json and persists explicit values', () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moxu-settings-test-'));
  try {
    const settingsPath = path.join(rootDir, 'settings.json');
    fs.writeFileSync(
      settingsPath,
      JSON.stringify({ locale: 'zh-CN', stylePreset: 'swiss', minimizeToTray: true }),
      'utf8'
    );

    const store = new SettingsStore(rootDir);
    assert.equal(store.get().themePreference, undefined);

    // Updating an unrelated field must not coerce missing themePreference to 'light'
    store.update({ locale: 'en' });
    assert.equal(store.get().themePreference, undefined);

    // Setting explicit system / dark preference persists across reloads
    store.update({ themePreference: 'system' });
    assert.equal(new SettingsStore(rootDir).get().themePreference, 'system');

    store.update({ themePreference: 'dark' });
    assert.equal(new SettingsStore(rootDir).get().themePreference, 'dark');
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});
