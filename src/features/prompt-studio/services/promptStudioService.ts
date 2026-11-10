/**
 * 提示词工作台服务层：
 * - 规则调用（引导对话 / 需求报告 / 最终生成 / 优化）
 * - 模型输出的结构归一化与一次纠正重试
 * - 优化片段的精确应用
 *
 * 只依赖通用 llmService 与本模块规则文本，不依赖任何业务模块。
 */
import type { ModelConfig } from '@/modules/comic/types'
import { llmService, type LlmMessage } from '@/modules/comic/services/llmService'
import {
  DEFAULT_RULES,
  FRAMEWORK_LABEL,
  buildGenerateSystemPrompt,
} from '../rules'
import type {
  FrameworkKey,
  OptimizeMode,
  OptimizeSeverity,
  PromptDomain,
  PromptOptimizeResult,
  PromptReview,
  PromptRuleSettings,
  RequirementAnalysis,
  RequirementCard,
  RequirementUnknown,
} from '../types'
import { emptyRequirementCard } from '../types'
import { parseJsonLoose, toStringArray, toText } from './promptJson'
import { DOMAIN_FRAMEWORK, PROMPT_DOMAINS } from './promptDomain'

/** 统一返回结构：调用方不需要区分异常与业务失败 */
export type PromptRuleResult<T> = { success: true; data: T } | { success: false; error: string }

/** 单个阶段的调用参数：模型采样参数 + 用户补充的修改意见 */
export interface StageCallOptions {
  temperature?: number
  maxTokens?: number
  /** 用户在右侧填写的修改意见，只影响当前这一次调用 */
  feedback?: string
}

/** 引导对话用这个标记表示「信息已足够」；流式展示时需要从正文中剔除 */
export const READY_MARKER = '[[READY]]'

/** 把「系统规则」和当前阶段的规则拼成一段系统提示词 */
function composeSystem(base: string, stageRule: string): string {
  return [base.trim(), stageRule.trim()].filter(Boolean).join('\n\n')
}

/** 把模型给的类型值收敛到白名单 */
function normalizeDomain(value: unknown, fallback: PromptDomain = 'other'): PromptDomain {
  return typeof value === 'string' && (PROMPT_DOMAINS as string[]).includes(value) ? (value as PromptDomain) : fallback
}

/** 骨架优先采用模型返回值，非法时按类型推导 */
function normalizeFramework(value: unknown, domain: PromptDomain): FrameworkKey {
  const allowed: FrameworkKey[] = ['structured', 'visual', 'code', 'agent', 'persona', 'generic']
  return typeof value === 'string' && (allowed as string[]).includes(value)
    ? (value as FrameworkKey)
    : DOMAIN_FRAMEWORK[domain]
}

/** 归一化需求卡；模型字段缺失时用空值兜底，避免 UI 崩溃 */
function normalizeCard(value: unknown): RequirementCard {
  const card = emptyRequirementCard()
  if (!value || typeof value !== 'object') return card
  const raw = value as Record<string, unknown>
  card.title = toText(raw.title)
  card.goal = toText(raw.goal)
  card.doneDefinition = toText(raw.doneDefinition)
  card.deliverable = toText(raw.deliverable)
  card.audience = typeof raw.audience === 'string' && raw.audience.trim() ? raw.audience.trim() : null
  card.perspective = typeof raw.perspective === 'string' && raw.perspective.trim() ? raw.perspective.trim() : null
  card.inputs = toStringArray(raw.inputs)
  card.method = toStringArray(raw.method)
  card.tools = toStringArray(raw.tools)
  card.constraints = toStringArray(raw.constraints)
  card.failurePolicy = toStringArray(raw.failurePolicy)
  card.outputContract = toStringArray(raw.outputContract)
  card.qualityBar = toStringArray(raw.qualityBar)
  card.assumptions = toStringArray(raw.assumptions)
  card.acceptanceCases = Array.isArray(raw.acceptanceCases)
    ? raw.acceptanceCases
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
        .map(item => ({ input: toText(item.input), expect: toText(item.expect) }))
        .filter(item => item.input || item.expect)
        .slice(0, 3)
    : []
  card.unknowns = Array.isArray(raw.unknowns)
    ? raw.unknowns
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
        .map(item => {
          const suggest = toText(item.suggest)
          const answer = toText(item.answer)
          const source: RequirementUnknown['answerSource'] =
            item.answerSource === 'default' ? 'default' : item.answerSource === 'user' ? 'user' : undefined
          const unknown: RequirementUnknown = {
            field: toText(item.field, '未知字段'),
            why: toText(item.why),
            impact: toText(item.impact),
          }
          if (suggest) unknown.suggest = suggest
          if (answer) {
            unknown.answer = answer
            unknown.answerSource = source ?? 'user'
          }
          return unknown
        })
        .slice(0, 5)
    : []
  return card
}

