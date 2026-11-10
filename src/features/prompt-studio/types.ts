/**
 * 提示词工作台（Prompt Studio）领域类型。
 * 与本项目其它业务解耦：这里只描述「任意类型提示词」的创作、版本与试跑记录。
 */

import type { ModelConfig } from '@/modules/comic/types'

/** 提示词最终产物的类型，决定生成时采用哪套骨架 */
export type PromptDomain = 'text' | 'image' | 'video' | 'code' | 'agent' | 'persona' | 'data' | 'other'

/** 生成骨架：不同产物类型使用不同的段落顺序 */
export type FrameworkKey = 'structured' | 'visual' | 'code' | 'agent' | 'persona' | 'generic'

/** 版本来源，用于版本时间线展示与筛选 */
export type PromptVersionSource =
  | 'generated'
  | 'optimized'
  | 'manual'
  | 'imported'
  | 'extracted'
  | 'rollback'

/** 需求卡里待确认的字段 */
export interface RequirementUnknown {
  field: string
  why: string
  impact: string
  /** 建议默认取值：用户不回答时按它执行，避免把疑问带进提示词正文 */
  suggest?: string
  /** 用户补充的口径 */
  answer?: string
  /** 口径来源：用户填写，或直接采用建议默认值 */
  answerSource?: 'user' | 'default'
}

/** 验收样例：最小输入与可观察的预期结果 */
export interface RequirementAcceptanceCase {
  input: string
  expect: string
}

/** 需求卡：R0/R1 的产物，也是生成提示词的唯一输入 */
export interface RequirementCard {
  /** 产物一级标题用的交付物名（如「竞品对比简报」），不带序号、不含「提示词」后缀 */
  title: string
  goal: string
  /** 完成定义：什么状态算完成，必须可观察 */
  doneDefinition: string
  deliverable: string
  audience: string | null
  /** 可选的分析视角或交互方式；不需要角色时为 null */
  perspective: string | null
  inputs: string[]
  /** 必须遵循的流程或分析框架 */
  method: string[]
  /** 可使用的工具、数据源或检查手段 */
  tools: string[]
  constraints: string[]
  /** 信息缺失、工具失败、越界请求时的处理策略 */
  failurePolicy: string[]
  outputContract: string[]
  qualityBar: string[]
  acceptanceCases: RequirementAcceptanceCase[]
  unknowns: RequirementUnknown[]
  assumptions: string[]
}

/**
 * 复用形态：决定产物里要不要留 {{变量}}。
 *
 * once：只做这一次，材料内联进正文，全文不出现花括号。
 * template：材料每次更换，产物做成可复用模板，每份材料有名称行加独占一行的占位符。
 *
 * 这是唯一一个「填错就一定废稿」的判断：once 产物残留占位符，用户粘出去发，
 * 执行者看到空变量只能反问或自己编。拿不准时按 once 处理。
 */
export type PromptReuseMode = 'once' | 'template'

/** 需求分析结果：类型判定 + 需求卡合并为一次调用 */
export interface RequirementAnalysis {
  domain: PromptDomain
  secondary: PromptDomain | null
  confidence: number
  evidence: string
  frameworkKey: FrameworkKey
  /** 复用形态；旧快照没有这个字段，读的时候按 once 兜底 */
  reuseMode?: PromptReuseMode
  card: RequirementCard
}

/** 生成流程中可单独查看、编辑、重新生成的四步 */
export type GenerateStageKey = 'report' | 'directives' | 'draft' | 'advice'

/** 右侧结果页签（四步 + 最终稿） */
export type ResultStageKey = GenerateStageKey | 'final'

/** 各阶段运行状态 */
export type GenerateStageStatus = 'idle' | 'running' | 'done' | 'error'

