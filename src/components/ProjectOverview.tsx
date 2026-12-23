import React, { useState } from 'react';
import { CheckCircle2, ChevronsRight, ChevronRight, FileText, Layers, MoreHorizontal, Plus } from 'lucide-react';
import { useLibrary } from '../library';
import type { Collection, Cover, SpaceItem } from '../types';
import { formatDateTime, formatShortClock, getModelColor } from '../utils';

function activity(iso: string) {
  const date = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate()-1);
  if (date.toDateString() === today.toDateString()) return '今天 ' + formatShortClock(iso);
  if (date.toDateString() === yesterday.toDateString()) return '昨天 ' + formatShortClock(iso);
  return formatDateTime(iso);
}

function chooseCover(name: string): Exclude<Cover,'auto'> {
  if (/热|传导|热力|heat/i.test(name)) return 'heat';
  if (/仪表|测量|实验|仪器|测控/.test(name)) return 'gauge';
  if (/辐射|核|物理|化学|原子/.test(name)) return 'atom';
  if (/必看|清单|重点|计划|任务|待办/.test(name)) return 'checklist';
  return 'book';
}

export function CollectionArt({ item }: { item: Pick<Collection, "cover" | "name" | "color"> }) {
  const kind = item.cover === 'auto' ? chooseCover(item.name) : item.cover;
  const colors = { heat: '#2056f5', gauge: '#208481', atom: '#7554d8', checklist: '#aa711e', book: '#54769e' };
  return <svg className="collection-art" aria-hidden="true" viewBox="0 0 148 112" fill="none" stroke="currentColor"
    strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" style={{color: item.color || colors[kind]}}>
    {kind === 'heat' && <>
      <path d="M35 31h63v54H35z M35 31l24-20h63L98 31 M122 11v54L98 85 M35 89v8m63-8v8m-63-4h63m-58-3-5 3 5 3m53-6 5 3-5 3"/>
      <path d="M59 11v54h63M59 65 35 85" strokeDasharray="2 3" opacity=".4"/>
      {[43,57,71].map(y => <path key={y} d={`M46 ${y}h40l-6-3m6 3-6 3`}/>)}
      <path d="M35 49 19 38M111 52l17-14"/>
      <g fontFamily="Georgia,serif" fontStyle="italic" fill="currentColor" stroke="none" fontSize="13">
        <text x="5" y="36">T₁</text><text x="126" y="36">T₂</text><text x="63" y="107">δ</text>
      </g>
    </>}
    {kind === 'gauge' && <>
      <circle cx="74" cy="49" r="43"/><circle cx="74" cy="49" r="39"/>
      {Array.from({length:21}, (_,i) => <path key={i} transform={`rotate(${i*13-130} 74 49)`} d={i%5 ? 'M74 14v4' : 'M74 14v8'}/>)}
      <circle cx="74" cy="49" r="4"/><path strokeWidth="2.5" d="M77 46 98 31M71 52 60 59"/>
      <path d="M65 92v11h18V92m-18 6h18"/>
      <text x="74" y="75" textAnchor="middle" fill="currentColor" stroke="none" fontSize="10">MPa</text>
    </>}
    {kind === 'atom' && <>
      {[0,60,120].map(a => <g key={a} transform={`rotate(${a} 74 56)`}>
        <ellipse cx="74" cy="56" rx="19" ry="50"/>
        <circle cx="89.2" cy="26" r="3" fill="var(--bg-paper)"/>
      </g>)}
      <circle cx="74" cy="56" r="5" fill="currentColor"/>
    </>}
    {kind === 'checklist' && <>
      <path d="M40 12h48l19 19v67H40zM88 12v19h19"/>
      {[42,59,76].map(y => <path key={y} d={`M52 ${y}l4 4 8-9m8 5h22`}/>)}
    </>}
    {kind === 'book' && <>
      <path d="M74 30Q53 15 23 21v61q30-6 51 9 21-15 51-9V21q-30-6-51 9v61M23 27l-6 1v61q34-6 57 5 23-11 57-5V28l-6-1"/>
      {[33,43,53,63].map(y => <path key={y} d={`M33 ${y}q16-1 30 4m22 0q14-5 30-4`}/>)}
    </>}
  </svg>;
}

