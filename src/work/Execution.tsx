import React, {useMemo, useState} from 'react';
import { ArrowRight, ArrowLeftRight, Check, CheckCircle2, Clipboard, Download, User, X } from 'lucide-react';
import { branches, compareText, inputVersion, openSteps, resultFor, rules } from '../../shared/workflow';
import type { VersionItem } from '../types';
import { isImageExt, isMarkdownExt, isPdfExt } from '../utils';
import { handleProseCodeAction, renderMarkdownWithMath, renderRichHtmlWithMath } from '../mathRender';
import { api, getRawVersionUrl } from '../api';
import { DiffViewer } from '../components/DiffViewer';
import { Model, useTask, when, errorText } from './ui';

function MiniPage({v,label}:{v:VersionItem;label:string}) {
  const { openDoc, toast } = useTask();
  const html = useMemo(()=>v.rendered_html?renderRichHtmlWithMath(v.rendered_html):
    isMarkdownExt(v.file_ext)?renderMarkdownWithMath(v.content_text):'', [v]);
  return <div className="wk-mini">
    <button className="btn-ghost" onClick={()=>openDoc(v.document_id,v.id)}>{v.version_label} · {label} ↗</button>
    <div className="wk-sheet">
      {html ? <article className="prose-content" onClick={(e)=>handleProseCodeAction(e,toast)} dangerouslySetInnerHTML={{__html:html}}/> :
        isImageExt(v.file_ext)? <img alt={v.file_name} src={getRawVersionUrl(v.id)}/> :
        isPdfExt(v.file_ext)? <iframe title={v.file_name} src={getRawVersionUrl(v.id)}/> :
        <p>{v.content_text || v.file_name}</p>}
    </div>
  </div>;
}

