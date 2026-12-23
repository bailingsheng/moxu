import React, { useState } from 'react';
import { phases, openSteps, lastCheckpoint, studyPlan, inputVersion, step, type Task, type TaskFields, type WorkIndex, type Step } from '../../shared/workflow';
import { useLibrary, collectionTitle } from '../library';
import { Field, Modal, useTask, type Save, type Dialog } from './ui';
import type { WorkSeed } from './WorkArea';
import { Handoff } from './Handoff';

export function EditTask({task, paste, seed={}, files=[], index, flow, save, close}:{
  task?:Task; paste?:boolean; seed?:WorkSeed; files?:File[]; index:WorkIndex; flow?:boolean; save:Save; close:()=>void
}) {
  const {data} = useLibrary();
  const [fields,set] = useState<TaskFields>({
    title:task?.title || seed.title || '', model:task?.model || seed.model || 'Gemini',
    goal:task?.goal || '', decisions:task?.decisions || '', next:task?.next || '',
    projectId:task?.projectId || seed.projectId || null, collectionId:task?.collectionId || seed.collectionId || null,
    phase:task?.phase || (paste ? '等待接力' : '待开始')
  });
  const [chat,write] = useState('');
  const [sources,attach] = useState(files);
  const [template,choose] = useState(seed.templateId || 'study');
  const patch = (p:Partial<TaskFields>)=>set(f=>({...f,...p}));
  const text = (key:'goal'|'next'|'decisions',label:string,hint:string) =>
    <Field label={label}><textarea rows={2} placeholder={hint} className="textarea" value={fields[key]} onChange={e=>patch({[key]:e.target.value})}/></Field>;
  // Creating navigates to the task. Only cancellation should return to the list.
  return <Modal closeOnSuccess={!!task} title={task?'编辑任务':paste?'粘贴对话，建立草稿':flow?'新建工作流':'新建草稿'} close={close}
    ok={task?'保存':flow?'进入编排':'创建草稿'} submit={async()=>{
      if (task) await save({type:'edit',fields});
      else {
        const plan = !flow ? undefined : template==='study' ? studyPlan() : template==='empty' ? [[step('整理资料')]] :
          index.templates.find(t=>t.id===template)?.plan;
        await save({type:'create', fields, chat, docId:seed.docId,versionId:seed.versionId,plan},sources);
      }
    }}>
    <Field label="任务名称"><input autoFocus className="input" required maxLength={160} value={fields.title}
      placeholder="例如，传热学复习资料整理" onChange={e=>patch({title:e.target.value})}/></Field>
    <div className="wk-fields"><Field label="来源 AI"><input className="input" required list="wk-models" value={fields.model}
      onChange={e=>patch({model:e.target.value})}/></Field>
      {flow && !task ? <Field label="工作流模板"><select className="select" value={template} onChange={e=>choose(e.target.value)}>
        <option value="study">期末复习 · 并行分析</option><option value="empty">从一个步骤开始</option>
        {index.templates.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></Field> :
      <Field label="当前进度"><select className="select" value={fields.phase} onChange={e=>patch({phase:e.target.value as TaskFields['phase']})}>
        {phases.map(p=><option key={p}>{p}</option>)}</select></Field>}
    </div>
    <Field label="所属项目或资料集"><select className="select" value={fields.collectionId ? 'c'+fields.collectionId : fields.projectId ? 'p'+fields.projectId : ''}
      onChange={e=>{const v=e.target.value; patch({collectionId:v.startsWith('c')?v.slice(1):null, projectId:v.startsWith('p')?v.slice(1):null});}}>
      <option value="">独立任务</option>
      {data.projects.map(p=><option key={p.id} value={'p'+p.id}>{p.name}</option>)}
      {data.collections.map(c=><option key={c.id} value={'c'+c.id}>{collectionTitle(c,data)}</option>)}
    </select></Field>
    {paste && <Field label="已有对话"><textarea className="textarea" rows={5} value={chat} required
      onChange={e=>write(e.target.value)} placeholder="粘贴已有的聊天记录，原文保存在任务里。"/></Field>}
    {text('goal','原始需求','AI 要完成什么？')}
    {text('decisions','已确认的方案','每行一条。可以稍后补充。')}
    {text('next','下一步','接下来从哪里继续？')}
    {!task && <Field label={'原始资料（可选，每份不超过 35 MB）'+(sources.length?' · 已选 '+sources.length+' 份':'')}>
      <input type="file" multiple onChange={e=>attach(Array.from(e.target.files||[]))}/>
    </Field>}
  </Modal>;
}

function Result({s}:{s?:Step}) {
  const {task:t,save,doc,dialog,openDoc,toast} = useTask();
  const [type,select] = useState(s?.format==='进度记录'?'note':s && s.format!=='Markdown'?'file':'text');
  const [text,setText] = useState('');
  const [note,setNote] = useState('');
  const [model,setModel] = useState(s?.model || t.model);
  const [file,upload] = useState<File>();
  const [parent,choose] = useState(inputVersion(t,s) || '');
  const [confirmed,confirm] = useState(false);
  const [warning,warn] = useState(false);
  return <Modal title={s?'收录成果 · '+s.name:t.docId?'收录候选版本':'收录第一版'} close={()=>dialog(null)}
    ok={type==='note'?'保存并完成本步':t.docId?'保存候选版本':'收录第一版'} disabled={warning && !confirmed} submit={async()=>{
      if (type === 'file' && !file) throw Error('请选择成果文件');
      if (type === 'text' && !text.trim()) throw Error('请填写正文');
      try {
        const saved = await save({type:'result', stepId:s?.id, note, model, text:type==='text'?text:undefined,
          parentId:parent || undefined, confirmDifference:confirmed},type==='file' && file ? [file] : []);
        toast(type==='note'?'已保存步骤成果':t.docId?'候选版本已保存，正式版未改变':'已转入迭代中');
        if (saved && !s && saved.docId && !t.started) openDoc(saved.docId,saved.versionId || undefined);
      } catch(e) {
        if (e instanceof Error && e.message.includes('需要复核')) warn(true);
        throw e;
      }
    }}>
    <div className="wk-fields"><Field label="成果形式"><select value={type} className="select" onChange={e=>{select(e.target.value);warn(false);confirm(false);}}>
      {s && <option value="note">仅记录结论，不生成文档</option>}
      <option value="text">粘贴正文</option><option value="file">上传文件</option>
    </select></Field>
    <Field label="完成者"><input className="input" list="wk-models" required value={model} onChange={e=>setModel(e.target.value)}/></Field></div>
    {type!=='note' && t.docId && <Field label="基准版本（保留原件）"><select className="select" required value={parent} onChange={e=>{choose(e.target.value);confirm(false);}}>
      <option value="">选择基准版本</option>
      {doc?.versions.map(v=><option key={v.id} value={v.id}>{v.version_label} · {v.ai_model} · {v.file_name}</option>)}</select></Field>}
    {type==='text' && <Field label="完整正文"><textarea className="textarea" required rows={9} value={text} onChange={e=>{setText(e.target.value);confirm(false);}}/></Field>}
    {type==='file' && <Field label="成果文件"><input type="file" required onChange={e=>{upload(e.target.files?.[0]);confirm(false);}}/></Field>}
    <Field label={type==='note'?'本步成果（后续接力可引用）':'修改说明（可选）'}><textarea className="textarea" required={type==='note'}
      rows={type==='note'?8:2} value={note} onChange={e=>setNote(e.target.value)}/></Field>
    {warning && <label className="wk-check"><input type="checkbox" checked={confirmed} onChange={e=>confirm(e.target.checked)}/>我已核对差异，保留为候选版本</label>}
  </Modal>;
}

export function TaskDialogs({modal:d}:{modal:Dialog}) {
  const {task:t, doc,save,dialog,toast,index} = useTask();
  const active = openSteps(t);
  const initial = d.step || (active.length===1 ? active[0] : undefined);
  const [stepId,setStepId] = useState(initial?.id || '');
  const [model,who] = useState(initial?.model || t.model);
  const [text,write] = useState('');
  const [phase,select] = useState(t.phase);
  const resume = (s?:Step) => {
    const checkpoint = lastCheckpoint(t,s);
    return s ? (checkpoint?.stepId===s.id && checkpoint.next) || s.goal : t.next;
  };
  const [next,change] = useState(resume(initial));
  const [version,pick] = useState(t.versionId || '');
  const close=()=>dialog(null);
  if (d.type==='edit') return <EditTask task={t} index={index} save={save} close={close}/>;
  if (d.type==='result') return <Result s={d.step}/>;
  if (d.type==='hand') return <Handoff step={d.step}/>;
  if (d.type==='finish') return <Modal title="人工定稿" ok="确认定稿并锁定" close={close} submit={async()=>{
    await save({type:'finish',versionId:version});
    toast('已锁定所选正式版');
  }}>
    <Field label="正式版本"><select required className="select" value={version} onChange={e=>pick(e.target.value)}>
      <option value="">选择版本</option>{doc?.versions.map(v=><option key={v.id} value={v.id}>{v.version_label} · {v.ai_model} · {v.file_name}</option>)}
    </select></Field>
    <p>将所选版本设为当前正式版并锁定，文档状态变为「已定稿」。历史版本和资料集固定版本保留。</p>
  </Modal>;
  const chat = d.type==='chat';
  const prompt = '请把本次任务整理成可供另一个 AI 直接接手的进度记录。列出原始目标和限制、已读资料及出处、已确认方案、已完成的工作、尚未解决的问题，以及下一步具体要做什么。保留重要数据、公式和页码，标明不确定的部分。若还没有产出文档，请明确说明。';
  return <Modal title={chat?'粘贴对话':'保存进度'} ok="保存" close={close} submit={async()=>{
    await save({type:'log',kind:chat?'chat':'checkpoint',text,model,phase,next,stepId:stepId || undefined});
    toast(chat?'已保存对话':'进度已存档');
  }}>
    {!!active.length && <Field label="记录归属"><select className="select" value={stepId} onChange={e=>{
      const selected=active.find(s=>s.id===e.target.value);
      const oldStep=active.find(s=>s.id===stepId);
      if (next===resume(oldStep)) change(resume(selected));
      setStepId(e.target.value); who(selected?.model || t.model);
    }}>
      <option value="">整个任务</option>{active.map(s=><option key={s.id} value={s.id}>{s.name} · {s.model}</option>)}
    </select></Field>}
    <div className="wk-fields"><Field label="记录来源"><input className="input" list="wk-models" required value={model} onChange={e=>who(e.target.value)}/></Field>
      <Field label="进度"><select className="select" value={phase} onChange={e=>select(e.target.value as TaskFields['phase'])}>
        {phases.map(p=><option key={p}>{p}</option>)}</select></Field></div>
    {!chat && <details className="wk-checkpoint">
      <summary>让当前 AI 帮我整理进度</summary>
      <p>{prompt}</p>
      <button type="button" className="btn-outline" onClick={async()=>{
        try { await navigator.clipboard.writeText(prompt); toast('已复制指令，拿到回复后粘贴到下方'); }
        catch { toast('请选中上方指令手动复制'); }
      }}>复制存档指令</button>
    </details>}
    <Field label={chat?'对话原文':'已完成的工作和未解决的问题'}><textarea className="textarea" rows={7} autoFocus required value={text} onChange={e=>write(e.target.value)}/></Field>
    <Field label="下一步"><textarea className="textarea" rows={2} value={next} onChange={e=>change(e.target.value)}/></Field>
  </Modal>;
}