/** 生成流程的中间产物；左侧对话只负责聊天，产物统一在右侧展示 */
export interface GenerateStages {
  /** 需求报告（Markdown 文本，可编辑） */
  report: string
  /** 关键指令（可增删改） */
  directives: string[]
  /** 提示词初稿 */
  draft: string
  /** 优化建议（可增删改） */
  advice: string[]
  /** 需求报告的结构化版本，用于确定生成骨架 */
  analysis: RequirementAnalysis | null
  /**
   * 已废弃（2026-11-09）：「报告停住等口径」的暂停机制整体下线——提问收束在引导阶段，
   * 报告一出生就是终稿，未定口径直接按建议默认值落为假设。新流程恒为 false；
   * 字段保留只为兼容旧快照，恢复会话时统一清掉。
   */
  awaitingAnswers: boolean
  status: Record<ResultStageKey, GenerateStageStatus>
}

/**
 * 把残留的 running 状态改成 error。
 *
 * `running` 是「正在请求」的瞬时标记，但它会随会话快照落盘：生成途中关掉应用、或切会话时
 * 请求还没回来，这个状态就会一直留在快照里。任何拿它当「不可编辑」依据的界面都会被永久锁死
 * （用户实报：重启后 / 删会话后正文输入框不能输入）。所以恢复快照时统一改成 error——
 * 语义上也更诚实：这一步上次没跑完，可以重试。
 */
export function clearRunningStageStatus(stages: GenerateStages): void {
  for (const key of Object.keys(stages.status) as ResultStageKey[]) {
    if (stages.status[key] === 'running') stages.status[key] = 'error'
  }
}

/** 初始化空的生成阶段，避免多处重复字面量 */
export function createGenerateStages(): GenerateStages {
  return {
    report: '',
    directives: [],
    draft: '',
    advice: [],
    analysis: null,
    awaitingAnswers: false,
    status: { report: 'idle', directives: 'idle', draft: 'idle', advice: 'idle', final: 'idle' },
  }
}

/** 优化手术级别：patch 只改病灶，rebuild 重排结构 */
export type OptimizeMode = 'patch' | 'rebuild'

/** 问题与改动的紧急度，只用于排序，不影响能否应用 */
export type OptimizeSeverity = 'high' | 'medium' | 'low'

/** 优化结果：诊断 + 精确变更（或整篇重写） */
export interface PromptOptimizeResult {
  /** 缺失时按 patch 处理，兼容旧会话快照 */
  mode?: OptimizeMode
  /** 一句话说明这次改了什么 */
  summary?: string
  diagnosis: Array<{ id?: string; segment: string; type: string; issue: string; severity?: OptimizeSeverity; evidence: string }>
  /** rebuild 模式的整篇新稿；patch 模式为 null */
  rebuild?: string | null
  changes: Array<{
    diagnosisId?: string
    segment: string
    before: string
    after: string
    reason: string
    severity?: OptimizeSeverity
  }>
  untouched: string
  outOfScope: string[]
}

/** 优化结果 + 原文，供右侧展示与「应用」使用 */
export interface OptimizePayload {
  source: string
  result: PromptOptimizeResult
  note: string
}

/** 优化流程右侧页签：质量分析 → 优化建议 → 优化结果 */
export type OptimizeStageKey = 'analysis' | 'advice' | 'final'

/** 段落级 diff 的一行 */
export interface PromptDiffLine {
  type: 'same' | 'add' | 'remove'
  text: string
}

/** 提示词项目：一条版本线的容器 */
export interface PromptProject {
  id: string
  title: string
  domain: PromptDomain
  /** 一句话说明；不展示，只作广场搜索索引（导入导出兼容旧数据） */
  description?: string
  /** 是否作为带变量的模板，广场里可单独筛出 */
  isTemplate?: boolean
  /** 收藏标记，广场里可单独筛出 */
  favorite?: boolean
  tags: string[]
  createdAt: number
  updatedAt: number
}

/** 提示词里的一个变量占位符 */
export interface TemplateVariable {
  name: string
  /** 在正文里出现的次数 */
  count: number
}

/** 模板解析出的问题，均为本地确定性判断 */
export interface TemplateIssue {
  id: string
  level: 'warn' | 'info'
  message: string
  hint: string
}