export function Execution() {
  const {task:t,doc,dialog,openDoc,toast,locale}=useTask();
  const isEn = locale === 'en';
  const ready = openSteps(t);
  const [choice,choose] = useState(ready[0]?.id || '');
  const [diff,compare] = useState<[string,string]|null>(null);
  const steps = t.plan.flat();
  const s = steps.find(x=>x.id===choice);
  const result = s ? resultFor(t,s.id) : t.history.find(e=>e.kind==='finish');
  const enabled = s && ready.includes(s);
  const version = (id?:string|null)=>doc?.versions.find(v=>v.id===id);
  const output = version(result?.versionId);
  const base = version(result?.parentId || (!result ? inputVersion(t,s) : null));
  const review = base && output ? compareText(base.content_text,output.content_text) : null;
  const latest = version(t.versionId);
  const finalStep = !ready.length;
  return <div className="wk-execution">
    <aside><h2>{isEn ? 'Progress' : '协作进度'}</h2>
      {steps.map(x=>{
        const e = resultFor(t,x.id);
        const v = version(e?.versionId);
        return <button key={x.id} className="wk-progress" aria-pressed={choice===x.id} onClick={()=>choose(x.id)}>
          <i className={e?'checked':''}>{e && <Check size={12}/>}</i>
          <span><b>{x.name}</b><small><Model name={e?.model || x.model}/>{v?' · '+v.version_label:''}</small></span>
          <small>{e?when(e.at).replace('今天 ',''):ready.includes(x)?(isEn?'Ready':'待接力'):(isEn?'Pending':'未开始')}</small>
        </button>;
      })}
      <button className="wk-progress" aria-pressed={!choice} onClick={()=>choose('')}>
        <i className={t.finished?'checked':''}>{t.finished && <Check size={12}/>}</i>
        <span><b>{isEn ? 'Manual Finalize' : '人工定稿'}</b><small><User size={13}/> {isEn ? 'Me' : '我'}</small></span><small>{t.finished?(isEn?'Done':'已定稿'):finalStep?(isEn?'Ready':'待确认'):(isEn?'Pending':'未开始')}</small>
      </button>
    </aside>
    <div className="wk-review" key={choice}>
      <div className="wk-heading"><h2>{s?.name || (isEn ? 'Manual Finalize' : '人工定稿')}</h2>
        {result && <small><CheckCircle2 size={14}/> {isEn ? 'Completed' : '已完成'}</small>}
        {doc && doc.versions.length>1 && <button className="btn-outline" style={{marginLeft:'auto'}}
          onClick={()=>{
            const rightId = output?.id || doc.versions.at(-1)!.id;
            const leftId = (base?.id && base.id !== rightId)
              ? base.id
              : [...doc.versions].reverse().find(v => v.id !== rightId)?.id || doc.versions[0].id;
            compare([leftId, rightId]);
          }}>
          <ArrowLeftRight size={14}/>{isEn ? 'Compare' : '对比版本'}</button>}
      </div>
      {t.docId && !doc && <p className="wk-muted">暂未读取到关联文档。若已移入回收站，请先恢复。</p>}
      {result?.versionId && !output && doc && <p>此成果版本不可用，请检查回收站。</p>}
      {!!output && <><div className="wk-actions">
        {base && <><Model name={base.ai_model+' · '+base.version_label}/><ArrowRight size={15}/></>}
        <Model name={output.ai_model+' · '+output.version_label}/>
        <button className="btn-ghost" onClick={()=>{void api.downloadVersion(output.id).catch(e=>toast(errorText(e)));}}>
          <Download size={14}/>导出 {output.version_label}</button>
      </div>
      <div className="wk-pages">{base && <MiniPage v={base} label="基准版"/>}<MiniPage v={output} label={t.finished && output.id===t.versionId?'正式版':'本步成果'}/></div>
      {base && <div className="wk-checks">{review ?
        <><span>{review.body?'✓ 提取正文一致':'正文有变化'}</span><span>{review.numbers?'✓ 数值序列一致':'数值有变化'}</span></> :
        <span>无法自动对比正文，请核对原件</span>}<span>公式与版式需人工复核</span></div>}
      </>}
      {result && <p className="wk-result-text">{result.text}</p>}
      {!result && s && <>
        <div className="wk-meta"><Model name={s.model}/><span>{s.format}</span></div>
        <h3>本步任务</h3><p>{s.goal || '准备接力时填写本步任务。'}</p>
        <p className="wk-muted">{rules(s)}</p>
        {branches(t,s).map((e,i)=><div className="wk-previous" key={i}><Model name={e.model}/><p>{e.text}</p></div>)}
        {base && <button className="btn-outline" onClick={()=>openDoc(base.document_id,base.id)}>打开基准版本 {base.version_label}</button>}
        {!enabled && <p className="wk-muted">请先完成上一组的所有步骤。</p>}
      </>}
      {!result && !s && <>
        <p>{finalStep ? '选择要交付的版本。确认后，此版本会被锁定为正式版。':'完成所有步骤后可选择正式版。'}</p>
        {latest && <div className="wk-pages"><MiniPage v={latest} label="最近成果"/></div>}
      </>}
      {t.history.filter(e=>e.kind==='handoff' && s && e.stepId===s.id).map((e,i)=>
        <details key={i}><summary>{when(e.at)} · 接力给 {e.model}</summary><p>{e.text}</p></details>)}
      {!t.finished && <footer className="wk-bottom">
        {enabled ? <>
          <button className="btn-outline" onClick={()=>dialog({type:'hand',step:s})}><Clipboard size={15}/>{isEn ? 'Prepare Handoff' : '准备接力'}</button>
          <button className="btn-solid wk-primary" onClick={()=>dialog({type:'result',step:s})}>{isEn ? 'Record Output' : '收录本步成果'}</button>
        </> : ready.length ? <>
          <span>{isEn ? 'Next: ' : '下一步　'}{ready.map(x=>x.model+' · '+x.name).join(' / ')}</span>
          <button className="btn-outline" onClick={()=>choose(ready[0].id)}>{isEn ? 'View Step' : '查看步骤'}</button>
          <button className="btn-solid wk-primary" onClick={()=>dialog({type:'hand',step:ready[0]})}>{isEn ? 'Handoff' : '准备接力'} <ArrowRight size={14}/></button>
        </> : <>
          <button className="btn-outline" onClick={()=>dialog({type:'result'})}>{t.docId?(isEn?'Add Candidate':'补充候选版本'):(isEn?'Capture v1':'收录第一版')}</button>
          <button className="btn-solid wk-primary" disabled={!doc} onClick={()=>dialog({type:'finish'})}>{isEn ? 'Finalize' : '人工定稿'}</button>
        </>}
      </footer>}
      {t.finished && latest && <button className="btn-outline" onClick={()=>openDoc(latest.document_id,latest.id)}>{isEn ? `View Final ${latest.version_label}` : `查看定稿 ${latest.version_label}`}</button>}
    </div>
    {diff && doc && <div className="modal-backdrop"><div className="wk-diff" role="dialog" aria-label="对比版本">
      <DiffViewer versions={doc.versions} leftVersionId={diff[0]} rightVersionId={diff[1]}
        onChangeLeft={id=>compare([id,diff[1]])} onChangeRight={id=>compare([diff[0],id])} onClose={()=>compare(null)}/>
    </div></div>}
  </div>;
}
