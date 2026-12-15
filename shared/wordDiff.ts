import { diffArrays } from 'diff';

export interface WordDiffChunk {
  type: 'equal' | 'add' | 'del';
  text: string;
}

export interface WordDiffResult {
  chunks: WordDiffChunk[];
  addedChars: number;
  removedChars: number;
}

/**
 * Splits text into semantic word tokens supporting both Chinese (via Intl.Segmenter)
 * and English/numbers/whitespace/newlines cleanly.
 */
export function tokenizeForDiff(text: string): string[] {
  if (!text) return [];
  const Seg = (Intl as unknown as { Segmenter?: new (loc: string, opts: { granularity: string }) => { segment: (s: string) => Iterable<{ segment: string }> } }).Segmenter;
  if (Seg) {
    const segmenter = new Seg('zh-CN', { granularity: 'word' });
    const tokens: string[] = [];
    for (const part of segmenter.segment(text)) {
      // Split multi-newline runs so paragraph breaks align crisply
      if (part.segment.includes('\n')) {
        const sub = part.segment.split(/(\r?\n)/).filter(Boolean);
        tokens.push(...sub);
      } else {
        tokens.push(part.segment);
      }
    }
    return tokens;
  }
  // Fallback tokenizer if Intl.Segmenter is unavailable
  return text.match(/[\u4e00-\u9fff]|[A-Za-z0-9_]+|\r?\n|\s+|[^\sA-Za-z0-9_\u4e00-\u9fff]/g) || [];
}

export function computeWordDiff(oldText: string, newText: string): WordDiffResult {
  const oldTokens = tokenizeForDiff(oldText || '');
  const newTokens = tokenizeForDiff(newText || '');
  const changes = diffArrays(oldTokens, newTokens);

  const chunks: WordDiffChunk[] = [];
  let addedChars = 0;
  let removedChars = 0;

  for (const part of changes) {
    const joined = part.value.join('');
    if (!joined) continue;
    if (part.added) {
      addedChars += joined.replace(/\s+/g, '').length;
      chunks.push({ type: 'add', text: joined });
    } else if (part.removed) {
      removedChars += joined.replace(/\s+/g, '').length;
      chunks.push({ type: 'del', text: joined });
    } else {
      chunks.push({ type: 'equal', text: joined });
    }
  }

  return { chunks, addedChars, removedChars };
}
