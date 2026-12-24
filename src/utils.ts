import type { DocStatus, VersionItem } from './types';

export const PRESET_MODELS = ['Gemini', 'Claude', 'ChatGPT', 'DeepSeek', '本地/手动'];

const MODEL_COLORS: Record<string, string> = {
  antigravity: '#8655ef',
  gemini: '#4F46E5',
  claude: '#D97706',
  chatgpt: '#059669',
  gpt: '#059669',
  openai: '#059669',
  deepseek: '#0284C7',
  kimi: '#7C3AED',
  qwen: '#2563EB',
  通义: '#2563EB',
  豆包: '#0D9488',
  本地: '#71717A',
  手动: '#71717A',
};

const FALLBACK_DOTS = ['#6366F1', '#0891B2', '#0D9488', '#EA580C', '#9333EA', '#475569'];

export function getModelColor(model: string | null | undefined): string {
  const lower = (model || '').toLowerCase();
  for (const [key, color] of Object.entries(MODEL_COLORS)) {
    if (lower.includes(key)) return color;
  }
  if (!lower) return '#71717A';
  let hash = 0;
  for (let i = 0; i < lower.length; i++) {
    hash = (hash * 31 + lower.charCodeAt(i)) >>> 0;
  }
  return FALLBACK_DOTS[hash % FALLBACK_DOTS.length];
}

export const STATUS_META: Record<DocStatus, { label: string; dot: string }> = {
  iterating: { label: '迭代中', dot: '#3B82F6' },
  final: { label: '已定稿', dot: '#10B981' },
};

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return '刚刚';
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay === 1) return '昨天';
  if (diffDay < 7) return `${diffDay} 天前`;
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

