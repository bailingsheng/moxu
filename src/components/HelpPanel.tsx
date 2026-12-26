import React from 'react';
import {
  FolderSync,
  PanelsTopLeft,
  Send,
  Trash2,
  Database,
  RotateCcw,
} from 'lucide-react';
import type { AppLocale } from '../types';
import type { SettingsTipKey } from './settingsTips';

interface HelpPanelProps {
  locale: AppLocale;
  peerName?: string | null;
  highlightedTopic?: SettingsTipKey | null;
  onResetFirstTimeTips: () => void;
}

interface HelpSection {
  id: SettingsTipKey;
  icon: React.ReactNode;
  title: string;
  items: string[];
}

export const HelpPanel: React.FC<HelpPanelProps> = ({
  locale,
  peerName = null,
  highlightedTopic = null,
  onResetFirstTimeTips,
}) => {
  const isEn = locale === 'en';

  const sections: HelpSection[] = isEn
    ? [
        {
          id: 'watch',
          icon: <FolderSync size={14} />,
          title: 'Folder Watcher',
          items: [
            'Keep old versions even when files are overwritten. Once content changes settle after saving, Moxu automatically records a new version (rapid consecutive saves may be merged).',
            'Supported formats: Markdown, Word (.docx), PDF, Excel, PowerPoint, code files, and images (scanned up to 5 folder levels deep).',
            'When a drive reconnects or a watched folder is replaced, Moxu automatically reattaches and prompts you to click "Sync" to catch up on offline changes.',
          ],
        },
        {
          id: 'workspace',
          icon: <PanelsTopLeft size={14} />,
          title: 'Workspace, Dual Modes & Shortcuts',
          items: [
            'Hiding "Project Space" or "AI Collaboration" only simplifies the sidebar — all projects, collections, drafts, and tasks stay safely stored.',
            'Project Space lets one document belong to multiple collections while pinning an independent version for each collection.',
            'Desktop options: minimizing to tray keeps watchers and global shortcuts alive in the background; launch at startup applies to the installed desktop app.',
            peerName
              ? `Common shortcuts: Ctrl + \` (or click the top-left brand seal) flips to ${peerName}; Ctrl + K for full-text history search; Ctrl + Alt + G to summon/hide Moxu; Ctrl + Alt + S to capture clipboard text.`
              : 'Common shortcuts: Ctrl + K for full-text history search; Ctrl + Alt + G to summon/hide Moxu; Ctrl + Alt + S to capture clipboard text.',
          ],
        },
        {
          id: 'templates',
          icon: <Send size={14} />,
          title: 'Send Templates & Version Delivery',
          items: [
            'Rename & Send generates a temporary export filename from your template while keeping your original local file untouched.',
            'Available variables: {title} / {标题}, {orig} / {原名}, {version} / {版本}, {date} / {日期}, {ai} / {AI}. Click any variable chip to insert it at the cursor.',
            'In the version rail, double-click opens a file, holding and dragging sends it directly to chat/upload boxes, and optional PDF deliverables attach cleanly to individual versions.',
          ],
        },
        {
          id: 'trash',
          icon: <Trash2 size={14} />,
          title: 'Trash & Recovery',
          items: [
            'Deleted documents and historical versions move to Trash first so nothing is lost by accident.',
            'Restoring a version automatically avoids version-label collisions; permanently deleting or emptying Trash frees unreferenced files.',
          ],
        },
        {
          id: 'data',
          icon: <Database size={14} />,
          title: 'Local Storage, Backup & AI Direct Output',
          items: [
            'All documents, historical versions, PDFs, projects, and workflow attachments are stored locally with full readable-folder export anytime.',
            'Full Backup (.zip) bundles SQLite, blobs, PDFs, projects, workflows, and settings. Before restoring, Moxu automatically saves a safety snapshot of your current library.',
            'Web mode defaults to a 1 GiB backup upload limit (adjustable via MOXU_MAX_BACKUP_MB). Desktop mode adds system tray, global shortcuts, native drag-out, and Word live auto-versioning.',
            'AI Direct Output: copy the MCP JSON config into Antigravity, Claude Code, Cursor, or Codex, or drop outputs into the built-in Inbox folder.',
          ],
        },
      ]
    : [
        {
          id: 'watch',
          icon: <FolderSync size={14} />,
          title: '目录监听',
          items: [
            '覆盖保存也不丢旧版本。内容变化并保存稳定后，墨序会自动保留新版本，连续快速保存可能合并。',
            '支持格式：Markdown、Word (.docx)、PDF、表格（.xlsx）、演示稿（.pptx）、代码与图片（支持最多 5 层子目录）。',
            '移动硬盘重新接入或同名目录替换后会自动重连；如需补收断开期间的新增文件，点击该目录右侧「同步已有」即可增量补齐。',
          ],
        },
        {
          id: 'workspace',
          icon: <PanelsTopLeft size={14} />,
          title: '工作区、双模式与快捷键',
          items: [
            '关闭「项目空间」或「AI 协作」仅隐藏侧栏入口，所有项目、资料集、草稿与任务数据都会完整保留。',
            '项目空间支持将同一篇文档归入多个资料集，并为不同资料集单独固定指定版本。',
            '桌面端关闭窗口最小化到托盘后，后台目录监听与全局快捷键仍持续生效；开机自动启动适用于打包安装的正式桌面版。',
            peerName
              ? `常用快捷键：Ctrl + \`（或点击左上角品牌印章）翻面切换至${peerName}；Ctrl + K 全局历史检索；Ctrl + Alt + G 呼出或隐藏墨序；Ctrl + Alt + S 剪贴板一键收录。`
              : '常用快捷键：Ctrl + K 全局历史检索；Ctrl + Alt + G 呼出或隐藏墨序；Ctrl + Alt + S 剪贴板一键收录。',
          ],
        },
        {
          id: 'templates',
          icon: <Send size={14} />,
          title: '发送模板与版本交付',
          items: [
            '改名发送时按模板生成临时文件名，本地原文件名保持不变。',
            '支持变量：{标题}、{原名}、{版本}、{日期}、{AI}，在模板编辑页点击变量标签即可插入到光标位置。',
            '版本演进栏支持双击打开、按住直接拖出到微信/网页提交框，以及为指定版本静默生成不落桌面的附属 PDF。',
          ],
        },
        {
          id: 'trash',
          icon: <Trash2 size={14} />,
          title: '回收站与恢复',
          items: [
            '删除的文档与历史版本会先暂存在回收站，不会立即彻底清除，可随时恢复至原列表。',
            '恢复历史版本时会自动避免版本编号冲突；彻底删除或清空回收站后，不再被引用的底层文件会自动清理释放空间。',
          ],
        },
        {
          id: 'data',
          icon: <Database size={14} />,
          title: '本地存储、备份与 AI 直出',
          items: [
            '所有文档、历史版本、PDF、项目资料集与工作流附件均存储在本地目录，随时可导出为人类可读归档目录。',
            '完整快照备份（.zip）打包数据库、全部版本、PDF、项目空间、工作流附件与设置；从备份恢复前会自动保留当前数据的安全副本。',
            'Web 模式默认上传恢复上限为 1 GiB（可通过服务端环境变量 MOXU_MAX_BACKUP_MB 调高）；安装桌面端可进一步启用系统托盘、全局快捷键、原生拖出与 Word 直开自动存版。',
            'AI 工具直出：复制 MCP 配置 JSON 接入 Antigravity / Claude Code / Cursor / Codex，或让脚本直接输出至内置直出目录（Inbox）。',
          ],
        },
      ];

  return (
    <div className="settings-pane-content">
      <div className="settings-pane-head">
        <div className="settings-pane-title-row">
          <h3>{isEn ? 'Help' : '帮助'}</h3>
        </div>
      </div>

      <div className="help-sections">
        {sections.map((section) => (
          <section
            key={section.id}
            data-help-topic={section.id}
            className={`help-section ${highlightedTopic === section.id ? 'is-highlighted' : ''}`}
          >
            <div className="help-section-title">
              {section.icon}
              <span>{section.title}</span>
            </div>
            <ul className="help-list">
              {section.items.map((line, idx) => (
                <li key={idx}>{line}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      <div className="settings-section-divider" />

      <div className="help-reset-row">
        <span className="help-reset-label">
          {isEn
            ? 'Each settings page shows its brief tip only on first visit.'
            : '各设置页的简短说明仅在首次进入时显示一次。'}
        </span>
        <button type="button" className="btn-ghost help-reset-btn" onClick={onResetFirstTimeTips}>
          <RotateCcw size={12} />
          <span>{isEn ? 'Show first-time tips again' : '重新显示初次提示'}</span>
        </button>
      </div>
    </div>
  );
};
