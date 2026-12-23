import React, { useEffect, useRef, useState } from 'react';
import { Check, X } from 'lucide-react';
import type { Collection, Cover, DocumentSummary, VersionItem } from '../types';
import { api } from '../api';
import { collectionTitle, useLibrary, type Dialog } from '../library';

const colors = ['', '#3064d9', '#268584', '#8061c4', '#bf8126', '#c85c61', '#557452'];
const covers: Record<Cover, string> = {
  auto: '按名称匹配', heat: '传热', gauge: '仪表', atom: '原子', checklist: '清单', book: '书页',
};

export function LibraryDialog({ dialog: d }: { dialog: Dialog }) {
  const { data, byCollection, setDialog, change, go, toast } = useLibrary();
  const editing = d.type === 'edit' ? d.item : undefined;
  const existing = editing as Collection | undefined;
  const [name, setName] = useState(editing?.name || '');
  const [description, setDescription] = useState(editing?.description || '');
  const [color, setColor] = useState(editing?.color || '');
  const [cover, setCover] = useState<Cover>(existing?.cover || 'auto');
  const [parent, setParent] = useState(existing?.project_id || (d.type === 'edit' && d.projectId) || '');
  const [filter, setFilter] = useState('');
  const [target, setTarget] = useState(d.type === 'fix' && d.member.fixed_label ? d.member.fixed_version_id! : '');
  const [docs, setDocs] = useState<DocumentSummary[]>([]);
  const [versions, setVersions] = useState<VersionItem[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(d.type === 'fix' || d.type === 'pick');
  const title = d.type === 'edit' ? (editing ? '编辑' : '新建') + (d.kind === 'project' ? '项目' : '资料集')
    : d.type === 'delete' ? (d.kind === 'project' ? '删除项目' : '删除资料集')
    : d.type === 'fix' ? '资料集使用的版本' : d.type === 'pick' ? '添加已有文档'
    : d.type === 'unlink' ? '从资料集移除' : d.from ? '移动到其他资料集' : '添加到资料集';
  const danger = d.type === 'unlink' || d.type === 'delete';

  useEffect(() => {
    let live = true;
    async function load() {
      if (d.type === 'pick') {
        const items = await api.getDocuments();
        if (live) setDocs(items);
      }
      if (d.type === 'fix') {
        const doc = await api.getDocument(d.member.document_id);
        if (live) setVersions([...doc.versions].reverse());
      }
    }
    load().catch(e => { if (live) setError(e.message); }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [d]);
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) { e.preventDefault(); setDialog(null); }
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [busy, setDialog]);

  const already = d.type === 'pick' ? byCollection.get(d.collection.id) : undefined;
  const matches = docs.filter(doc => doc.title.toLowerCase().includes(filter.trim().toLowerCase()));
  const available = matches.filter(doc => !already?.has(doc.id));
  const canSave = d.type === 'edit' ? !!name.trim() : d.type === 'pick' ? picked.length > 0 :
    d.type === 'assign' ? !!target : d.type !== 'fix' || versions.length > 0;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave || busy || loading) return;
    setBusy(true);
    setError('');
    try {
      if (d.type === 'edit') {
        const result = await change({ type: 'save', kind: d.kind, id: editing?.id, name, color, description,
          projectId: parent || null, cover });
        if (!editing) go(d.kind, result.id);
        toast(editing ? '已保存修改' : `已创建「${name.trim()}」`);
      } else if (d.type === 'delete') {
        await change({ type: 'delete', kind: d.kind, id: d.item.id });
        toast(d.kind === 'project' ? '项目已删除，资料集已移到独立列表' : '资料集已删除，文档已保留');
      } else if (d.type === 'unlink') {
        await change({ type: 'unlink', collectionId: d.collection.id, documentIds: d.ids });
        toast('已移除关联，原文档已保留');
      } else if (d.type === 'fix') {
        await change({ type: 'fix', collectionId: d.member.collection_id, documentId: d.member.document_id,
          versionId: target || null });
        go('collection', d.member.collection_id, d.member.document_id);
        toast(target ? '仅在此资料集中固定该版本' : '已恢复跟随文档当前版');
      } else {
        const moveFrom = d.type === 'assign' ? d.from : undefined;
        const result = await change({ type: 'link', collectionId: d.type === 'pick' ? d.collection.id : target,
          documentIds: d.type === 'pick' ? picked : d.ids, moveFrom });
        toast(result.changed ? `已${moveFrom ? '移动' : '添加'} ${result.changed} 篇文档` : '所选文档已在该资料集中');
      }
      setDialog(null);
    } catch (err) { setError(err instanceof Error ? err.message : '保存失败'); }
    finally { setBusy(false); }
  };

  return (
    <div className="modal-backdrop" onClick={() => !busy && setDialog(null)}>
      <form className="modal-card library-dialog" role="dialog" aria-modal="true" aria-label={title}
        onClick={e => e.stopPropagation()} onSubmit={submit}>
        <div className="modal-header">
          <span className="modal-title">{title}</span>
          <button type="button" className="btn-icon" title="关闭" disabled={busy} onClick={() => setDialog(null)}><X size={16}/></button>
        </div>
        <div className="modal-body">
          {d.type === 'edit' && <>
            <label className="field"><span className="field-label">名称</span>
              <input autoFocus className="input" maxLength={60} value={name} onChange={e => setName(e.target.value)}
                placeholder={d.kind === 'project' ? '例如 2026 年期末考试' : '例如 传热学'} />
            </label>
            {d.kind === 'collection' && <div className="library-pair">
              <label className="field"><span className="field-label">所属项目</span>
                <select className="select" value={parent} onChange={e => setParent(e.target.value)}>
                  <option value="">独立资料集</option>
                  {data.projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
              <label className="field"><span className="field-label">封面图案</span>
                <select className="select" value={cover} onChange={e => setCover(e.target.value as Cover)}>
                  {Object.entries(covers).map(([k,v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
            </div>}
            <label className="field"><span className="field-label">说明（选填）</span>
              <textarea className="textarea" rows={3} maxLength={500} value={description} onChange={e => setDescription(e.target.value)} />
            </label>
            <div className="library-colors"><span className="field-label">颜色</span>
              {colors.map(c => <button key={c} type="button" aria-pressed={c === color}
                style={{ backgroundColor: c || 'var(--text-secondary)' }} title={c || '默认颜色'} onClick={() => setColor(c)}>
                {c === color && <Check size={14}/>}</button>)}
            </div>
          </>}
          {d.type === 'delete' && <p>确定删除「{d.item.name}」吗？{d.kind === 'project'
            ? '其中的资料集将成为独立资料集，文档和版本全部保留。'
            : '仅删除资料集和关联，原文档及其版本会保留在全部文档中。'}</p>}
          {d.type === 'unlink' && <p>从「{d.collection.name}」移除 {d.ids.length} 篇文档？其他资料集和文档原件不受影响。</p>}
          {d.type === 'assign' && <>
            <span className="field-label">已选 {d.ids.length} 篇文档</span>
            <select className="select" aria-label="目标资料集" autoFocus value={target} onChange={e => setTarget(e.target.value)}>
              <option value="">请选择资料集</option>
              {data.collections.filter(c => c.id !== d.from).map(c =>
                <option key={c.id} value={c.id}>{collectionTitle(c,data)}</option>)}
            </select>
            {!data.collections.some(c => c.id !== d.from) && <span>请先点击侧栏「项目空间」旁的加号新建资料集。</span>}
          </>}
          {d.type === 'fix' && <>
            <b>{d.member.title}</b>
            <span className="field-label">只影响这份资料集中的默认预览，不改变文档正式版。</span>
            <select aria-label="选择版本" autoFocus className="select" value={target} onChange={e => setTarget(e.target.value)}>
              <option value="">跟随文档当前版</option>
              {versions.map(v => <option key={v.id} value={v.id}>
                {v.version_label} · {v.ai_model} · {v.note || v.file_name}
              </option>)}
            </select>
          </>}
          {d.type === 'pick' && <>
            <input className="input" autoFocus value={filter} onChange={e => setFilter(e.target.value)} placeholder="按标题搜索全部文档"/>
            <div className="library-pick-tools">加入「{d.collection.name}」 · 已选 {picked.length} 篇
              <button type="button" className="btn-ghost" onClick={() => setPicked(available.every(doc => picked.includes(doc.id))
                ? picked.filter(id => !available.some(doc => doc.id === id))
                : [...new Set([...picked,...available.map(doc => doc.id)])])}>切换全选</button>
            </div>
            <div className="library-pick-list">
              {matches.map(doc => <label key={doc.id}>
                <input type="checkbox" checked={!!already?.has(doc.id) || picked.includes(doc.id)}
                  disabled={already?.has(doc.id)}
                  onChange={e => setPicked(e.target.checked ? [...picked,doc.id] : picked.filter(id => id !== doc.id))}/>
                <span>{doc.title}</span>
                <small>{already?.has(doc.id) ? '已添加' : doc.current_ai_model}</small>
              </label>)}
              {!loading && !matches.length && <p>没有匹配的文档</p>}
            </div>
          </>}
          {loading && <span>正在加载…</span>}
          {error && <span role="alert" style={{ color: 'var(--danger)' }}>{error}</span>}
        </div>
        <div className="modal-footer">
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => setDialog(null)}>取消</button>
          <button type="submit" className="btn-solid" disabled={busy || !canSave || loading}
            style={danger ? { background: 'var(--danger)', color: 'white' } : undefined}>
            {busy ? '正在保存…' : d.type === 'delete' ? '删除' : d.type === 'unlink' ? '移除'
              : d.type === 'pick' ? '添加' : d.type === 'assign' ? (d.from ? '移动' : '添加')
              : d.type === 'edit' && !editing ? '创建' : '保存'}
          </button>
        </div>
      </form>
    </div>
  );
}

export function LibraryOverlays() {
  const { menu, setMenu, dialog } = useLibrary();
  const popup = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const outside = (e: Event) => { if (!popup.current?.contains(e.target as Node)) setMenu(null); };
    const dismiss = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); setMenu(null); }
    };
    popup.current?.querySelector('button')?.focus({ preventScroll: true });
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('scroll', outside, true);
    document.addEventListener('keydown', dismiss);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('scroll', outside, true);
      document.removeEventListener('keydown', dismiss);
    };
  }, [menu, setMenu]);
  return <>
    {menu && <div ref={popup} className="popover-menu library-menu" style={{
      left: Math.min(menu.x, window.innerWidth - 210), top: Math.max(10, Math.min(menu.y, window.innerHeight - menu.actions.length * 39 - 24)),
    }}>
      {menu.actions.map(a => <button key={a.label} className={`popover-item ${a.danger ? 'danger' : ''}`}
        onClick={() => { setMenu(null); a.run(); }}>{a.label}</button>)}
    </div>}
    {dialog && <LibraryDialog dialog={dialog} />}
  </>;
}
