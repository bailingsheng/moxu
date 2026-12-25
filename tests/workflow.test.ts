import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import { WorkbenchDatabase } from '../core/database';
import { changeWork, workTask, workIndex, sourceBytes, versionBytes } from '../core/workflow';
import { branches, inputVersion, handoffText, lastCheckpoint, openSteps, stepNext, studyPlan, type Task, type WorkAction, type TaskFields } from '../shared/workflow';

const fields:TaskFields = { title:'传热学', goal:'建立索引', decisions:'保留页码', model:'Gemini',
  next:'第五章', phase:'等待接力', collectionId:null, projectId:null };

function env(ctx:TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'moxu-task-'));
  let db = new WorkbenchDatabase(dir);
  ctx.after(()=>{db.close();fs.rmSync(dir,{recursive:true,force:true});});
  async function apply(t:Task|null, action:WorkAction, files:{name:string;bytes:Buffer}[]=[]) {
    return (await changeWork(db,{ id:t?.id || '',rev:t?.rev || 0, action },files))!;
  }
  return { db, apply, reopen(){db.close(); db=new WorkbenchDatabase(dir); return db;} };
}

test('legacy drafts and subsequent writes are iterating without rewriting versions or final documents',ctx=>{
  const app=env(ctx);
  const {docId,verId}=app.db.createDocumentWithVersion({contentText:'原样保存'});
  const final=app.db.createDocumentWithVersion({contentText:'成品',status:'final'});
  app.db.db.prepare("UPDATE documents SET status='draft' WHERE id=?").run(docId);
  app.db.db.exec("UPDATE meta SET value='6' WHERE key='schema_version'");
  const db=app.reopen();
  assert.equal(db.listDocuments({status:'iterating'})[0].id,docId);
  assert.equal(db.getDocumentWithVersions(docId)?.current_version_id,verId);
  assert.equal(db.getVersionById(verId)?.content_text,'原样保存');
  assert.equal(db.getDocumentWithVersions(final.docId)?.status,'final');
  db.createDocumentWithVersion({status:'draft',contentText:'旧客户端'});
  assert.equal(db.listDocuments({status:'iterating'}).length,2);
});

test('pre-output task survives reopen with conversation, checkpoint and file but no document',async ctx=>{
  const app=env(ctx);
  const a=await app.apply(null,{type:'create',fields,chat:'原始对话'},[{name:'讲义.pdf',bytes:Buffer.from('source')}]);
  const b=await app.apply(a,{type:'log',kind:'checkpoint',model:'我',text:'提取了考点'});
  await assert.rejects(app.apply(a,{type:'edit',fields}),/其他窗口/);
  const db=app.reopen();
  assert.equal(db.listDocuments().length,0);
  assert.deepEqual(workTask(db.db,a.id),b);
  assert.equal(workIndex(db.db).tasks[0].chats,1);
  const source=b.sources[0].id;
  assert.equal(Buffer.from(sourceBytes(db,source)).toString(),'source');
  const prompt=handoffText(b,undefined,b.next,[b.history[1]],[],[],true,true);
  assert.match(prompt,/提取了考点/);
  assert.doesNotMatch(prompt,/原始对话|讲义.pdf/);
  const c=await app.apply(b,{type:'result',note:'草拟',text:'输出',model:'Claude'});
  assert.equal(db.getDocumentWithVersions(c.docId!)?.status,'iterating');
  assert.equal(c.history.length,3);
  await app.apply(c,{type:'delete'});
  assert.throws(()=>sourceBytes(db,source));
  assert.equal(db.listDocuments().length,1);
});

