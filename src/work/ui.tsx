import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { Task, Step, WorkAction, WorkIndex } from '../../shared/workflow';
import type { AppLocale, DocumentDetail } from '../types';
import { formatShortClock, getModelColor } from '../utils';

export type Mode = 'waiting' | 'drafts' | 'active' | 'done' | 'workflows' | 'templates';
export type Dialog = { type:'chat'|'checkpoint'|'edit'|'finish'|'hand'|'result'; step?: Step };
export type Save = (action: WorkAction, files?: File[], expectedRev?: number) => Promise<Task|null>;
export type Tools = {
  task: Task; doc: DocumentDetail | null; index: WorkIndex; locale: AppLocale; showProjects: boolean;
  save: Save; busy: boolean;
  syncTask: (latest: Task) => void;
  dialog: (d:Dialog|null) => void; go:(mode:Mode,id?:string) => void;
  openDoc:(id:string,ver?:string) => void; toast:(message:string)=>void;
};
export const Context = createContext<Tools|null>(null);
export const useTask = () => useContext(Context)!;
export function when(iso:string) {
  const d = new Date(iso);
  return (d.toDateString() === new Date().toDateString() ? '今天' : (d.getMonth()+1)+'月'+d.getDate()+'日')+' '+formatShortClock(iso);
}
export function Model({ name }: {name:string}) {
  return <span className="wk-model"><i className="model-dot" style={{background:getModelColor(name)}}/>{name}</span>;
}
export function Field({ label, children }: {label:string; children:React.ReactNode}) {
  return <label className="field"><span className="field-label">{label}</span>{children}</label>;
}
export function download(blob:Blob, name:string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_');
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
export const errorText = (err: unknown, locale: AppLocale = 'zh-CN') => {
  const raw = err instanceof Error ? err.message : locale === 'en' ? 'Operation failed' : '操作失败';
  if (locale === 'en') {
    if (raw.includes('任务已在其他窗口更新')) {
      return 'This task was updated in another window. Sync latest changes before saving.';
    }
    if (raw.includes('此步骤当前不可接力')) {
      return 'This step is no longer open for handoff.';
    }
    if (raw.includes('资料库正在执行恢复维护')) {
      return 'Library is currently restoring from backup. Please retry once restore finishes.';
    }
  }
  return raw;
};
export function Modal({title, ok, close, submit, children, extra, wide, disabled, closeOnSuccess=true, locale='zh-CN', errorResetKey}: {
  title:string; ok:string; close:()=>void; submit:()=>Promise<void>; children:React.ReactNode;
  extra?:React.ReactNode; wide?:boolean; disabled?:boolean; closeOnSuccess?:boolean; locale?:AppLocale;
  errorResetKey?: number;
}) {
  const isEn = locale === 'en';
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (errorResetKey !== undefined) setError('');
  }, [errorResetKey]);
  useEffect(() => {
    const key = (e:KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) { e.preventDefault(); close(); }
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); form.current?.requestSubmit(); }
    };
    document.addEventListener('keydown',key);
    return () => document.removeEventListener('keydown',key);
  },[busy,close]);
  return <div className="modal-backdrop wk-overlay">
    <form ref={form} className={'modal-card wk-modal'+(wide?' wide':'')} role="dialog" aria-label={title} aria-modal="true"
      onSubmit={async e => {
        e.preventDefault();
        if (busy || disabled) return;
        setBusy(true); setError('');
        try { await submit(); if (closeOnSuccess) close(); }
        catch(e) { setError(errorText(e, locale)); }
        finally { setBusy(false); }
      }}>
      <header className="modal-header"><h2>{title}</h2>
        <button className="btn-icon" type="button" disabled={busy} title={isEn ? 'Close' : '关闭'} onClick={close}><X size={17}/></button>
      </header>
      <div className="modal-body">{children}</div>
      {error && <div className="wk-error" role="alert">{error}</div>}
      <footer className="modal-footer">{extra}<span style={{flex:1}}/>
        <button type="button" className="btn-ghost" disabled={busy} onClick={close}>{isEn ? 'Cancel' : '取消'}</button>
        <button type="submit" className="btn-solid wk-primary" disabled={busy || disabled}>{busy ? (isEn ? 'Working…' : '处理中…') : ok}</button>
      </footer>
    </form>
  </div>;
}
