import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronsRight,
  ClipboardPaste,
  Clock3,
  LayoutTemplate,
  MessageSquare,
  Paperclip,
  Pause,
  Plus,
  Trash2,
  Workflow,
} from 'lucide-react';
import type { Task, TaskRow, WorkIndex } from '../../shared/workflow';
import type { AppLocale, DocumentDetail } from '../types';
import { api } from '../api';
import { useLibrary, collectionTitle } from '../library';
import { CollectionArt } from '../components/ProjectOverview';
import { Context, errorText, Model, when, type Dialog, type Mode, type Save } from './ui';
import { EditTask, TaskDialogs } from './TaskDialogs';
import { TaskDetail } from './TaskDetail';
import { WorkflowView } from './WorkflowView';

export type WorkSeed = {
  docId?: string;
  versionId?: string;
  title?: string;
  model?: string;
  projectId?: string;
  collectionId?: string;
  templateId?: string;
  preferFlow?: boolean;
};

type Props = {
  id: string;
  mode: Mode;
  locale?: AppLocale;
  showProjects?: boolean;
  index: WorkIndex;
  seed: WorkSeed;
  syncTick?: number;
  refresh: () => Promise<void>;
  expand?: () => void;
  go: (mode: Mode, id?: string) => void;
  openDoc: (id: string, version?: string) => void;
};

const MODE_META: Record<
  Mode,
  { zh: string; en: string; descZh: string; descEn: string; preferFlow: boolean }
> = {
  waiting: {
    zh: '等待接力',
    en: 'Waiting Handoff',
    descZh: '所有标记为「等待接力」的待办任务（含草稿与进行中），方便换模型无缝续跑。',
    descEn: 'All tasks marked waiting for handoff so you can resume cleanly with another AI.',
    preferFlow: false,
  },
  drafts: {
    zh: '草稿',
    en: 'Draft Tasks',
    descZh: 'AI 仍在整理、讨论、分析，尚未产出正式文档的前置任务。',
    descEn: 'Pre-output exploration and discussion tasks before the first document draft.',
    preferFlow: false,
  },
  active: {
    zh: '进行中',
    en: 'In Progress',
    descZh: '已关联文档、正在多轮修订或推进工作流的任务。',
    descEn: 'Tasks already linked to a document and actively iterating.',
    preferFlow: true,
  },
  done: {
    zh: '已完成',
    en: 'Completed',
    descZh: '已人工定稿并锁定正式版的协作任务归档。',
    descEn: 'Finalized collaborative tasks with locked official versions.',
    preferFlow: true,
  },
  workflows: {
    zh: '全部工作流',
    en: 'All Workflows',
    descZh: '安排 AI 分工、逐步收录成果并由你最终定稿的全部任务。',
    descEn: 'All AI tasks and multi-step collaborative workflows.',
    preferFlow: true,
  },
  templates: {
    zh: '我的模板',
    en: 'My Templates',
    descZh: '可复用的多步骤 AI 分工编排模板（只保存步骤与要求，不含原始资料）。',
    descEn: 'Reusable multi-step workflow blueprints without source files or records.',
    preferFlow: true,
  },
};

export function filterTasksByMode(tasks: TaskRow[], mode: Mode): TaskRow[] {
  switch (mode) {
    case 'waiting':
      return tasks.filter((t) => !t.finished && t.phase === '等待接力');
    case 'drafts':
      return tasks.filter((t) => !t.docId && !t.finished);
    case 'active':
      return tasks.filter((t) => Boolean(t.docId) && !t.finished);
    case 'done':
      return tasks.filter((t) => t.finished);
    case 'workflows':
      return tasks;
    case 'templates':
      return [];
  }
}

