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
  buildGenerateSystemPrompt,
  type OptimizeStrength,
} from '../rules'
import type {
  FrameworkKey,
  PromptDomain,
  PromptOptimizeResult,
  PromptRuleSettings,
  RequirementAnalysis,
  RequirementCard,
} from '../types'
import { emptyRequirementCard } from '../types'
import { parseJsonLoose, toStringArray, toText } from './promptJson'

/** 统一返回结构：调用方不需要区分异常与业务失败 */
export type PromptRuleResult<T> = { success: true; data: T } | { success: false; error: string }

/** 引导对话用这个标记表示「信息已足够」；流式展示时需要从正文中剔除 */
export const READY_MARKER = '[[READY]]'

const DOMAINS: PromptDomain[] = ['text', 'image', 'video', 'code', 'agent', 'persona', 'data', 'other']

const DOMAIN_FRAMEWORK: Record<PromptDomain, FrameworkKey> = {
  text: 'structured',
  image: 'visual',
  video: 'visual',
  code: 'code',
  agent: 'agent',
  persona: 'persona',
  data: 'structured',
  other: 'generic',
}

/** 把「系统规则」和当前阶段的规则拼成一段系统提示词 */
function composeSystem(base: string, stageRule: string): string {
  return [base.trim(), stageRule.trim()].filter(Boolean).join('\n\n')
}

/** 把模型给的类型值收敛到白名单 */
function normalizeDomain(value: unknown, fallback: PromptDomain = 'other'): PromptDomain {
  return typeof value === 'string' && (DOMAINS as string[]).includes(value) ? (value as PromptDomain) : fallback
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
  card.goal = toText(raw.goal)
  card.deliverable = toText(raw.deliverable)
  card.audience = typeof raw.audience === 'string' && raw.audience.trim() ? raw.audience.trim() : null
  card.inputs = toStringArray(raw.inputs)
  card.constraints = toStringArray(raw.constraints)
  card.outputContract = toStringArray(raw.outputContract)
  card.qualityBar = toStringArray(raw.qualityBar)
  card.assumptions = toStringArray(raw.assumptions)
  card.unknowns = Array.isArray(raw.unknowns)
    ? raw.unknowns
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
        .map(item => ({
          field: toText(item.field, '未知字段'),
          why: toText(item.why),
          impact: toText(item.impact),
        }))
        .slice(0, 5)
    : []
  return card
}

/** 归一化需求报告 */
function normalizeAnalysis(raw: unknown): RequirementAnalysis | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  const cardSource = record.card && typeof record.card === 'object' ? record.card : record
  const card = normalizeCard(cardSource)
  if (!card.goal && !card.deliverable) return null
  const domain = normalizeDomain(record.domain)
  return {
    domain,
    secondary: record.secondary === undefined || record.secondary === null ? null : normalizeDomain(record.secondary),
    confidence: typeof record.confidence === 'number' ? Math.min(1, Math.max(0, record.confidence)) : 0,
    evidence: toText(record.evidence),
    frameworkKey: normalizeFramework(record.frameworkKey, domain),
    card,
  }
}