/** 归一化需求报告；供服务层与会话恢复共用，旧数据缺失的新字段会用空值补齐 */
export function normalizeAnalysis(raw: unknown): RequirementAnalysis | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  const cardSource = record.card && typeof record.card === 'object' ? record.card : record
  const card = normalizeCard(cardSource)
  if (!card.goal && !card.deliverable) return null
  // 旧快照与模型漏填时没有 title：按交付形态兜一个，避免成品第一行变成占位符
  if (!card.title) card.title = card.deliverable || card.goal
  const domain = normalizeDomain(record.domain)
  return {
    domain,
    secondary: record.secondary === undefined || record.secondary === null ? null : normalizeDomain(record.secondary),
    confidence: typeof record.confidence === 'number' ? Math.min(1, Math.max(0, record.confidence)) : 0,
    evidence: toText(record.evidence),
    frameworkKey: normalizeFramework(record.frameworkKey, domain),
    // 旧快照没有这个字段：留空由报告与生成阶段按 once 兜底，不在这里替用户默认成 template
    ...(record.reuseMode === 'once' || record.reuseMode === 'template' ? { reuseMode: record.reuseMode } : {}),
    card,
  }
}

/** 调用模型并要求返回 JSON；解析失败时追加一次纠正重试 */
async function callJson(
  model: ModelConfig,
  systemPrompt: string,
  userMessage: string,
  options: Pick<StageCallOptions, 'temperature' | 'maxTokens'> = {},
): Promise<PromptRuleResult<unknown>> {
  const first = await llmService.call({
    modelConfig: model,
    systemPrompt,
    userMessage,
    temperature: options.temperature,
    maxTokens: options.maxTokens,
  })
  if (!first.success || !first.content) {
    return { success: false, error: first.error || '模型没有返回内容' }
  }
  const parsed = parseJsonLoose(first.content)
  if (parsed) return { success: true, data: parsed }

  const retry = await llmService.call({
    modelConfig: model,
    systemPrompt,
    userMessage: `${userMessage}\n\n上一次输出无法解析为 JSON。请只输出一个合法 JSON 对象，不要解释、不要代码块。`,
    temperature: options.temperature,
    maxTokens: options.maxTokens,
  })
  if (!retry.success || !retry.content) {
    return { success: false, error: retry.error || '模型没有返回内容' }
  }
  const retryParsed = parseJsonLoose(retry.content)
  if (retryParsed) return { success: true, data: retryParsed }
  return { success: false, error: '模型返回的内容不是合法 JSON，请重试或更换模型' }
}

/** 会话标题规则：只要能概括主题的短标题，不解释、不输出引号 */
const TITLE_SYSTEM_PROMPT =
  '阅读用户与助手的对话，生成一个能概括主题的中文短标题，不超过 14 个字。只输出标题本身，不要引号、书名号、编号或任何解释。'

