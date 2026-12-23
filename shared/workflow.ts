export const phases = ['待开始', '讨论中', '整理中', '等待接力'] as const;
export type Phase = typeof phases[number];
export type Step = {
  id: string; name: string; model: string; goal: string; format: string;
  lockText: boolean; lockMath: boolean; expand: boolean;
};
export type Plan = Step[][]; // A row is a barrier. Every branch finishes before the next row starts.
export type Template = { id: string; name: string; plan: Plan };
export type TaskFields = {
  title: string; model: string; goal: string; decisions: string; next: string;
  collectionId: string | null; projectId: string | null; phase: Phase;
};
export type Entry = {
  at: string; model: string; text: string; kind: 'chat'|'checkpoint'|'handoff'|'result'|'finish';
  stepId?: string; versionId?: string; parentId?: string; next?: string;
};
export type Source = { id: string; name: string; size: number };
export type Task = TaskFields & {
  id: string; rev: number; updated: string; docId: string | null; versionId: string | null;
  plan: Plan; started: boolean; finished: boolean; history: Entry[]; sources: Source[];
};
export type TaskRow = Pick<Task,'id'|'title'|'phase'|'model'|'updated'|'docId'|'projectId'|'collectionId'|'started'|'finished'> &
  { summary: string; files: number; chats: number; steps: number; done: number };
export type WorkIndex = { tasks: TaskRow[]; templates: Template[] };
export type WorkAction =
  | { type: 'create'; fields: TaskFields; chat?: string; docId?: string; versionId?: string; plan?: Plan }
  | { type: 'edit'; fields: TaskFields }
  | { type: 'log'; kind: 'chat'|'checkpoint'|'handoff'; model: string; text: string; phase?: Phase; next?: string; stepId?: string; keepModel?: boolean }
  | { type: 'attach' }
  | { type: 'detach'; sourceId: string }
  | { type: 'plan'; plan: Plan; start?: boolean }
  | { type: 'template'; name: string; plan: Plan }
  | { type: 'dropTemplate'; templateId: string }
  | { type: 'result'; stepId?: string; note: string; text?: string; model: string; parentId?: string; confirmDifference?: boolean }
  | { type: 'finish'; versionId: string }
  | { type: 'delete' };
export type WorkRequest = { id: string; rev: number; action: WorkAction };

export function step(name: string, model = 'ChatGPT', goal = '', format = '进度记录'): Step {
  return { id: Math.random().toString(36).slice(2), name, model, goal, format,
    lockText: false, lockMath: false, expand: false };
}
export function studyPlan(isEn = false): Plan {
  if (isEn) {
    return [
      [step('Extract Key Points','Gemini','Read source files, extract key topics by chapter, and cite page numbers.'),
        step('Organize Examples','ChatGPT','Summarize representative problem types, formulas, and solution steps.')],
      [{ ...step('Synthesize Draft','Claude','Combine both branches into a cohesive review document.','Markdown'), expand: true }],
      [{ ...step('Word Layout','Codex','Unify heading hierarchy, equation numbering, margins, and TOC.','Word 文档 (.docx)'), lockText: true, lockMath: true }],
      [step('Final Review','ChatGPT','Verify coverage and textbook citations, then list revision notes.')],
    ];
  }
  return [
    [step('提取考点','Gemini','阅读原始资料，按章节提取考点，标明来源。'),
      step('梳理例题','ChatGPT','归纳典型题型、公式与解题步骤。')],
    [{ ...step('整合成文','Claude','汇总两个分支的结果，整理成完整的复习资料。','Markdown'), expand: true }],
    [{ ...step('Word 排版','Codex','统一标题层级、公式编号和页边距，生成 Word 目录。','Word 文档 (.docx)'), lockText: true, lockMath: true }],
    [step('终审优化','ChatGPT','核对考点与教材页码，列出修改建议。')],
  ];
}
export function resultFor(t: Task, id: string) {
  return t.history.find(e => e.kind === 'result' && e.stepId === id);
}
export function openSteps(t: Task) {
  if (!t.started || t.finished) return [];
  return t.plan.map(group => group.filter(s => !resultFor(t,s.id))).find(g => g.length) || [];
}
export function branches(t: Task, s?: Step) {
  const row = s ? t.plan.findIndex(g => g.some(x => x.id === s.id)) : -1;
  return row > 0 ? t.plan[row-1].map(x => resultFor(t,x.id)).filter((e): e is Entry => !!e) : [];
}
export function lastCheckpoint(t: Task, s?: Step) {
  return [...t.history].reverse().find(e => e.kind === 'checkpoint' && (!e.stepId || e.stepId === s?.id));
}
/**
 * Resolves the effective "next step" for the task or a specific workflow step.
 * Walks backwards through entries belonging to that step so appending a progress/chat note
 * without modifying `next` (`e.next === undefined`) preserves the last explicitly set value,
 * while an explicit clear (`e.next === ''`) clears it instead of falling back to older entries or `s.goal`.
 */