test('parallel branches gate merge, checks reject changed text, manual finalization locks chosen candidate',async ctx=>{
  const {db,apply}=env(ctx);
  const plan=studyPlan();
  let t=await apply(null,{type:'create',fields});
  t=await apply(t,{type:'plan',plan,start:true});
  const finish=(s:string,text?:string)=>apply(t,{type:'result',stepId:s,model:'测试',note:'记录 '+s,text});
  const [a,b,c,d,e]=plan.flat().map(s=>s.id);
  assert.equal(openSteps(t).length,2);
  await assert.rejects(finish(c,'过早写入'));
  t=await finish(b);
  await assert.rejects(finish(b));
  t=await finish(a);
  assert.equal(db.listDocuments().length,0);
  assert.equal(branches(t,plan[1][0]).length,2);
  t=await finish(c,'结果 300 K');
  const first=t.versionId!;
  assert.equal(inputVersion(t,plan[2][0]),first);
  await assert.rejects(finish(d,'结果 200 K'),/需要复核/);
  assert.equal(db.getDocumentWithVersions(t.docId!)?.versions.length,1);
  t=await finish(d,'结果  300 K');
  const second=t.versionId!;
  assert.equal(db.getVersionById(second)?.parent_version_id,first);
  assert.equal(db.getDocumentWithVersions(t.docId!)?.current_version_id,first);
  await assert.rejects(apply(t,{type:'finish',versionId:second}));
  t=await finish(e);
  await assert.rejects(apply(t,{type:'finish',versionId:'missing'}));
  t=await apply(t,{type:'finish',versionId:second});
  const doc=db.getDocumentWithVersions(t.docId!)!;
  assert.equal(doc.current_version_id,second);
  assert.equal(doc.version_locked,1);
  assert.equal(doc.status,'final');
  assert.equal(workIndex(db.db).tasks[0].done,6);
  await assert.rejects(finish(d));
});

test('templates hold configuration only and capture links the chosen collection atomically',async ctx=>{
  const {db,apply}=env(ctx);
  const plan=studyPlan();
  await apply(null,{type:'template',name:'复习',plan});
  assert.deepEqual(workIndex(db.db).templates[0].plan,plan);
  await assert.rejects(apply(null,{type:'template',name:'错误',plan:[[plan[0][0],plan[0][0]]]}));
  const collectionId=db.changeLibrary({type:'save',kind:'collection',name:'第一章',color:'',description:''}).id;
  const a=await apply(null,{type:'create',fields:{...fields,collectionId}});
  const b=await apply(a,{type:'result',note:'上传',model:'AI'},[{name:'新文档.md',bytes:Buffer.from('# 标题')}]);
  assert.equal(db.getLibrary().members[0].document_id,b.docId);
  assert.equal(db.getVersionById(b.versionId!)?.file_name,'新文档.md');
  const c=await apply(null,{type:'create',fields,docId:b.docId!,versionId:b.versionId!});
  assert.equal(c.versionId,b.versionId);
  assert.equal(db.listDocuments().length,1);
});

test('handoff can change models and resume one parallel branch without sharing the other checkpoint',async ctx=>{
  const {apply}=env(ctx);
  const plan=studyPlan();
  const [a,b]=plan[0];
  let t=await apply(null,{type:'create',fields});
  t=await apply(t,{type:'plan',plan,start:true});
  t=await apply(t,{type:'log',kind:'checkpoint',stepId:a.id,model:a.model,text:'已看完第二章',next:'从第三章开始'});
  t=await apply(t,{type:'log',kind:'checkpoint',stepId:b.id,model:b.model,text:'已整理例题',next:'撤掉旧例题'});
  const check=lastCheckpoint(t,a)!;
  assert.equal(check.next,'从第三章开始');
  assert.equal(t.next,fields.next);
  const prompt=handoffText(t,a,check.next!,[check],[],[],false,false,'DeepSeek');
  assert.match(prompt,/提取考点 · DeepSeek/);
  assert.match(prompt,/从第三章开始/);
  assert.ok(prompt.includes(a.goal));
  assert.doesNotMatch(prompt,/旧例题|建立索引|页码/);
  await assert.rejects(apply(t,{type:'log',kind:'handoff',model:'我',text:'提前接力',stepId:plan[1][0].id}));
  assert.equal(openSteps(t).length,2);
});

