import type { SendNameTemplate } from './types.js';

export const DEFAULT_SEND_NAME_TEMPLATES: SendNameTemplate[] = [
  { id: 'clean-title', label: '纯标题', pattern: '{标题}' },
  { id: 'with-date', label: '带日期', pattern: '{标题}_{日期}' },
  { id: 'with-version', label: '含版本', pattern: '{标题}_{版本}' },
];

export const SEND_TEMPLATE_PLACEHOLDERS = [
  { token: '{标题}', hint: '文档标题' },
  { token: '{原名}', hint: '原文件名（不含扩展名）' },
  { token: '{版本}', hint: '版本号 (如 v3)' },
  { token: '{日期}', hint: '当天日期 (YYYYMMDD)' },
  { token: '{模型}', hint: 'AI 模型名' },
];

export function sanitizeExportBaseName(raw: string, fallback = '未命名文档'): string {
  const cleaned = String(raw || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 140)
    .trim();
  return cleaned || fallback;
}

export function stripKnownExtension(fileName: string): string {
  const name = String(fileName || '').trim();
  if (!name) return '';
  const idx = name.lastIndexOf('.');
  if (idx <= 0 || idx === name.length - 1) return name;
  const extPart = name.slice(idx + 1);
  if (/^[a-zA-Z0-9]{1,8}$/.test(extPart)) {
    return name.slice(0, idx);
  }
  return name;
}

export function normalizeExtension(ext: string | null | undefined, fallback = '.md'): string {
  const clean = String(ext || '')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '');
  if (!clean) return fallback;
  return clean.startsWith('.') ? clean : `.${clean}`;
}

/**
 * Combines a user-typed stem (or filename) with the locked target extension safely.
 * Avoids double-extensions like `report.docx.docx` and prevents path traversal.
 */
export function finalizeExportFileName(customInput: string, lockedExt: string, fallbackStem = '未命名文档'): string {
  const ext = normalizeExtension(lockedExt, '.md');
  let stem = String(customInput || '').trim();
  if (stem.toLowerCase().endsWith(ext.toLowerCase())) {
    stem = stem.slice(0, -ext.length);
  }
  const safeStem = sanitizeExportBaseName(stem, sanitizeExportBaseName(fallbackStem, '未命名文档'));
  return `${safeStem}${ext}`;
}

export function formatLocalCompactDate(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

export function formatLocalIsoDate(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export interface SendNameContext {
  title: string;
  fileName?: string | null;
  versionLabel: string;
  aiModel?: string | null;
  now?: Date;
}

export function applySendNameTemplate(pattern: string, ctx: SendNameContext): string {
  const cleanTitle = sanitizeExportBaseName(ctx.title, '未命名文档');
  const origStem = sanitizeExportBaseName(stripKnownExtension(ctx.fileName || '') || cleanTitle, cleanTitle);
  const ver = sanitizeExportBaseName(ctx.versionLabel || 'v1', 'v1');
  const ai = sanitizeExportBaseName(ctx.aiModel || 'AI', 'AI');
  const dateCompact = formatLocalCompactDate(ctx.now);
  const dateDashed = formatLocalIsoDate(ctx.now);

  const replaced = String(pattern || '{标题}')
    .replace(/\{(?:title|标题)\}/gi, () => cleanTitle)
    .replace(/\{(?:name|orig|原名)\}/gi, () => origStem)
    .replace(/\{(?:version|ver|版本)\}/gi, () => ver)
    .replace(/\{(?:date-|日期-)\}/gi, () => dateDashed)
    .replace(/\{(?:date|日期)\}/gi, () => dateCompact)
    .replace(/\{(?:ai|model|模型)\}/gi, () => ai);

  return sanitizeExportBaseName(replaced, cleanTitle);
}

export function buildDefaultSendBaseName(ctx: SendNameContext, format: 'source' | 'pdf'): string {
  const origStem = stripKnownExtension(ctx.fileName || '');
  const base = sanitizeExportBaseName(origStem || ctx.title, '未命名文档');
  if (format === 'pdf') {
    const verSuffix = `_${(ctx.versionLabel || '').toLowerCase()}`;
    if (ctx.versionLabel && !base.toLowerCase().endsWith(verSuffix)) {
      return sanitizeExportBaseName(`${base}_${ctx.versionLabel}`, base);
    }
  }
  return base;
}

export function normalizeSendNameTemplates(raw: unknown): SendNameTemplate[] {
  if (!Array.isArray(raw)) return DEFAULT_SEND_NAME_TEMPLATES.map((t) => ({ ...t }));
  const seen = new Set<string>();
  const out: SendNameTemplate[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const label = String(obj.label || '').trim().slice(0, 24);
    const pattern = String(obj.pattern || '').trim().slice(0, 120);
    if (!label || !pattern) continue;
    const id = String(obj.id || '').trim() || `tpl_${out.length + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, label, pattern });
  }
  return out;
}
