import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Download, ShieldCheck } from 'lucide-react';
import { branches, handoffText, inputVersion, lastCheckpoint, openSteps, stepNext, type Step, type Task } from '../../shared/workflow';
import { api } from '../api';
import { download, errorText, Field, Modal, useTask, when } from './ui';

function toggle<T>(values:T[], item:T) {
  return values.includes(item) ? values.filter(v=>v!==item) : [...values,item];
}
function safe(name:string) {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_').replace(/^\.+/,'_');
}
function buildScopeSignature(t: Task, s?: Step): string {
  const history = t.history.filter((e) => e.kind !== 'handoff' && e.kind !== 'finish');
  const relevant = history.filter((e) => !s || !e.stepId || e.stepId === s.id);
  return JSON.stringify({
    next: stepNext(t, s),
    goal: t.goal,
    decisions: t.decisions,
    basis: inputVersion(t, s),
    sources: t.sources.map((f) => f.id),
    relevantCount: relevant.length,
    lastAt: relevant.at(-1)?.at || '',
    lastText: relevant.at(-1)?.text || '',
  });
}
export function Handoff({step:s}:{step?:Step}) {
  const {task:t,doc,dialog,save,syncTask,toast,locale} = useTask();
  const isEn = locale === 'en';
  const currentOpen = openSteps(t);
  const stepClosed = Boolean(s && !currentOpen.some((x) => x.id === s.id));
  const taskFinished = t.finished;
  const staleClosed = taskFinished || stepClosed;

  const prev = branches(t,s);
  const checkpoint = lastCheckpoint(t,s);
  const latestNext = stepNext(t, s);
  const [next,setNext] = useState(() => latestNext);
  const [target,setTarget] = useState(s?.model || '');
  const [mode,setMode] = useState('标准');
  const [goal,incGoal] = useState(true);
  const [decisions,incDecisions] = useState(true);
  const [ids,pick] = useState(t.sources.map(f=>f.id));
  const history = t.history.filter(e=>e.kind!=='handoff' && e.kind!=='finish');
  const chat = history.filter(e=>e.kind==='chat' && (!e.stepId || e.stepId===s?.id)).at(-1);
  const initial = history.map((e,i)=>prev.includes(e) || e===checkpoint ||
    (e===chat && (!checkpoint || i>history.indexOf(checkpoint))) ||
    (!s && e.kind==='result') ? i : -1).filter(i=>i>=0);
  const [logs,setLogs] = useState(initial);
  const basis = inputVersion(t,s);
  const defaultVersions = [...new Set([basis,...prev.map(e=>e.versionId)].filter((v):v is string=>!!v))];
  const [versions,choose] = useState(defaultVersions);

  // Track user edits so background progress updates from another window can sync untouched fields
  // while preserving manual edits and target model selection (isolated per workflow branch).
  const nextEdited = useRef(false);
  const logsEdited = useRef(false);
  const sourcesEdited = useRef(false);
  const versionsEdited = useRef(false);
  const scopeSignature = buildScopeSignature(t, s);
  const prevScopeSig = useRef(scopeSignature);
  const [remoteNotice, setRemoteNotice] = useState<'synced' | 'conflict' | null>(null);
  const [errorResetKey, setErrorResetKey] = useState(0);

  const computeModeLogs = (m: string) =>
    m === '完整' ? history.map((_, i) => i) : m === '标准' ? initial : initial.filter((i) => history[i].kind !== 'chat');

  useEffect(() => {
    if (staleClosed) {
      // Step completed or task finalized elsewhere: NEVER falsely say "synced" or clobber user's handwritten text
      setRemoteNotice(null);
      return;
    }
    if (scopeSignature === prevScopeSig.current) return;
    prevScopeSig.current = scopeSignature;
    const anyManualSelection = nextEdited.current || logsEdited.current || sourcesEdited.current || versionsEdited.current;
    if (!nextEdited.current) setNext(latestNext);
    if (!logsEdited.current) setLogs(computeModeLogs(mode));
    if (!sourcesEdited.current) pick(mode === '精简' ? [] : t.sources.map(f => f.id));
    if (!versionsEdited.current) choose(defaultVersions);
    setRemoteNotice(anyManualSelection ? 'conflict' : 'synced');
  }, [scopeSignature, staleClosed]);

  const sources = t.sources.filter(f=>ids.includes(f.id));
  const selected = (doc?.versions || []).filter(v=>versions.includes(v.id));
  const [exporting,wait] = useState(false);
  const [error,report] = useState('');
  const missing = versions.length!==selected.length;
  const text = handoffText(t,s,next,history.filter((_,i)=>logs.includes(i)),sources,
    selected.map(v=>({title:v.file_name+' · '+v.version_label,text:mode==='精简'?'精简模式未展开正文，请确认收到原文件后再引用。':v.content_text})),goal,decisions,target);

  // Re-verify live server revision & step open status RIGHT BEFORE copying or downloading
  // to close the race window between another window finishing a step and SSE notification arriving.
  async function verifyFreshBeforeDeliver(): Promise<number> {
    if (staleClosed) {
      throw Error(
        taskFinished
          ? isEn ? 'This task is already finalized. Cannot export an obsolete handoff.' : '此任务已定稿完成，已阻止导出过期接力说明。'
          : isEn ? 'This step has already completed. Switch to the current open step first.' : '此步骤已在其他窗口完成，已阻止导出过期接力说明，请切换到当前步骤。'
      );
    }
    const latest = await api.getTask(t.id);
    if (latest.rev > t.rev) {
      syncTask(latest);
    }
    if (latest.finished) {
      throw Error(isEn ? 'This task was just finalized in another window. Copy/export blocked.' : '此任务刚在其他窗口定稿，已阻止复制或导出过期接力说明。');
    }
    if (s && !openSteps(latest).some((x) => x.id === s.id)) {
      throw Error(
        isEn
          ? `Step "${s.name}" just completed in another window. Switch to the next open step before exporting.`
          : `步骤「${s.name}」刚在其他窗口完成，已阻止复制或导出过期接力说明，请切换到当前步骤。`
      );
    }
    if (latest.rev !== t.rev && buildScopeSignature(latest, s) !== scopeSignature) {
      throw Error(
        isEn
          ? 'New progress just arrived from another window. Review the updated preview before copying or exporting.'
          : '检测到其他窗口刚刚更新了本步骤进度，已为你刷新最新信息，请核对预览后再复制或导出。'
      );
    }
    return latest.rev;
  }

  function preset(m:string) {
    setMode(m);
    logsEdited.current = false;
    sourcesEdited.current = false;
    setLogs(computeModeLogs(m));
    pick(m==='精简'?[]:t.sources.map(f=>f.id));
  }
  async function record(method:string, expectedRev: number) {
    try {
      await save(
        {
          type:'log',
          kind:'handoff',
          model:target.trim()||'手动',
          stepId:s?.id,
          text:
            method+' · '+(s?.name || '任务接力')+' · '+sources.length+' 份资料 · '+logs.length+' 条记录\n'+
            (selected.length ? selected.map(v=>v.version_label).join('、')+'\n':'')+next,
        },
        [],
        expectedRev
      );
      toast(method + (method==='已复制说明' && (sources.length||selected.length) ? '，所选附件需另行上传' : ''));
    } catch (e) { toast(method+'，但接力记录未保存。'+errorText(e, locale)); }
  }
  async function deliver(zip:boolean) {
    wait(true);report('');
    try {
      if (!next.trim()) throw Error(isEn ? 'Enter the next step task' : '请补充下一步任务');
      let checkedRev = await verifyFreshBeforeDeliver();
      const name = safe(t.title)+'-接力';
      if (zip) {
        const {default:Zip} = await import('jszip');
        const pack = new Zip();
        pack.file('接力说明.md',text);
        let i=1;
        for (const f of sources) pack.file('原始资料/'+i+++'-'+safe(f.name),await api.readSource(f.id));
        for (const v of selected) {
          pack.file('文档版本/'+safe(v.version_label)+'-'+safe(v.file_name),await api.readWorkVersion(v.id));
        }
        const blob = await pack.generateAsync({type:'blob'});
        // Re-verify live task & step status right before triggering download in case another window completed the step during packaging
        checkedRev = await verifyFreshBeforeDeliver();
        download(blob,name+'.zip');
      } else download(new Blob([text],{type:'text/markdown;charset=utf-8'}),name+'.md');
      await record(zip?'已生成资料包':'已生成 Markdown', checkedRev);
    } catch(e) {report(errorText(e, locale));} finally {wait(false);}
  }
  return <Modal locale={locale} errorResetKey={errorResetKey} title={isEn ? 'AI Context Handoff' : 'AI 上下文接力'} wide ok={isEn ? 'Copy Handoff Prompt' : '复制接力说明'} disabled={exporting||missing||staleClosed} close={()=>dialog(null)}
    submit={async()=>{
      if (!next.trim()) throw Error(isEn ? 'Enter the next step task' : '请补充下一步任务');
      const checkedRev = await verifyFreshBeforeDeliver();
      try { await navigator.clipboard.writeText(text); }
      catch { throw Error(isEn ? 'Clipboard unavailable. Copy from preview or export Markdown.' : '无法访问剪贴板。可选中预览文字手动复制，或导出 Markdown。'); }
      await record(isEn ? 'Prompt copied' : '已复制说明', checkedRev);
    }}
    extra={<><button className="btn-outline" disabled={exporting||missing||staleClosed} type="button" onClick={()=>deliver(true)}><Download size={14}/>{isEn ? 'Export ZIP Pack' : '导出资料包'}</button>
      <button className="btn-ghost" type="button" disabled={exporting||missing||staleClosed} onClick={()=>deliver(false)}>{isEn ? 'Export Markdown' : '导出 Markdown'}</button></>}>
    {staleClosed && (
      <div className="wk-error" role="alert" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div>
          {taskFinished
            ? isEn
              ? 'This task was finalized in another window. Copy and export are disabled to prevent handing off obsolete instructions (your handwritten text below is preserved).'
              : '此任务已在其他窗口定稿完成。已保留你下方的手写内容，并阻止复制与导出过期接力说明。'
            : isEn
              ? `Step "${s?.name}" was completed in another window. Your handwritten text is preserved, and copy/export for this finished step is disabled.`
              : `步骤「${s?.name}」已在其他窗口完成，旧接力说明已过期（下方手写内容已保留）。为避免把过期任务发给 AI，当前已阻止复制与导出。`}
        </div>
        {!taskFinished && currentOpen.length === 1 && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn-outline"
              onClick={() => dialog({ type: 'hand', step: currentOpen[0] })}
            >
              {isEn ? `Switch to current step: ${currentOpen[0].name}` : `切换到当前步骤：${currentOpen[0].name}`}
              <ArrowRight size={14} />
            </button>
          </div>
        )}
        {!taskFinished && currentOpen.length > 1 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span>{isEn ? 'Choose an active parallel branch:' : '请选择当前可接力的并行分支：'}</span>
            {currentOpen.map((branch) => (
              <button
                key={branch.id}
                type="button"
                className="btn-outline"
                onClick={() => dialog({ type: 'hand', step: branch })}
              >
                {branch.name} <ArrowRight size={13} />
              </button>
            ))}
          </div>
        )}
        {!taskFinished && currentOpen.length === 0 && (
          <div style={{ fontSize: 12 }}>
            {isEn
              ? 'All workflow steps are complete. Close this dialog to proceed to Manual Finalization.'
              : '所有编排步骤均已完成，可关闭弹窗前往「人工定稿」。'}
          </div>
        )}
      </div>
    )}
    {!staleClosed && remoteNotice && (
      <div className="wk-error" role="status" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <span>
          {remoteNotice === 'synced'
            ? isEn
              ? 'New progress detected from another window — next step and logs updated while keeping your target model.'
              : '检测到其他窗口有新进度，已自动同步最新下一步与记录（已保留你选择的接手模型）。'
            : isEn
              ? 'New progress arrived from another window. Your manual edits and model choice are preserved.'
              : `检测到其他窗口有新进度${latestNext ? `（最新下一步：「${latestNext}」）` : ''}，当前已保留你的手动输入与接手模型。`}
        </span>
        {remoteNotice === 'conflict' ? (
          <button
            type="button"
            className="btn-outline"
            onClick={() => {
              nextEdited.current = false;
              logsEdited.current = false;
              sourcesEdited.current = false;
              versionsEdited.current = false;
              setNext(latestNext);
              setLogs(computeModeLogs(mode));
              pick(mode === '精简' ? [] : t.sources.map(f => f.id));
              choose(defaultVersions);
              setRemoteNotice(null);
              report('');
              setErrorResetKey((k) => k + 1);
            }}
          >
            {isEn ? 'Sync Latest (Keep Model)' : '同步最新进度（保留模型）'}
          </button>
        ) : (
          <button
            type="button"
            className="btn-ghost"
            onClick={() => {
              setRemoteNotice(null);
              report('');
              setErrorResetKey((k) => k + 1);
            }}
          >
            {isEn ? 'Dismiss' : '知道了'}
          </button>
        )}
      </div>
    )}
    <div className="wk-transfer">
      <div>
        <Field label={isEn ? 'Target Model (manual handoff)' : '接手模型（手动传递）'}><input className="input" list="wk-models" value={target}
          placeholder={isEn ? 'Optional, e.g. ChatGPT' : '选填，例如 ChatGPT'} onChange={e=>setTarget(e.target.value)}/></Field>
        <h3>{isEn ? 'Include Context' : '接力内容'}</h3>
        <div className="wk-options">{(['精简','标准','完整'] as const).map(m=><button type="button" key={m} aria-pressed={m===mode} onClick={()=>preset(m)}>{isEn ? (m==='精简'?'Minimal':m==='标准'?'Standard':'Full') : m}</button>)}</div>
        <label className="wk-check"><input type="checkbox" checked={goal} onChange={()=>incGoal(!goal)}/>{isEn ? 'Original Goal' : '原始需求'}</label>
        <label className="wk-check"><input type="checkbox" checked={decisions} onChange={()=>incDecisions(!decisions)}/>{isEn ? 'Confirmed Decisions' : '已确认的方案'}</label>
        {!!history.length && <details open={history.length<5}><summary>{isEn ? 'Logs & Checkpoints' : '记录与结论'} · {logs.length} / {history.length}</summary>
          {history.map((e,i)=><label className="wk-check" title={when(e.at)+' · '+e.text.slice(0,180)} key={i}>
            <input type="checkbox" checked={logs.includes(i)} onChange={()=>{logsEdited.current=true;setLogs(toggle(logs,i));}}/>
            <span>{e.model} · {e.text.slice(0,35)}</span></label>)}</details>}
        {doc && <><h3>{isEn ? (mode==='精简'?'Versions (files only)':'Versions') : ('版本'+(mode==='精简'?'（仅文件）':''))}</h3>
          {doc.versions.map(v=><label key={v.id} className="wk-check"><input type="checkbox" checked={versions.includes(v.id)}
            onChange={()=>{versionsEdited.current=true;choose(toggle(versions,v.id));}}/>{v.version_label} · {v.ai_model} · {v.file_name}</label>)}</>}
        {missing && <div className="wk-error">{isEn ? 'Some versions are unavailable.' : '有版本暂不可用。'}
          <button type="button" className="btn-ghost" onClick={()=>{versionsEdited.current=true;choose(selected.map(v=>v.id));}}>{isEn ? 'Remove missing' : '移除不可用版本'}</button></div>}
        {!!t.sources.length && <><h3>{isEn ? 'Sources' : '原始资料'} · {ids.length} / {t.sources.length}</h3>
          <button type="button" className="btn-ghost" onClick={()=>{sourcesEdited.current=true;pick(ids.length?[]:t.sources.map(f=>f.id));}}>{ids.length?(isEn?'Clear All':'取消全选'):(isEn?'Select All':'全选')}</button>
          {t.sources.map(f=><label className="wk-check" key={f.id}><input type="checkbox" checked={ids.includes(f.id)}
            onChange={()=>{sourcesEdited.current=true;pick(toggle(ids,f.id));}}/>{f.name}</label>)}</>}
      </div>
      <div><div className="wk-heading"><h3>{isEn ? 'Context Preview' : '上下文预览'}</h3><small>{text.length.toLocaleString()} {isEn ? 'chars' : '字符'}</small></div>
        <pre>{text}</pre></div>
    </div>
    <Field label={isEn ? 'What should the next AI do?' : '下一步希望 AI 做什么？'}><textarea required rows={2} className="textarea" value={next} onChange={e=>{nextEdited.current=true;setNext(e.target.value);}}/></Field>
    <small className="wk-meta"><ShieldCheck size={15}/>{isEn ? 'Never sent automatically. Copy includes text only; ZIP includes selected files.' : '不会自动发给其他 AI。复制仅含文字，ZIP 资料包包含所选文件。'}</small>
    {error && <span role="alert" className="wk-error">{error}</span>}
  </Modal>;
}