test('formula lock asks for review on operator changes even with identical numbers',async ctx=>{
  const {db,apply}=env(ctx);
  const {docId,verId}=db.createDocumentWithVersion({contentText:'Q = a × b × 10'});
  const step={...studyPlan()[2][0],lockText:false,lockMath:true};
  const t=await apply(null,{type:'create',fields,docId,versionId:verId});
  const run=await apply(t,{type:'plan',plan:[[step]],start:true});
  const action={type:'result',model:'AI',note:'符号变化',stepId:step.id,text:'Q = a ÷ b × 10'} as const;
  await assert.rejects(apply(run,action),/需要复核/);
  const done=await apply(run,{...action,confirmDifference:true});
  assert.equal(db.getDocumentWithVersions(docId)?.current_version_id,verId);
  assert.notEqual(done.versionId,verId);
});

test('notes-only workflow can collect a first version before finalization and excludes trashed files from handoff',async ctx=>{
  const {db,apply}=env(ctx);
  const step=studyPlan()[0][0];
  let t=await apply(null,{type:'create',fields});
  t=await apply(t,{type:'plan',plan:[[step]],start:true});
  t=await apply(t,{type:'result',stepId:step.id,note:'目录已定',model:'我'});
  assert.equal(t.docId,null);
  await assert.rejects(apply(t,{type:'finish',versionId:'missing'}));
  const text='    保留缩进\n';
  t=await apply(t,{type:'result',text,note:'成文',model:'AI'});
  assert.equal(Buffer.from(versionBytes(db,t.versionId!)).toString(),text);
  await apply(t,{type:'finish',versionId:t.versionId!});
  assert.ok(db.deleteDocument(t.docId!));
  assert.throws(()=>versionBytes(db,t.versionId!),/回收站/);
});

test('project-only workflow task without collection automatically links generated document into project_documents', async ctx => {
  const { db, apply } = env(ctx);
  const projectId = db.changeLibrary({ type: 'save', kind: 'project', name: '传热学期末复习', description: '', color: '' }).id;
  const t = await apply(null, { type: 'create', fields: { ...fields, projectId, collectionId: null } });
  const produced = await apply(t, { type: 'result', text: '# 第一章导热总结', note: '生成初稿', model: 'Claude' });
  assert.ok(produced.docId);

  const lib = db.getLibrary();
  assert.equal(lib.projectMembers.length, 1);
  assert.equal(lib.projectMembers[0].project_id, projectId);
  assert.equal(lib.projectMembers[0].document_id, produced.docId);

  // Soft deleting hides project membership; restoring brings it back cleanly
  assert.ok(db.deleteDocument(produced.docId!));
  assert.equal(db.getLibrary().projectMembers.length, 0);
  assert.ok(db.restoreDocument(produced.docId!));
  assert.equal(db.getLibrary().projectMembers.length, 1);

  // Supports many-to-many across multiple projects without overwriting
  const projectB = db.changeLibrary({ type: 'save', kind: 'project', name: '毕业论文', description: '', color: '' }).id;
  db.changeLibrary({ type: 'linkProject', projectId: projectB, documentIds: [produced.docId!] });
  assert.equal(db.getLibrary().projectMembers.length, 2);
});

test('P1 #6: v9 migration idempotently backfills historical project-only tasks into project_documents once', async (ctx) => {
  const app = env(ctx);
  const projectId = app.db.changeLibrary({ type: 'save', kind: 'project', name: '历史项目', description: '', color: '' }).id;
  const t = await app.apply(null, { type: 'create', fields: { ...fields, projectId, collectionId: null } });
  const produced = await app.apply(t, { type: 'result', text: '旧版本生成的正文', note: 'v1', model: 'Claude' });
  assert.ok(produced.docId);

  // Simulate pre-v9 state: remove project_documents link and downgrade schema_version to 8
  app.db.db.prepare('DELETE FROM project_documents WHERE project_id = ? AND document_id = ?').run(projectId, produced.docId);
  app.db.db.exec("UPDATE meta SET value = '8' WHERE key = 'schema_version'");
  assert.equal(app.db.getLibrary().projectMembers.length, 0);

  // Reopen triggers one-time v9 backfill
  let db = app.reopen();
  assert.equal(db.getLibrary().projectMembers.length, 1);
  assert.equal(db.getLibrary().projectMembers[0].document_id, produced.docId);

  // If user later manually unlinks it, reopening again MUST NOT re-add it!
  db.changeLibrary({ type: 'unlinkProject', projectId, documentIds: [produced.docId!] });
  assert.equal(db.getLibrary().projectMembers.length, 0);
  db = app.reopen();
  assert.equal(db.getLibrary().projectMembers.length, 0);
});

