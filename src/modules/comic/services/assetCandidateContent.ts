/**
 * 资产候选 ⇄ Markdown 正文的纯函数层。
 *
 * 这里的 Markdown（别名／重要性／字段行／### 视觉状态块）是**程序自己生成、给审核页编辑用的**，
 * 与模型输出协议无关：2026-12-01 起模型只返回 JSON（见 `assetExtractionJsonParser`），
 * 解析后用 `serializeCandidateContent` 重新生成这份 Markdown，审核页 textarea、资产库展示、
 * 确认落库全链路照旧消费 `candidate.content`。
 *
 * 抽成独立模块的原因：JSON 解析器要调 `serializeCandidateContent`，而 `assetExtractionService`
 * 要调 JSON 解析器 —— 放在 service 里就成循环依赖。
 */
import { v4 as uuidv4 } from 'uuid'
import { stripMarkdownEmphasis } from '@comic/utils/markdown'
import type {
  LongProjectAssetExtractionCandidate,
  LongProjectExtractedState,
} from '@comic/types'

function splitValue(value: string): string[] { return value.split(/[、,，；;\n]/).map((item) => item.trim()).filter(Boolean) }

/** 单个资产候选的字段解析结果；importance 未出现对应行时为 undefined，便于调用方保留旧值。 */
export interface ParsedCandidateFields {
  aliases: string[]
  importance?: 'major' | 'minor'
  description: string
  evidence: string[]
  attributes: Record<string, string | string[] | number>
  states: LongProjectExtractedState[]
}

/**
 * 解析单个资产候选的 Markdown 正文（## 标题之后的内容），提取字段与视觉状态。
 * 供审核页在编辑资产信息后同步下方结构化数据；与 serializeCandidateContent 可互相往返。
 */
