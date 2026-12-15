export interface NormalizedFileName {
  baseTitle: string;
  noteHint: string;
  ext: string;
}

export interface BatchGroupItem<T = { name: string; lastModified?: number }> {
  file: T;
  name: string;
  lastModified: number;
  noteHint: string;
}

export interface BatchImportGroup<T = { name: string; lastModified?: number }> {
  key: string;
  title: string;
  items: BatchGroupItem<T>[];
}

const QUALIFIER_PATTERNS: RegExp[] = [
  // Parenthetical / bracketed trailing tags like (1), （最终版）, [v2], (copy)
  /[\s._-]*[\(（\[【][^()（）\[\]【】]{1,24}[\)）\]】]\s*$/u,
  // Common Chinese draft/version/revision suffixes (with optional trailing digits)
  /[\s._-]*(?:排版修订版|最终提交版|低AI终版|降AIGC版|降重终版|降重版|修改终版|最终版|终稿|定稿|初稿|草稿|修订版|修改版|精简版|完整版|润色版|审校版|提交版|排版版|终版|的副本|副本|备份|合订版|一稿|二稿|三稿|四稿|五稿)\d*\s*$/iu,
  // English version/draft qualifiers (with optional trailing digits)
  /[\s._-]*(?:v\d+(?:\.\d+)*|ver\d+|rev\d+|draft\d*|final\d*|revised\d*|edited\d*|copy\d*|backup\d*|clean|latest|wip|claude|gemini|chatgpt|gpt\d*|deepseek)\s*$/i,
  // Accidental corrupted double extensions like .111docx
  /\.\d*[a-z]{2,5}\s*$/i,
  // Pure trailing numbers like _123, -2, 20261214 (keep if it would empty the whole title)
  /[\s._-]*\d{1,8}\s*$/,
];

export function normalizeFileNameForGrouping(fileName: string): NormalizedFileName {
  const dotIdx = fileName.lastIndexOf('.');
  const ext = dotIdx > 0 ? fileName.slice(dotIdx).toLowerCase() : '';
  let stem = dotIdx > 0 ? fileName.slice(0, dotIdx) : fileName;
  stem = stem.trim();

  const strippedParts: string[] = [];

  for (let pass = 0; pass < 6; pass++) {
    let changed = false;
    for (const pattern of QUALIFIER_PATTERNS) {
      const match = stem.match(pattern);
      if (match && match.index !== undefined) {
        const candidate = stem.slice(0, match.index).replace(/[\s._-]+$/g, '').trim();
        // Never strip down to an empty or overly tiny meaningless fragment (<2 chars)
        if (candidate.length >= 2) {
          const piece = match[0].replace(/^[\s._-]+|[\s._-]+$/g, '').trim();
          if (piece) strippedParts.unshift(piece);
          stem = candidate;
          changed = true;
          break;
        }
      }
    }
    if (!changed) break;
  }

  const baseTitle = stem || (dotIdx > 0 ? fileName.slice(0, dotIdx) : fileName);
  const noteHint = strippedParts.join(' · ');
  return { baseTitle, noteHint, ext };
}

/**
 * Groups an array of files into smart document clusters based on normalized titles,
 * sorting versions inside each group chronologically from oldest -> newest.
 */
export function groupFilesIntoDocuments<T extends { name: string; lastModified?: number }>(
  files: T[]
): BatchImportGroup<T>[] {
  const map = new Map<string, BatchImportGroup<T>>();

  for (const file of files) {
    const norm = normalizeFileNameForGrouping(file.name);
    const key = norm.baseTitle.toLowerCase().replace(/\s+/g, '');

    if (!map.has(key)) {
      map.set(key, {
        key,
        title: norm.baseTitle,
        items: [],
      });
    }

    map.get(key)!.items.push({
      file,
      name: file.name,
      lastModified: typeof file.lastModified === 'number' ? file.lastModified : Date.now(),
      noteHint: norm.noteHint,
    });
  }

  const groups = Array.from(map.values());
  for (const g of groups) {
    g.items.sort((a, b) => a.lastModified - b.lastModified || a.name.localeCompare(b.name));
  }
  groups.sort((a, b) => b.items.length - a.items.length || a.title.localeCompare(b.title));
  return groups;
}
