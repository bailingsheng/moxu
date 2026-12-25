import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { WorkbenchDatabase } from './database.js';
import { applyLibraryCommand } from './library.js';
import { parseFileBuffer } from './parser.js';
import { phases, openSteps, inputVersion, compareText, type Task, type Plan, type WorkIndex,
  type WorkRequest, type TaskFields, type Entry, type Step } from '../shared/workflow.js';

export const MAX_WORK_FILES = 32;
export const MAX_WORK_FILE_BYTES = 35 * 1024 * 1024;
export const MAX_WORK_BATCH_BYTES = 128 * 1024 * 1024;

export function migrateWork(store: WorkbenchDatabase) {
  const db = store.db;
  db.exec(
    'CREATE TABLE IF NOT EXISTS work_tasks (id TEXT PRIMARY KEY, rev INTEGER NOT NULL, body TEXT NOT NULL, summary TEXT NOT NULL, updated TEXT NOT NULL);' +
    'CREATE TABLE IF NOT EXISTS work_templates (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, plan TEXT NOT NULL);'
  );

  const existingTable = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'work_sources'")
    .get();
  if (!existingTable) {
    db.exec(
      'CREATE TABLE work_sources (id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES work_tasks(id) ON DELETE CASCADE, name TEXT NOT NULL, blob_hash TEXT NOT NULL, file_size INTEGER NOT NULL DEFAULT 0);' +
      'CREATE INDEX IF NOT EXISTS work_source_task ON work_sources(task_id);' +
      'CREATE INDEX IF NOT EXISTS work_source_blob ON work_sources(blob_hash);'
    );
    return;
  }

  const cols = new Set(
    (db.prepare('PRAGMA table_info(work_sources)').all() as { name: string }[]).map((c) => c.name)
  );
  if (cols.has('data') || !cols.has('blob_hash')) {
    // Migrate legacy inline SQLite BLOBs row-by-row out into Moxu's deduplicated content-addressed blobs/ directory
    // so peak memory stays bounded to a single attachment instead of loading the entire table into RAM.
    db.exec(
      'CREATE TABLE work_sources_v2 (id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES work_tasks(id) ON DELETE CASCADE, name TEXT NOT NULL, blob_hash TEXT NOT NULL, file_size INTEGER NOT NULL DEFAULT 0);'
    );
    const idRows = db.prepare('SELECT id FROM work_sources').all() as { id: string }[];
    const readOne = db.prepare('SELECT id, task_id, name, data FROM work_sources WHERE id = ?');
    const insert = db.prepare(
      'INSERT INTO work_sources_v2 (id, task_id, name, blob_hash, file_size) VALUES (?, ?, ?, ?, ?)'
    );
    for (const { id } of idRows) {
      const row = readOne.get(id) as
        | { id: string; task_id: string; name: string; data: Uint8Array | Buffer }
        | undefined;
      if (!row) continue;
      const buf = Buffer.isBuffer(row.data) ? row.data : Buffer.from(row.data);
      const { hash } = store.saveBlobDetailed(buf);
      insert.run(row.id, row.task_id, row.name, hash, buf.length);
    }
    db.exec('DROP TABLE work_sources; ALTER TABLE work_sources_v2 RENAME TO work_sources;');
  }

  db.exec(
    'CREATE INDEX IF NOT EXISTS work_source_task ON work_sources(task_id);' +
    'CREATE INDEX IF NOT EXISTS work_source_blob ON work_sources(blob_hash);'
  );
}
function field(value: unknown, max = 300000, required = false) {
  if (typeof value !== 'string' || (required && !value.trim()) || value.length > max) throw Error('请检查必填内容或输入长度（上限 ' + max + ' 字符）');
  return value.trim();
}
function readFields(db: DatabaseSync, f: TaskFields): TaskFields {
  if (!phases.includes(f.phase)) throw Error('任务状态无效');
  const collectionId = f.collectionId || null;
  let projectId = f.projectId || null;
  if (collectionId) {
    const c = db.prepare('SELECT project_id FROM collections WHERE id=?').get(collectionId);
    if (!c) throw Error('资料集已不存在，请重新选择');
    projectId = c.project_id as string | null;
  }
  if (projectId && !db.prepare('SELECT 1 FROM projects WHERE id=?').get(projectId)) throw Error('项目已不存在，请重新选择');
  return { collectionId, projectId, phase: f.phase, title: field(f.title,160,true), model: field(f.model,80,true),
    goal: field(f.goal), decisions: field(f.decisions), next: field(f.next) };
}
function readPlan(plan: Plan): Plan {
  const ids = new Set<string>();
  if (!Array.isArray(plan) || !plan.length || plan.length > 60) throw Error('请保留 1 至 60 组步骤');
  return plan.map(group => {
    if (!Array.isArray(group) || !group.length || group.length > 8) throw Error('每组可安排 1 至 8 个并行步骤');
    return group.map((s: Step) => {
      const id = field(s.id,80,true);
      if (ids.has(id)) throw Error('重复的步骤');
      ids.add(id);
      return { id, name: field(s.name,60,true), model: field(s.model,80,true), goal: field(s.goal,10000),
        lockText: !!s.lockText, lockMath: !!s.lockMath, expand: !s.lockText && !!s.expand, format: field(s.format,80,true) };
    });
  });
}
function summary(t: Task) {
  const { id, title, model, phase, updated, docId, collectionId, projectId, started, finished } = t;
  const count = (kind: Entry['kind']) => t.history.filter(e => e.kind === kind);
  return { id, title, model, phase, updated, docId, collectionId, projectId, started, finished,
    summary: (count('checkpoint').at(-1)?.text || t.next || t.goal || t.decisions || '').slice(0,140),
    files: t.sources.length, chats: count('chat').length, steps: t.plan.flat().length + 1,
    done: count('result').filter(e => e.stepId).length + Number(finished) };
}
/**
 * Synchronizes stored work_tasks body & summary project/collection pointers against live library tables
 * whenever a collection moves between projects or a project/collection is deleted.
 */