export default function WorkArea({
  id,
  mode,
  locale = 'zh-CN',
  showProjects = true,
  seed,
  syncTick = 0,
  index,
  go,
  openDoc,
  refresh,
  expand,
}: Props) {
  const { toast, data } = useLibrary();
  const isEn = locale === 'en';
  const detail = Boolean(id && id !== 'new');
  const meta = MODE_META[mode];
  const isTemplates = mode === 'templates';
  const [task, setTask] = useState<Task | null>(null);
  const [doc, setDoc] = useState<DocumentDetail | null>(null);
  const [newMode, create] = useState<'paste' | 'new' | null>(id === 'new' ? 'new' : null);
  const [createSeed, setCreateSeed] = useState<WorkSeed>(seed);
  const [modal, dialog] = useState<Dialog | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const alive = useRef(true);
  const rev = useRef(0);
  const [files, setFiles] = useState<File[]>([]);
  const [query, setQuery] = useState('');
  const [order, sort] = useState('recent');

  useEffect(() => {
    setCreateSeed(seed);
    if (id === 'new') create('new');
  }, [id, seed]);

  useEffect(() => {
    alive.current = true;
    if (detail) {
      api
        .getTask(id)
        .then((t) => {
          if (alive.current && rev.current <= t.rev) {
            rev.current = t.rev;
            setTask(t);
            setError('');
          }
        })
        .catch((e) => {
          if (!alive.current) return;
          if (syncTick > 0 && task) go(mode);
          else setError(errorText(e));
        });
    }
    return () => {
      alive.current = false;
    };
  }, [id, detail, syncTick]);

  useEffect(() => {
    let current = true;
    if (task?.docId) {
      api
        .getDocument(task.docId)
        .then((d) => {
          if (current) setDoc(d);
        })
        .catch(() => {
          if (current) setDoc(null);
        });
    } else {
      setDoc(null);
    }
    return () => {
      current = false;
    };
  }, [task?.docId, task?.versionId, task?.finished, task?.rev, syncTick]);

  const save: Save = async (action, uploads = [], expectedRev?: number) => {
    if (saving.current) throw Error(isEn ? 'Saving in progress, please retry shortly' : '正在保存，请稍后重试');
    saving.current = true;
    setBusy(true);
    try {
      const t = await api.changeWork({ id, rev: expectedRev ?? rev.current, action }, uploads);
      void refresh().catch((e) => toast(errorText(e)));
      if (t && action.type !== 'create') rev.current = t.rev;
      if (!alive.current) return t;
      if (action.type === 'create' && t) {
        const targetMode: Mode = t.plan.length > 0 ? 'workflows' : mode === 'templates' ? 'workflows' : mode;
        go(targetMode, t.id);
      } else if (action.type === 'delete') {
        go(mode);
      } else if (t) {
        setTask(t);
      }
      return t;
    } catch (err) {
      // On revision conflict, immediately re-fetch latest task so open dialogs can show conflict banners & sync latest fields
      if (detail && id && errorText(err).includes('其他窗口更新')) {
        void api
          .getTask(id)
          .then((latest) => {
            if (alive.current && rev.current <= latest.rev) {
              rev.current = latest.rev;
              setTask(latest);
            }
          })
          .catch(() => {});
      }
      throw err;
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  function remove(t: Task) {
    if (
      window.confirm(
        isEn
          ? `Delete task "${t.title}"? Chat logs, checkpoints, and task source files will be removed permanently, while archived documents remain.`
          : '删除任务「' + t.title + '」？对话、存档和任务附件将永久删除，已收录的文档与版本保留。'
      )
    ) {
      void save({ type: 'delete' }).catch((e) => toast(errorText(e)));
    }
  }

  const path = (t: TaskRow | Task) => {
    const c = data.collections.find((x) => x.id === t.collectionId);
    return (
      (c ? collectionTitle(c, data) : data.projects.find((p) => p.id === t.projectId)?.name) ||
      (isEn ? 'Standalone Task' : '独立任务')
    );
  };

  const baseRows = filterTasksByMode(index.tasks, mode);
  const rows = baseRows.filter((t) =>
    [t.title, t.model, t.summary, path(t)].join(' ').toLowerCase().includes(query.trim().toLowerCase())
  );
  if (order === 'name') {
    rows.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN', { numeric: true }));
  }

  const waitingBanner = mode === 'drafts' || mode === 'waiting' ? rows.filter((t) => !t.finished && t.phase === '等待接力') : [];
  const rest = mode === 'waiting' ? [] : rows.filter((t) => !waitingBanner.includes(t));
  const label = isEn ? meta.en : meta.zh;
  const open = (t: TaskRow) => go(mode, t.id);
  const closeCreate = () => {
    create(null);
    setFiles([]);
    if (id === 'new') go(mode);
  };

  const showWorkflowCanvas =
    Boolean(task) && (mode === 'workflows' || mode === 'active' || mode === 'done' || Boolean(task?.started) || Boolean(task?.plan.length));

  return (
    <main
      className="workspace-column work-area"
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        e.stopPropagation();
        const incoming = Array.from(e.dataTransfer.files);
        if (modal || newMode) {
          toast(isEn ? 'Use the file picker inside the dialog' : '请使用弹窗中的文件选择按钮');
          return;
        }
        if (task) {
          void save({ type: 'attach' }, incoming)
            .then(() => toast(isEn ? 'Source files attached' : '已添加原始资料'))
            .catch((err) => toast(errorText(err)));
        } else {
          setFiles(incoming);
          setCreateSeed({});
          create('new');
        }
      }}
    >
      <datalist id="wk-models">
        {['Gemini', 'ChatGPT', 'Claude', 'Codex', 'DeepSeek', 'Antigravity', '我'].map((x) => (
          <option key={x}>{x}</option>
        ))}
      </datalist>

      <header className="workspace-header app-drag wk-breadcrumb">
        {expand && (
          <button className="btn-icon app-no-drag" title={isEn ? 'Expand sidebar' : '展开导航栏'} onClick={expand}>
            <ChevronsRight size={16} />
          </button>
        )}
        {detail ? (
          <>
            <button className="btn-ghost app-no-drag" onClick={() => go(mode)}>
              <ArrowLeft size={16} />
              {label}
            </button>
            <span>/</span>
            <strong>{task && path(task)}</strong>
          </>
        ) : (
          <>
            {isEn ? 'AI Collaboration' : 'AI 协作'} <span>/</span> {label}
          </>
        )}
      </header>

      {!detail ? (
        <div className="wk-scroll">
          <div className="wk-page">
            <div className="wk-heading">
              <div>
                <h1>{label}</h1>
                <p>{isEn ? meta.descEn : meta.descZh}</p>
              </div>
              <div className="wk-actions">
                {!isTemplates && (
                  <button
                    className="btn-outline"
                    onClick={() => {
                      setCreateSeed({});
                      create('paste');
                    }}
                  >
                    <ClipboardPaste size={15} />
                    {isEn ? 'Paste Chat' : '粘贴对话'}
                  </button>
                )}
                <button
                  className="btn-solid"
                  onClick={() => {
                    setCreateSeed({ preferFlow: meta.preferFlow });
                    create('new');
                  }}
                >
                  <Plus size={15} />
                  {isTemplates
                    ? isEn
                      ? 'New Workflow'
                      : '新建工作流'
                    : isEn
                      ? 'New Task'
                      : '新建任务'}
                </button>
              </div>
            </div>

            {isTemplates ? (
              <section>
                {index.templates.length > 0 ? (
                  index.templates.map((tpl) => (
                    <div key={tpl.id} className="wk-file">
                      <LayoutTemplate size={16} />
                      <b>{tpl.name}</b>
                      <span>
                        {tpl.plan.flat().length + 1} {isEn ? 'steps' : '步'}
                      </span>
                      <button
                        className="btn-outline"
                        onClick={() => {
                          setCreateSeed({ preferFlow: true, templateId: tpl.id });
                          create('new');
                        }}
                      >
                        {isEn ? 'Use Template' : '使用模板新建'}
                      </button>
                      <button
                        className="btn-icon"
                        title={isEn ? 'Delete template' : '删除模板'}
                        onClick={() => {
                          if (
                            window.confirm(
                              isEn
                                ? `Delete template "${tpl.name}"? Existing workflows are unaffected.`
                                : '删除模板「' + tpl.name + '」？现有工作流不受影响。'
                            )
                          ) {
                            void save({ type: 'dropTemplate', templateId: tpl.id }).catch((e) =>
                              toast(errorText(e))
                            );
                          }
                        }}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  ))
                ) : (
                  <div className="wk-empty">
                    <LayoutTemplate size={30} />
                    <h3>{isEn ? 'No saved templates yet' : '还没有自定义模板'}</h3>
                    <p>
                      {isEn
                        ? 'Open any workflow editor and click "Save as Template" to reuse your multi-AI pipeline.'
                        : '在任意工作流的「流程编排」中点击「存为模板」，即可复用这套 AI 分工流程。'}
                    </p>
                    <button
                      className="btn-outline"
                      onClick={() => {
                        setCreateSeed({ preferFlow: true });
                        create('new');
                      }}
                    >
                      ＋ {isEn ? 'New Workflow' : '新建工作流'}
                    </button>
                  </div>
                )}
              </section>
            ) : (
              <>
                {!!waitingBanner.length && (
                  <section>
                    <h2>
                      <Pause size={20} fill="currentColor" />
                      {isEn ? 'Waiting for Handoff' : '等待接力'}
                    </h2>
                    {waitingBanner.map((t) => (
                      <div
                        role="button"
                        tabIndex={0}
                        className="wk-wait"
                        key={t.id}
                        onClick={() => open(t)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            open(t);
                          }
                        }}
                      >
                        <div>
                          <small>{path(t)}</small>
                          <h2>{t.title}</h2>
                          <p>{t.summary || (isEn ? 'Open task to review next step.' : '查看任务记录，确认下一步安排。')}</p>
                          <div className="wk-meta">
                            <Model name={t.model} />
                            <span>
                              <Paperclip size={14} />
                              {t.files} {isEn ? 'files' : '份资料'}
                            </span>
                            <span>
                              <MessageSquare size={14} />
                              {t.chats} {isEn ? 'logs' : '条记录'}
                            </span>
                            <span>
                              <Clock3 size={14} />
                              {when(t.updated)}
                            </span>
                          </div>
                        </div>
                        <CollectionArt item={{ name: t.title, cover: 'auto', color: '' }} />
                        <span className="btn-solid wk-primary">
                          {isEn ? 'Hand Off' : '换 AI 接手'} <ArrowRight size={16} />
                        </span>
                      </div>
                    ))}
                  </section>
                )}

                {mode !== 'waiting' && (
                  <section>
                    <div className="wk-heading">
                      <h2>
                        {mode === 'drafts' && waitingBanner.length
                          ? isEn
                            ? 'Other Drafts'
                            : '其他草稿'
                          : label}
                      </h2>
                      <div className="wk-actions">
                        <input
                          className="input"
                          type="search"
                          placeholder={isEn ? 'Filter tasks' : '查找任务'}
                          value={query}
                          onChange={(e) => setQuery(e.target.value)}
                        />
                        <select
                          className="select"
                          aria-label={isEn ? 'Sort order' : '排列顺序'}
                          value={order}
                          onChange={(e) => sort(e.target.value)}
                        >
                          <option value="recent">{isEn ? 'Recently updated' : '最近更新'}</option>
                          <option value="name">{isEn ? 'Task name' : '任务名称'}</option>
                        </select>
                      </div>
                    </div>
                    {rest.length ? (
                      <>
                        <div className="wk-row labels">
                          <span>{isEn ? 'Task' : '任务'}</span>
                          <span>{isEn ? 'Latest AI' : '最近来源'}</span>
                          <span>{isEn ? 'Progress' : '进度'}</span>
                          <span>{isEn ? 'Updated' : '最近更新'}</span>
                        </div>
                        {rest.map((t) => (
                          <button className="wk-row" key={t.id} onClick={() => open(t)}>
                            <div>
                              {t.finished ? <CheckCircle2 /> : t.docId ? <Workflow /> : <BookOpen />}
                              <div>
                                <b>{t.title}</b>
                                <small>
                                  {path(t)} · {t.files} {isEn ? 'files' : '份资料'}
                                </small>
                              </div>
                            </div>
                            <Model name={t.model} />
                            <span>
                              {t.finished
                                ? isEn
                                  ? 'Completed'
                                  : '已完成'
                                : t.started
                                  ? `${t.done} / ${t.steps} ${isEn ? 'steps' : '步'}`
                                  : t.docId
                                    ? isEn
                                      ? 'Iterating'
                                      : '迭代中'
                                    : t.phase}
                            </span>
                            <time>{when(t.updated)}</time>
                            <ArrowRight size={15} />
                          </button>
                        ))}
                      </>
                    ) : (
                      !waitingBanner.length && (
                        <div className="wk-empty">
                          {query ? (
                            isEn ? 'No matching tasks' : '没有匹配的任务'
                          ) : (
                            <>
                              <Workflow size={30} />
                              <h3>
                                {isEn
                                  ? `No items in ${meta.en}`
                                  : `「${meta.zh}」里还没有任务`}
                              </h3>
                              <p>{isEn ? meta.descEn : meta.descZh}</p>
                              <button
                                className="btn-outline"
                                onClick={() => {
                                  setCreateSeed({ preferFlow: meta.preferFlow });
                                  create('new');
                                }}
                              >
                                ＋ {isEn ? 'New Task' : '新建任务'}
                              </button>
                            </>
                          )}
                        </div>
                      )
                    )}
                  </section>
                )}

                {mode === 'waiting' && waitingBanner.length === 0 && (
                  <div className="wk-empty">
                    <Pause size={28} />
                    <h3>{isEn ? 'No tasks waiting for handoff' : '当前没有等待接力的任务'}</h3>
                    <p>
                      {isEn
                        ? 'Mark a task as "Waiting Handoff" or paste a chat transcript when switching AI models.'
                        : '当你在某个 AI 对话中途需要换模型接手时，把进度设为「等待接力」或直接粘贴对话，它会出现在这里。'}
                    </p>
                    <button
                      className="btn-outline"
                      onClick={() => {
                        setCreateSeed({});
                        create('paste');
                      }}
                    >
                      <ClipboardPaste size={14} /> {isEn ? 'Paste Chat' : '粘贴对话新建'}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      ) : task ? (
        <Context.Provider
          value={{
            task,
            doc,
            index,
            locale,
            showProjects,
            save,
            busy,
            syncTask: (latest) => {
              if (alive.current && rev.current <= latest.rev) {
                rev.current = latest.rev;
                setTask(latest);
              }
            },
            dialog,
            go,
            openDoc,
            toast,
          }}
        >
          {showWorkflowCanvas ? (
            <WorkflowView remove={() => remove(task)} />
          ) : (
            <TaskDetail remove={() => remove(task)} />
          )}
          {modal && <TaskDialogs modal={modal} />}
        </Context.Provider>
      ) : (
        <div className="wk-empty">{error || (isEn ? 'Loading task…' : '正在读取任务…')}</div>
      )}

      {newMode && (
        <EditTask
          flow={createSeed.preferFlow ?? meta.preferFlow}
          paste={newMode === 'paste'}
          locale={locale}
          showProjects={showProjects}
          seed={createSeed}
          files={files}
          index={index}
          save={save}
          close={closeCreate}
        />
      )}
    </main>
  );
}