export function parseCandidateContent(content: string): ParsedCandidateFields {
  let currentState: LongProjectExtractedState | undefined
  /** 状态字段出现在 ### 视觉状态 标题之前时先缓冲，待标题创建状态后回填 */
  let pendingStateFields: { description?: string; imagePrompt?: string; tags?: string[]; anchor?: string } = {}
  const result: ParsedCandidateFields = { aliases: [], description: '', evidence: [], attributes: {}, states: [] }
  /**
   * 按名称取视觉状态，不存在时新建。
   * 模型可能同时以「- 视觉状态：X」字段和「### 视觉状态：X」标题输出同一状态，需按名称去重，避免产生多余的空状态。
   */
  const getOrCreateState = (name: string): LongProjectExtractedState => {
    const trimmed = name.trim()
    const existing = result.states.find((state) => state.name.trim() === trimmed)
    if (existing) return existing
    const state: LongProjectExtractedState = { id: uuidv4(), name: trimmed, description: '', imagePrompt: '', matchSource: 'new' }
    result.states.push(state)
    return state
  }
  /** 将缓冲字段填充到状态（仅补空缺，不覆盖块内已有值） */
  const applyPendingFields = (state: LongProjectExtractedState) => {
    if (pendingStateFields.description && !state.description) state.description = pendingStateFields.description
    if (pendingStateFields.imagePrompt && !state.imagePrompt) state.imagePrompt = pendingStateFields.imagePrompt
    if (pendingStateFields.tags?.length && !state.tags) state.tags = pendingStateFields.tags
    if (pendingStateFields.anchor && !state.anchor) state.anchor = pendingStateFields.anchor
    pendingStateFields = {}
  }
  for (const rawLine of content.replace(/\r/g, '').split('\n')) {
    // 外部 AI 常把字段名加粗（`- **别名**：…`、`### **视觉状态：X**`），先剥掉强调标记再匹配协议
    const line = stripMarkdownEmphasis(rawLine.trim())
    // ### 视觉状态：xxx → 开启一个新状态块；同名状态已存在（如已按字段形式输出）时复用
    const stateHeading = line.match(/^###\s*(?:视觉状态|视觉版本)[：:]\s*(.+)$/)
    if (stateHeading) {
      currentState = getOrCreateState(stateHeading[1])
      applyPendingFields(currentState)
      continue
    }
    const field = line.match(/^[-*]\s*([^：:]+)[：:]\s*(.*)$/)
    if (!field) continue
    const key = field[1].trim(); const value = field[2].trim()
    if (key === '别名') result.aliases = splitValue(value)
    else if (key === '原文依据') result.evidence = splitValue(value)
    else if (key === '重要性') result.importance = value === '次要' || value === 'minor' ? 'minor' : 'major'
    else if (key === '描述' || key === '资产描述') result.description = value
    else if (key === '视觉状态' || key === '视觉版本') {
      // 兼容旧协议：单状态字段形式；同名状态已存在（如已有 ### 标题块）时复用，避免重复
      currentState = getOrCreateState(value)
      applyPendingFields(currentState)
    } else if (key === '视觉描述') {
      // 字段可能出现在状态标题之前（资产字段位置），缓冲待回填，避免丢失
      if (currentState) currentState.description = value
      else pendingStateFields.description = value
    } else if (key === '剧情锚点') {
      // 状态何时/因何切换生效（新管线要求逐状态输出），与视觉描述同样支持块外缓冲
      if (currentState) currentState.anchor = value
      else pendingStateFields.anchor = value
    } else if (key === '绘画提示词') {
      // 向后兼容：提取阶段已不再要求输出绘画提示词（改由「资产绘画提示词」环节基于视觉描述生成），
      // 但旧协议结果与手动导入的 Markdown 仍可能带此字段，照旧解析，避免已有数据丢失。
      if (currentState) currentState.imagePrompt = value
      else pendingStateFields.imagePrompt = value
    } else if (key === '状态标签') {
      if (currentState) currentState.tags = splitValue(value)
      else pendingStateFields.tags = splitValue(value)
    } else if (key === '出处') {
      // 状态级「出处」已下线（2026-12-08，出处对位整层删除）：旧数据 / 旧模板里还有这一行，
      // 必须显式丢弃 —— 落到 attributes 会被写回资产信息，甚至被当成自定义字段带进提示词。
      continue
    } else if (value) result.attributes = { ...result.attributes, [key]: value }
  }
  // 前导字段未被任何标题消费：落到默认状态，避免数据丢失
  if (pendingStateFields.description || pendingStateFields.imagePrompt || pendingStateFields.tags?.length || pendingStateFields.anchor) {
    applyPendingFields(getOrCreateState('默认状态'))
  }
  return result
}

/** 将候选资产的字段与视觉状态序列化为 Markdown 内容；供视觉状态弹窗编辑后回写资产信息。 */
export function serializeCandidateContent(candidate: LongProjectAssetExtractionCandidate): string {
  const lines: string[] = []
  if (candidate.aliases.length) lines.push(`- 别名：${candidate.aliases.join('、')}`)
  lines.push(`- 重要性：${candidate.importance === 'minor' ? '次要' : '主要'}`)
  if (candidate.description) lines.push(`- 描述：${candidate.description}`)
  if (candidate.evidence.length) lines.push(`- 原文依据：${candidate.evidence.join('、')}`)
  for (const [key, value] of Object.entries(candidate.attributes ?? {})) {
    if (Array.isArray(value)) { if (value.length) lines.push(`- ${key}：${value.join('、')}`) }
    else if (value !== '' && value !== null && value !== undefined) lines.push(`- ${key}：${String(value)}`)
  }
  for (const state of getCandidateStates(candidate)) {
    lines.push('', `### 视觉状态：${state.name.trim()}`)
    if (state.description) lines.push(`- 视觉描述：${state.description}`)
    if (state.anchor) lines.push(`- 剧情锚点：${state.anchor}`)
    if (state.tags?.length) lines.push(`- 状态标签：${state.tags.join('、')}`)
    if (state.imagePrompt) lines.push(`- 绘画提示词：${state.imagePrompt}`)
  }
  return lines.join('\n')
}



/** 取候选的全部视觉状态；旧数据只有 visualVersion 时按单状态兼容。 */
export function getCandidateStates(candidate: LongProjectAssetExtractionCandidate): LongProjectExtractedState[] {
  if (candidate.states?.length) return candidate.states
  return candidate.visualVersion?.name.trim() ? [{ id: candidate.id, ...candidate.visualVersion, matchSource: 'new' }] : []
}