export function syncWorkTaskProjects(db: DatabaseSync): void {
  const hasTasks = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'work_tasks'")
    .get();
  if (!hasTasks) return;

  const colParents = new Map<string, string | null>(
    (db.prepare('SELECT id, project_id FROM collections').all() as { id: string; project_id: string | null }[]).map(
      (c) => [c.id, c.project_id]
    )
  );
  const projectIds = new Set<string>(
    (db.prepare('SELECT id FROM projects').all() as { id: string }[]).map((p) => p.id)
  );

  const rows = db.prepare('SELECT id, body FROM work_tasks').all() as { id: string; body: string }[];
  const update = db.prepare('UPDATE work_tasks SET body = ?, summary = ? WHERE id = ?');
  for (const r of rows) {
    let t: Task;
    try {
      t = JSON.parse(String(r.body)) as Task;
    } catch {
      continue;
    }
    let nextCollection = t.collectionId ?? null;
    let nextProject = t.projectId ?? null;
    if (nextCollection) {
      if (colParents.has(nextCollection)) {
        nextProject = colParents.get(nextCollection) ?? null;
      } else {
        nextCollection = null;
      }
    }
    if (nextProject && !projectIds.has(nextProject)) {
      nextProject = null;
    }
    if (nextCollection !== (t.collectionId ?? null) || nextProject !== (t.projectId ?? null)) {
      t.collectionId = nextCollection;
      t.projectId = nextProject;
      update.run(JSON.stringify(t), JSON.stringify(summary(t)), t.id);
    }
  }
}

/**
 * One-time idempotent migration backfill for historical tasks (v7/v8) that belong directly to a project
 * without a collection and have already produced an active document.
 */
export function backfillProjectDocumentsFromTasks(db: DatabaseSync): number {
  const hasTasks = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'work_tasks'")
    .get();
  const hasProjectDocs = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'project_documents'")
    .get();
  if (!hasTasks || !hasProjectDocs) return 0;

  syncWorkTaskProjects(db);

  const rows = db.prepare('SELECT body, updated FROM work_tasks').all() as { body: string; updated: string }[];
  const projectExists = db.prepare('SELECT 1 FROM projects WHERE id = ?');
  const docActive = db.prepare('SELECT 1 FROM documents WHERE id = ? AND deleted_at IS NULL');
  const insert = db.prepare(
    'INSERT OR IGNORE INTO project_documents (project_id, document_id, added_at) VALUES (?, ?, ?)'
  );

  let linked = 0;
  for (const r of rows) {
    let t: Task;
    try {
      t = JSON.parse(String(r.body)) as Task;
    } catch {
      continue;
    }
    if (!t.projectId || t.collectionId || !t.docId) continue;
    if (!projectExists.get(t.projectId) || !docActive.get(t.docId)) continue;
    const res = insert.run(t.projectId, t.docId, t.updated || r.updated || new Date().toISOString());
    linked += Number(res.changes);
  }
  return linked;
}

