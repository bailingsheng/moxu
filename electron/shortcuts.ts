import type { ShortcutRegistrationInfo, ShortcutStatusMap } from '../shared/types.js';

export interface ShortcutRegistrar {
  unregisterAll(): void;
  register(accelerator: string, callback: () => void): boolean;
}

export interface ShortcutConfig {
  toggleWindowShortcut: string;
  quickCaptureShortcut: string;
}

export interface ShortcutHandlers {
  onToggleWindow: () => void;
  onQuickCapture: () => void;
}

function normalizeAcceleratorKey(acc: string): string {
  return acc
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/^cmdorctrl\+/, 'commandorcontrol+')
    .replace(/\+cmdorctrl\+/, '+commandorcontrol+');
}

function tryRegisterSingle(
  rawAccelerator: string,
  registrar: ShortcutRegistrar,
  callback: () => void,
  usedKeys: Set<string>
): ShortcutRegistrationInfo {
  const accelerator = String(rawAccelerator || '').trim();
  if (!accelerator) {
    return { accelerator: '', status: 'disabled' };
  }

  const normalized = normalizeAcceleratorKey(accelerator);
  if (usedKeys.has(normalized)) {
    return {
      accelerator,
      status: 'conflict',
      reason: 'duplicate',
    };
  }

  try {
    const ok = registrar.register(accelerator, callback);
    if (ok) {
      usedKeys.add(normalized);
      return { accelerator, status: 'registered' };
    }
    return {
      accelerator,
      status: 'conflict',
      reason: 'occupied',
    };
  } catch (err) {
    console.warn('[Shortcut] register failed:', accelerator, err);
    return {
      accelerator,
      status: 'invalid',
      reason: 'invalid_format',
    };
  }
}

export function registerAllShortcuts(
  cfg: ShortcutConfig,
  registrar: ShortcutRegistrar,
  handlers: ShortcutHandlers
): ShortcutStatusMap {
  registrar.unregisterAll();
  const usedKeys = new Set<string>();

  const toggleWindowShortcut = tryRegisterSingle(
    cfg.toggleWindowShortcut,
    registrar,
    handlers.onToggleWindow,
    usedKeys
  );

  const quickCaptureShortcut = tryRegisterSingle(
    cfg.quickCaptureShortcut,
    registrar,
    handlers.onQuickCapture,
    usedKeys
  );

  return {
    toggleWindowShortcut,
    quickCaptureShortcut,
  };
}
