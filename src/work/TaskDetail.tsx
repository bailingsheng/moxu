import React, {useRef, useState} from 'react';
import { ArrowRight, Clock3, Download, FileText, Paperclip, Pencil, Plus, Save, Trash2, Workflow } from 'lucide-react';
import { openSteps, stepNext } from '../../shared/workflow';
import { api } from '../api';
import { formatBytes } from '../utils';
import { download, errorText, Model, useTask, when } from './ui';

export function TaskDetail({remove,embedded}:{remove:()=>void;embedded?:boolean}) {
  const { task:t, doc, go, save,busy, dialog,toast, openDoc, locale } = useTask();
  const isEn = locale === 'en';
  const [tab,setTab] = useState(0);
  const picker = useRef<HTMLInputElement>(null);
  const active = openSteps(t);
  const chats = t.history.filter(e=>e.kind==='chat');
  const events = t.history.filter(e=>e.kind!=='chat').reverse();
  const upload = <input hidden multiple ref={picker} type="file" onChange={e=>{
    const files = Array.from(e.target.files || []);
    e.target.value='';
    if (files.length) void save({type:'attach'},files).then(()=>toast('已添加原始资料')).catch(e=>toast(errorText(e)));
  }}/>;
  const sources = <section><div className="wk-heading"><h2>{isEn ? 'Source Files' : '原始资料'}</h2>
    <div className="wk-actions">{!tab && t.sources.length>3 && <button className="btn-ghost" onClick={()=>setTab(2)}>{isEn ? `All ${t.sources.length} files ›` : `查看全部 ${t.sources.length} 份 ›`}</button>}
      <button className="btn-outline" disabled={busy} onClick={()=>picker.current?.click()}><Paperclip size={14}/>{isEn ? 'Attach Files' : '添加资料'}</button></div></div>
    {!t.sources.length && <p className="wk-muted">{isEn ? 'Drop slides, papers, or reference files here. Source files stay separate from archived documents.' : '可以拖入课件、教材或其他参考文件，原始资料不计入产出文档。'}</p>}
    {t.sources.slice(0,tab ? undefined : 3).map(f=><div className="wk-file" key={f.id}>
      <FileText size={18} color={f.name.toLowerCase().endsWith('.pdf')?'var(--danger)':'var(--gold)'}/><b>{f.name}</b><span>{formatBytes(f.size)}</span>
      <button className="btn-icon" title="下载原始资料" onClick={()=>api.readSource(f.id).then(bytes=>download(new Blob([bytes]),f.name)).catch(e=>toast(errorText(e)))}><Download size={16}/></button>
      {tab===2 && <button className="btn-icon" title="移除附件" onClick={()=>{
        if (window.confirm('从任务中永久移除附件「'+f.name+'」？')) void save({type:'detach',sourceId:f.id}).catch(e=>toast(errorText(e)));
      }}><Trash2 size={15}/></button>}
    </div>)}
  </section>;
  return <div className="wk-scroll">{upload}
    <div className="wk-page wk-detail">
      <div className="wk-heading">
        <div>{!embedded && <h1>{t.title}</h1>}<div className="wk-meta">
          <Model name={t.model}/><span><i className="model-dot" style={{background:'#de971d'}}/>{t.finished?'已完成':t.phase}</span>
          <span>{when(t.updated)} 保存</span><span>{t.docId ? '已关联文档':'尚未生成文档'}</span>
        </div></div>
        <div className="wk-actions">
          <button className="btn-outline" onClick={()=>dialog({type:'checkpoint'})}><Save size={15}/>{isEn ? 'Checkpoint' : '保存进度'}</button>
          {!embedded && <button className="btn-outline" onClick={()=>go('workflows',t.id)}><Workflow size={15}/>{isEn ? 'Workflow' : '工作流'}</button>}
          <button className="btn-icon" onClick={remove} title={isEn ? 'Delete task' : '删除任务'}><Trash2 size={15}/></button>
        </div>
      </div>
      <nav className="wk-tabs">{[isEn ? 'Overview' : '任务概览', (isEn ? 'Chats  ' : '对话记录  ')+chats.length, (isEn ? 'Sources  ' : '原始资料  ')+t.sources.length].map((s,i)=>
        <button key={i} aria-pressed={i===tab} onClick={()=>setTab(i)}>{s}</button>)}</nav>
      {tab===0 ? <div className="wk-detail-grid">
        <div><section><div className="wk-heading"><h2>{isEn ? 'Goal' : '原始需求'}</h2>
          <button className="btn-ghost" onClick={()=>dialog({type:'edit'})}><Pencil size={15}/>{isEn ? 'Edit Task' : '编辑任务'}</button></div>
          <blockquote>{t.goal || (isEn ? 'Click "Edit Task" to add requirements.' : '点击「编辑任务」补充需求。')}</blockquote></section>
          <section><h2>{isEn ? 'Confirmed Decisions' : '已确认的方案'}</h2>
            {t.decisions ? t.decisions.split('\n').filter(Boolean).map((line,i)=><p key={i} className="wk-rule">{line}</p>) :
            <p className="wk-muted">{isEn ? 'Record settled decisions line by line.' : '可以把对话里已经确定的要求逐条记在这里。'}</p>}</section>
          {sources}
        </div>
        <div>
          <section><h2>{isEn ? 'Checkpoints' : '进度存档'}</h2>
            <div className="wk-timeline">
              {events.map((e,i)=><details key={e.at+i} open={i===0 || events.length<5}>
                <summary>{when(e.at)}　{e.model} · {e.stepId && t.plan.flat().find(s=>s.id===e.stepId)?.name+' · '}{e.kind==='handoff'?(isEn?'Handoff':'接力'):e.kind==='checkpoint'?(isEn?'Checkpoint':'进度'):e.kind==='finish'?(isEn?'Final':'定稿'):(isEn?'Output':'成果')}</summary>
                <p>{e.text}</p>{e.next && <p>{isEn ? 'Next: ' : '下一步　'}{e.next}</p>}
              </details>)}
              {!events.length && <p className="wk-muted">{isEn ? 'Save checkpoints to resume anytime even before writing a draft.' : '保存当前进度后，即使还没有正文，也能从这里继续。'}</p>}
            </div>
          </section>
          <div className="wk-next"><h2>{isEn ? 'Hand Off to AI' : '换 AI 接手'} <ArrowRight size={20}/></h2>
            <p>{active.length>1 ? (isEn ? 'Choose a step to continue.' : '选择要继续的步骤。') : active.length ? (stepNext(t, active[0]) || (isEn ? 'Select files and logs to bundle for the next AI.' : '选好要带走的资料和记录，补充下一步任务。')) : t.next || (isEn ? 'Select files and logs to bundle for the next AI.' : '选好要带走的资料和记录，补充下一步任务。')}</p>
            {active.length > 1 ? <div className="wk-actions">{active.map(step =>
              <button key={step.id} className="btn-outline" onClick={()=>dialog({type:'hand',step})}>{step.name} <ArrowRight size={14}/></button>
            )}</div> : <button className="btn-solid wk-primary" onClick={()=>dialog({type:'hand',step:active[0]})}>{isEn ? 'Prepare Handoff' : '准备接力'} <ArrowRight size={16}/></button>}
          </div>
        </div>
      </div> : tab===2 ? sources : <section>
        <div className="wk-heading"><h2>{isEn ? 'Chat Logs' : '对话记录'}</h2><button className="btn-outline" onClick={()=>dialog({type:'chat'})}><Plus size={14}/>{isEn ? 'Paste Chat' : '粘贴对话'}</button></div>
        {!chats.length && <p className="wk-muted">{isEn ? 'Paste chat transcripts here; each save creates one entry.' : '粘贴能看到的对话，每次保存为一条记录。'}</p>}
        {chats.map((e,i)=><article className="wk-chat" key={i}><Model name={e.model}/>　{when(e.at)}<p>{e.text}</p></article>)}
      </section>}
      <footer className="wk-bottom"><Clock3 size={15}/>
        <span>{t.docId ? (isEn ? 'Sources and handoff logs are preserved.' : '任务资料与接力记录已保留。') : t.started ? (isEn ? 'Record outputs step by step in Workflow.' : '请在工作流中按步骤收录成果。') : (isEn ? 'Capture v1 to link a document and move to In Progress.' : '收录第一版后，任务将转入「迭代中」。')}</span>
        { t.started && embedded && !t.docId ? null : t.started && !embedded ? <button className="btn-outline" onClick={()=>go('workflows',t.id)}>{isEn ? 'View Execution' : '查看执行记录'}</button> :
        t.docId ? <button className="btn-outline" disabled={!doc} onClick={()=>openDoc(t.docId!,t.versionId || undefined)}>{isEn ? 'Open Document' : '打开文档'}</button> :
        <button className="btn-outline" onClick={()=>dialog({type:'result'})}><Plus size={15}/>{isEn ? 'Capture v1' : '收录第一版'}</button>}
      </footer>
    </div>
  </div>;
}
