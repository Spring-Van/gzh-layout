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
import { stripScriptLineNumberPrefix } from './storyboardSync'
import { stripMarkdownEmphasis } from '@comic/utils/markdown'
import { looksLikeLineSpecsOnly, parseEvidenceLineSpecs } from '@comic/utils/evidenceSpec'
import type {
  LongProjectAssetExtractionCandidate,
  LongProjectEvidenceRef,
  LongProjectExtractedState,
} from '@comic/types'

export { looksLikeLineSpecsOnly, parseEvidenceLineSpecs }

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
 * 「分镜 N」或「分镜 N-M」前缀。区间分隔符模型会写成 - ~ ～ — – 至 到 之一，一律认；
 * 数字后的「镜」「行」是口语写法，允许出现在两端。
 */
const EVIDENCE_PREFIX_PATTERN = /^(?:分镜|镜|第)\s*([^｜|:：]+)[｜|:：]\s*(.+)$/

/**
 * 解析「- 出处：」字段值 → 状态出处列表。
 *
 * 协议：`分镜 3、4、5、6｜她把外套甩在椅背上…；分镜 12-20｜甲片上的血已经干了`，号段可省略。
 * **逐镜列举优先**：让模型写区间（`3-11`）它会概括、边界数错，一漏就是一大段；
 * 让它把分镜号逐个报出来，它必须一镜一镜核对，漏的只会是单镜 —— 而且「漏哪镜」是能看出来的。
 * 条目切分只认「；后接『分镜…｜』或含『｜』」的片段 —— 原文片段自己带分号（「她说；然后走了」）
 * 时不能凭分号硬切，否则一句原文会被拆成两条废证据。
 */
export function parseEvidenceValue(value: string): LongProjectEvidenceRef[] {
  const parts = String(value ?? '').split(/[；;]/).map((part) => part.trim()).filter(Boolean)
  const merged: string[] = []
  for (const part of parts) {
    const startsNew = /^(?:分镜|镜|第)\s*\d+/.test(part) || part.includes('｜') || !merged.length
    if (startsNew) merged.push(part)
    else merged[merged.length - 1] = `${merged[merged.length - 1]}；${part}`
  }
  return merged.flatMap((item) => {
    const matched = item.match(EVIDENCE_PREFIX_PATTERN)
    if (matched) {
      // 模型会把剧本行首的「12｜」顺手抄进原句：行号是提示词里的坐标，不属于原文，
      // 落库前必须剥掉，否则归一时永远带一个竖线，全章任何一行都匹配不上（出处整条作废）。
      const text = stripScriptLineNumberPrefix(matched[2]).trim()
      if (!text) return []
      const specs = parseEvidenceLineSpecs(matched[1])
      // 一段一个 ref：每段都有自己的起点行，校验时各段按自己的原句定位
      return specs.map((spec) => ({
        scriptLine: spec.start,
        endLine: spec.end > spec.start ? spec.end : undefined,
        text,
      }))
    }
    const bare = stripScriptLineNumberPrefix(item.replace(/^[｜|:：\s]+/, '')).trim()
    if (!bare) return []
    // 只有号段、没写「｜原句」：落成**没有原句的声明**（行号即依据）。
    // 不能当成原句 —— 那样 scriptLine 为空，绑定层没有锚点，整条状态一镜都绑不上。
    if (looksLikeLineSpecsOnly(bare)) {
      return parseEvidenceLineSpecs(bare).map((spec) => ({
        scriptLine: spec.start,
        endLine: spec.end > spec.start ? spec.end : undefined,
        text: '',
      }))
    }
    return [{ text: bare }]
  })
}

/**
 * 出处列表 → 一行「- 出处：」字段值（与 `parseEvidenceValue` 互逆，供审核页编辑后回写）。
 *
 * 三种形态都要能写出来并原样读回：
 * - 有号有句 `分镜 3-5｜原句`；
 * - 只有号段 `分镜 1-3、15-25`（模型/用户常这么写，落库后 `text` 为空）；
 * - 只有原句 `｜原句` —— 不加前缀会被当成上一条后半句并回去（原句自己可能带分号）。
 */
export function serializeEvidenceValue(refs: LongProjectEvidenceRef[] | undefined): string {
  return (refs ?? [])
    .map((ref) => {
      const text = (ref.text ?? '').trim()
      const end = ref.scriptLine && ref.endLine && ref.endLine > ref.scriptLine ? `-${ref.endLine}` : ''
      const spec = ref.scriptLine ? `分镜 ${ref.scriptLine}${end}` : ''
      if (!text) return spec
      return spec ? `${spec}｜${text}` : `｜${text}`
    })
    .filter(Boolean)
    .join('；')
}

/**
 * 解析单个资产候选的 Markdown 正文（## 标题之后的内容），提取字段与视觉状态。
 * 供审核页在编辑资产信息后同步下方结构化数据；与 serializeCandidateContent 可互相往返。
 */
export function parseCandidateContent(content: string): ParsedCandidateFields {
  let currentState: LongProjectExtractedState | undefined
  /** 状态字段出现在 ### 视觉状态 标题之前时先缓冲，待标题创建状态后回填 */
  let pendingStateFields: { description?: string; imagePrompt?: string; tags?: string[]; anchor?: string; evidence?: LongProjectEvidenceRef[] } = {}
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
    if (pendingStateFields.evidence?.length && !state.evidence?.length) state.evidence = pendingStateFields.evidence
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
      // 状态级出处（「分镜 N｜原句」）：分镜绑定的默认依据。与资产级「原文依据」分开，
      // 前者用于绑定、后者是审核页给人看的资产存在依据，混用会把整章的资产级证据塞进第一条状态。
      const refs = parseEvidenceValue(value)
      if (!refs.length) continue
      if (currentState) currentState.evidence = [...(currentState.evidence ?? []), ...refs]
      else pendingStateFields.evidence = [...(pendingStateFields.evidence ?? []), ...refs]
    } else if (value) result.attributes = { ...result.attributes, [key]: value }
  }
  // 前导字段未被任何标题消费：落到默认状态，避免数据丢失
  if (pendingStateFields.description || pendingStateFields.imagePrompt || pendingStateFields.tags?.length || pendingStateFields.anchor || pendingStateFields.evidence?.length) {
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
    if (state.evidence?.length) lines.push(`- 出处：${serializeEvidenceValue(state.evidence)}`)
    if (state.imagePrompt) lines.push(`- 绘画提示词：${state.imagePrompt}`)
  }
  return lines.join('\n')
}



/** 取候选的全部视觉状态；旧数据只有 visualVersion 时按单状态兼容。 */
export function getCandidateStates(candidate: LongProjectAssetExtractionCandidate): LongProjectExtractedState[] {
  if (candidate.states?.length) return candidate.states
  return candidate.visualVersion?.name.trim() ? [{ id: candidate.id, ...candidate.visualVersion, matchSource: 'new' }] : []
}
