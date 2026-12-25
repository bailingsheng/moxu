import type { PointerEvent as ReactPointerEvent } from 'react';
import type { LibraryCommand, LibraryKind } from './types';

type Item = { kind: LibraryKind; id: string; parent?: string }
  | { kind: 'documents'; ids: string[]; source?: string };

function dropCommand(item: Item, target: HTMLElement, after: boolean): LibraryCommand | undefined {
  const { dropKind, dropId: targetId, parent } = target.dataset;
  if (!targetId) return;
  if (item.kind !== 'documents') {
    if (item.kind === dropKind && item.id !== targetId && item.parent === parent) {
      return { type: 'reorder', kind: item.kind, id: item.id, targetId, after };
    }
  } else if (dropKind === 'collection' && targetId !== item.source) {
    return { type: 'link', collectionId: targetId, documentIds: item.ids };
  } else if (dropKind === 'project') {
    return { type: 'linkProject', projectId: targetId, documentIds: item.ids };
  } else if (dropKind === 'documents' && item.source && item.source === parent && !item.ids.includes(targetId)) {
    return { type: 'position', collectionId: item.source, documentIds: item.ids, targetId, after };
  }
}

// In-app gestures stay separate from OS file drops and Electron's native drag-out.
export function startLibraryDrag(event: ReactPointerEvent<HTMLButtonElement>, item: Item,
  label: string, perform: (command: LibraryCommand) => Promise<void>) {
  if (event.button !== 0 || !event.isPrimary || event.pointerType === 'touch') return;
  const { pointerId, currentTarget: source, clientX: x, clientY: y } = event;
  const controller = new AbortController();
  const options = { signal: controller.signal };
  let marker: HTMLElement | undefined;
  let badge: HTMLDivElement | undefined;
  let frame = 0;

  function locate(left: number, top: number, scroll: boolean) {
    cancelAnimationFrame(frame);
    if (marker) delete marker.dataset.drop;
    const el = document.elementFromPoint(left, top);
    if (!el || !source.isConnected) return;
    const list = scroll && el.closest<HTMLElement>('.list-scroll, .sidebar-scroll');
    if (list) {
      const rect = list.getBoundingClientRect();
      const step = top < rect.top + 28 ? -8 : top > rect.bottom - 28 ? 8 : 0;
      if (step) {
        const prev = list.scrollTop;
        list.scrollTop += step;
        if (prev !== list.scrollTop) frame = requestAnimationFrame(() => locate(left, top, true));
      }
    }
    const target = el.closest<HTMLElement>('[data-drop-kind]');
    if (!target) return;
    const rect = target.getBoundingClientRect();
    const after = top > rect.top + rect.height / 2;
    const cmd = dropCommand(item, target, after);
    if (cmd) {
      marker = target;
      marker.dataset.drop = (cmd.type === 'link' || cmd.type === 'linkProject') ? 'link' : after ? 'after' : 'before';
    }
    return cmd;
  }
  function move(e: PointerEvent) {
    if (e.pointerId !== pointerId) return;
    if (!badge) {
      if (!source.isConnected || Math.hypot(e.clientX - x, e.clientY - y) < 6) return;
      source.setPointerCapture(pointerId);
      badge = document.createElement('div');
      badge.className = 'library-drag-label';
      badge.textContent = label;
      document.body.append(badge);
    }
    badge.style.transform = `translate(${e.clientX + 14}px,${e.clientY + 12}px)`;
    locate(e.clientX, e.clientY, true);
  }
  function cancel() {
    controller.abort();
    cancelAnimationFrame(frame);
    if (marker) delete marker.dataset.drop;
    badge?.remove();
    if (source.hasPointerCapture(pointerId)) source.releasePointerCapture(pointerId);
  }
  function end(e: PointerEvent) {
    if (e.pointerId !== pointerId) return;
    const cmd = badge && locate(e.clientX, e.clientY, false);
    cancel();
    if (!badge) return;
    // A drag must not also open the document under the pointer.
    const block = (click: MouseEvent) => click.stopImmediatePropagation();
    window.addEventListener('click', block, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', block, true), 0);
    if (cmd) void perform(cmd);
  }

  window.addEventListener('pointermove', move, options);
  window.addEventListener('pointerup', end, options);
  window.addEventListener('pointercancel', cancel, options);
  source.addEventListener('lostpointercapture', cancel, options);
  window.addEventListener('blur', cancel, options);
  window.addEventListener('keydown', e => { if (e.key === 'Escape') cancel(); }, options);
}
