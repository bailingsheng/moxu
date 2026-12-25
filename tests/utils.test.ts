import test from 'node:test';
import assert from 'node:assert/strict';
import { isDuplicateHeadingTitle } from '../src/utils';

test('isDuplicateHeadingTitle deduplicates exact and whitespace-variant titles', () => {
  assert.equal(isDuplicateHeadingTitle('传热学期末复习笔记', '传热学期末复习笔记'), true);
  assert.equal(isDuplicateHeadingTitle('  传热学   期末复习笔记 ', '传热学 期末复习笔记'), true);
  assert.equal(isDuplicateHeadingTitle('Moxu  Design Spec', 'Moxu Design Spec'), true);
});

test('isDuplicateHeadingTitle preserves case and semantic punctuation such as unit prefixes, decimals, and signs', () => {
  assert.equal(isDuplicateHeadingTitle('功率 1 MW', '功率 1 mW'), false);
  assert.equal(isDuplicateHeadingTitle('试验记录 12', '试验记录 1.2'), false);
  assert.equal(isDuplicateHeadingTitle('温度 -5 ℃', '温度 5 ℃'), false);
  assert.equal(isDuplicateHeadingTitle('v12 发布说明', 'v1.2 发布说明'), false);
  assert.equal(isDuplicateHeadingTitle('传热学', '传热学（第一版）'), false);
  assert.equal(isDuplicateHeadingTitle('', ''), false);
});
