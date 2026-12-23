import React, {useEffect, useRef, useState} from 'react';
import { ArrowDown, ArrowUp, CheckCircle2, ChevronDown, FileText, GitFork, GripVertical, Layers,
  Lock, Minus, Paperclip, Play, Plus, Save, Trash2 } from 'lucide-react';
import { openSteps, resultFor, step, studyPlan, type Plan, type Step } from '../../shared/workflow';
import { Field, Modal, Model, useTask, errorText } from './ui';
import { Execution } from './Execution';
import { TaskDetail } from './TaskDetail';

export function WorkflowView({remove}:{remove:()=>void}) {
  const {task:t,save,busy,index,toast,dialog} = useTask();
  const [tab,setTab] = useState(t.started?'run':'edit');
  const [plan,update] = useState<Plan>(()=>t.plan.length?t.plan:studyPlan());
  const [picked,pick] = useState(()=>plan.flat().find(s=>s.name==='Word 排版')?.id || plan[0][0].id);
  const [template,setTemplate] = useState(false);
  const [title,name] = useState(t.title);
  const [zoom,scale] = useState(100);
  const [dirty,change] = useState(false);
  const [issue,report] = useState('');
  const [dragId,drag] = useState('');
  const all = plan.flat();
  const selected = all.find(s=>s.id===picked) || all[0];
  const row = plan.findIndex(g=>g.includes(selected));
  const done = all.filter(s=>resultFor(t,s.id)).length + Number(t.finished);
  const pending = useRef<Plan | null>(null);
  const writing = useRef(false);
  const mounted = useRef(true);
  const [starting,setStarting] = useState(false);
  function edit(p:Plan) { pending.current=p; update(p); change(true); report(''); }
  function patch(fields:Partial<Step>) {
    edit(plan.map(g=>g.map(s=>s===selected?{...s,...fields}:s)));
  }
  function insert(at:number, parallel=false) {
    const newStep = step('新步骤');
    const copy = plan.slice();
    if (parallel) copy[at]=[...copy[at],newStep]; else copy.splice(at,0,[newStep]);
    edit(copy); pick(newStep.id);
  }
  function shift(direction:number) {
    const copy = plan.slice();
    const [group] = copy.splice(row,1);
    copy.splice(row+direction,0,group);
    edit(copy);
  }
  function drop(target:Step) {
    const moving = all.find(s=>s.id===dragId);
    if (moving && moving!==target) {
      edit(plan.map(g=>g.map(s=>s===target?moving:s===moving?target:s)));
      pick(moving.id);
    }
    drag('');
  }
  async function persist(start:boolean) {
    if (writing.current) return;
    writing.current=true;
    if (start) setStarting(true);
    try {
      const task = await save({type:'plan',plan,start});
      if (start && task) { update(task.plan); setTab('run'); }
      // A keystroke during the request belongs to the next save.
      if (pending.current===plan) { pending.current=null; change(false); }
      report('');
      if (!mounted.current) flushPending();
    } catch(e) {
      if (mounted.current) report(errorText(e));
      else toast('编排未保存，'+errorText(e));
    } finally { writing.current=false; setStarting(false); }
  }
  // Flush after the in-flight request releases the revision, or on navigation
  // if the debounce timer has not fired yet.
  function flushPending() {
    if (pending.current) {
      void save({type:'plan',plan:pending.current}).catch(e=>toast('编排未保存，'+errorText(e)));
    }
  }
  useEffect(()=>{
    mounted.current=true;
    return ()=>{
      mounted.current=false;
      if (!writing.current) flushPending();
    };
  },[]);
  useEffect(()=>{
    if (!dirty || busy || issue || t.started || template) return;
    const timer = setTimeout(()=>void persist(false),850);
    return ()=>clearTimeout(timer);
  },[dirty,busy,issue,plan,t.started,template]);

  const locked = t.started || busy;
  return <>
    <div className="wk-flow-header">
      <div className="wk-heading">
        <div className="wk-actions"><h1 title={t.title}>{t.title}</h1><small>手动接力</small></div>
        <div className="wk-actions">
          {tab==='edit' && <>
            {dirty && !t.started && <button className="btn-ghost" disabled={busy} onClick={()=>persist(false)}>{busy?'保存中…':'保存编排'}</button>}
            <button className="btn-outline" disabled={busy} onClick={()=>setTemplate(true)}><Save size={15}/>存为模板</button>
            {!t.started && <button className="btn-solid wk-primary" disabled={busy} onClick={()=>persist(true)}><Play size={15}/>开始协作</button>}
          </>}
          {tab==='run' && !t.finished && <button className="btn-outline" onClick={()=>dialog({type:'checkpoint'})}><Save size={14}/>保存进度</button>}
        </div>
      </div>
      <nav className="wk-tabs">
        <button aria-pressed={tab==='edit'} onClick={()=>setTab('edit')}>流程编排</button>
        <button aria-pressed={tab==='run'} disabled={!t.started} onClick={()=>setTab('run')}>执行记录</button>
        <button aria-pressed={tab==='info'} onClick={()=>setTab('info')}>任务资料</button>
        {t.started && <span>已完成 {done} / {all.length+1} 步 <progress value={done} max={all.length+1}/></span>}
      </nav>
      {issue && <div className="wk-error" role="alert">{issue}</div>}
    </div>
    {tab==='info' ? <TaskDetail remove={remove} embedded/> : tab==='run' ? <Execution/> :
      <div className="wk-editor">
        <div className="wk-board">
          <div className="wk-board-tools">
            {!t.started && <>
              <button className="btn-outline" disabled={locked} onClick={()=>insert(row+1)}><Plus size={14}/>添加步骤</button>
              <button className="btn-outline" disabled={locked || plan[row].length>=8} onClick={()=>insert(row,true)}><GitFork size={14}/>并行分支</button>
              <select aria-label="套用模板" className="select" value="" disabled={locked} onChange={e=>{
                const value=e.target.value;
                if (!value || !window.confirm('使用模板替换当前编排？任务资料会保留。')) return;
                const p=value==='study'?studyPlan():value==='simple'?[[step('整理资料')]]:index.templates.find(x=>x.id===value)?.plan;
                if (p) {edit(p);pick(p[0][0].id);}
              }}><option value="">套用模板</option><option value="study">期末复习</option><option value="simple">空白流程</option>
                {index.templates.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select>
            </>}
            {t.started && <small>执行中的编排已固定。可另存为模板，在新任务中调整。</small>}
          </div>
          <div className="wk-canvas"><div className="wk-graph" style={{zoom:zoom/100}}>
            <button className="wk-end" onClick={()=>setTab('info')}><Paperclip size={15}/>{t.sources.length} 份原始资料</button>
            {plan.map((group,i)=><React.Fragment key={group.map(s=>s.id).join('-')}>
              <div className="wk-line">{!locked && <button title="在此插入步骤" onClick={()=>insert(i)}><Plus size={12}/></button>}</div>
              <div className={'wk-group'+(group.length>1?' branches':'')} style={{'--count':group.length} as React.CSSProperties}>
                {group.map(s=><div className="wk-branch" key={s.id}>
                  <button className="wk-node" aria-pressed={selected===s} onClick={()=>pick(s.id)}
                    title={s.name+' · '+s.model+(t.started?'':' · 拖到其他步骤可交换位置')}
                    draggable={!locked} onDragStart={e=>{e.dataTransfer.setData('text/plain',s.id);drag(s.id);}}
                    onDragOver={e=>{if(dragId)e.preventDefault();}} onDrop={e=>{if (dragId) {e.preventDefault();drop(s);}}} onDragEnd={()=>drag('')}>
                    {s.format.includes('docx')?<FileText/>:<Layers/>}
                    <span><b>{s.name || '未命名步骤'}</b><Model name={s.model}/></span>
                    {s.lockMath || s.lockText ? <Lock size={14}/>: !t.started ? <GripVertical size={14}/> : null}
                  </button>
                </div>)}
              </div>
            </React.Fragment>)}
            <div className="wk-line">{!locked && <button title="在末尾添加步骤" onClick={()=>insert(plan.length)}><Plus size={12}/></button>}</div>
            <div className="wk-end"><CheckCircle2 size={16}/>人工定稿</div>
          </div></div>
          <div className="wk-zoom"><button className="btn-icon" title="缩小" onClick={()=>scale(Math.max(50,zoom-10))}><Minus size={14}/></button>
            <button className="btn-ghost" title="恢复默认比例" onClick={()=>scale(100)}>{zoom}%</button>
            <button className="btn-icon" title="放大" onClick={()=>scale(Math.min(160,zoom+10))}><Plus size={14}/></button></div>
        </div>
        <aside className="wk-inspector">
          <div className="wk-heading"><h2>步骤设置</h2>
            {!t.started && <button className="btn-icon" title="删除步骤" disabled={locked||all.length===1}
              onClick={()=>{
                const p=plan.map(g=>g.filter(s=>s!==selected)).filter(g=>g.length);
                edit(p);pick(p[Math.min(row,p.length-1)][0].id);
              }}><Trash2 size={15}/></button>}</div>
          <fieldset disabled={t.started || starting}>
            <Field label="步骤名称"><input className="input" maxLength={60} value={selected.name} onChange={e=>patch({name:e.target.value})}/></Field>
            <Field label="执行模型"><div className="wk-combobox"><input className="input" list="wk-models" value={selected.model} onChange={e=>patch({model:e.target.value})}/><ChevronDown size={14} className="wk-combobox-icon" aria-hidden="true"/></div></Field>
            <Field label="任务要求"><textarea className="textarea" rows={3} value={selected.goal} onChange={e=>patch({goal:e.target.value})}/></Field>
            <div><small>修改权限</small>
              <label className="wk-check"><input type="checkbox" checked={selected.lockText} onChange={e=>patch({lockText:e.target.checked,expand:false})}/>锁定正文</label>
              <label className="wk-check"><input type="checkbox" checked={selected.lockMath} onChange={e=>patch({lockMath:e.target.checked})}/>锁定公式与数值</label>
              <label className="wk-check"><input type="checkbox" disabled={selected.lockText} checked={selected.expand} onChange={e=>patch({expand:e.target.checked})}/>允许补充内容</label>
            </div>
            <Field label="输出形式"><select className="select" value={selected.format} onChange={e=>patch({format:e.target.value})}>
              {['进度记录','Markdown','Word 文档 (.docx)','PDF','其他文件'].map(x=><option key={x}>{x}</option>)}</select></Field>
            {!t.started && <div className="wk-actions">
              <button className="btn-outline" disabled={!row} onClick={()=>shift(-1)}><ArrowUp size={13}/>上移组</button>
              <button className="btn-outline" disabled={row===plan.length-1} onClick={()=>shift(1)}><ArrowDown size={13}/>下移组</button>
              {plan[row].length>1 && <button className="btn-ghost" onClick={()=>{
                const p=plan.map(g=>g.filter(s=>s!==selected)); p.splice(row+1,0,[selected]); edit(p);
              }}>拆为下一步</button>}
            </div>}
          </fieldset>
          {!t.started && <small>{issue?'未保存':busy?'保存中…':dirty?'等待保存…':t.plan.length?'✓ 编排已保存':'默认模板，开始协作时保存'}</small>}
        </aside>
      </div>}
    {template && <Modal title="存为模板" ok="保存模板" close={()=>setTemplate(false)} submit={async()=>{
      await save({type:'template',plan,name:title}); toast('已保存模板');
    }}><Field label="模板名称"><input className="input" maxLength={80} required value={title} onChange={e=>name(e.target.value)}/></Field>
      <small>只保留编排、模型和步骤要求，不包含原始文件、记录或文档。</small></Modal>}
  </>;
}
