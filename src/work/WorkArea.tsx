import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, CheckCircle2, ChevronsRight, ClipboardPaste, Clock3,
  FolderOpen, MessageSquare, Paperclip, Pause, Pencil, Plus, Trash2, Workflow } from 'lucide-react';
import type { Task, TaskRow, WorkIndex } from '../../shared/workflow';
import type { DocumentDetail } from '../types';
import { api } from '../api';
import { useLibrary, collectionTitle } from '../library';
import { CollectionArt } from '../components/ProjectOverview';
import { Context, errorText, Model, when, type Dialog, type Mode, type Save } from './ui';
import { EditTask, TaskDialogs } from './TaskDialogs';
import { TaskDetail } from './TaskDetail';
import { WorkflowView } from './WorkflowView';

export type WorkSeed = { docId?:string; versionId?:string; title?:string; model?:string; projectId?:string; collectionId?:string };
type Props = {
  id:string; mode:Mode; index:WorkIndex; seed:WorkSeed; syncTick?:number; refresh:()=>Promise<void>; expand?:()=>void;
  go:(mode:Mode,id?:string)=>void; openDoc:(id:string,version?:string)=>void;
};
export default function WorkArea({id,mode,seed,syncTick=0,index,go,openDoc,refresh,expand}:Props) {
  const { toast,data } = useLibrary();
  const detail = id && id !== 'new';
  const flow = mode === 'work';
  const [task,setTask] = useState<Task|null>(null);
  const [doc,setDoc] = useState<DocumentDetail|null>(null);
  const [newMode,create] = useState<'paste'|'new'|null>(id === 'new' ? 'new' : null);
  const [modal,dialog] = useState<Dialog|null>(null);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const saving = useRef(false);
  const alive = useRef(true);
  const rev = useRef(0);
  const [files,setFiles] = useState<File[]>([]);
  const [query,setQuery] = useState('');
  const [order,sort] = useState('最近更新');
  useEffect(() => {
    alive.current = true;
    if (detail) api.getTask(id).then(t => {
      if (alive.current && rev.current <= t.rev) { rev.current = t.rev; setTask(t); setError(''); }
    }).catch(e => {
      if (!alive.current) return;
      if (syncTick > 0 && task) go(mode);
      else setError(errorText(e));
    });
    return () => { alive.current = false; };
  },[id,detail,syncTick]);
  useEffect(() => {
    let current = true;
    if (task?.docId) api.getDocument(task.docId).then(d => { if (current) setDoc(d); })
      .catch(() => { if (current) setDoc(null); });
    else setDoc(null);
    return () => { current = false; };
  },[task?.docId,task?.versionId,task?.finished,task?.rev,syncTick]);

  const save:Save = async (action,uploads=[]) => {
    if (saving.current) throw Error('正在保存，请稍后重试');
    saving.current = true; setBusy(true);
    try {
      const t = await api.changeWork({id,rev:rev.current,action},uploads);
      void refresh().catch(e => toast(errorText(e)));
      if (t && action.type !== 'create') rev.current = t.rev;
      if (!alive.current) return t;
      if (action.type === 'create' && t) go(mode,t.id);
      else if (action.type === 'delete') go(mode);
      else if (t) setTask(t);
      return t;
    } finally { saving.current = false; setBusy(false); }
  };
  function remove(t:Task) {
    if (window.confirm('删除任务「'+t.title+'」？对话、存档和任务附件将永久删除，已收录的文档与版本保留。')) {
      void save({type:'delete'}).catch(e => toast(errorText(e)));
    }
  }
  const path = (t:TaskRow|Task) => {
    const c = data.collections.find(x => x.id === t.collectionId);
    return c ? collectionTitle(c,data) : data.projects.find(p => p.id === t.projectId)?.name || '独立任务';
  };
  const rows = index.tasks.filter(t => (flow || !t.docId) &&
    [t.title,t.model,t.summary,path(t)].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  if (order === '任务名称') rows.sort((a,b) => a.title.localeCompare(b.title,'zh-CN',{numeric:true}));
  const waiting = !flow ? rows.filter(t => t.phase === '等待接力') : [];
  const rest = rows.filter(t => !waiting.includes(t));
  const label = flow ? '工作流' : '草稿';
  function open(t:TaskRow) { go(mode,t.id); }
  function closeCreate() { create(null); setFiles([]); if (id === 'new') go(mode); }
  return <main className="workspace-column work-area"
    onDragOver={e => {
      if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); e.stopPropagation(); }
    }}
    onDrop={e => {
      if (!e.dataTransfer.files.length) return;
      e.preventDefault(); e.stopPropagation();
      const incoming = Array.from(e.dataTransfer.files);
      if (modal || newMode) { toast('请使用弹窗中的文件选择按钮'); return; }
      if (task) void save({type:'attach'},incoming).then(() => toast('已添加原始资料')).catch(e => toast(errorText(e)));
      else { setFiles(incoming); create('new'); }
    }}>
    <datalist id="wk-models">{['Gemini','ChatGPT','Claude','Codex','DeepSeek','我'].map(x => <option key={x}>{x}</option>)}</datalist>
    <header className="workspace-header app-drag wk-breadcrumb">
      {expand && <button className="btn-icon" title="展开导航栏" onClick={expand}><ChevronsRight size={16}/></button>}
      {detail ? <><button className="btn-ghost" onClick={() => go(mode)}><ArrowLeft size={16}/>{label}</button>
        <span>/</span><strong>{task && path(task)}</strong></> : <>工作台 <span>/</span> {label}</>}
    </header>
    {!detail ? <div className="wk-scroll">
      <div className="wk-page">
        <div className="wk-heading">
          <div><h1>{label}</h1><p>{flow ? '安排 AI 分工，逐步收录成果，最后由你定稿。' : '还没生成文档的 AI 任务'}</p></div>
          <div className="wk-actions">
            {!flow && <button className="btn-outline" onClick={() => create('paste')}><ClipboardPaste size={16}/>粘贴对话</button>}
            <button className="btn-solid" onClick={() => create('new')}><Plus size={16}/>新建{label}</button>
          </div>
        </div>
        {!!waiting.length && <section>
          <h2><Pause size={21} fill="currentColor"/>等待接力</h2>
          {waiting.map(t => <div role="button" tabIndex={0} className="wk-wait" key={t.id}
            onClick={() => open(t)}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(t); } }}>
            <div><small>{path(t)}</small><h2>{t.title}</h2><p>{t.summary || '查看任务记录，确认下一步安排。'}</p>
              <div className="wk-meta"><Model name={t.model}/><span><Paperclip size={14}/>{t.files} 份资料</span>
                <span><MessageSquare size={14}/>{t.chats} 条记录</span><span><Clock3 size={14}/>{when(t.updated)}</span></div>
            </div>
            <CollectionArt item={{name:t.title,cover:'auto',color:''}}/>
            <span className="btn-solid wk-primary">换 AI 接手 <ArrowRight size={16}/></span>
          </div>)}
        </section>}
        <section><div className="wk-heading"><h2>{flow?'全部任务':waiting.length?'其他草稿':'全部草稿'}</h2>
          <div className="wk-actions"><input className="input" type="search" placeholder="查找任务" value={query} onChange={e=>setQuery(e.target.value)}/>
            <select className="select" aria-label="排列顺序" value={order} onChange={e=>sort(e.target.value)}>
              <option>最近更新</option><option>任务名称</option>
            </select></div>
        </div>
        {rest.length ? <><div className="wk-row labels"><span>任务</span><span>最近来源</span><span>进度</span><span>最近更新</span></div>
          {rest.map(t => <button className="wk-row" key={t.id} onClick={() => open(t)}>
            <div>{t.finished ? <CheckCircle2/> : t.docId ? <Workflow/> : <BookOpen/>}
              <div><b>{t.title}</b><small>{path(t)} · {t.files} 份资料</small></div></div>
            <Model name={t.model}/><span>{flow && t.finished ? '已完成' : flow && t.started ? t.done+' / '+t.steps+' 步' :
              t.docId ? '待编排' : t.phase}</span><time>{when(t.updated)}</time><ArrowRight size={15}/>
          </button>)}</> : !waiting.length && <div className="wk-empty">
            {query ? '没有匹配的任务' : <><Workflow size={30}/><h3>{flow?'从任务开始安排分工':'还没有草稿'}</h3>
            <p>{flow?'新建工作流、打开一份草稿，或在文档的「更多操作」中选择「从此版创建工作流」。':'粘贴已有对话或拖入原始资料，先保存需求和进度。'}</p>
            <button className="btn-outline" onClick={()=>create('new')}>＋ 新建{label}</button></>}
          </div>}
        </section>
        {flow && !!index.templates.length && <section><h2>我的模板</h2>
          {index.templates.map(t => <div key={t.id} className="wk-file"><Workflow size={16}/><b>{t.name}</b>
            <span>{t.plan.flat().length+1} 步</span><button className="btn-icon" title="删除模板" onClick={()=>{
              if (window.confirm('删除模板「'+t.name+'」？现有工作流不受影响。')) void save({type:'dropTemplate',templateId:t.id}).catch(e=>toast(errorText(e)));
            }}><Trash2 size={15}/></button></div>)}
        </section>}
      </div>
    </div> : task ? <Context.Provider value={{ task,doc,index,save,busy,dialog,go,openDoc,toast }}>
      {flow ? <WorkflowView remove={()=>remove(task)}/> : <TaskDetail remove={()=>remove(task)}/>}
      {modal && <TaskDialogs modal={modal}/>}
    </Context.Provider> : <div className="wk-empty">{error || '正在读取任务…'}</div>}
    {newMode && <EditTask flow={flow} paste={newMode==='paste'} seed={seed} files={files} index={index} save={save} close={closeCreate}/>}
  </main>;
}