export function ProjectOverview({ project, expand, draft, openDoc }: {
  project: SpaceItem; expand?: () => void; draft: () => void; openDoc?: (id: string, version?: string) => void;
}) {
  const { data, byProject, byCollection, go, itemMenu, setDialog } = useLibrary();
  const [all, setAll] = useState(false);
  const collections = data.collections.filter(c => c.project_id === project.id);
  const members = Array.from(byProject.get(project.id)?.values() || [])
    .sort((a,b) => b.updated_at.localeCompare(a.updated_at));
  const create = () => setDialog({ type: 'edit', kind: 'collection', projectId: project.id });
  return <main className="workspace-column overview">
    <header className="workspace-header app-drag">
      {expand && <button className="btn-icon" title="展开导航栏" onClick={expand}><ChevronsRight size={16}/></button>}
      <span>项目空间</span><span className="crumb-divider">/</span><strong>{project.name}</strong>
    </header>
    <div className="overview-scroll">
      <div className="overview-paper">
        <div className="overview-heading">
          <h1>{project.name}</h1>
          <button className="btn-outline" style={{marginLeft:'auto',flexShrink:0}} onClick={draft}><Plus size={14}/>新建草稿</button>
          <button className="btn-icon" title="项目操作" onClick={e => itemMenu(e,'project',project)}><MoreHorizontal size={18}/></button>
        </div>
        {project.description && <p className="overview-description">{project.description}</p>}
        <div className="project-stats">
          <span><Layers size={18}/>{collections.length} 个资料集</span>
          <span><FileText size={17}/>{members.length} 篇文档</span>
          <span><CheckCircle2 size={17}/>{members.filter(m => m.status === 'final').length} 篇已定稿</span>
        </div>
        <section>
          <div className="overview-heading">
            <h2>资料集</h2>
            <button className="btn-outline" onClick={create}><Plus size={15}/>新建资料集</button>
          </div>
          <div className="collection-grid">
            {collections.map(c => {
              const links = Array.from(byCollection.get(c.id)?.values() || []);
              const last = links.reduce((date,m) => date > m.updated_at ? date : m.updated_at,c.updated_at);
              return <div key={c.id} className="collection-tile" onContextMenu={e => itemMenu(e,'collection',c)}>
                <button className="tile-content" onClick={() => go('collection',c.id)} title={c.description || c.name}>
                  <Layers size={20}/>
                  <span><strong>{c.name}</strong>
                    <small>{links.length} 篇文档　·　{activity(last)} 更新</small></span>
                  <CollectionArt item={c}/>
                </button>
                <button className="btn-icon tile-menu" title={c.name + '的操作'} onClick={e => itemMenu(e,'collection',c)}>
                  <MoreHorizontal size={17}/>
                </button>
              </div>;
            })}
            {!collections.length && <button className="new-tile" onClick={create}>
              <Layers size={25}/>创建第一个资料集，开始整理这个项目的文档
            </button>}
          </div>
        </section>
        <section>
          <div className="overview-heading"><h2>最近更新</h2>
            {members.length > 4 && <button className="btn-ghost" onClick={() => setAll(!all)}>
              {all ? '收起' : '查看全部'}<ChevronRight size={14}/></button>}
          </div>
          {(all ? members : members.slice(0,4)).map(m =>
            <button key={m.document_id} className="project-recent" onClick={() =>
              m.collection_id ? go('collection',m.collection_id,m.document_id) : openDoc?.(m.document_id)
            }>
              <span><FileText size={16}/><strong>{m.title}</strong></span>
              <span>{m.collection_id ? collections.find(c => c.id === m.collection_id)?.name : '未归类文档'}</span>
              <span><i className="model-dot" style={{background:getModelColor(m.ai_model)}}/>{m.ai_model}</span>
              <time>{activity(m.updated_at)}</time>
            </button>)}
          {!members.length && <p className="overview-description">把文档加入资料集后，这里会显示最近更新的内容。</p>}
        </section>
      </div>
    </div>
  </main>;
}
