import React, { createContext, useContext, useMemo, useState } from 'react';
import { api } from './api';
import type { AppLocale, Collection, DocumentSummary, Library, LibraryCommand, LibraryKind, Membership, ProjectMembership, SpaceItem } from './types';

export const emptyLibrary: Library = { projects: [], collections: [], members: [], projectMembers: [] };

export interface ProjectDocEntry {
  document_id: string;
  collection_id: string | null;
  added_at: string;
  file_ext: string;
  has_pdf: number;
  ai_model: string;
  title: string;
  status: Membership['status'];
  updated_at: string;
}

export function collectionTitle(c: Collection, library: Library) {
  const p = library.projects.find(item => item.id === c.project_id);
  return p ? p.name + ' / ' + c.name : c.name;
}

export function collectionList(docs: DocumentSummary[], c: Collection, members: Map<string, Membership>) {
  const list = docs.filter(doc => members.has(doc.id));
  return list.sort((a,b) => {
    const ma = members.get(a.id)!;
    const mb = members.get(b.id)!;
    if (c.sort_mode === 'updated') return b.updated_at.localeCompare(a.updated_at);
    if (c.sort_mode === 'name') return a.title.localeCompare(b.title, 'zh-CN', { numeric: true });
    if (c.sort_mode === 'added') return mb.added_at.localeCompare(ma.added_at) || mb.sort_order - ma.sort_order;
    return ma.sort_order - mb.sort_order;
  });
}

export type Dialog =
  | { type: 'edit'; kind: LibraryKind; item?: SpaceItem; projectId?: string | null }
  | { type: 'pick'; collection: Collection }
  | { type: 'assign'; ids: string[]; from?: string }
  | { type: 'fix'; member: Membership }
  | { type: 'delete'; kind: LibraryKind; item: SpaceItem }
  | { type: 'unlink'; ids: string[]; collection: Collection };

export interface MenuAction {
  label: string;
  run: () => void;
  danger?: boolean;
}

interface LibraryProps {
  locale?: AppLocale;
  data: Library;
  collection?: Collection;
  project?: SpaceItem;
  showProjects?: boolean;
  getDocMeta?: (docId: string) => { starred: boolean; pinned: boolean } | undefined;
  onToggleStar?: (docId: string) => void;
  onTogglePin?: (docId: string) => void;
  peerDiscussLabel?: string;
  onDiscussInPeer?: (docId: string) => void;
  go: (kind: LibraryKind, id: string, docId?: string) => void;
  refresh: () => Promise<void>;
  toast: (message: string) => void;
  capture: () => void;
}