export function formatShortClock(iso: string): string {
  const d = new Date(iso);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function getLocalDayDiff(iso: string): { diff: number; date: Date; sameYear: boolean } {
  const date = new Date(iso);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfItem = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  return {
    diff: Math.round((startOfToday - startOfItem) / 86400000),
    date,
    sameYear: date.getFullYear() === now.getFullYear(),
  };
}

/**
 * Formats document timestamps for the document list using local calendar days.
 * Inside grouped date headers (今天/昨天), shows HH:mm; for 2+ days ago shows M月D日 (cross-year YYYY-M-D).
 * Inside ungrouped/mixed lists (置顶/最近使用/资料集), shows HH:mm for today, 昨天 for yesterday, else M月D日.
 */
export function formatListTime(
  iso: string | null | undefined,
  options?: { grouped?: boolean; locale?: 'zh-CN' | 'en' }
): string {
  if (!iso) return '';
  const { diff, date, sameYear } = getLocalDayDiff(iso);
  if (Number.isNaN(date.getTime())) return '';
  const isEn = options?.locale === 'en';
  if (diff <= 0) return formatShortClock(iso);
  if (diff === 1) {
    return options?.grouped ? formatShortClock(iso) : isEn ? 'Yesterday' : '昨天';
  }
  const m = date.getMonth() + 1;
  const day = date.getDate();
  if (!sameYear) {
    return `${date.getFullYear()}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  if (isEn) {
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
  return `${m}月${day}日`;
}

/**
 * Formats timestamps for the version timeline and document byline using local calendar days.
 */
export function formatVersionTime(iso: string | null | undefined, locale: 'zh-CN' | 'en' = 'zh-CN'): string {
  if (!iso) return '';
  const { diff, date, sameYear } = getLocalDayDiff(iso);
  if (Number.isNaN(date.getTime())) return '';
  const isEn = locale === 'en';
  const clock = formatShortClock(iso);
  if (diff <= 0) return isEn ? `Today ${clock}` : `今天 ${clock}`;
  if (diff === 1) return isEn ? `Yesterday ${clock}` : `昨天 ${clock}`;
  const m = date.getMonth() + 1;
  const day = date.getDate();
  if (!sameYear) {
    return `${date.getFullYear()}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  if (isEn) {
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
  return `${m}月${day}日`;
}

/**
 * Checks whether an article's leading <h1> duplicates the document title.
 * Only trims and collapses whitespace while preserving case and semantic punctuation
 * such as unit prefixes ("1 MW" vs "1 mW"), decimal points ("1.2" vs "12"), and signs ("-5" vs "5").
 */
export function isDuplicateHeadingTitle(docTitle: string, headingText: string): boolean {
  const norm = (s: string) => s.trim().replace(/\s+/g, ' ');
  const a = norm(docTitle || '');
  const b = norm(headingText || '');
  return Boolean(a && b && a === b);
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  const now = new Date();
  const sameYear = d.getFullYear() === now.getFullYear();
  const y = sameYear ? '' : `${d.getFullYear()}-`;
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}${m}-${day} ${hh}:${mm}`;
}

export function getDateGroupLabel(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfItem = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round((startOfToday - startOfItem) / 86400000);
  if (dayDiff <= 0) return '今天';
  if (dayDiff === 1) return '昨天';
  if (dayDiff <= 7) return '近 7 天';
  return `${d.getFullYear()}年${d.getMonth() + 1}月`;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function isImageExt(ext: string): boolean {
  return ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp'].includes((ext || '').toLowerCase());
}

export function isPdfExt(ext: string): boolean {
  return (ext || '').toLowerCase() === '.pdf';
}

export function isDocxExt(ext: string): boolean {
  return (ext || '').toLowerCase() === '.docx';
}

export function isMarkdownExt(ext: string): boolean {
  return ['.md', '.markdown'].includes((ext || '').toLowerCase());
}

export function stripMarkdownPreview(text: string | null | undefined): string {
  if (!text) return '';
  return text
    .replace(/^#+\s+/gm, '')
    .replace(/[*_`>#~|-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface TreeVersionNode {
  version: VersionItem;
  depth: number;
  parentLabel: string | null;
  isBranch: boolean;
}

/**
 * Organizes versions into a clean tree order where linear main-trunk items sit at depth 0,
 * and secondary branches forked off a node indent neatly under their parent.
 */
export function buildVersionTreeOrder(versions: VersionItem[]): TreeVersionNode[] {
  const byId = new Map(versions.map((v) => [v.id, v]));
  const childrenMap = new Map<string | null, VersionItem[]>();

  for (const v of versions) {
    const p = v.parent_version_id && byId.has(v.parent_version_id) ? v.parent_version_id : null;
    if (!childrenMap.has(p)) childrenMap.set(p, []);
    childrenMap.get(p)!.push(v);
  }

  for (const list of childrenMap.values()) {
    list.sort((a, b) => a.version_number - b.version_number);
  }

  const result: TreeVersionNode[] = [];

  function walk(parentId: string | null, depth: number) {
    const children = childrenMap.get(parentId) || [];
    if (children.length === 0) return;

    // Identify the main trunk continuation (non-dotted child) vs side branches (e.g. v2.1)
    const primaryIdx = children.length > 1
      ? Math.max(0, children.findIndex((c) => !c.version_label.includes('.')))
      : 0;

    // Order side branches right below their parent first, then continue the main trunk below
    const ordered: { child: VersionItem; isBranch: boolean }[] = [];
    children.forEach((child, idx) => {
      const isBranch =
        (parentId !== null && children.length > 1 && idx !== primaryIdx) ||
        child.version_label.includes('.');
      if (isBranch) ordered.push({ child, isBranch: true });
    });
    children.forEach((child, idx) => {
      const isBranch =
        (parentId !== null && children.length > 1 && idx !== primaryIdx) ||
        child.version_label.includes('.');
      if (!isBranch) ordered.push({ child, isBranch: false });
    });

    for (const { child, isBranch } of ordered) {
      const nextDepth = isBranch ? Math.min(depth + 1, 3) : depth;
      const parentObj = parentId ? byId.get(parentId) : null;
      result.push({
        version: child,
        depth: nextDepth,
        parentLabel: parentObj ? parentObj.version_label : null,
        isBranch,
      });
      walk(child.id, nextDepth);
    }
  }

  walk(null, 0);

  // Safety fallback for any unvisited nodes
  if (result.length < versions.length) {
    const visited = new Set(result.map((r) => r.version.id));
    for (const v of versions) {
      if (!visited.has(v.id)) {
        result.push({ version: v, depth: 0, parentLabel: null, isBranch: false });
      }
    }
  }

  return result;
}