export function stepNext(t: Task, s?: Step): string {
  if (!s) return t.next;
  for (let i = t.history.length - 1; i >= 0; i--) {
    const e = t.history[i];
    if (e.stepId === s.id && e.next !== undefined && (e.kind === 'checkpoint' || e.kind === 'chat')) {
      return e.next;
    }
  }
  return s.goal;
}
export function inputVersion(t: Task, s?: Step) {
  if (!s) return t.versionId;
  const row = t.plan.findIndex(g => g.some(x => x.id === s.id));
  const preceding = new Set(t.plan.slice(0,row).flat().map(x => x.id));
  return [...t.history].reverse().find(e => e.versionId && (!e.stepId || preceding.has(e.stepId)))?.versionId || null;
}
export function rules(s: Step) {
  return [s.lockText && '锁定正文，仅调整排版',s.lockMath && '锁定公式和数值',
    !s.lockText && (s.expand ? '允许补充内容' : '不新增正文内容')].filter(Boolean).join('。');
}
export function compareText(a: string, b: string) {
  if (!a.trim() || !b.trim()) return null;
  const plain = (v: string) => v.replace(/\s+/gu,'');
  const nums = (v: string) => JSON.stringify(v.match(/[-+−]?\d+(?:[.,]\d+)?/gu) || []);
  return { body: plain(a) === plain(b), numbers: nums(a) === nums(b) };
}
export function handoffText(t: Task, s: Step | undefined, next: string, entries: Entry[],
  sources: Source[], contents: { title: string; text: string }[], includeGoal: boolean, includeDecisions: boolean, target = s?.model || '') {
  const blocks = ['# ' + t.title, !s && target.trim() && '接手模型 · ' + target.trim(),
    includeGoal && t.goal && '## 原始需求\n' + t.goal,
    includeDecisions && t.decisions && '## 已确认的方案\n' + t.decisions,
    entries.length && '## 已保存的记录\n' + entries.map(e => '- ' + e.model + ' · ' +
      (e.stepId ? (t.plan.flat().find(x => x.id === e.stepId)?.name || '任务') + ' · ' : '') + e.text +
      (e.next && e.next !== next.trim() ? '\n  当时的下一步：' + e.next : '')).join('\n'),
    sources.length && '## 另附资料（请确认收到文件后再引用）\n' + sources.map(f => '- ' + f.name).join('\n'),
    ...contents.map(c => '## ' + c.title + '\n' + (c.text || '此版本无可提取的正文，请查看随附原文件。')),
    s && '## 本步要求\n' + s.name + (target.trim() ? ' · ' + target.trim() : '') + '\n' + (s.goal && s.goal !== next.trim() ? s.goal + '\n' : '') + rules(s) + '\n输出形式：' + s.format,
    '## 下一步\n' + next.trim(),
    '请在阶段结束时附上已完成事项、未解决问题与下一步建议。如缺少资料，请直接指出。'];
  return blocks.filter(Boolean).join('\n\n');
}
