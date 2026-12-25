import React, { useEffect, useRef, useState } from 'react';
import {
  phases,
  openSteps,
  stepNext,
  studyPlan,
  inputVersion,
  step,
  type Task,
  type TaskFields,
  type WorkIndex,
  type Step,
} from '../../shared/workflow';
import type { AppLocale } from '../types';
import { useLibrary, collectionTitle } from '../library';
import { Field, Modal, useTask, type Save, type Dialog } from './ui';
import type { WorkSeed } from './WorkArea';
import { Handoff } from './Handoff';

const PHASE_EN: Record<TaskFields['phase'], string> = {
  待开始: 'Not Started',
  讨论中: 'Discussing',
  整理中: 'In Progress',
  等待接力: 'Waiting Handoff',
};

export function EditTask({
  task,
  paste,
  locale = 'zh-CN',
  showProjects = true,
  seed = {},
  files = [],
  index,
  flow,
  save,
  close,
}: {
  task?: Task;
  paste?: boolean;
  locale?: AppLocale;
  showProjects?: boolean;
  seed?: WorkSeed;
  files?: File[];
  index: WorkIndex;
  flow?: boolean;
  save: Save;
  close: () => void;
}) {
  const isEn = locale === 'en';
  const { data } = useLibrary();
  const [fields, set] = useState<TaskFields>({
    title: task?.title || seed.title || '',
    model: task?.model || seed.model || 'Gemini',
    goal: task?.goal || '',
    decisions: task?.decisions || '',
    next: task?.next || '',
    projectId: task?.projectId || seed.projectId || null,
    collectionId: task?.collectionId || seed.collectionId || null,
    phase: task?.phase || (paste ? '等待接力' : '待开始'),
  });
  const baseRev = useRef<number | undefined>(task?.rev);
  const edited = useRef(false);
  const [remoteChanged, setRemoteChanged] = useState(false);
  const [errorResetKey, setErrorResetKey] = useState(0);

  // Sync incoming remote updates only while the form is untouched; if already edited,
  // keep local inputs AND keep the pinned baseRev so saving cannot silently overwrite another window.
  useEffect(() => {
    if (!task) return;
    if (baseRev.current === undefined) {
      baseRev.current = task.rev;
      return;
    }
    if (task.rev <= baseRev.current) return;
    if (!edited.current) {
      baseRev.current = task.rev;
      setErrorResetKey((k) => k + 1);
      set({
        title: task.title,
        model: task.model,
        goal: task.goal,
        decisions: task.decisions,
        next: task.next,
        projectId: task.projectId,
        collectionId: task.collectionId,
        phase: task.phase,
      });
    } else {
      setRemoteChanged(true);
    }
  }, [task]);

  const [chat, write] = useState('');
  const [sources, attach] = useState(files);
  const [template, choose] = useState(seed.templateId || 'study');
  const patch = (p: Partial<TaskFields>) => {
    edited.current = true;
    set((f) => ({ ...f, ...p }));
  };
  const text = (key: 'goal' | 'next' | 'decisions', label: string, hint: string) => (
    <Field label={label}>
      <textarea
        rows={2}
        placeholder={hint}
        className="textarea"
        value={fields[key]}
        onChange={(e) => patch({ [key]: e.target.value })}
      />
    </Field>
  );

  const modalTitle = task
    ? isEn ? 'Edit Task' : '编辑任务'
    : paste
      ? isEn ? 'Paste Chat into Draft Task' : '粘贴对话，建立草稿'
      : flow
        ? isEn ? 'New Workflow' : '新建工作流'
        : isEn ? 'New Draft Task' : '新建草稿';

  const okLabel = task
    ? isEn ? 'Save' : '保存'
    : flow
      ? isEn ? 'Open Blueprint' : '进入编排'
      : isEn ? 'Create Task' : '创建草稿';

  // Creating navigates to the task. Only cancellation should return to the list.
  return (
    <Modal
      locale={locale}
      closeOnSuccess={!!task}
      errorResetKey={errorResetKey}
      title={modalTitle}
      close={close}
      ok={okLabel}
      submit={async () => {
        if (task) {
          await save({ type: 'edit', fields }, [], baseRev.current);
        } else {
          const plan = !flow
            ? undefined
            : template === 'study'
              ? studyPlan(isEn)
              : template === 'empty'
                ? [[step(isEn ? 'Organize Sources' : '整理资料')]]
                : index.templates.find((t) => t.id === template)?.plan;
          await save({ type: 'create', fields, chat, docId: seed.docId, versionId: seed.versionId, plan }, sources);
        }
      }}
    >
      {remoteChanged && task && (
        <div className="wk-error" role="alert" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <span>
            {isEn
              ? 'This task was updated in another window. Your local edits are preserved; reload latest before saving.'
              : '此任务已在其他窗口更新，当前保留了你的未保存输入。直接保存将被拦截，避免覆盖对方修改。'}
          </span>
          <button
            type="button"
            className="btn-outline"
            onClick={() => {
              edited.current = false;
              baseRev.current = task.rev;
              setRemoteChanged(false);
              setErrorResetKey((k) => k + 1);
              set({
                title: task.title,
                model: task.model,
                goal: task.goal,
                decisions: task.decisions,
                next: task.next,
                projectId: task.projectId,
                collectionId: task.collectionId,
                phase: task.phase,
              });
            }}
          >
            {isEn ? 'Reload Latest' : '加载最新'}
          </button>
        </div>
      )}
      <Field label={isEn ? 'Task Name' : '任务名称'}>
        <input
          autoFocus
          className="input"
          required
          maxLength={160}
          value={fields.title}
          placeholder={isEn ? 'e.g. Heat Transfer Final Review' : '例如，传热学复习资料整理'}
          onChange={(e) => patch({ title: e.target.value })}
        />
      </Field>
      <div className="wk-fields">
        <Field label={isEn ? 'AI Source' : '来源 AI'}>
          <input
            className="input"
            required
            list="wk-models"
            value={fields.model}
            onChange={(e) => patch({ model: e.target.value })}
          />
        </Field>
        {flow && !task ? (
          <Field label={isEn ? 'Workflow Template' : '工作流模板'}>
            <select className="select" value={template} onChange={(e) => choose(e.target.value)}>
              <option value="study">{isEn ? 'Exam Review · Parallel Analysis' : '期末复习 · 并行分析'}</option>
              <option value="empty">{isEn ? 'Start from Single Step' : '从一个步骤开始'}</option>
              {index.templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <Field label={isEn ? 'Status' : '当前进度'}>
            <select
              className="select"
              value={fields.phase}
              onChange={(e) => patch({ phase: e.target.value as TaskFields['phase'] })}
            >
              {phases.map((p) => (
                <option key={p} value={p}>
                  {isEn ? PHASE_EN[p] : p}
                </option>
              ))}
            </select>
          </Field>
        )}
      </div>
      {showProjects && (
        <Field label={isEn ? 'Project or Collection' : '所属项目或资料集'}>
          <select
            className="select"
            value={fields.collectionId ? 'c' + fields.collectionId : fields.projectId ? 'p' + fields.projectId : ''}
            onChange={(e) => {
              const v = e.target.value;
              patch({
                collectionId: v.startsWith('c') ? v.slice(1) : null,
                projectId: v.startsWith('p') ? v.slice(1) : null,
              });
            }}
          >
            <option value="">{isEn ? 'Standalone Task' : '独立任务'}</option>
            {data.projects.map((p) => (
              <option key={p.id} value={'p' + p.id}>
                {p.name}
              </option>
            ))}
            {data.collections.map((c) => (
              <option key={c.id} value={'c' + c.id}>
                {collectionTitle(c, data)}
              </option>
            ))}
          </select>
        </Field>
      )}
      {paste && (
        <Field label={isEn ? 'Existing Conversation' : '已有对话'}>
          <textarea
            className="textarea"
            rows={5}
            value={chat}
            required
            onChange={(e) => write(e.target.value)}
            placeholder={isEn ? 'Paste chat transcript here to save inside this task.' : '粘贴已有的聊天记录，原文保存在任务里。'}
          />
        </Field>
      )}
      {text('goal', isEn ? 'Goal / Requirements' : '原始需求', isEn ? 'What should AI accomplish?' : 'AI 要完成什么？')}
      {text('decisions', isEn ? 'Confirmed Decisions' : '已确认的方案', isEn ? 'One item per line. Optional.' : '每行一条。可以稍后补充。')}
      {text('next', isEn ? 'Next Step' : '下一步', isEn ? 'Where to continue next?' : '接下来从哪里继续？')}
      {!task && (
        <Field
          label={
            (isEn ? 'Source Files (optional, max 35 MB each)' : '原始资料（可选，每份不超过 35 MB）') +
            (sources.length ? (isEn ? ` · ${sources.length} selected` : ' · 已选 ' + sources.length + ' 份') : '')
          }
        >
          <input type="file" multiple onChange={(e) => attach(Array.from(e.target.files || []))} />
        </Field>
      )}
    </Modal>
  );
}

function Result({ s }: { s?: Step }) {
  const { task: t, save, doc, dialog, openDoc, toast, locale } = useTask();
  const isEn = locale === 'en';
  const [type, select] = useState(s?.format === '进度记录' ? 'note' : s && s.format !== 'Markdown' ? 'file' : 'text');
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [model, setModel] = useState(s?.model || t.model);
  const [file, upload] = useState<File>();
  const [parent, choose] = useState(inputVersion(t, s) || '');
  const [confirmed, confirm] = useState(false);
  const [warning, warn] = useState(false);
  return (
    <Modal
      locale={locale}
      title={
        s
          ? (isEn ? 'Record Output · ' : '收录成果 · ') + s.name
          : t.docId
            ? isEn ? 'Save Candidate Version' : '收录候选版本'
            : isEn ? 'Capture First Version' : '收录第一版'
      }
      close={() => dialog(null)}
      ok={
        type === 'note'
          ? isEn ? 'Save & Complete Step' : '保存并完成本步'
          : t.docId
            ? isEn ? 'Save Candidate' : '保存候选版本'
            : isEn ? 'Capture v1' : '收录第一版'
      }
      disabled={warning && !confirmed}
      submit={async () => {
        if (type === 'file' && !file) throw Error(isEn ? 'Select an output file' : '请选择成果文件');
        if (type === 'text' && !text.trim()) throw Error(isEn ? 'Enter text content' : '请填写正文');
        try {
          const saved = await save(
            {
              type: 'result',
              stepId: s?.id,
              note,
              model,
              text: type === 'text' ? text : undefined,
              parentId: parent || undefined,
              confirmDifference: confirmed,
            },
            type === 'file' && file ? [file] : []
          );
          toast(
            type === 'note'
              ? isEn ? 'Step output saved' : '已保存步骤成果'
              : t.docId
                ? isEn ? 'Candidate version saved (official version unchanged)' : '候选版本已保存，正式版未改变'
                : isEn ? 'Document created — moved to In Progress' : '已转入迭代中'
          );
          if (saved && !s && saved.docId && !t.started) openDoc(saved.docId, saved.versionId || undefined);
        } catch (e) {
          if (e instanceof Error && e.message.includes('需要复核')) warn(true);
          throw e;
        }
      }}
    >
      <div className="wk-fields">
        <Field label={isEn ? 'Output Type' : '成果形式'}>
          <select
            value={type}
            className="select"
            onChange={(e) => {
              select(e.target.value);
              warn(false);
              confirm(false);
            }}
          >
            {s && <option value="note">{isEn ? 'Summary note only (no document)' : '仅记录结论，不生成文档'}</option>}
            <option value="text">{isEn ? 'Paste text' : '粘贴正文'}</option>
            <option value="file">{isEn ? 'Upload file' : '上传文件'}</option>
          </select>
        </Field>
        <Field label={isEn ? 'Completed By' : '完成者'}>
          <input className="input" list="wk-models" required value={model} onChange={(e) => setModel(e.target.value)} />
        </Field>
      </div>
      {type !== 'note' && t.docId && (
        <Field label={isEn ? 'Base Version (original kept)' : '基准版本（保留原件）'}>
          <select
            className="select"
            required
            value={parent}
            onChange={(e) => {
              choose(e.target.value);
              confirm(false);
            }}
          >
            <option value="">{isEn ? 'Select base version' : '选择基准版本'}</option>
            {doc?.versions.map((v) => (
              <option key={v.id} value={v.id}>
                {v.version_label} · {v.ai_model} · {v.file_name}
              </option>
            ))}
          </select>
        </Field>
      )}
      {type === 'text' && (
        <Field label={isEn ? 'Full Content' : '完整正文'}>
          <textarea
            className="textarea"
            required
            rows={9}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              confirm(false);
            }}
          />
        </Field>
      )}
      {type === 'file' && (
        <Field label={isEn ? 'Output File' : '成果文件'}>
          <input
            type="file"
            required
            onChange={(e) => {
              upload(e.target.files?.[0]);
              confirm(false);
            }}
          />
        </Field>
      )}
      <Field label={type === 'note' ? (isEn ? 'Step Summary' : '本步成果（后续接力可引用）') : isEn ? 'Change Note (optional)' : '修改说明（可选）'}>
        <textarea className="textarea" required={type === 'note'} rows={type === 'note' ? 8 : 2} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      {warning && (
        <label className="wk-check">
          <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />
          {isEn ? 'I verified the differences; save as candidate version' : '我已核对差异，保留为候选版本'}
        </label>
      )}
    </Modal>
  );
}

