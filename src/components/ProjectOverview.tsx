import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ChevronsRight,
  ChevronRight,
  Clock3,
  FileText,
  FolderInput,
  Layers,
  MessageSquare,
  MoreHorizontal,
  Paperclip,
  Pause,
  Plus,
  Workflow,
} from 'lucide-react';
import { useLibrary } from '../library';
import type { AppLocale, Collection, Cover, SpaceItem } from '../types';
import type { TaskRow } from '../../shared/workflow';
import { formatDateTime, formatShortClock, getModelColor } from '../utils';

function activity(iso: string, isEn = false) {
  const date = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return (isEn ? 'Today ' : '今天 ') + formatShortClock(iso);
  if (date.toDateString() === yesterday.toDateString()) return (isEn ? 'Yesterday ' : '昨天 ') + formatShortClock(iso);
  return formatDateTime(iso);
}

function chooseCover(name: string): Exclude<Cover, 'auto'> {
  if (/热|传导|热力|heat/i.test(name)) return 'heat';
  if (/仪表|测量|实验|仪器|测控/.test(name)) return 'gauge';
  if (/辐射|核|物理|化学|原子/.test(name)) return 'atom';
  if (/必看|清单|重点|计划|任务|待办/.test(name)) return 'checklist';
  return 'book';
}

export function CollectionArt({ item }: { item: Pick<Collection, 'cover' | 'name' | 'color'> }) {
  const kind = item.cover === 'auto' ? chooseCover(item.name) : item.cover;
  const colors = { heat: '#2056f5', gauge: '#208481', atom: '#7554d8', checklist: '#aa711e', book: '#54769e' };
  return (
    <svg
      className="collection-art"
      aria-hidden="true"
      viewBox="0 0 148 112"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ color: item.color || colors[kind] }}
    >
      {kind === 'heat' && (
        <>
          <path d="M35 31h63v54H35z M35 31l24-20h63L98 31 M122 11v54L98 85 M35 89v8m63-8v8m-63-4h63m-58-3-5 3 5 3m53-6 5 3-5 3" />
          <path d="M59 11v54h63M59 65 35 85" strokeDasharray="2 3" opacity=".4" />
          {[43, 57, 71].map((y) => (
            <path key={y} d={`M46 ${y}h40l-6-3m6 3-6 3`} />
          ))}
          <path d="M35 49 19 38M111 52l17-14" />
          <g fontFamily="Georgia,serif" fontStyle="italic" fill="currentColor" stroke="none" fontSize="13">
            <text x="5" y="36">T₁</text>
            <text x="126" y="36">T₂</text>
            <text x="63" y="107">δ</text>
          </g>
        </>
      )}
      {kind === 'gauge' && (
        <>
          <circle cx="74" cy="49" r="43" />
          <circle cx="74" cy="49" r="39" />
          {Array.from({ length: 21 }, (_, i) => (
            <path key={i} transform={`rotate(${i * 13 - 130} 74 49)`} d={i % 5 ? 'M74 14v4' : 'M74 14v8'} />
          ))}
          <circle cx="74" cy="49" r="4" />
          <path strokeWidth="2.5" d="M77 46 98 31M71 52 60 59" />
          <path d="M65 92v11h18V92m-18 6h18" />
          <text x="74" y="75" textAnchor="middle" fill="currentColor" stroke="none" fontSize="10">
            MPa
          </text>
        </>
      )}
      {kind === 'atom' && (
        <>
          {[0, 60, 120].map((a) => (
            <g key={a} transform={`rotate(${a} 74 56)`}>
              <ellipse cx="74" cy="56" rx="19" ry="50" />
              <circle cx="89.2" cy="26" r="3" fill="var(--bg-paper)" />
            </g>
          ))}
          <circle cx="74" cy="56" r="5" fill="currentColor" />
        </>
      )}
      {kind === 'checklist' && (
        <>
          <path d="M40 12h48l19 19v67H40zM88 12v19h19" />
          {[42, 59, 76].map((y) => (
            <path key={y} d={`M52 ${y}l4 4 8-9m8 5h22`} />
          ))}
        </>
      )}
      {kind === 'book' && (
        <>
          <path d="M74 30Q53 15 23 21v61q30-6 51 9 21-15 51-9V21q-30-6-51 9v61M23 27l-6 1v61q34-6 57 5 23-11 57-5V28l-6-1" />
          {[33, 43, 53, 63].map((y) => (
            <path key={y} d={`M33 ${y}q16-1 30 4m22 0q14-5 30-4`} />
          ))}
        </>
      )}
    </svg>
  );
}