test('P2 #7: moving a collection between projects updates workIndex and task body so task only appears in new project', async (ctx) => {
  const app = env(ctx);
  const projA = app.db.changeLibrary({ type: 'save', kind: 'project', name: '项目 A', description: '', color: '' }).id;
  const projB = app.db.changeLibrary({ type: 'save', kind: 'project', name: '项目 B', description: '', color: '' }).id;
  const col = app.db.changeLibrary({
    type: 'save',
    kind: 'collection',
    name: '可移动资料集',
    projectId: projA,
    description: '',
    color: '',
  }).id;

  const task = await app.apply(null, { type: 'create', fields: { ...fields, projectId: projA, collectionId: col } });
  assert.equal(workIndex(app.db.db).tasks[0].projectId, projA);

  // Move collection from Project A -> Project B
  app.db.changeLibrary({
    type: 'save',
    kind: 'collection',
    id: col,
    name: '可移动资料集',
    projectId: projB,
    description: '',
    color: '',
  });

  // Immediately after move (before restart): index & detail both show Project B only
  assert.equal(workIndex(app.db.db).tasks[0].projectId, projB);
  assert.equal(workTask(app.db.db, task.id).projectId, projB);

  // After reopen: still strictly Project B only
  const db = app.reopen();
  assert.equal(workIndex(db.db).tasks[0].projectId, projB);
  assert.equal(workTask(db.db, task.id).projectId, projB);
});

test('R2 P1 #3: pure checkpoint/chat log preserves concurrently updated next/phase/model and rejects stale revisions', async (ctx) => {
  const { apply } = env(ctx);
  const t0 = await apply(null, {
    type: 'create',
    fields: { ...fields, model: 'Gemini', phase: '待开始', next: '阅读第一章' },
  });

  // Tab B edits next, phase, and model concurrently -> rev advances from 1 to 2
  const t1 = await apply(t0, {
    type: 'edit',
    fields: { ...fields, model: 'Claude', phase: '等待接力', next: '乙更新为第三章例题' },
  });
  assert.equal(t1.rev, t0.rev + 1);

  // Tab A submits using pinned stale rev 0 -> MUST reject with conflict instead of overwriting Tab B!
  await assert.rejects(
    apply(t0, {
      type: 'log',
      kind: 'checkpoint',
      model: 'Gemini',
      keepModel: true,
      text: '甲整理的进度正文',
    }),
    /其他窗口更新/
  );

  // After syncing latest rev 1, a pure checkpoint log (phase/next omitted, keepModel=true) preserves Tab B's next/phase/model!
  const t2 = await apply(t1, {
    type: 'log',
    kind: 'checkpoint',
    model: 'Gemini',
    keepModel: true,
    text: '甲整理的进度正文',
  });
  assert.equal(t2.next, '乙更新为第三章例题');
  assert.equal(t2.phase, '等待接力');
  assert.equal(t2.model, 'Claude');
  assert.equal(t2.history.at(-1)?.text, '甲整理的进度正文');

  // Same for chat paste log: pure chat append preserves task fields
  const t3 = await apply(t2, {
    type: 'log',
    kind: 'chat',
    model: 'DeepSeek',
    keepModel: true,
    text: '一段粘贴的对话记录',
  });
  assert.equal(t3.next, '乙更新为第三章例题');
  assert.equal(t3.phase, '等待接力');
  assert.equal(t3.model, 'Claude');
  assert.equal(t3.history.at(-1)?.kind, 'chat');

  // Step-scoped checkpoint records step-specific next without mutating task-level next or model when keepModel=true
  const plan = studyPlan();
  const started = await apply(t3, { type: 'plan', plan, start: true });
  const step0 = plan[0][0];
  const t4 = await apply(started, {
    type: 'log',
    kind: 'checkpoint',
    stepId: step0.id,
    model: step0.model,
    keepModel: true,
    text: '步骤内进展',
    next: '步骤专属下一步',
  });
  assert.equal(t4.next, '乙更新为第三章例题');
  assert.equal(t4.model, 'Claude');
  assert.equal(lastCheckpoint(t4, step0)?.next, '步骤专属下一步');
});

