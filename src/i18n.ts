import type { AppLocale } from './types';

const dict = {
  'zh-CN': {
    brand: '墨序',
    captureBtn: '收录草稿 / 文件',
    globalSearch: '全局检索',
    views: '工作台视图',
    allDocs: '全部',
    finalDocs: '已定稿',
    sourceAi: '来源 AI',
    statusFilter: '状态筛选',
    tags: '轻量标签',
    reset: '重置',
    watchersOn: '自动监听中',
    watchersOff: '目录自动监听',
    settings: '偏好设置',
    batchImport: '批量归并导入',
    draft: '草稿',
    iterating: '迭代中',
    final: '已定稿',
    newVersion: '新版本',
    compareDiff: '版本对比',
    exitDiff: '返回阅读',
    openExternalEdit: '本地程序编辑 (自动存新版)',
    openExternalHint: '已调用默认程序打开，保存 (Ctrl+S) 后将自动沉淀为新版本',
    dropTitle: '松开鼠标即可收录到墨序',
    dropSingleDesc: '支持 .md / .docx / .pdf / 代码 / 图片，可归入已有文档或新建主题',
    dropMultiDesc: '检测到多个文件，将自动按名称相似度智能归并为版本演进链',
  },
  en: {
    brand: 'Moxu',
    captureBtn: 'Capture Draft / File',
    globalSearch: 'Quick Search',
    views: 'Views',
    allDocs: 'All',
    finalDocs: 'Finalized',
    sourceAi: 'AI Source',
    statusFilter: 'Status',
    tags: 'Tags',
    reset: 'Reset',
    watchersOn: 'Watching',
    watchersOff: 'Folder Watcher',
    settings: 'Settings',
    batchImport: 'Smart Batch Import',
    draft: 'Draft',
    iterating: 'Iterating',
    final: 'Final',
    newVersion: 'New Version',
    compareDiff: 'Compare',
    exitDiff: 'Back to Preview',
    openExternalEdit: 'Edit in Native App (Auto-Save vNext)',
    openExternalHint: 'Opened in default app — saving (Ctrl+S) automatically captures a new version',
    dropTitle: 'Drop to capture into Moxu',
    dropSingleDesc: 'Supports .md, .docx, .pdf, code & images — append or create a new topic',
    dropMultiDesc: 'Multiple files detected — smartly grouping similar drafts into version timelines',
  },
} as const;

export type I18nKey = keyof (typeof dict)['zh-CN'];

export function t(locale: AppLocale, key: I18nKey): string {
  return dict[locale]?.[key] ?? dict['zh-CN'][key];
}