/** 调用模型并要求返回 JSON；解析失败时追加一次纠正重试 */
async function callJson(
  model: ModelConfig,
  systemPrompt: string,
  userMessage: string,
): Promise<PromptRuleResult<unknown>> {
  const first = await llmService.call({ modelConfig: model, systemPrompt, userMessage })
  if (!first.success || !first.content) {
    return { success: false, error: first.error || '模型没有返回内容' }
  }
  const parsed = parseJsonLoose(first.content)
  if (parsed) return { success: true, data: parsed }

  const retry = await llmService.call({
    modelConfig: model,
    systemPrompt,
    userMessage: `${userMessage}\n\n上一次输出无法解析为 JSON。请只输出一个合法 JSON 对象，不要解释、不要代码块。`,
  })
  if (!retry.success || !retry.content) {
    return { success: false, error: retry.error || '模型没有返回内容' }
  }
  const retryParsed = parseJsonLoose(retry.content)
  if (retryParsed) return { success: true, data: retryParsed }
  return { success: false, error: '模型返回的内容不是合法 JSON，请重试或更换模型' }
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
): Promise<PromptRuleResult<RequirementAnalysis>> {
  const userMessage = [
    `对话记录：\n${transcript}`,
    extraContext.trim() ? `附件内容：\n${extraContext.trim()}` : '',
    '请基于整段对话输出需求报告 JSON。',
  ]
    .filter(Boolean)
    .join('\n\n')

  const result = await callJson(model, composeSystem(settings.system, settings.requirement), userMessage)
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
    `当前轮次：第 ${round} 轮用户回答（安全上限 8 轮；请按提问计划推进，先判断哪些维度已在对话中覆盖，再由你决定是否收尾）`,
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
): Promise<PromptRuleResult<string[]>> {
  const userMessage = [
    `需求报告：\n${reportText}`,
    extraContext.trim() ? `附件内容：\n${extraContext.trim()}` : '',
    '请输出关键指令 JSON。',
  ]
    .filter(Boolean)
    .join('\n\n')

  const result = await callJson(model, composeSystem(settings.system, settings.thinking), userMessage)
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
): Promise<PromptRuleResult<string>> {
  const userMessage = [
    `需求报告：\n${reportText}`,
    `关键指令：\n${directives.map(item => `- ${item}`).join('\n')}`,
    extraContext.trim() ? `附件内容：\n${extraContext.trim()}` : '',
    `请按 ${frameworkKey} 模板输出专业提示词初稿正文。`,
  ]
    .filter(Boolean)
    .join('\n\n')

  const response = await llmService.call({
    modelConfig: model,
    systemPrompt: composeSystem(settings.system, buildGenerateSystemPrompt(settings.generate, frameworkKey)),
    userMessage,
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
): Promise<PromptRuleResult<string[]>> {
  const result = await callJson(
    model,
    composeSystem(settings.system, settings.advice),
    `提示词初稿：\n${draftPrompt}\n\n请输出优化建议 JSON。`,
  )
  if (!result.success) return result
  const raw = result.data as Record<string, unknown>
  const advice = toStringArray(raw.advice ?? raw.items ?? raw)
  if (!advice.length) return { success: false, error: '模型没有给出可用的优化建议，请重试' }
  return { success: true, data: advice.slice(0, 8) }
}

/** 应用建议，流式输出最终提示词 */
export async function applyAdvice(
  model: ModelConfig,
  draftPrompt: string,
  advice: string[],
  settings: PromptRuleSettings = DEFAULT_RULES,
  onChunk?: (text: string) => void,
): Promise<PromptRuleResult<string>> {
  const userMessage = [
    `提示词初稿：\n${draftPrompt}`,
    `优化建议：\n${advice.map(item => `- ${item}`).join('\n')}`,
    '请输出最终提示词正文。',
  ].join('\n\n')

  const response = await llmService.call({
    modelConfig: model,
    systemPrompt: composeSystem(settings.system, settings.apply),
    userMessage,
    onChunk,
  })
  if (!response.success || !response.content?.trim()) {
    return { success: false, error: response.error || '模型没有返回内容' }
  }
  return { success: true, data: response.content.trim() }
}

/** 过滤掉无法在原文中精确定位的改动，避免「应用」时静默失败 */
function filterApplicableChanges(content: string, result: PromptOptimizeResult): PromptOptimizeResult {
  return {
    ...result,
    changes: result.changes.filter(change => change.before && content.includes(change.before)),
  }
}

/** 优化提示词：轻修 / 重构 */
export async function optimizePrompt(
  model: ModelConfig,
  content: string,
  feedback: string,
  strength: OptimizeStrength,
  settings: PromptRuleSettings = DEFAULT_RULES,
): Promise<PromptRuleResult<PromptOptimizeResult>> {
  const userMessage = `修改强度：${strength === 'light' ? '轻修（只改问题段落）' : '重构（可调整结构）'}\n\n当前提示词：\n${content}\n\n用户反馈或失败样例：\n${feedback}`
  const result = await callJson(model, composeSystem(settings.system, settings.optimize), userMessage)
  if (!result.success) return result
  const raw = result.data as Record<string, unknown>
  const normalized: PromptOptimizeResult = {
    diagnosis: Array.isArray(raw.diagnosis)
      ? raw.diagnosis
          .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
          .map(item => ({
            segment: toText(item.segment),
            type: toText(item.type),
            issue: toText(item.issue),
            evidence: toText(item.evidence),
          }))
      : [],
    changes: Array.isArray(raw.changes)
      ? raw.changes
          .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
          .map(item => ({
            segment: toText(item.segment),
            before: toText(item.before),
            after: toText(item.after),
            reason: toText(item.reason),
          }))
          .filter(change => change.before && change.after)
      : [],
    untouched: toText(raw.untouched),
    outOfScope: toStringArray(raw.outOfScope),
  }
  return { success: true, data: filterApplicableChanges(content, normalized) }
}

/**
 * 把优化片段应用到原文。
 * @returns 新内容与实际替换成功的条数；未匹配的片段会原样保留
 */
export function applyOptimizeChanges(
  content: string,
  changes: PromptOptimizeResult['changes'],
): { content: string; applied: number } {
  let next = content
  let applied = 0
  for (const change of changes) {
    if (!change.before || !next.includes(change.before)) continue
    next = next.replace(change.before, change.after)
    applied += 1
  }
  return { content: next, applied }
}
