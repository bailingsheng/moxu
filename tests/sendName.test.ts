import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applySendNameTemplate,
  buildDefaultSendBaseName,
  DEFAULT_SEND_NAME_TEMPLATES,
  finalizeExportFileName,
  normalizeSendNameTemplates,
} from '../shared/sendName';

test('applySendNameTemplate substitutes Chinese and English placeholders cleanly', () => {
  const fixedNow = new Date(2026, 11, 20, 23, 30, 0);
  const ctx = {
    title: '实验报告5-花岗岩能谱测量',
    fileName: '实验报告5-花岗岩能谱测量_v3.docx',
    versionLabel: 'v3',
    aiModel: 'Antigravity',
    now: fixedNow,
  };

  assert.equal(applySendNameTemplate('{标题}', ctx), '实验报告5-花岗岩能谱测量');
  assert.equal(
    applySendNameTemplate('20230001_张三_{标题}', ctx),
    '20230001_张三_实验报告5-花岗岩能谱测量'
  );
  assert.equal(
    applySendNameTemplate('{title}_{date}_{version}_{ai}', ctx),
    '实验报告5-花岗岩能谱测量_20261220_v3_Antigravity'
  );
  assert.equal(
    applySendNameTemplate('{标题}_{date-}', ctx),
    '实验报告5-花岗岩能谱测量_2026-12-20'
  );
  assert.equal(applySendNameTemplate('{原名}', ctx), '实验报告5-花岗岩能谱测量_v3');
});

test('finalizeExportFileName locks extension, avoids duplicate suffix, and sanitizes invalid path chars', () => {
  assert.equal(finalizeExportFileName('20230001_张三_实验5', '.docx'), '20230001_张三_实验5.docx');
  assert.equal(finalizeExportFileName('实验5.docx', '.docx'), '实验5.docx');
  assert.equal(finalizeExportFileName('实验5.PDF', '.pdf'), '实验5.pdf');
  assert.equal(finalizeExportFileName('../evil:name?*<>|', '.pdf'), '_evil_name_____.pdf');
  assert.equal(finalizeExportFileName('   ', '.docx', '默认标题'), '默认标题.docx');
});

test('buildDefaultSendBaseName and normalizeSendNameTemplates handle edge cases cleanly', () => {
  assert.equal(
    buildDefaultSendBaseName(
      { title: '核安全考点', fileName: '核安全考点.docx', versionLabel: 'v2' },
      'source'
    ),
    '核安全考点'
  );
  assert.equal(
    buildDefaultSendBaseName(
      { title: '核安全考点', fileName: '核安全考点.docx', versionLabel: 'v2' },
      'pdf'
    ),
    '核安全考点_v2'
  );
  assert.equal(
    buildDefaultSendBaseName(
      { title: '核安全考点', fileName: '核安全考点_v2.docx', versionLabel: 'v2' },
      'pdf'
    ),
    '核安全考点_v2'
  );

  assert.equal(normalizeSendNameTemplates(null).length, DEFAULT_SEND_NAME_TEMPLATES.length);
  const custom = normalizeSendNameTemplates([
    { id: 'hw', label: '交作业', pattern: '2023_张三_{标题}' },
    { id: 'bad', label: '', pattern: '{标题}' },
    { id: 'hw', label: '重复ID', pattern: '{标题}' },
  ]);
  assert.deepEqual(custom, [{ id: 'hw', label: '交作业', pattern: '2023_张三_{标题}' }]);
});
