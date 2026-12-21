import test from 'node:test';
import assert from 'node:assert/strict';
import { registerAllShortcuts, type ShortcutRegistrar } from '../electron/shortcuts';

test('registerAllShortcuts reports registered, occupied conflict, duplicate, invalid format, and disabled states', () => {
  let unregistered = 0;
  const occupied = new Set(['CommandOrControl+Alt+G']);

  const fakeRegistrar: ShortcutRegistrar = {
    unregisterAll() {
      unregistered += 1;
    },
    register(accelerator: string) {
      if (accelerator.includes('???')) {
        throw new Error('Invalid accelerator');
      }
      if (occupied.has(accelerator)) {
        return false;
      }
      return true;
    },
  };

  // 1. Occupied by another app -> conflict (reason: occupied)
  const s1 = registerAllShortcuts(
    {
      toggleWindowShortcut: 'CommandOrControl+Alt+G',
      quickCaptureShortcut: 'CommandOrControl+Alt+S',
    },
    fakeRegistrar,
    { onToggleWindow: () => {}, onQuickCapture: () => {} }
  );
  assert.equal(unregistered, 1);
  assert.equal(s1.toggleWindowShortcut.status, 'conflict');
  assert.equal(s1.toggleWindowShortcut.reason, 'occupied');
  assert.equal(s1.quickCaptureShortcut.status, 'registered');

  // 2. Duplicate shortcut across both Moxu actions -> second flagged as duplicate conflict
  const s2 = registerAllShortcuts(
    {
      toggleWindowShortcut: 'CommandOrControl+Alt+S',
      quickCaptureShortcut: 'CmdOrCtrl+Alt+S',
    },
    fakeRegistrar,
    { onToggleWindow: () => {}, onQuickCapture: () => {} }
  );
  assert.equal(s2.toggleWindowShortcut.status, 'registered');
  assert.equal(s2.quickCaptureShortcut.status, 'conflict');
  assert.equal(s2.quickCaptureShortcut.reason, 'duplicate');

  // 3. Invalid accelerator & empty (disabled)
  const s3 = registerAllShortcuts(
    {
      toggleWindowShortcut: 'Ctrl+???',
      quickCaptureShortcut: '   ',
    },
    fakeRegistrar,
    { onToggleWindow: () => {}, onQuickCapture: () => {} }
  );
  assert.equal(s3.toggleWindowShortcut.status, 'invalid');
  assert.equal(s3.toggleWindowShortcut.reason, 'invalid_format');
  assert.equal(s3.quickCaptureShortcut.status, 'disabled');
});