/** 版本快照：永不覆盖，回滚也是新建版本 */
export interface PromptVersion {
  id: string
  projectId: string
  parentId?: string
  content: string
  note?: string
  source: PromptVersionSource
  /** 回滚来源：本次内容取自哪个历史版本 */
  rollbackFrom?: string
  modelId?: string
  createdAt: number
}

/** 一次试跑记录 */
export interface PromptRun {
  id: string
  projectId: string
  versionId: string
  modelId: string
  params: Record<string, unknown>
  input: string
  output: string
  durationMs: number
  createdAt: number
}

/** 生成对话里的一条消息（持久化后不含流式状态） */
export interface StudioChatMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  files?: number
  reasoning?: string
}

/** 优化模式的会话状态：诊断结果与输入框草稿 */
export interface StudioOptimizeState {
  payload: OptimizePayload | null
  feedback: string
}

/** 会话快照：左侧会话列表的一条记录，生成与优化分开管理 */
export interface StudioSession {
  id: string
  title: string
  mode: 'generate' | 'optimize'
  /** 用户手动改名后不再自动取首条消息作标题 */
  titleEdited?: boolean
  /** 是否已由 AI 自动命名，避免每轮对话重复请求 */
  titleGenerated?: boolean
  messages: StudioChatMessage[]
  stages: GenerateStages
  draftContent: string
  draftTitle: string
  draftOrigin: PromptVersionSource
  resultStage: ResultStageKey
  completed: boolean
  projectId?: string | null
  versionId?: string | null
  /** 仅优化模式使用 */
  optimize?: StudioOptimizeState
  optimizeStage?: OptimizeStageKey
  /** 最近一次 AI 评分结果；正文改动后由界面标记为过期 */
  review?: PromptReview | null
  /** 评分对应的正文，用于判断评分是否过期 */
  reviewedContent?: string
  /** 冻结的模型与规则，以及本会话的优化复评记录 */
  reviewContext?: PromptReviewContext | null
  reviewRounds?: PromptReviewRound[]
  createdAt: number
  updatedAt: number
}

/** 导出的资产包：一个或多个项目及其全部版本 */
export interface PromptAssetBundle {
  version: 1
  exportedAt: number
  projects: Array<{ project: PromptProject; versions: PromptVersion[] }>
}

/** 落盘到 prompt-studio.json 的完整数据 */
export interface PromptStudioPayload {
  projects: PromptProject[]
  versions: PromptVersion[]
  runs: PromptRun[]
  /** 用户自定义的规则文本；缺失时回落到默认规则 */
  rules?: Partial<PromptRuleSettings>
  /**
   * 规则版本号：只有用户主动保存过规则才会写入。
   * 旧数据没有这个字段，按「未自定义」处理，避免升级后继续沿用过期默认规则。
   */
  rulesVersion?: number
  /** 会话列表；关闭后重进工作台时恢复 */
  sessions?: StudioSession[]
  /** 上次选中的会话 id */
  activeSessionId?: string | null
  /** 旧版单会话数据，仅用于迁移到 sessions */
  session?: StudioSession
}

/** 九条可自定义的系统提示词；generate 用 {{SEGMENTS}} 占位骨架 */
export interface PromptRuleSettings {
  /** 系统规则：全局身份与工作原则，拼在每个阶段前面 */
  system: string
  /** 用户引导规则：对话提问方式 */
  guidance: string
  /** 需求报告规则：对话结束后整理结构化需求 */
  requirement: string
  /** 关键指令规则：从需求报告提炼硬性要求 */
  thinking: string
  /** 提示词初稿规则 */
  generate: string
  /** 优化建议规则：诊断初稿 */
  advice: string
  /** 应用建议规则：输出最终提示词 */
  apply: string
  /** 优化模块的增量优化规则 */
  optimize: string
  /** AI 评分规则：给最终稿打分、列问题并给出可执行建议 */
  review: string
}

/** AI 评分卡里的单个维度 */
export interface PromptReviewItem {
  label: string
  score: number
  max: number
  comment: string
}

/** AI 评分发现的问题与改法 */
export interface PromptReviewIssue {
  message: string
  fix: string
}