test('R3 P1 #4: stepNext preserves prior step next across untouched appends, respects explicit clear, and isolates parallel branches', async (ctx) => {
  const { apply } = env(ctx);
  const plan = studyPlan();
  const [branchA, branchB] = plan[0];
  branchA.goal = '通读全书';
  branchB.goal = '整理例题';

  let t = await apply(null, { type: 'create', fields: { ...fields, next: '全局下一步' } });
  t = await apply(t, { type: 'plan', plan, start: true });

  // Initially falls back to each step's blueprint goal
  assert.equal(stepNext(t, branchA), '通读全书');
  assert.equal(stepNext(t, branchB), '整理例题');
  assert.equal(stepNext(t, undefined), '全局下一步');

  // Checkpoint #1 on branchA sets custom step next
  t = await apply(t, {
    type: 'log',
    kind: 'checkpoint',
    stepId: branchA.id,
    model: branchA.model,
    keepModel: true,
    text: '已检查前六章',
    next: '核对第七章例题',
  });
  assert.equal(stepNext(t, branchA), '核对第七章例题');
  assert.equal(stepNext(t, branchB), '整理例题');
  assert.equal(t.next, '全局下一步');

  // Checkpoint #2 and #3 on branchA omit `next` (user only typed progress text) -> MUST preserve '核对第七章例题'
  t = await apply(t, {
    type: 'log',
    kind: 'checkpoint',
    stepId: branchA.id,
    model: branchA.model,
    keepModel: true,
    text: '补充了一条页码说明',
  });
  t = await apply(t, {
    type: 'log',
    kind: 'checkpoint',
    stepId: branchA.id,
    model: branchA.model,
    keepModel: true,
    text: '再次补充公式勘误',
  });
  assert.equal(stepNext(t, branchA), '核对第七章例题');
  assert.equal(stepNext(t, branchB), '整理例题');

  // Parallel branchB sets its own next without affecting branchA or global t.next
  t = await apply(t, {
    type: 'log',
    kind: 'checkpoint',
    stepId: branchB.id,
    model: branchB.model,
    keepModel: true,
    text: '整理完前三章例题',
    next: '继续第四章例题',
  });
  assert.equal(stepNext(t, branchA), '核对第七章例题');
  assert.equal(stepNext(t, branchB), '继续第四章例题');
  assert.equal(t.next, '全局下一步');

  // Explicitly clearing branchA's next (`next: ''`) is distinct from untouched (`undefined`) -> resolves to ''
  t = await apply(t, {
    type: 'log',
    kind: 'checkpoint',
    stepId: branchA.id,
    model: branchA.model,
    keepModel: true,
    text: '清空本步下一步',
    next: '',
  });
  assert.equal(stepNext(t, branchA), '');
  assert.equal(stepNext(t, branchB), '继续第四章例题');

  // Subsequent untouched checkpoint on branchA keeps '' instead of resurrecting '核对第七章例题' or '通读全书'
  t = await apply(t, {
    type: 'log',
    kind: 'checkpoint',
    stepId: branchA.id,
    model: branchA.model,
    keepModel: true,
    text: '仅记录状态',
  });
  assert.equal(stepNext(t, branchA), '');
});
