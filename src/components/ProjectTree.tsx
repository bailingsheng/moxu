import React, { useEffect, useState } from 'react';
import { ChevronRight, Folder, Layers, MoreHorizontal, Plus } from 'lucide-react';
import { useLibrary } from '../library';
import { startLibraryDrag } from '../libraryDrag';
import type { LibraryKind, SpaceItem } from '../types';

export function ProjectTree({ locale = 'zh-CN' }: { locale?: 'zh-CN' | 'en' }) {
  const isEn = locale === 'en';
  const { data, project, collection, go, create, byProject, byCollection, itemMenu, perform } = useLibrary();
  const [closed, setClosed] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem('moxu_closed_projects') || '[]'); } catch { return []; }
  });
  useEffect(() => { localStorage.setItem('moxu_closed_projects', JSON.stringify(closed)); }, [closed]);
  useEffect(() => {
    const id = project?.id || collection?.project_id;
    if (id) setClosed(prev => prev.filter(key => key !== id));
  }, [collection?.id, collection?.project_id, project?.id]);
  const row = (kind: LibraryKind, item: SpaceItem, parent?: string): React.ReactNode => {
    const folder = kind === 'project';
    const selected = (folder ? project : collection)?.id === item.id;
    const count = (folder ? byProject : byCollection).get(item.id)?.size || 0;
    const Icon = folder ? Folder : Layers;
    const collapsed = closed.includes(item.id);
    const toggle = () => setClosed(collapsed ? closed.filter(id => id !== item.id) : [...closed,item.id]);
    return (
      <div key={item.id} className={`space-node ${parent ? 'nested' : ''}`}>
        <div className={`space-row ${selected ? 'selected' : ''}`}
          data-drop-kind={kind} data-drop-id={item.id} data-parent={parent}
          onContextMenu={e => itemMenu(e, kind, item)}>
          {folder && <button className="space-toggle" onClick={toggle} aria-expanded={!collapsed}
            title={collapsed ? '展开项目' : '收起项目'}><ChevronRight size={13}/></button>}
          <button className="space-link" aria-current={selected ? 'page' : undefined}
            onClick={() => go(kind,item.id)} title={item.name}
            onPointerDown={e => startLibraryDrag(e, { kind, id: item.id, parent }, item.name, perform)}>
            <Icon size={15} style={{color: selected ? undefined : item.color || undefined}}/>
            <span className="nav-item-label">{item.name}</span>
            <span className="nav-count">{count}</span>
          </button>
          <button className="space-more" title={item.name + '的操作'} onClick={e => itemMenu(e,kind,item)}>
            <MoreHorizontal size={15}/>
          </button>
        </div>
        {folder && <div className={`space-children ${collapsed ? '' : 'expanded'}`} inert={collapsed}>
          <div>{data.collections.filter(c => c.project_id === item.id).map(c => row('collection', c, item.id))}</div>
        </div>}
      </div>
    );
  };
  return <div className="nav-section space-tree">
    <div className="nav-section-title">{isEn ? 'Projects' : '项目空间'}
      <button className="btn-icon" onClick={create} title={isEn ? 'New project or collection' : '新建项目或资料集'}><Plus size={16}/></button>
    </div>
    {data.projects.map(p => row('project',p))}
    {data.collections.filter(c => !c.project_id).map(c => row('collection',c))}
    {!data.projects.length && !data.collections.length &&
      <button className="space-empty" onClick={create}>{isEn ? '+ New project or collection' : '＋ 创建项目或资料集'}</button>}
  </div>;
}