/** AI 评分结果；评分由模型按 review 规则产出 */
export interface PromptReview {
  total: number
  level: '优秀' | '良好' | '合格' | '待完善'
  items: PromptReviewItem[]
  advice: string
  issues: PromptReviewIssue[]
  /** 阻塞项：不修就不能交付的硬伤 */
  blockers: string[]
  /** 产出评分的模型名，便于区分 */
  modelName?: string
}

/** 本轮冻结的模型身份与规则；不保存 API Key，重试时从全局模型配置读取凭据 */
export interface PromptReviewContext {
  model: Pick<ModelConfig, 'id' | 'name' | 'model' | 'baseUrl' | 'apiFormat' | 'bypassProxy' | 'openaiExtraParams'>
  rules: Pick<PromptRuleSettings, 'system' | 'review' | 'apply'>
  createdAt: number
}

/** 候选稿生成与复评状态；恢复时把未完成请求标为 interrupted */
export type PromptReviewRoundStatus =
  | 'generating' | 'reviewing' | 'ready' | 'generation-error' | 'review-error' | 'interrupted'

/** 一轮独立优化：正文与评分始终成对保存，未采用前不影响编辑区 */
export interface PromptReviewRound {
  id: string
  parentRoundId?: string
  /** 发起本轮时编辑区的内容，用于防止采用时覆盖后续手改 */
  baseContent: string
  baseProjectId?: string
  sourceContent: string
  sourceReview: PromptReview
  sourceOrigin: PromptVersionSource
  sourceVersionId?: string
  candidateContent: string
  candidateReview: PromptReview | null
  candidateVersionId?: string
  context: PromptReviewContext
  status: PromptReviewRoundStatus
  decision: 'pending' | 'adopted' | 'kept'
  error: string
  createdAt: number
  updatedAt: number
}

/** 两种工作台模式共用的评分状态，随会话一起持久化 */
export interface PromptReviewState {
  review: PromptReview | null
  content: string
  context: PromptReviewContext | null
  rounds: PromptReviewRound[]
}

/** 领域显示信息（列表标签、颜色） */
export interface PromptDomainMeta {
  label: string
  /** Tailwind 文本色 + 边框色，避免在模板里写分支 */
  className: string
}

/** 各类型的中文名与标签样式 */
export const DOMAIN_META: Record<PromptDomain, PromptDomainMeta> = {
  text: { label: '文字内容', className: 'text-emerald-400 border-emerald-500/30 bg-emerald-500/10' },
  image: { label: '图片生成', className: 'text-sky-400 border-sky-500/30 bg-sky-500/10' },
  video: { label: '视频生成', className: 'text-violet-400 border-violet-500/30 bg-violet-500/10' },
  code: { label: '代码脚本', className: 'text-amber-400 border-amber-500/30 bg-amber-500/10' },
  agent: { label: '工具/代理', className: 'text-cyan-400 border-cyan-500/30 bg-cyan-500/10' },
  persona: { label: '角色对话', className: 'text-pink-400 border-pink-500/30 bg-pink-500/10' },
  data: { label: '结构化数据', className: 'text-lime-400 border-lime-500/30 bg-lime-500/10' },
  other: { label: '其他', className: 'text-text-muted border-border-subtle bg-elevated' },
}

/** 版本来源显示名 */
export const VERSION_SOURCE_LABEL: Record<PromptVersionSource, string> = {
  generated: '生成',
  optimized: '优化',
  manual: '手改',
  imported: '导入',
  extracted: '反推',
  rollback: '回滚',
}

/** 空需求卡，用于解析失败时兜底，避免 UI 拿到 undefined */
export function emptyRequirementCard(): RequirementCard {
  return {
    title: '',
    goal: '',
    doneDefinition: '',
    deliverable: '',
    audience: null,
    perspective: null,
    inputs: [],
    method: [],
    tools: [],
    constraints: [],
    failurePolicy: [],
    outputContract: [],
    qualityBar: [],
    acceptanceCases: [],
    unknowns: [],
    assumptions: [],
  }
}