function LogDialog({ kind, initialStep }: { kind: 'chat' | 'checkpoint'; initialStep?: Step }) {
  const { task: t, save, dialog, toast, locale } = useTask();
  const isEn = locale === 'en';
  const chat = kind === 'chat';
  const active = openSteps(t);
  const initial = initialStep || (active.length === 1 ? active[0] : undefined);
  const [stepId, setStepId] = useState(initial?.id || '');
  const [model, who] = useState(initial?.model || t.model);
  const [text, write] = useState('');
  const [phase, select] = useState(t.phase);
  const [next, change] = useState(() => stepNext(t, initial));

  // Pin the revision opened with, and track which task-level fields the user actively edited
  // so pure log appends never silently revert another window's updated phase/next/model.
  const baseRev = useRef(t.rev);
  const modelEdited = useRef(false);
  const phaseEdited = useRef(false);
  const nextEdited = useRef(false);
  const [remoteChanged, setRemoteChanged] = useState(false);
  const [errorResetKey, setErrorResetKey] = useState(0);

  useEffect(() => {
    if (t.rev <= baseRev.current) return;
    const latestActive = openSteps(t);
    const currentStep = stepId ? latestActive.find((s) => s.id === stepId) : undefined;
    const stepStillOpen = !stepId || !!currentStep;
    const anyFieldEdited = modelEdited.current || phaseEdited.current || nextEdited.current;

    if (!stepStillOpen) {
      setRemoteChanged(true);
      return;
    }

    if (!anyFieldEdited) {
      baseRev.current = t.rev;
      select(t.phase);
      change(stepNext(t, currentStep));
      who(currentStep?.model || t.model);
      setRemoteChanged(false);
      setErrorResetKey((k) => k + 1);
    } else {
      setRemoteChanged(true);
    }
  }, [t, stepId]);

  const close = () => dialog(null);
  const prompt = isEn
    ? 'Summarize our current task into a structured handoff checkpoint for another AI: original goal & constraints, reviewed sources with citations, confirmed decisions, completed work, open issues, and concrete next steps. Keep exact figures, formulas, and page numbers.'
    : '请把本次任务整理成可供另一个 AI 直接接手的进度记录。列出原始目标和限制、已读资料及出处、已确认方案、已完成的工作、尚未解决的问题，以及下一步具体要做什么。保留重要数据、公式和页码，标明不确定的部分。若还没有产出文档，请明确说明。';

  return (
    <Modal
      locale={locale}
      errorResetKey={errorResetKey}
      title={chat ? (isEn ? 'Paste Chat' : '粘贴对话') : isEn ? 'Save Checkpoint' : '保存进度'}
      ok={isEn ? 'Save' : '保存'}
      close={close}
      submit={async () => {
        await save(
          {
            type: 'log',
            kind,
            text,
            model,
            keepModel: !modelEdited.current,
            phase: phaseEdited.current ? phase : undefined,
            next: nextEdited.current ? next : undefined,
            stepId: stepId || undefined,
          },
          [],
          baseRev.current
        );
        toast(chat ? (isEn ? 'Chat saved' : '已保存对话') : isEn ? 'Checkpoint archived' : '进度已存档');
      }}
    >
      {remoteChanged && (
        <div
          className="wk-error"
          role="alert"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}
        >
          <span>
            {isEn
              ? 'This task changed in another window. Your drafted text is preserved; sync latest task fields before saving.'
              : '此任务已在其他窗口更新，当前保留了你的正文与输入。直接保存将被拦截，避免覆盖对方修改。'}
          </span>
          <button
            type="button"
            className="btn-outline"
            onClick={() => {
              const latestActive = openSteps(t);
              const existingStep = stepId ? latestActive.find((s) => s.id === stepId) : undefined;
              const nextStep = existingStep || (latestActive.length === 1 ? latestActive[0] : undefined);
              setStepId(nextStep?.id || '');
              who(nextStep?.model || t.model);
              select(t.phase);
              change(stepNext(t, nextStep));
              modelEdited.current = false;
              phaseEdited.current = false;
              nextEdited.current = false;
              baseRev.current = t.rev;
              setRemoteChanged(false);
              setErrorResetKey((k) => k + 1);
            }}
          >
            {isEn ? 'Sync Latest (Keep Text)' : '同步最新字段（保留正文）'}
          </button>
        </div>
      )}
      {!!active.length && (
        <Field label={isEn ? 'Scope' : '记录归属'}>
          <select
            className="select"
            value={stepId}
            onChange={(e) => {
              const selected = active.find((s) => s.id === e.target.value);
              const oldStep = active.find((s) => s.id === stepId);
              if (!nextEdited.current || next === stepNext(t, oldStep)) {
                change(stepNext(t, selected));
                nextEdited.current = false;
              }
              setStepId(e.target.value);
              if (!modelEdited.current) {
                who(selected?.model || t.model);
              }
            }}
          >
            <option value="">{isEn ? 'Entire Task' : '整个任务'}</option>
            {active.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · {s.model}
              </option>
            ))}
          </select>
        </Field>
      )}
      <div className="wk-fields">
        <Field label={isEn ? 'Source AI' : '记录来源'}>
          <input
            className="input"
            list="wk-models"
            required
            value={model}
            onChange={(e) => {
              modelEdited.current = true;
              who(e.target.value);
            }}
          />
        </Field>
        <Field label={isEn ? 'Status' : '进度'}>
          <select
            className="select"
            value={phase}
            onChange={(e) => {
              phaseEdited.current = true;
              select(e.target.value as TaskFields['phase']);
            }}
          >
            {phases.map((p) => (
              <option key={p} value={p}>
                {isEn ? PHASE_EN[p] : p}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {!chat && (
        <details className="wk-checkpoint">
          <summary>{isEn ? 'Prompt current AI to summarize progress' : '让当前 AI 帮我整理进度'}</summary>
          <p>{prompt}</p>
          <button
            type="button"
            className="btn-outline"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(prompt);
                toast(isEn ? 'Prompt copied — paste the reply below' : '已复制指令，拿到回复后粘贴到下方');
              } catch {
                toast(isEn ? 'Select and copy the prompt above' : '请选中上方指令手动复制');
              }
            }}
          >
            {isEn ? 'Copy Prompt' : '复制存档指令'}
          </button>
        </details>
      )}
      <Field label={chat ? (isEn ? 'Chat Transcript' : '对话原文') : isEn ? 'Completed Work & Open Issues' : '已完成的工作和未解决的问题'}>
        <textarea className="textarea" rows={7} autoFocus required value={text} onChange={(e) => write(e.target.value)} />
      </Field>
      <Field label={isEn ? 'Next Step' : '下一步'}>
        <textarea
          className="textarea"
          rows={2}
          value={next}
          onChange={(e) => {
            nextEdited.current = true;
            change(e.target.value);
          }}
        />
      </Field>
    </Modal>
  );
}