export function useLibraryController(props: LibraryProps) {
  const { data, collection, go, refresh, toast } = props;
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; actions: MenuAction[] } | null>(null);
  const index = useMemo(() => {
    const byCollection = new Map<string, Map<string, Membership>>();
    const byProject = new Map<string, Map<string, ProjectDocEntry>>();
    const uncollectedByProject = new Map<string, ProjectMembership[]>();
    const collectedDocIdsByProject = new Map<string, Set<string>>();
    const parents = new Map(data.collections.map(c => [c.id, c.project_id]));
    for (const m of data.members) {
      if (!byCollection.has(m.collection_id)) byCollection.set(m.collection_id, new Map());
      byCollection.get(m.collection_id)!.set(m.document_id, m);
      const parent = parents.get(m.collection_id);
      if (parent) {
        if (!byProject.has(parent)) byProject.set(parent, new Map());
        if (!collectedDocIdsByProject.has(parent)) collectedDocIdsByProject.set(parent, new Set());
        collectedDocIdsByProject.get(parent)!.add(m.document_id);
        const group = byProject.get(parent)!;
        if (!group.has(m.document_id) || m.added_at > group.get(m.document_id)!.added_at) {
          group.set(m.document_id, m);
        }
      }
    }
    for (const pm of data.projectMembers || []) {
      const collected = collectedDocIdsByProject.get(pm.project_id);
      if (!collected?.has(pm.document_id)) {
        if (!uncollectedByProject.has(pm.project_id)) uncollectedByProject.set(pm.project_id, []);
        uncollectedByProject.get(pm.project_id)!.push(pm);
      }
      if (!byProject.has(pm.project_id)) byProject.set(pm.project_id, new Map());
      const group = byProject.get(pm.project_id)!;
      if (!group.has(pm.document_id)) {
        group.set(pm.document_id, { ...pm, collection_id: null });
      }
    }
    return { byProject, byCollection, uncollectedByProject };
  }, [data]);
  const members = useMemo(() => index.byCollection.get(collection?.id || '') || new Map<string, Membership>(),
    [index,collection?.id]);

  async function change(command: LibraryCommand) {
    const result = await api.changeLibrary(command);
    await refresh();
    return result;
  }
  async function perform(command: LibraryCommand) {
    try {
      const result = await change(command);
      if (command.type === 'link') toast(result.changed ? `已添加 ${result.changed} 篇文档` : '所选文档已在该资料集中');
      if (command.type === 'linkProject') toast(result.changed ? `已归入项目（${result.changed} 篇文档）` : '所选文档已在该项目中');
    } catch (e) { toast(e instanceof Error ? e.message : '操作失败'); }
  }
  function showMenu(e: React.MouseEvent, actions: MenuAction[]) {
    e.preventDefault();
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const context = e.type === 'contextmenu';
    setMenu({ x: context ? e.clientX : rect.left, y: context ? e.clientY : rect.bottom + 4, actions });
  }
  function create(e: React.MouseEvent) {
    showMenu(e, [
      { label: '新建项目', run: () => setDialog({ type: 'edit', kind: 'project' }) },
      { label: '新建资料集', run: () => setDialog({ type: 'edit', kind: 'collection',
        projectId: props.project?.id || collection?.project_id }) },
    ]);
  }
  function itemMenu(e: React.MouseEvent, kind: LibraryKind, item: SpaceItem) {
    const label = kind === 'project' ? '项目' : '资料集';
    showMenu(e, [
      kind === 'project'
        ? { label: '新建资料集', run: () => setDialog({ type: 'edit', kind: 'collection', projectId: item.id }) }
        : { label: '添加已有文档', run: () => setDialog({ type: 'pick', collection: item as Collection }) },
      { label: '编辑' + label, run: () => setDialog({ type: 'edit', kind, item }) },
      { label: '删除' + label, danger: true, run: () => setDialog({ type: 'delete', kind, item }) },
    ]);
  }
  function docMenu(e: React.MouseEvent, ids: string[]) {
    const actions: MenuAction[] = [];
    const isEn = props.locale === 'en';
    if (ids.length === 1 && props.getDocMeta && props.onToggleStar && props.onTogglePin) {
      const meta = props.getDocMeta(ids[0]);
      if (meta) {
        if (!meta.starred) {
          actions.push({
            label: isEn ? 'Favorite' : '收藏',
            run: () => props.onToggleStar?.(ids[0]),
          });
        } else {
          actions.push({
            label: meta.pinned
              ? isEn ? 'Unpin Favorite' : '取消置顶'
              : isEn ? 'Pin Favorite' : '置顶收藏',
            run: () => props.onTogglePin?.(ids[0]),
          });
          actions.push({
            label: isEn ? 'Remove Favorite' : '取消收藏',
            run: () => props.onToggleStar?.(ids[0]),
          });
        }
      }
    }
    if (ids.length === 1 && props.onDiscussInPeer && props.peerDiscussLabel) {
      actions.push({ label: props.peerDiscussLabel, run: () => props.onDiscussInPeer?.(ids[0]) });
    }
    if (props.showProjects !== false) {
      actions.push({ label: isEn ? 'Add to Collection' : '添加到资料集', run: () => setDialog({ type: 'assign', ids }) });
      if (collection) {
        const member = members.get(ids[0]);
        if (ids.length === 1 && member) {
          actions.push({ label: member.fixed_version_id ? '修改固定版本' : '固定指定版本',
            run: () => setDialog({ type: 'fix', member }) });
        }
        actions.push(
          { label: '移动到其他资料集', run: () => setDialog({ type: 'assign', ids, from: collection.id }) },
          { label: '从资料集移除', danger: true, run: () => setDialog({ type: 'unlink', ids, collection }) },
        );
      }
    }
    if (actions.length === 0) return;
    showMenu(e, actions);
  }
  return { ...props, ...index, members, dialog, setDialog, menu, setMenu, change, perform, create, itemMenu, docMenu, showMenu };
}

export const LibraryContext = createContext<ReturnType<typeof useLibraryController> | null>(null);
export function useLibrary() {
  const value = useContext(LibraryContext);
  if (!value) throw new Error('缺少资料集上下文');
  return value;
}

export function CollectionField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { data } = useLibrary();
  if (!data.collections.length) return null;
  return (
    <label className="field">
      <span className="field-label">加入资料集</span>
      <select className="select" value={value} onChange={e => onChange(e.target.value)}>
        <option value="">不添加到资料集</option>
        {data.collections.map(c => <option key={c.id} value={c.id}>{collectionTitle(c, data)}</option>)}
      </select>
    </label>
  );
}