export function workIndex(db: DatabaseSync): WorkIndex {
  const colParents = new Map<string, string | null>(
    (db.prepare('SELECT id, project_id FROM collections').all() as { id: string; project_id: string | null }[]).map(
      (c) => [c.id, c.project_id]
    )
  );
  const projectIds = new Set<string>(
    (db.prepare('SELECT id FROM projects').all() as { id: string }[]).map((p) => p.id)
  );
  const tasks = db
    .prepare('SELECT summary FROM work_tasks ORDER BY updated DESC, rowid DESC')
    .all()
    .map((r) => {
      const row = JSON.parse(String(r.summary));
      if (row.collectionId) {
        if (colParents.has(row.collectionId)) {
          row.projectId = colParents.get(row.collectionId) ?? null;
        } else {
          row.collectionId = null;
        }
      }
      if (row.projectId && !projectIds.has(row.projectId)) {
        row.projectId = null;
      }
      return row;
    });
  return {
    tasks,
    templates: db.prepare('SELECT * FROM work_templates ORDER BY rowid DESC').all()
      .map(r => ({ id: String(r.id), name: String(r.name), plan: JSON.parse(String(r.plan)) })),
  };
}
export function workTask(db: DatabaseSync, id: string): Task {
  const r = db.prepare('SELECT body FROM work_tasks WHERE id=?').get(id);
  if (!r) throw Error('任务不存在');
  const t = JSON.parse(String(r.body)) as Task;
  if (t.collectionId) {
    const c = db.prepare('SELECT project_id FROM collections WHERE id=?').get(t.collectionId);
    if (c) t.projectId = c.project_id as string | null;
    else t.collectionId = null;
  }
  if (t.projectId && !db.prepare('SELECT id FROM projects WHERE id=?').get(t.projectId)) t.projectId = null;
  return t;
}
export function versionBytes(store: WorkbenchDatabase, id: string): Uint8Array {
  const row = store.db.prepare(`SELECT v.blob_hash FROM versions v JOIN documents d ON d.id=v.document_id
    WHERE v.id=? AND v.deleted_at IS NULL AND d.deleted_at IS NULL`).get(id);
  const bytes = row && store.readBlob(String(row.blob_hash));
  if (!bytes) throw Error('无法读取版本原件，请检查回收站');
  return new Uint8Array(bytes);
}
export function sourceBytes(store: WorkbenchDatabase, id: string): Uint8Array {
  const row = store.db.prepare('SELECT blob_hash FROM work_sources WHERE id=?').get(id) as
    | { blob_hash: string }
    | undefined;
  const bytes = row && store.readBlob(String(row.blob_hash));
  if (!bytes) throw Error('原始资料已移除');
  return new Uint8Array(bytes);
}
type Upload = { name: string; bytes: Buffer };
export async function changeWork(store: WorkbenchDatabase, req: WorkRequest, files: Upload[] = []): Promise<Task | null> {
  const db = store.db;
  const a = req.action;
  const totalBytes = files.reduce((sum, f) => sum + f.bytes.length, 0);
  if (files.length > MAX_WORK_FILES || files.some(f => !f.bytes.length || f.bytes.length > MAX_WORK_FILE_BYTES)) {
    throw Error('一次最多 32 个文件，每个文件须非空且不超过 35 MB');
  }
  if (totalBytes > MAX_WORK_BATCH_BYTES) {
    throw Error('单次上传附件总大小不能超过 128 MB');
  }
  if (files.length && !['create','attach','result'].includes(a.type)) throw Error('该操作不支持文件');
  const file = files[0];
  const parsed = a.type === 'result' && file ? await parseFileBuffer(file.bytes, file.name) : undefined;
  return store.withTransaction(() => {
    const now = new Date().toISOString();
    if (a.type === 'template') {
      const name = field(a.name,80,true);
      if (db.prepare('SELECT 1 FROM work_templates WHERE name=?').get(name)) throw Error('模板名称已存在');
      db.prepare('INSERT INTO work_templates VALUES(?,?,?)').run(randomUUID(), name, JSON.stringify(readPlan(a.plan)));
      return null;
    }
    if (a.type === 'dropTemplate') {
      db.prepare('DELETE FROM work_templates WHERE id=?').run(a.templateId);
      return null;
    }
    let t: Task;
    if (a.type === 'create') {
      t = { ...readFields(db,a.fields), id: randomUUID(), rev: 0, updated: now, docId: null, versionId: null,
        started: false, finished: false, history: [], sources: [], plan: a.plan ? readPlan(a.plan) : [] };
      if (a.chat) t.history.push({ kind:'chat', text:field(a.chat,1000000,true), model:t.model, at:now });
      if (a.docId) {
        const doc = store.getDocumentWithVersions(a.docId);
        const ver = doc?.versions.find(v => v.id === (a.versionId || doc.current_version_id));
        if (!doc || !ver) throw Error('无法读取起始版本');
        t.docId = doc.id;
        t.versionId = ver.id;
        if (t.collectionId) {
          applyLibraryCommand(db, { type: 'link', collectionId: t.collectionId, documentIds: [doc.id] });
        } else if (t.projectId) {
          applyLibraryCommand(db, { type: 'linkProject', projectId: t.projectId, documentIds: [doc.id] });
        }
        t.history.push({ kind:'result', text:'起始版本 ' + ver.version_label, at:now, model:ver.ai_model, versionId:ver.id });
      }
      db.prepare("INSERT INTO work_tasks VALUES(?,0,'{}','{}',?)").run(t.id,now);
    } else {
      t = workTask(db,req.id);
      if (t.rev !== req.rev) throw Error('任务已在其他窗口更新，请重新打开后再保存');
    }
    const add = (e: Omit<Entry,'at'>) => t.history.push({...e, at:now});
    switch (a.type) {
      case 'delete': {
        const rows = db.prepare('SELECT blob_hash FROM work_sources WHERE task_id=?').all(t.id) as { blob_hash: string }[];
        for (const r of rows) if (r.blob_hash) store.scheduleBlobCleanup(r.blob_hash);
        db.prepare('DELETE FROM work_tasks WHERE id=?').run(t.id);
        return null;
      }
      case 'create':
      case 'attach':
        for (const f of files) {
          const name = field(f.name,255,true).replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_');
          const id = randomUUID();
          const { hash } = store.saveBlobDetailed(f.bytes);
          db.prepare('INSERT INTO work_sources (id, task_id, name, blob_hash, file_size) VALUES(?,?,?,?,?)')
            .run(id,t.id,name,hash,f.bytes.length);
          t.sources.push({ id,name,size:f.bytes.length });
        }
        break;
      case 'detach': {
        const row = db.prepare('SELECT blob_hash FROM work_sources WHERE id=? AND task_id=?').get(a.sourceId,t.id) as
          | { blob_hash: string }
          | undefined;
        if (row?.blob_hash) store.scheduleBlobCleanup(row.blob_hash);
        db.prepare('DELETE FROM work_sources WHERE id=? AND task_id=?').run(a.sourceId,t.id);
        t.sources = t.sources.filter(f => f.id !== a.sourceId);
        break;
      }
      case 'edit':
        Object.assign(t,readFields(db,a.fields));
        if (t.docId && db.prepare('SELECT 1 FROM documents WHERE id=? AND deleted_at IS NULL').get(t.docId)) {
          if (t.collectionId) {
            applyLibraryCommand(db, { type: 'link', collectionId: t.collectionId, documentIds: [t.docId] });
          } else if (t.projectId) {
            applyLibraryCommand(db, { type: 'linkProject', projectId: t.projectId, documentIds: [t.docId] });
          }
        }
        break;
      case 'log': {
        if (!['checkpoint','chat','handoff'].includes(a.kind)) throw Error('记录类型无效');
        if (a.phase && phases.includes(a.phase)) t.phase = a.phase;
        if (a.stepId && !openSteps(t).some(s => s.id===a.stepId)) throw Error('此步骤当前不可接力');
        const next = a.next === undefined ? undefined : field(a.next);
        if (next !== undefined && !a.stepId) t.next = next;
        const model = field(a.model,80,true);
        add({ kind:a.kind, text:field(a.text,1000000,true), model, ...(next !== undefined ? {next} : {}), ...(a.stepId ? {stepId:field(a.stepId,80)} : {}) });
        if (!a.keepModel && model !== '我' && a.kind !== 'handoff') t.model = model;
        break;
      }
      case 'plan': {
        if (t.started || t.finished) throw Error('执行中的编排已固定，请另存模板');
        t.plan = readPlan(a.plan);
        t.started = a.start === true;
        if (t.started) t.phase = '整理中';
        break;
      }
      case 'result': {
        if (t.finished) throw Error('此工作流已定稿');
        const current = openSteps(t).find(s => s.id === a.stepId);
        if ((openSteps(t).length || a.stepId) && !current) throw Error('请先完成前置步骤，不能重复提交');
        const model = field(a.model,80,true);
        const note = field(a.note);
        if (!file && !a.text?.trim()) {
          if (!current || !note) throw Error('请填写本步成果，或收录文档');
          add({ kind:'result', model, stepId:current.id, text:note });
        } else {
          if (files.length > 1 || (file && a.text?.trim())) throw Error('仅支持一份成果');
          if (!parsed) field(a.text,3000000,true);
          const contentText = parsed?.contentText ?? a.text!;
          const payload = { contentText, aiModel:model, note:note || current?.name || '收录成果', fileBuffer:file?.bytes,
            fileName:file?.name, fileExt:parsed?.fileExt, renderedHtml:parsed?.renderedHtml, mimeType:parsed?.mimeType,
            isBinary:parsed?.isBinary, collectionId:t.collectionId || undefined, projectId:t.projectId || undefined };
          const parentId = a.parentId || inputVersion(t,current) || undefined;
          if (t.docId) {
            const doc = store.getDocumentWithVersions(t.docId);
            const parent = doc?.versions.find(v => v.id === parentId);
            if (!doc || !parent) throw Error('基准版本已不可用，请恢复或选择其他版本');
            const cmp = compareText(parent.content_text,contentText);
            // Matching digits alone cannot rule out an operator or variable change.
            const needsReview = (current?.lockText && !cmp?.body) || (current?.lockMath && (!cmp?.numbers || !cmp.body));
            if (needsReview && a.confirmDifference !== true)
              throw Error('需要复核：提取的文字或数值有变化，或无法提取。请核对原件后再保存候选版本。');
            const v = store.addVersionToDocument({ ...payload, documentId:t.docId, parentVersionId:parent.id, setAsCurrent:false });
            t.versionId = v.id;
          } else {
            const doc = store.createDocumentWithVersion({ ...payload, title:t.title, status:'iterating' });
            t.docId = doc.docId;
            t.versionId = doc.verId;
          }
          add({ kind:'result', text:payload.note, model, ...(current ? {stepId:current.id} : {}), versionId:t.versionId, ...(parentId ? {parentId} : {}) });
        }
        t.model = model;
        t.phase = '整理中';
        break;
      }
      case 'finish': {
        if (!t.started || t.finished || openSteps(t).length || !t.docId) throw Error('请先完成每一步并收录文档');
        if (!store.updateDocument(t.docId,{status:'final',current_version_id:field(a.versionId,80,true),version_locked:true}))
          throw Error('无法定稿，请检查文档和版本');
        t.versionId = a.versionId;
        t.finished = true;
        add({ kind:'finish',model:'我',text:'已选定正式版',versionId:a.versionId });
        break;
      }
      default: throw Error('不支持的任务操作');
    }
    t.rev++;
    t.updated = now;
    db.prepare('UPDATE work_tasks SET rev=?, body=?, summary=?, updated=? WHERE id=?')
      .run(t.rev,JSON.stringify(t),JSON.stringify(summary(t)),now,t.id);
    return t;
  });
}