/** 清理模型返回的标题：取首行、去掉包裹符号、限制长度 */
function cleanTitle(raw: string): string {
  const line = raw
    .split('\n')
    .map(item => item.trim())
    .find(Boolean) ?? ''
  return line
    .replace(/^[#\-*\d.、\s]+/, '')
    .replace(/^[「『“"']+|[」』”"']+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 20)
}

/**
 * 根据对话内容自动生成会话标题，失败时返回空字符串由调用方保留旧标题。
 * @param transcript 对话记录（每行「用户：…」「助手：…」）
 */
export async function generateSessionTitle(model: ModelConfig, transcript: string): Promise<string> {
  const response = await llmService.call({
    modelConfig: model,
    systemPrompt: TITLE_SYSTEM_PROMPT,
    userMessage: `以下是对话记录：\n${transcript.slice(-3000)}`,
    temperature: 0.3,
    maxTokens: 60,
  })
  if (!response.success || !response.content) return ''
  return cleanTitle(response.content)
}

/**
 * 需求报告：把整段对话整理成「类型判定 + 需求卡」。
 * @param transcript 完整对话（每行「用户：…」「助手：…」）
 */
export async function buildRequirementReport(
  model: ModelConfig,
  transcript: string,
  settings: PromptRuleSettings = DEFAULT_RULES,
  extraContext = '',
  options: StageCallOptions = {},
): Promise<PromptRuleResult<RequirementAnalysis>> {
  const userMessage = [
    `对话记录：\n${transcript}`,
    extraContext.trim() ? `附件内容：\n${extraContext.trim()}` : '',
    options.feedback?.trim() ? `本次修改意见：\n${options.feedback.trim()}` : '',
    '请基于整段对话输出需求报告 JSON。',
  ]
    .filter(Boolean)
    .join('\n\n')

  const result = await callJson(model, composeSystem(settings.system, settings.requirement), userMessage, options)
  if (!result.success) return result
  const analysis = normalizeAnalysis(result.data)
  if (!analysis) return { success: false, error: '模型没有给出可用的需求报告，请补充一句更具体的需求' }
  return { success: true, data: analysis }
}

/** 一轮引导对话的结果 */
export interface GuideTurnResult {
  /** 信息是否已足够，可以进入需求报告 */
  done: boolean
  /** 去掉标记后的正文 */
  message: string
  /** 本次回复的思维链（模型支持时） */
  reasoning?: string
}

/** 引导对话的流式回调 */
export interface GuideCallbacks {
  onChunk?: (text: string) => void
  onReasoning?: (text: string) => void
}

/**
 * 引导对话：按真实多轮消息继续追问，正文与思维链都支持流式。
 * @param history 已发生的对话，最后一条应是用户刚发出的回答
 * @param round 当前是第几轮用户回答，用于在规则里做上限判断
 */
export async function guideTurn(
  model: ModelConfig,
  history: LlmMessage[],
  settings: PromptRuleSettings = DEFAULT_RULES,
  extraContext = '',
  round = 0,
  callbacks: GuideCallbacks = {},
): Promise<PromptRuleResult<GuideTurnResult>> {
  const systemPrompt = [
    composeSystem(settings.system, settings.guidance),
    extraContext.trim() ? `可用参考资料：\n${extraContext.trim()}` : '',
    `当前轮次：第 ${round} 轮用户回答（4 轮问完、6 轮硬上限；先判断哪些信息已在对话中覆盖，再决定是否收尾）`,
  ]
    .filter(Boolean)
    .join('\n\n')

  const response = await llmService.call({
    modelConfig: model,
    messages: [{ role: 'system', content: systemPrompt }, ...history],
    userMessage: '',
    onChunk: callbacks.onChunk,
    onReasoning: callbacks.onReasoning,
  })
  if (!response.success || !response.content?.trim()) {
    return { success: false, error: response.error || '模型没有返回内容' }
  }
  const raw = response.content.trim()
  return {
    success: true,
    data: {
      done: raw.includes(READY_MARKER),
      message: raw.split(READY_MARKER).join('').trim(),
      reasoning: response.reasoning,
    },
  }
}

/** 从需求报告中提炼关键指令（6-12 条可验证要求） */
export async function extractDirectives(
  model: ModelConfig,
  reportText: string,
  settings: PromptRuleSettings = DEFAULT_RULES,
  extraContext = '',
  options: StageCallOptions = {},
): Promise<PromptRuleResult<string[]>> {
  const userMessage = [
    `需求报告：\n${reportText}`,
    extraContext.trim() ? `附件内容：\n${extraContext.trim()}` : '',
    options.feedback?.trim() ? `本次修改意见：\n${options.feedback.trim()}` : '',
    '请输出关键指令 JSON。',
  ]
    .filter(Boolean)
    .join('\n\n')

  const result = await callJson(model, composeSystem(settings.system, settings.thinking), userMessage, options)
  if (!result.success) return result
  const raw = result.data as Record<string, unknown>
  const directives = toStringArray(raw.directives ?? raw.points ?? raw)
  if (!directives.length) return { success: false, error: '模型没有给出可用的关键指令，请重试' }
  return { success: true, data: directives.slice(0, 12) }
}

/** 生成提示词初稿：套用专业模板，流式回传正文 */
export async function generateDraftPrompt(
  model: ModelConfig,
  frameworkKey: FrameworkKey,
  reportText: string,
  directives: string[],
  settings: PromptRuleSettings = DEFAULT_RULES,
  onChunk?: (text: string) => void,
  extraContext = '',
  options: StageCallOptions = {},
): Promise<PromptRuleResult<string>> {
  const userMessage = [
    `需求报告：\n${reportText}`,
    `关键指令：\n${directives.map(item => `- ${item}`).join('\n')}`,
    extraContext.trim() ? `附件内容：\n${extraContext.trim()}` : '',
    options.feedback?.trim() ? `本次修改意见：\n${options.feedback.trim()}` : '',
    `请按「${FRAMEWORK_LABEL[frameworkKey]}」的骨架输出提示词正文：第一行是一级标题，五个二级标题照模板、不带序号；视角用不上就连标题删掉，不要自己加缺料、注意事项这类段。`,
  ]
    .filter(Boolean)
    .join('\n\n')

  const response = await llmService.call({
    modelConfig: model,
    systemPrompt: composeSystem(settings.system, buildGenerateSystemPrompt(settings.generate, frameworkKey)),
    userMessage,
    temperature: options.temperature,
    maxTokens: options.maxTokens,
    onChunk,
  })
  if (!response.success || !response.content?.trim()) {
    return { success: false, error: response.error || '模型没有返回内容' }
  }
  return { success: true, data: response.content.trim() }
}

/** 诊断初稿，产出 3-6 条可执行建议 */
export async function generateAdvice(
  model: ModelConfig,
  draftPrompt: string,
  settings: PromptRuleSettings = DEFAULT_RULES,
  options: StageCallOptions = {},
): Promise<PromptRuleResult<string[]>> {
  const userMessage = [
    `提示词初稿：\n${draftPrompt}`,
    options.feedback?.trim() ? `本次修改意见：\n${options.feedback.trim()}` : '',
    '请输出优化建议 JSON。',
  ]
    .filter(Boolean)
    .join('\n\n')

  const result = await callJson(
    model,
    composeSystem(settings.system, settings.advice),
    userMessage,
    options,
  )
  if (!result.success) return result
  const raw = result.data as Record<string, unknown>
  const advice = normalizeAdvice(raw.advice ?? raw.items ?? raw)
  if (!advice.length) return { success: false, error: '模型没有给出可用的优化建议，请重试' }
  return { success: true, data: advice.slice(0, 8) }
}

/** 把四元组建议统一成「段落 / 原文 / 改法 / 验收」的字符串，兼容模型返回对象或纯文本 */
function normalizeAdvice(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .map(item => {
      if (typeof item === 'string') return item.trim()
      if (!item || typeof item !== 'object') return ''
      const record = item as Record<string, unknown>
      const segment = toText(record.segment ?? record.paragraph)
      const before = toText(record.before ?? record.original)
      const after = toText(record.after ?? record.fix ?? record.change)
      const acceptance = toText(record.acceptance ?? record.verify)
      if (!after) return ''
      return [
        segment ? `段落：${segment}` : '',
        `原文：${before || '缺失段落'}`,
        `改法：${after}`,
        acceptance ? `验收：${acceptance}` : '',
      ]
        .filter(Boolean)
        .join('；')
    })
    .filter(Boolean)
}

/** 应用建议，流式输出最终提示词 */
export async function applyAdvice(
  model: ModelConfig,
  draftPrompt: string,
  advice: string[],
  settings: PromptRuleSettings = DEFAULT_RULES,
  onChunk?: (text: string) => void,
  options: StageCallOptions = {},
): Promise<PromptRuleResult<string>> {
  const userMessage = [
    `提示词初稿：\n${draftPrompt}`,
    `优化建议：\n${advice.map(item => `- ${item}`).join('\n')}`,
    options.feedback?.trim() ? `本次修改意见：\n${options.feedback.trim()}` : '',
    '请输出最终提示词正文。',
  ].join('\n\n')

  const response = await llmService.call({
    modelConfig: model,
    systemPrompt: composeSystem(settings.system, settings.apply),
    userMessage,
    temperature: options.temperature,
    maxTokens: options.maxTokens,
    onChunk,
  })
  if (!response.success || !response.content?.trim()) {
    return { success: false, error: response.error || '模型没有返回内容' }
  }
  return { success: true, data: response.content.trim() }
}

/**
 * 评分维度默认权重；模型漏项时用它们补齐，保证总分口径一致。
 * 权重按「缺了会不会废稿」排，与 reviewRules 的六个维度逐字对应。
 */
const REVIEW_DIMENSIONS = [
  { label: '任务与完成', max: 25 },
  { label: '材料与形态', max: 20 },
  { label: '要求与边界', max: 25 },
  { label: '输出契约', max: 20 },
  { label: '视角与取舍', max: 5 },
  { label: '事实与来源', max: 5 },
] as const

/** 维度名比较时忽略空白与全角空格，避免「任务与完成」与「任务 与 完成」互相认不出 */
function sameDimensionLabel(raw: string, expected: string): boolean {
  const normalize = (text: string) => text.replace(/[\s\u3000]/g, '')
  return normalize(raw) === normalize(expected)
}

/** 把任意值收敛成 0..max 的整数分数 */
function normalizeScore(value: unknown, max: number): number {
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(num)) return 0
  return Math.round(Math.min(max, Math.max(0, num)))
}

/** 按总分判定等级，阈值与评分规则保持一致 */
function reviewLevel(total: number): PromptReview['level'] {
  if (total >= 90) return '优秀'
  if (total >= 75) return '良好'
  if (total >= 60) return '合格'
  return '待完善'
}

/**
 * AI 评分：按 review 规则给最终稿打分并列出问题。
 * 评分项缺失时按固定维度补 0 分，总数始终等于各维度之和。
 */
export async function reviewPrompt(
  model: ModelConfig,
  content: string,
  settings: PromptRuleSettings = DEFAULT_RULES,
  options: StageCallOptions = {},
): Promise<PromptRuleResult<PromptReview>> {
  const userMessage = [
    `待评分提示词：\n${content}`,
    options.feedback?.trim() ? `补充评审要求：\n${options.feedback.trim()}` : '',
    '请按评分规则输出 JSON。',
  ]
    .filter(Boolean)
    .join('\n\n')

  const result = await callJson(model, composeSystem(settings.system, settings.review), userMessage, options)
  if (!result.success) return result

  const raw = result.data as Record<string, unknown>
  const rawItems = Array.isArray(raw.items)
    ? raw.items.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    : []

  const items: PromptReview['items'] = REVIEW_DIMENSIONS.map((dimension, index) => {
    const matched =
      rawItems.find(item => sameDimensionLabel(toText(item.label), dimension.label)) ?? rawItems[index]
    return {
      label: dimension.label,
      max: dimension.max,
      score: normalizeScore(matched?.score, dimension.max),
      comment: toText(matched?.comment),
    }
  })

  const total = normalizeScore(
    items.reduce((sum, item) => sum + item.score, 0),
    100,
  )

  const issues: PromptReview['issues'] = (Array.isArray(raw.issues) ? raw.issues : [])
    .map(item => {
      if (typeof item === 'string') return { message: item.trim(), fix: '' }
      if (!item || typeof item !== 'object') return null
      const record = item as Record<string, unknown>
      return { message: toText(record.message), fix: toText(record.fix) }
    })
    .filter((item): item is PromptReview['issues'][number] => Boolean(item?.message))
    .slice(0, 5)

  const blockers = (Array.isArray(raw.blockers) ? raw.blockers : [])
    .map(item => {
      if (typeof item === 'string') return item.trim()
      if (!item || typeof item !== 'object') return ''
      return toText((item as Record<string, unknown>).message ?? (item as Record<string, unknown>).blocker)
    })
    .filter(Boolean)
    .slice(0, 5)

  return {
    success: true,
    data: {
      total,
      level: reviewLevel(total),
      items,
      advice: toText(raw.advice) || '暂无明显问题，可直接试跑验证。',
      issues,
      blockers,
      modelName: model.name,
    },
  }
}

/** 过滤掉无法在原文中精确定位的改动，避免「应用」时静默失败 */
function filterApplicableChanges(content: string, result: PromptOptimizeResult): PromptOptimizeResult {
  return {
    ...result,
    changes: result.changes.filter(change => change.before && content.includes(change.before)),
  }
}

/** 优化提示词：先定性（patch / rebuild），再给出可落地的改动 */
export async function optimizePrompt(
  model: ModelConfig,
  content: string,
  feedback: string,
  settings: PromptRuleSettings = DEFAULT_RULES,
): Promise<PromptRuleResult<PromptOptimizeResult>> {
  const userMessage = `当前提示词：\n${content}\n\n用户反馈或失败样例：\n${feedback}`
  const result = await callJson(model, composeSystem(settings.system, settings.optimize), userMessage)
  if (!result.success) return result
  const raw = result.data as Record<string, unknown>

  const changes: PromptOptimizeResult['changes'] = Array.isArray(raw.changes)
    ? raw.changes
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
        .map(item => ({
          diagnosisId: toText(item.diagnosisId),
          segment: toText(item.segment),
          before: toText(item.before),
          after: toText(item.after),
          reason: toText(item.reason),
          severity: normalizeSeverity(item.severity),
        }))
        .filter(change => change.before && change.after)
    : []

  const rebuildText = toText(raw.rebuild).trim()
  /**
   * mode 以模型判断为准，但要能自愈：
   * 模型常把整篇新稿塞进 rebuild 却忘了写 mode，或写了 rebuild 却没给正文。
   * 缺正文就退回 patch（片段改动仍可用）；有正文但没写 mode 时按 rebuild 处理。
   */
  const wantsRebuild = raw.mode === 'rebuild' || (Boolean(rebuildText) && !changes.length)
  const mode: OptimizeMode = wantsRebuild && rebuildText ? 'rebuild' : 'patch'

  const normalized: PromptOptimizeResult = {
    mode,
    summary: toText(raw.summary),
    diagnosis: Array.isArray(raw.diagnosis)
      ? raw.diagnosis
          .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
          .map(item => ({
            id: toText(item.id),
            segment: toText(item.segment),
            type: toText(item.type),
            issue: toText(item.issue),
            severity: normalizeSeverity(item.severity),
            evidence: toText(item.evidence),
          }))
      : [],
    rebuild: mode === 'rebuild' ? rebuildText : null,
    // rebuild 模式下以整篇正文为准，片段改动不再参与应用
    changes: mode === 'rebuild' ? [] : changes,
    untouched: toText(raw.untouched),
    outOfScope: toStringArray(raw.outOfScope),
  }
  return { success: true, data: mode === 'rebuild' ? normalized : filterApplicableChanges(content, normalized) }
}

/** 归一化紧急度；模型乱写时按 medium 处理 */
function normalizeSeverity(value: unknown): OptimizeSeverity {
  return value === 'high' || value === 'low' || value === 'medium' ? value : 'medium'
}

/**
 * 把优化结果写回原文。
 * @returns 新内容、实际生效的改动条数，以及是否整篇重写
 */
export function applyOptimizeChanges(
  content: string,
  result: Pick<PromptOptimizeResult, 'mode' | 'rebuild' | 'changes'>,
): { content: string; applied: number; rebuilt: boolean } {
  const rebuild = result.mode === 'rebuild' ? result.rebuild?.trim() : ''
  if (rebuild) return { content: rebuild, applied: 1, rebuilt: true }
  let next = content
  let applied = 0
  for (const change of result.changes) {
    if (!change.before || !next.includes(change.before)) continue
    next = next.replace(change.before, change.after)
    applied += 1
  }
  return { content: next, applied, rebuilt: false }
}
