import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import type { Collection, Library, LibraryCommand, LibraryResult, Membership, ProjectMembership, SpaceItem } from '../shared/types.js';
import { syncWorkTaskProjects } from './workflow.js';

export function migrateLibrary(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '', sort_order INTEGER NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS collections (
      id TEXT PRIMARY KEY, project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
      name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', color TEXT NOT NULL DEFAULT '',
      cover TEXT NOT NULL DEFAULT 'auto', sort_mode TEXT NOT NULL DEFAULT 'manual',
      sort_order INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS collection_documents (
      collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
      document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      fixed_version_id TEXT REFERENCES versions(id) ON DELETE SET NULL,
      sort_order INTEGER NOT NULL, added_at TEXT NOT NULL,
      PRIMARY KEY (collection_id, document_id)
    );
    CREATE TABLE IF NOT EXISTS project_documents (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      added_at TEXT NOT NULL,
      PRIMARY KEY (project_id, document_id)
    );
    CREATE INDEX IF NOT EXISTS idx_collections_project ON collections(project_id,sort_order);
    CREATE INDEX IF NOT EXISTS idx_collection_docs ON collection_documents(document_id);
    CREATE INDEX IF NOT EXISTS idx_collection_fixed ON collection_documents(fixed_version_id);
    CREATE INDEX IF NOT EXISTS idx_project_docs ON project_documents(document_id);
  `);
}

export function readLibrary(db: DatabaseSync): Library {
  // Keep links through soft deletion. Restoring a document or a fixed version reactivates its links.
  const projects = db.prepare('SELECT * FROM projects ORDER BY sort_order,id').all() as unknown as SpaceItem[];
  const collections = db.prepare('SELECT * FROM collections ORDER BY sort_order,id').all() as unknown as Collection[];
  const members = db.prepare(`
    SELECT m.*, d.title,d.status,d.updated_at, f.version_label AS fixed_label,
           v.ai_model,v.file_ext,(v.pdf_blob_hash IS NOT NULL) AS has_pdf
    FROM collection_documents m
    JOIN documents d ON d.id=m.document_id AND d.deleted_at IS NULL
    LEFT JOIN versions f ON f.id=m.fixed_version_id AND f.document_id=d.id AND f.deleted_at IS NULL
    JOIN versions v ON v.id=COALESCE(f.id,d.current_version_id) AND v.deleted_at IS NULL
    ORDER BY m.collection_id,m.sort_order,m.document_id
  `).all() as unknown as Membership[];
  const projectMembers = db.prepare(`
    SELECT pm.project_id, pm.document_id, pm.added_at,
           d.title, d.status, d.updated_at,
           v.ai_model, v.file_ext, (v.pdf_blob_hash IS NOT NULL) AS has_pdf
    FROM project_documents pm
    JOIN documents d ON d.id=pm.document_id AND d.deleted_at IS NULL
    JOIN versions v ON v.id=d.current_version_id AND v.deleted_at IS NULL
    ORDER BY pm.project_id, pm.added_at DESC, pm.document_id
  `).all() as unknown as ProjectMembership[];
  return { projects, collections, members, projectMembers };
}

function requireCollection(db: DatabaseSync, id: string) {
  if (!id || !db.prepare('SELECT id FROM collections WHERE id=?').get(id)) throw new Error('资料集不存在');
}

function reorder(ids: string[], moving: string[], target: string, after: boolean) {
  if (!Array.isArray(moving) || !moving.length) throw new Error('请选择排序项');
  const selected = new Set(moving);
  const group = ids.filter(id => selected.has(id));
  const rest = ids.filter(id => !selected.has(id));
  const index = rest.indexOf(target);
  if (group.length !== selected.size || index === -1) throw new Error('请在同一级列表中排序');
  const offset = after ? index + 1 : index;
  return [...rest.slice(0, offset), ...group, ...rest.slice(offset)];
}

// The caller owns the write transaction, including when a capture and its link are saved together.
export function applyLibraryCommand(db: DatabaseSync, cmd: LibraryCommand): LibraryResult {
  const now = new Date().toISOString();
  if (!cmd || typeof cmd !== 'object') throw new Error('无效的资料操作');
  if (cmd.type === 'save' || cmd.type === 'delete' || cmd.type === 'reorder') {
    if (cmd.kind !== 'project' && cmd.kind !== 'collection') throw new Error('无效的类型');
    const project = cmd.kind === 'project';
    const table = project ? 'projects' : 'collections';
    const id = cmd.id ?? randomUUID();
    const prior = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id);
    if (cmd.id !== undefined && !prior) throw new Error('项目或资料集已不存在');
    if (cmd.type === 'delete') {
      if (!prior) throw new Error('请选择要删除的项目或资料集');
      db.prepare(`DELETE FROM ${table} WHERE id=?`).run(id);
      syncWorkTaskProjects(db);
    } else if (cmd.type === 'reorder') {
      const rows = project
        ? db.prepare('SELECT id FROM projects ORDER BY sort_order,id').all()
        : db.prepare('SELECT id FROM collections WHERE project_id IS ? ORDER BY sort_order,id').all(prior?.project_id ?? null);
      const update = db.prepare(`UPDATE ${table} SET sort_order=? WHERE id=?`);
      reorder(rows.map(r => String(r.id)), [id], cmd.targetId, cmd.after).forEach((key, i) => update.run(i, key));
    } else {
      const name = cmd.name?.trim();
      const desc = cmd.description?.trim() || '';
      const color = cmd.color || '';
      if (!name || name.length > 60 || desc.length > 500) throw new Error('名称需为 1–60 个字符，说明最多 500 个字符');
      if (color && !/^#[a-f0-9]{6}$/i.test(color)) throw new Error('颜色格式无效');
      const parent = cmd.projectId ?? null;
      const cover = cmd.cover ?? 'auto';
      if (!project && !['auto','heat','gauge','atom','checklist','book'].includes(cover)) throw new Error('封面无效');
      if (!project && parent !== null && !db.prepare('SELECT 1 FROM projects WHERE id=?').get(parent)) {
        throw new Error('所属项目不存在');
      }
      if (prior) {
        db.prepare(`UPDATE ${table} SET name=?,description=?,color=?,updated_at=? WHERE id=?`).run(name,desc,color,now,id);
      } else {
        db.prepare(`INSERT INTO ${table}(id,name,description,color,sort_order,created_at,updated_at)
          VALUES(?,?,?,?,(SELECT COALESCE(MAX(sort_order),-1)+1 FROM ${table}),?,?)`).run(id,name,desc,color,now,now);
      }
      if (!project) {
        db.prepare('UPDATE collections SET project_id=?,cover=? WHERE id=?').run(parent,cover,id);
        if (prior && (prior.project_id ?? null) !== parent) {
          syncWorkTaskProjects(db);
        }
      }
    }
    return { id, changed: 1 };
  }

  if (cmd.type === 'linkProject' || cmd.type === 'unlinkProject') {
    const pid = cmd.projectId;
    if (!pid || !db.prepare('SELECT id FROM projects WHERE id=?').get(pid)) throw new Error('项目不存在');
    if (!Array.isArray(cmd.documentIds) || !cmd.documentIds.length) throw new Error('请选择文档');
    const exists = db.prepare('SELECT id FROM documents WHERE id=? AND deleted_at IS NULL');
    const add = db.prepare(
      'INSERT INTO project_documents(project_id,document_id,added_at) VALUES(?,?,?) ON CONFLICT(project_id,document_id) DO NOTHING'
    );
    const remove = db.prepare('DELETE FROM project_documents WHERE project_id=? AND document_id=?');
    let changed = 0;
    for (const doc of new Set(cmd.documentIds)) {
      if (cmd.type === 'unlinkProject') {
        changed += Number(remove.run(pid, doc).changes);
        continue;
      }
      if (!exists.get(doc)) throw new Error('文档不存在或已移入回收站');
      changed += Number(add.run(pid, doc, now).changes);
    }
    if (changed) db.prepare('UPDATE projects SET updated_at=? WHERE id=?').run(now, pid);
    return { id: pid, changed };
  }

  const id = cmd.collectionId;
  requireCollection(db, id);
  let changed = 1;
  switch (cmd.type) {
    case 'sort':
      if (!['manual','updated','added','name'].includes(cmd.mode)) throw new Error('排序方式无效');
      db.prepare('UPDATE collections SET sort_mode=? WHERE id=?').run(cmd.mode, id);
      break;
    case 'fix': {
      if (cmd.versionId !== null && !db.prepare(
        'SELECT id FROM versions WHERE id=? AND document_id=? AND deleted_at IS NULL'
      ).get(cmd.versionId,cmd.documentId)) throw new Error('该版本已删除或不属于这篇文档');
      const result = db.prepare('UPDATE collection_documents SET fixed_version_id=? WHERE collection_id=? AND document_id=?')
        .run(cmd.versionId,id,cmd.documentId);
      if (!result.changes) throw new Error('文档不在此资料集中');
      break;
    }
    case 'position': {
      const rows = db.prepare('SELECT document_id FROM collection_documents WHERE collection_id=? ORDER BY sort_order,document_id').all(id);
      const update = db.prepare('UPDATE collection_documents SET sort_order=? WHERE collection_id=? AND document_id=?');
      reorder(rows.map(r => String(r.document_id)), cmd.documentIds, cmd.targetId, cmd.after)
        .forEach((key, i) => update.run(i,id,key));
      db.prepare("UPDATE collections SET sort_mode='manual' WHERE id=?").run(id);
      break;
    }
    case 'link':
    case 'unlink': {
      if (!Array.isArray(cmd.documentIds) || !cmd.documentIds.length) throw new Error('请选择文档');
      const source = cmd.type === 'link' ? cmd.moveFrom : undefined;
      if (source === id) throw new Error('请选择另一个资料集');
      if (source) requireCollection(db, source);
      const exists = db.prepare('SELECT id FROM documents WHERE id=? AND deleted_at IS NULL');
      const find = db.prepare('SELECT fixed_version_id FROM collection_documents WHERE collection_id=? AND document_id=?');
      const remove = db.prepare('DELETE FROM collection_documents WHERE collection_id=? AND document_id=?');
      const add = db.prepare(`INSERT INTO collection_documents(collection_id,document_id,fixed_version_id,sort_order,added_at)
        VALUES(?,?,?,?,?) ON CONFLICT(collection_id,document_id) DO NOTHING`);
      const last = db.prepare('SELECT COALESCE(MAX(sort_order),-1) AS n FROM collection_documents WHERE collection_id=?').get(id)!;
      let order = Number(last.n);
      changed = 0;
      for (const doc of new Set(cmd.documentIds)) {
        if (cmd.type === 'unlink') {
          changed += Number(remove.run(id,doc).changes);
          continue;
        }
        if (!exists.get(doc)) throw new Error('文档不存在或已移入回收站');
        const old = source ? find.get(source,doc) : null;
        if (source && !old) throw new Error('文档已不在原资料集中');
        const result = add.run(id,doc,old?.fixed_version_id ?? null,++order,now);
        if (source) {
          if (!result.changes) throw new Error('目标资料集已包含所选文档，未移动任何文档');
          remove.run(source,doc);
        }
        changed += Number(result.changes);
      }
      if (source) db.prepare('UPDATE collections SET updated_at=? WHERE id=?').run(now,source);
      break;
    }
    default: throw new Error('未知的资料集操作');
  }
  if (changed) db.prepare('UPDATE collections SET updated_at=? WHERE id=?').run(now,id);
  return { id, changed };
}