type ProjectTab = 'overview' | 'collections' | 'tasks' | 'docs';

export function ProjectOverview({
  project,
  locale = 'zh-CN',
  showWorkflow = true,
  tasks = [],
  expand,
  onNewTask,
  onOpenTask,
  openDoc,
}: {
  project: SpaceItem;
  locale?: AppLocale;
  showWorkflow?: boolean;
  tasks?: TaskRow[];
  expand?: () => void;
  onNewTask: () => void;
  onOpenTask: (task: TaskRow) => void;
  openDoc?: (id: string, version?: string) => void;
}) {
  const isEn = locale === 'en';
  const { data, byProject, byCollection, uncollectedByProject, go, itemMenu, setDialog } = useLibrary();
  const [tab, setTab] = useState<ProjectTab>('overview');
  const [showAllRecent, setShowAllRecent] = useState(false);

  const collections = useMemo(
    () => data.collections.filter((c) => c.project_id === project.id),
    [data.collections, project.id]
  );
  const collectionIds = useMemo(() => new Set(collections.map((c) => c.id)), [collections]);
  const members = useMemo(
    () =>
      Array.from(byProject.get(project.id)?.values() || []).sort((a, b) =>
        b.updated_at.localeCompare(a.updated_at)
      ),
    [byProject, project.id]
  );
  const uncollectedDocs = useMemo(
    () => uncollectedByProject.get(project.id) || [],
    [uncollectedByProject, project.id]
  );
  const projectTasks = useMemo(
    () =>
      tasks
        .filter((t) => t.projectId === project.id || (t.collectionId && collectionIds.has(t.collectionId)))
        .sort((a, b) => b.updated.localeCompare(a.updated)),
    [tasks, project.id, collectionIds]
  );

  const activeTasks = useMemo(() => projectTasks.filter((t) => !t.finished), [projectTasks]);
  const resumeTask = useMemo(() => {
    const waiting = activeTasks.find((t) => t.phase === '等待接力');
    return waiting || activeTasks[0] || null;
  }, [activeTasks]);

  const effectiveTab: ProjectTab = !showWorkflow && tab === 'tasks' ? 'overview' : tab;
  const createCollection = () => setDialog({ type: 'edit', kind: 'collection', projectId: project.id });

  const renderCollectionGrid = () => (
    <div className="collection-grid">
      {collections.map((c) => {
        const links = Array.from(byCollection.get(c.id)?.values() || []);
        const last = links.reduce((date, m) => (date > m.updated_at ? date : m.updated_at), c.updated_at);
        return (
          <div key={c.id} className="collection-tile" onContextMenu={(e) => itemMenu(e, 'collection', c)}>
            <button
              className="tile-content"
              onClick={() => go('collection', c.id)}
              title={c.description || c.name}
            >
              <Layers size={20} />
              <span>
                <strong>{c.name}</strong>
                <small>
                  {links.length} {isEn ? 'docs' : '篇文档'} · {activity(last, isEn)} {isEn ? 'updated' : '更新'}
                </small>
              </span>
              <CollectionArt item={c} />
            </button>
            <button
              className="btn-icon tile-menu"
              title={c.name + (isEn ? ' actions' : '的操作')}
              onClick={(e) => itemMenu(e, 'collection', c)}
            >
              <MoreHorizontal size={17} />
            </button>
          </div>
        );
      })}
      {!collections.length && (
        <button className="new-tile" onClick={createCollection}>
          <Layers size={25} />
          {isEn ? 'Create your first collection to organize this project' : '创建第一个资料集，开始整理这个项目的文档'}
        </button>
      )}
    </div>
  );

  const renderDocRow = (m: (typeof members)[number]) => {
    const colName = m.collection_id ? collections.find((c) => c.id === m.collection_id)?.name : null;
    return (
      <div key={m.document_id} className="project-recent-row">
        <button
          className="project-recent"
          onClick={() => (m.collection_id ? go('collection', m.collection_id, m.document_id) : openDoc?.(m.document_id))}
        >
          <span>
            <FileText size={16} />
            <strong>{m.title}</strong>
          </span>
          <span className={!colName ? 'uncollected-badge' : undefined}>
            {colName || (isEn ? 'Uncollected' : '未归类文档')}
          </span>
          <span>
            <i className="model-dot" style={{ background: getModelColor(m.ai_model) }} />
            {m.ai_model}
          </span>
          <time>{activity(m.updated_at, isEn)}</time>
        </button>
        {!colName && collections.length > 0 && (
          <button
            className="btn-ghost project-assign-btn"
            title={isEn ? 'Add to a collection' : '归入资料集'}
            onClick={() => setDialog({ type: 'assign', ids: [m.document_id] })}
          >
            <FolderInput size={13} />
            <span>{isEn ? 'File' : '归类'}</span>
          </button>
        )}
      </div>
    );
  };

  return (
    <main className="workspace-column overview">
      <header className="workspace-header app-drag">
        {expand && (
          <button className="btn-icon app-no-drag" title={isEn ? 'Expand sidebar' : '展开导航栏'} onClick={expand}>
            <ChevronsRight size={16} />
          </button>
        )}
        <span>{isEn ? 'Projects' : '项目空间'}</span>
        <span className="crumb-divider">/</span>
        <strong>{project.name}</strong>
      </header>

      <div className="overview-scroll">
        <div className="overview-paper">
          <div className="overview-heading">
            <h1>{project.name}</h1>
            <div className="overview-header-actions">
              {showWorkflow && (
                <button className="btn-outline" onClick={onNewTask}>
                  <Plus size={14} />
                  {isEn ? 'New Task' : '新建任务'}
                </button>
              )}
              <button className="btn-outline" onClick={createCollection}>
                <Layers size={14} />
                {isEn ? 'New Collection' : '新建资料集'}
              </button>
              <button
                className="btn-icon"
                title={isEn ? 'Project actions' : '项目操作'}
                onClick={(e) => itemMenu(e, 'project', project)}
              >
                <MoreHorizontal size={18} />
              </button>
            </div>
          </div>

          {project.description && <p className="overview-description">{project.description}</p>}

          <div className="project-stats">
            <span>
              <Layers size={16} />
              {collections.length} {isEn ? 'collections' : '个资料集'}
            </span>
            <span>
              <FileText size={16} />
              {members.length} {isEn ? 'docs' : '篇文档'}
            </span>
            <span>
              <CheckCircle2 size={16} />
              {members.filter((m) => m.status === 'final').length} {isEn ? 'finalized' : '篇已定稿'}
            </span>
            {showWorkflow && (
              <span>
                <Workflow size={16} />
                {activeTasks.length} {isEn ? 'active tasks' : '项进行中任务'}
              </span>
            )}
          </div>

          <nav className="project-tabs" role="tablist" aria-label={isEn ? 'Project sections' : '项目分区'}>
            <button
              type="button"
              role="tab"
              aria-selected={effectiveTab === 'overview'}
              className={effectiveTab === 'overview' ? 'active' : ''}
              onClick={() => setTab('overview')}
            >
              {isEn ? 'Overview' : '概览'}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={effectiveTab === 'collections'}
              className={effectiveTab === 'collections' ? 'active' : ''}
              onClick={() => setTab('collections')}
            >
              {isEn ? 'Collections' : '资料集'}
              <span className="project-tab-count">{collections.length}</span>
            </button>
            {showWorkflow && (
              <button
                type="button"
                role="tab"
                aria-selected={effectiveTab === 'tasks'}
                className={effectiveTab === 'tasks' ? 'active' : ''}
                onClick={() => setTab('tasks')}
              >
                {isEn ? 'AI Tasks' : 'AI 任务'}
                <span className="project-tab-count">{projectTasks.length}</span>
              </button>
            )}
            <button
              type="button"
              role="tab"
              aria-selected={effectiveTab === 'docs'}
              className={effectiveTab === 'docs' ? 'active' : ''}
              onClick={() => setTab('docs')}
            >
              {isEn ? 'All Documents' : '全部文档'}
              <span className="project-tab-count">{members.length}</span>
            </button>
          </nav>

          {effectiveTab === 'overview' && (
            <>
              {showWorkflow && resumeTask && (
                <section className="project-resume-section">
                  <div className="overview-heading">
                    <h2>{isEn ? 'Resume Last Session' : '继续上次工作'}</h2>
                    {projectTasks.length > 1 && (
                      <button className="btn-ghost" onClick={() => setTab('tasks')}>
                        {isEn ? `All ${projectTasks.length} tasks` : `全部 ${projectTasks.length} 项任务`}
                        <ChevronRight size={14} />
                      </button>
                    )}
                  </div>
                  <div
                    role="button"
                    tabIndex={0}
                    className="project-resume-card"
                    onClick={() => onOpenTask(resumeTask)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onOpenTask(resumeTask);
                      }
                    }}
                  >
                    <div className="project-resume-body">
                      <div className="project-resume-badges">
                        <span className="resume-phase-pill">
                          {resumeTask.phase === '等待接力' ? <Pause size={11} /> : <Workflow size={11} />}
                          {resumeTask.phase === '等待接力'
                            ? isEn
                              ? 'Waiting Handoff'
                              : '等待接力'
                            : resumeTask.started
                              ? `${resumeTask.done} / ${resumeTask.steps} ${isEn ? 'steps' : '步'}`
                              : resumeTask.docId
                                ? isEn
                                  ? 'In Progress'
                                  : '进行中'
                                : isEn
                                  ? 'Draft'
                                  : '草稿'}
                        </span>
                        <span className="resume-model">
                          <i className="model-dot" style={{ background: getModelColor(resumeTask.model) }} />
                          {resumeTask.model}
                        </span>
                      </div>
                      <h3>{resumeTask.title}</h3>
                      <p>
                        {resumeTask.summary ||
                          (isEn ? 'Open to review context and continue next step.' : '点击查看最新进展，继续推进下一步。')}
                      </p>
                      <div className="project-resume-meta">
                        <span>
                          <Paperclip size={13} />
                          {resumeTask.files} {isEn ? 'files' : '份资料'}
                        </span>
                        <span>
                          <MessageSquare size={13} />
                          {resumeTask.chats} {isEn ? 'logs' : '条记录'}
                        </span>
                        <span>
                          <Clock3 size={13} />
                          {activity(resumeTask.updated, isEn)}
                        </span>
                      </div>
                    </div>
                    <span className="btn-solid project-resume-cta">
                      {resumeTask.phase === '等待接力'
                        ? isEn
                          ? 'Continue Handoff'
                          : '继续接力'
                        : isEn
                          ? 'Resume Task'
                          : '继续推进'}
                      <ArrowRight size={15} />
                    </span>
                  </div>
                </section>
              )}

              <section>
                <div className="overview-heading">
                  <h2>{isEn ? 'Collections' : '资料集'}</h2>
                  <button className="btn-outline" onClick={createCollection}>
                    <Plus size={15} />
                    {isEn ? 'New Collection' : '新建资料集'}
                  </button>
                </div>
                {renderCollectionGrid()}
              </section>

              <section>
                <div className="overview-heading">
                  <h2>{isEn ? 'Recently Updated' : '最近更新'}</h2>
                  {members.length > 5 && (
                    <button className="btn-ghost" onClick={() => setShowAllRecent(!showAllRecent)}>
                      {showAllRecent ? (isEn ? 'Collapse' : '收起') : isEn ? 'View All' : '查看全部'}
                      <ChevronRight size={14} />
                    </button>
                  )}
                </div>
                {(showAllRecent ? members : members.slice(0, 5)).map(renderDocRow)}
                {!members.length && (
                  <p className="overview-description">
                    {isEn
                      ? 'Add documents to a collection or run a task under this project to see recent updates here.'
                      : '把文档加入资料集，或从本项目新建 AI 任务产出文档后，这里会显示最近更新的内容。'}
                  </p>
                )}
              </section>
            </>
          )}

          {effectiveTab === 'collections' && (
            <section style={{ borderTop: 'none', paddingTop: 6, marginTop: 12 }}>
              {renderCollectionGrid()}
            </section>
          )}

          {effectiveTab === 'tasks' && showWorkflow && (
            <section style={{ borderTop: 'none', paddingTop: 6, marginTop: 12 }}>
              <div className="overview-heading">
                <h2>{isEn ? 'Project AI Tasks' : '项目下的 AI 任务'}</h2>
                <button className="btn-outline" onClick={onNewTask}>
                  <Plus size={14} />
                  {isEn ? 'New Task' : '新建任务'}
                </button>
              </div>
              {projectTasks.length > 0 ? (
                <div className="project-task-list">
                  {projectTasks.map((t) => (
                    <button key={t.id} className="project-task-row" onClick={() => onOpenTask(t)}>
                      <div className="project-task-main">
                        {t.finished ? <CheckCircle2 size={16} /> : <Workflow size={16} />}
                        <div>
                          <strong>{t.title}</strong>
                          <small>{t.summary || (isEn ? 'No summary yet' : '点击查看详情与接力记录')}</small>
                        </div>
                      </div>
                      <span className="resume-model">
                        <i className="model-dot" style={{ background: getModelColor(t.model) }} />
                        {t.model}
                      </span>
                      <span className={`project-task-phase ${t.phase === '等待接力' && !t.finished ? 'waiting' : ''}`}>
                        {t.finished
                          ? isEn
                            ? 'Completed'
                            : '已完成'
                          : t.started
                            ? `${t.done} / ${t.steps} ${isEn ? 'steps' : '步'}`
                            : t.phase}
                      </span>
                      <time>{activity(t.updated, isEn)}</time>
                      <ArrowRight size={14} />
                    </button>
                  ))}
                </div>
              ) : (
                <p className="overview-description">
                  {isEn
                    ? 'No AI tasks linked to this project yet. Click "New Task" to start collaborating.'
                    : '这个项目还没有 AI 协作任务。点击右上角「新建任务」开始整理资料或安排分工。'}
                </p>
              )}
            </section>
          )}

          {effectiveTab === 'docs' && (
            <section style={{ borderTop: 'none', paddingTop: 6, marginTop: 12 }}>
              {uncollectedDocs.length > 0 && (
                <div className="project-uncollected-note">
                  <span>
                    {isEn
                      ? `${uncollectedDocs.length} uncollected document(s) linked directly to this project`
                      : `包含 ${uncollectedDocs.length} 篇「未归类文档」（直接归属本项目，可随时归入具体资料集）`}
                  </span>
                </div>
              )}
              {members.length > 0 ? (
                members.map(renderDocRow)
              ) : (
                <p className="overview-description">
                  {isEn
                    ? 'No documents in this project yet.'
                    : '这个项目下还没有文档，可将文档拖到侧栏项目或资料集上归入。'}
                </p>
              )}
            </section>
          )}
        </div>
      </div>
    </main>
  );
}