export function TaskDialogs({ modal: d }: { modal: Dialog }) {
  const { task: t, doc, save, dialog, toast, index, locale, showProjects } = useTask();
  const isEn = locale === 'en';
  const [version, pick] = useState(t.versionId || '');
  const close = () => dialog(null);
  if (d.type === 'edit') {
    return <EditTask task={t} locale={locale} showProjects={showProjects} index={index} save={save} close={close} />;
  }
  if (d.type === 'result') return <Result s={d.step} />;
  if (d.type === 'hand') return <Handoff key={d.step?.id || 'task'} step={d.step} />;
  if (d.type === 'finish') {
    return (
      <Modal
        locale={locale}
        title={isEn ? 'Manual Finalization' : '人工定稿'}
        ok={isEn ? 'Finalize & Lock' : '确认定稿并锁定'}
        close={close}
        submit={async () => {
          await save({ type: 'finish', versionId: version });
          toast(isEn ? 'Official version locked' : '已锁定所选正式版');
        }}
      >
        <Field label={isEn ? 'Official Version' : '正式版本'}>
          <select required className="select" value={version} onChange={(e) => pick(e.target.value)}>
            <option value="">{isEn ? 'Select version' : '选择版本'}</option>
            {doc?.versions.map((v) => (
              <option key={v.id} value={v.id}>
                {v.version_label} · {v.ai_model} · {v.file_name}
              </option>
            ))}
          </select>
        </Field>
        <p>
          {isEn
            ? 'Sets the chosen version as locked official output and marks the document Finalized. Version history and collection-pinned versions stay intact.'
            : '将所选版本设为当前正式版并锁定，文档状态变为「已定稿」。历史版本和资料集固定版本保留。'}
        </p>
      </Modal>
    );
  }
  return <LogDialog kind={d.type === 'chat' ? 'chat' : 'checkpoint'} initialStep={d.step} />;
}
