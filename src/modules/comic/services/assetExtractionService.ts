import { v4 as uuidv4 } from 'uuid'
import { llmService } from './llmService'
import { defaultTemplateContent, renderPromptTemplate } from './promptTemplateRegistry'
import { formatScriptLineWithNumber, readScriptLines, SCRIPT_LINE_SEPARATOR, stripScriptLineNumberPrefix } from './storyboardSync'
import { stripMarkdownEmphasis } from '@comic/utils/markdown'
import type {
  LongProjectAsset,
  LongProjectAssetExtractionCandidate,
  LongProjectAssetExtractionRun,
  LongProjectAssetType,
  LongProjectEvidenceRef,
  LongProjectExtractedState,
  LongProjectStoryboardCell,
  LongProjectStoryboardPanel,
  ModelConfig,
  PromptTemplate,
} from '@comic/types'

interface ModelAsset {
  type?: string
  name?: string
  aliases?: unknown
  importance?: string
  description?: string
  evidence?: unknown
  visualVersion?: { name?: string; description?: string; imagePrompt?: string }
  attributes?: unknown
}

const supportedTypes = new Set<LongProjectAssetType>(['character', 'scene', 'prop'])

function normalize(value: string): string {
  return value.trim().toLocaleLowerCase().replace(/[\s　]+/g, '')
}

function extractJson(content: string): unknown {
  const withoutFence = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  try { return JSON.parse(withoutFence) } catch { /* Try the JSON object within an otherwise valid response. */ }
  const start = withoutFence.indexOf('{')
  const end = withoutFence.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('模型未返回有效 JSON，请调整提示词后重试。')
  return JSON.parse(withoutFence.slice(start, end + 1))
}

function toStrings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean) : []
}

function normalizeAttributes(value: unknown): Record<string, string | string[] | number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const source = value as Record<string, unknown>
  return Object.entries(source).reduce<Record<string, string | string[] | number>>((result, [key, raw]) => {
    if (typeof raw === 'string' || typeof raw === 'number') result[key] = raw
    else if (Array.isArray(raw)) result[key] = toStrings(raw)
    return result
  }, {})
}

function matchExistingAsset(candidate: Pick<LongProjectAssetExtractionCandidate, 'type' | 'name' | 'aliases'>, assets: LongProjectAsset[]): string | undefined {
  const names = new Set([candidate.name, ...candidate.aliases].map(normalize).filter(Boolean))
  return assets.find((asset) => asset.type === candidate.type && [asset.name, ...asset.aliases].some((name) => names.has(normalize(name))))?.id
}

function typeFromHeading(value: string): LongProjectAssetType | undefined {
  const key = stripMarkdownEmphasis(value).trim().replace(/[：:]/g, '')
  return key === '人物' ? 'character' : key === '场景' ? 'scene' : key === '道具' ? 'prop' : undefined
}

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

// 号段解析与「只有号段」判定放在 `utils/evidenceSpec`：对位层（panelEvidenceService）也要用，
// 但不能反向依赖本文件（这里拉着 LLM 服务）。重新导出保持既有调用点与测试不变。
import { looksLikeLineSpecsOnly, parseEvidenceLineSpecs } from '@comic/utils/evidenceSpec'
export { looksLikeLineSpecsOnly, parseEvidenceLineSpecs }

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

function parseChineseAssetReport(content: string): LongProjectAssetExtractionCandidate[] {
  let currentType: LongProjectAssetType | undefined
  let currentName = ''
  let contentLines: string[] = []
  const result: LongProjectAssetExtractionCandidate[] = []
  const flush = () => {
    if (currentType && currentName) {
      const body = contentLines.join('\n')
      const parsed = parseCandidateContent(body)
      result.push({
        id: uuidv4(), type: currentType, name: currentName, content: body.trim(),
        aliases: parsed.aliases, importance: parsed.importance ?? 'major', description: parsed.description,
        evidence: parsed.evidence, attributes: parsed.attributes, states: parsed.states, decision: 'create',
      })
    }
    currentName = ''
    contentLines = []
  }
  for (const rawLine of content.replace(/\r/g, '').split('\n')) {
    // 外部 AI 常把标题加粗（`# **人物**`、`## **资产名**`），先剥掉强调标记再匹配协议
    const line = stripMarkdownEmphasis(rawLine.trim())
    const heading = line.match(/^#\s+(.+)$/)
    if (heading) { flush(); currentType = typeFromHeading(heading[1]); continue }
    const item = line.match(/^##\s+(.+)$/)
    if (item && currentType) { flush(); currentName = item[1].trim(); continue }
    if (currentName) contentLines.push(rawLine)
  }
  flush()
  return result.filter((item) => item.name)
}

function parseLegacyJson(content: string): LongProjectAssetExtractionCandidate[] {
  const parsed = extractJson(content) as { assets?: unknown }
  if (!Array.isArray(parsed.assets)) throw new Error('模型返回格式无法识别，请使用系统输出协议重试。')

  return parsed.assets.reduce<LongProjectAssetExtractionCandidate[]>((result, item) => {
    const asset = item as ModelAsset
    const type = asset.type as LongProjectAssetType
    const name = typeof asset.name === 'string' ? asset.name.trim() : ''
    if (!supportedTypes.has(type) || !name) return result
    const candidate: LongProjectAssetExtractionCandidate = {
      id: uuidv4(),
      type,
      name,
      content: typeof (asset as ModelAsset & { content?: unknown }).content === 'string' ? (asset as ModelAsset & { content: string }).content.trim() : '',
      aliases: toStrings(asset.aliases),
      importance: asset.importance === 'minor' ? 'minor' : 'major',
      description: typeof asset.description === 'string' ? asset.description.trim() : '',
      evidence: toStrings(asset.evidence),
      attributes: normalizeAttributes(asset.attributes),
      decision: 'create',
    }
    if (asset.visualVersion?.name?.trim()) {
      candidate.visualVersion = {
        name: asset.visualVersion.name.trim(),
        description: asset.visualVersion.description?.trim() || '',
        imagePrompt: asset.visualVersion.imagePrompt?.trim() || '',
      }
      candidate.states = [{ id: uuidv4(), ...candidate.visualVersion, matchSource: 'new' }]
    }
    result.push(candidate)
    return result
  }, [])
}

/** 取候选的全部视觉状态；旧数据只有 visualVersion 时按单状态兼容。 */
export function getCandidateStates(candidate: LongProjectAssetExtractionCandidate): LongProjectExtractedState[] {
  if (candidate.states?.length) return candidate.states
  return candidate.visualVersion?.name.trim() ? [{ id: candidate.id, ...candidate.visualVersion, matchSource: 'new' }] : []
}

/** 去掉常见分隔符的紧凑状态名，用于宽松匹配（如「阶段·外观」→「阶段外观」）。 */
function compactName(value: string): string {
  return normalize(value).replace(/[·・•\-—－~～_/|,，、;；:：.。()（）[\]【】]/g, '')
}

/**
 * 状态与已有资产视觉状态的匹配：精确 → 归一化（去空格/大小写）→ 去分隔符 → 包含匹配（较短一侧至少 2 字）。
 * 供提取解析与审核页编辑后重新归属使用。
 */
export function matchVariantForState(state: Pick<LongProjectExtractedState, 'name'>, asset: LongProjectAsset): string | undefined {
  const rawName = state.name.trim()
  if (!rawName) return undefined
  const exact = asset.variants.find((variant) => variant.name.trim() === rawName)
  if (exact) return exact.id
  const norm = normalize(rawName)
  const normalized = asset.variants.find((variant) => normalize(variant.name) === norm)
  if (normalized) return normalized.id
  const compact = compactName(rawName)
  if (!compact) return undefined
  const compactMatch = asset.variants.find((variant) => compactName(variant.name) === compact)
  if (compactMatch) return compactMatch.id
  if (compact.length < 2) return undefined
  return asset.variants.find((variant) => {
    const variantCompact = compactName(variant.name)
    return variantCompact.length >= 2 && (variantCompact.includes(compact) || compact.includes(variantCompact))
  })?.id
}

export function parseAssetExtractionResponse(content: string, existingAssets: LongProjectAsset[]): LongProjectAssetExtractionCandidate[] {
  let candidates: LongProjectAssetExtractionCandidate[]
  try { candidates = parseChineseAssetReport(content) } catch { candidates = [] }
  if (!candidates.length) candidates = parseLegacyJson(content)
  return candidates.map((candidate) => {
    const suggestedAssetId = matchExistingAsset(candidate, existingAssets)
    if (!suggestedAssetId) return candidate
    const asset = existingAssets.find((item) => item.id === suggestedAssetId)
    if (!asset) return { ...candidate, suggestedAssetId, decision: 'merge' }
    // 状态级匹配：模型沿用了已有状态名时标记归属，避免确认时新建重复状态
    const states = getCandidateStates(candidate).map((state) => {
      const suggestedVariantId = matchVariantForState(state, asset)
      return suggestedVariantId ? { ...state, suggestedVariantId, matchSource: 'model' as const } : state
    })
    return { ...candidate, suggestedAssetId, decision: 'merge', states }
  })
}

/** 资产提取提示词的管线上下文：以漫画剧本为唯一内容输入，另带已有资产作连续性基准。 */
export interface AssetExtractionContext {
  /** 项目已有资产，用于状态名沿用与归属建议 */
  existingAssets?: LongProjectAsset[]
  /**
   * 明确声明「本次不携带已有资产」（重新提取时不想被上一次的识别结果影响）。
   * 为 true 时 `{{已有资产}}` 段渲染成一句「当作全新资产识别」的说明，
   * **不能**退化成 `emptyText`（「（项目暂无资产）」）—— 项目里明明有资产，会误导模型。
   * 只影响提示词，不影响候选与已有资产的匹配（同名仍沿用原资产，避免跨章节出现重复人物）。
   */
  withoutExistingAssets?: boolean
}

/**
 * 剧本行数说明头的标记：`buildScriptSourceText` 写入，测试与调用方据此判断当前底稿口径。
 * 行号必须与绑定层同一口径（`readScriptLines`：逐行切、空行不计、从 1 数起），
 * 否则模型写「分镜 N」、程序按第 N 行去对位，会整体错开。
 */
const SCRIPT_LINE_HEADER_PREFIX = '（本章剧本共 '

/**
 * 组装资产提取的内容输入：**带行号的漫画剧本 + 口径说明头**（2026-11-26 起不再吃原文/原文分析）。
 *
 * 只写说明头不够 —— 实测模型会按情节段落**估**位置（真实数据里 50 行剧本，
 * 高中段实际 14~25 被写成 18~31、办公室实际 37~41 被写成 42~46，整体漂 4~6 行），
 * 于是出处错、绑定的资产跟分镜全对不上。所以这里把行号**直接印在每一行开头**：
 * 模型只需要引用看得见的数字，不需要（也不允许）自己数行。
 *
 * 行号口径与绑定层完全一致（`readScriptLines`：逐行切、空行不计、从 1 数起），
 * 否则模型写「分镜 N」、程序按第 N 行对位，还是会整体错开。
 */
export function buildScriptSourceText(script: string): string {
  const lines = readScriptLines(script)
  if (!lines.length) return ''
  const numbered = lines.map(formatScriptLineWithNumber).join('\n')
  const header = `${SCRIPT_LINE_HEADER_PREFIX}${lines.length} 个分镜：剧本一行就是一个分镜页，从上往下第 1 个非空行 = 分镜 1，第 ${lines.length} 个非空行 = 分镜 ${lines.length}。**每行开头的数字就是这一行的分镜号**（下面每一行都写成「行号${SCRIPT_LINE_SEPARATOR}正文」）；写「出处」时**直接引用行首那个数字**，不要自己数、不要按情节推算，号必须是 1~${lines.length} 之间的整数；抄原句时抄「${SCRIPT_LINE_SEPARATOR}」后面的正文，**不要带行首数字和这个竖线**。）`
  return `${header}\n\n${numbered}`
}

/** 一格「人物」字段 → 角色名数组（支持 、／，／, 分隔）。 */
function cellCastNames(cell: LongProjectStoryboardCell): string[] {
  return (cell.cast ?? '')
    .split(/[、,，]/)
    .map((name) => name.trim())
    .filter(Boolean)
}

/** 一页的出场人物：各格「人物」字段去重，保持出现顺序。 */
export function panelCastNames(panel: LongProjectStoryboardPanel): string[] {
  return [...new Set((panel.cells ?? []).flatMap(cellCastNames))]
}

/**
 * 组装"资产提取"提示词：**漫画剧本（带行号说明头）+ 已有资产**（2026-11-26 起）。
 *
 * 章节原文与原文分析不再是提取输入：新管线的资产提取发生在剧本之后，
 * 剧本已经承担了「出场范围 + 视觉事实」两件事；同时带三份文本会让模型在
 * 「原文有、剧本删了」的对象上反复纠结，也让出处行号失去唯一口径。
 *
 * 变量：{{漫画剧本}} / {{已有资产}}（模板没写的变量不会进入提示词）。
 */
export function buildAssetExtractionPrompt(templateContent: string, script: string, context: AssetExtractionContext = {}): string {
  const existingAssets = context.existingAssets ?? []
  const scriptText = buildScriptSourceText(script)
  const existingAssetsText = context.withoutExistingAssets
    ? '（本次不携带已有资产清单：请把本章出现的人物、场景、道具当作全新资产识别，不要沿用任何已有资产名或视觉状态名。）'
    : existingAssets.length
      ? existingAssets.map((asset) => {
          const states = asset.variants.length
            ? asset.variants.map((variant) => {
                const oneLiner = variant.anchor || variant.description || ''
                const brief = oneLiner.length > 30 ? `${oneLiner.slice(0, 30)}…` : oneLiner
                return brief ? `${variant.name}（${brief}）` : variant.name
              }).join('、')
            : '无'
          return `- ${asset.name}（${asset.type === 'character' ? '人物' : asset.type === 'scene' ? '场景' : '道具'}；已有视觉状态：${states}）`
        }).join('\n')
      : undefined
  return renderPromptTemplate({
    type: 'extract',
    content: templateContent.trim() || defaultTemplateContent('extract'),
    values: {
      漫画剧本: scriptText,
      已有资产: existingAssetsText,
    },
  })
}

/**
 * 批量统计候选资产的出现数（确定性计算，不依赖模型）：
 * 有分镜时对每个分镜的扫描文本（画面+对白+旁白+提示词+各格出场人物）做长名优先、命中区间消费的名称匹配，
 * 按分镜计数（出现在 N 个分镜中）；
 * 新管线资产提取先于分镜，无分镜时对剧本文本逐行做同样扫描（每行命中计 1 次）。
 * 返回 候选 id → 出现数。
 */
export function countCandidatesAppearances(
  candidates: Array<Pick<LongProjectAssetExtractionCandidate, 'id' | 'name' | 'aliases'>>,
  panels: LongProjectStoryboardPanel[],
  scriptText?: string,
): Record<string, number> {
  const counts: Record<string, number> = {}
  // 名称索引：候选名 + 全部别名（≥2 字），长名优先
  const entries = candidates
    .flatMap((candidate) => [candidate.name, ...(candidate.aliases ?? [])]
      .map((name) => name.trim())
      .filter((name) => name.length >= 2)
      .map((name) => ({ name, candidateId: candidate.id })))
    .sort((a, b) => b.name.length - a.name.length)
  if (!entries.length) return counts
  /** 对一段文本做长名优先、命中区间消费的扫描；命中的候选各计 1 次。 */
  const countInText = (text: string) => {
    if (!text) return
    const spans: Array<{ start: number; end: number; candidateId: string }> = []
    for (const entry of entries) {
      let searchFrom = 0
      for (;;) {
        const pos = text.indexOf(entry.name, searchFrom)
        if (pos < 0) break
        searchFrom = pos + entry.name.length
        // 与更长名称的命中区间重叠时跳过，避免短名误吃包含它的长名
        if (spans.some(({ start, end }) => pos < end && pos + entry.name.length > start)) continue
        spans.push({ start: pos, end: pos + entry.name.length, candidateId: entry.candidateId })
      }
    }
    for (const { candidateId } of spans) counts[candidateId] = (counts[candidateId] ?? 0) + 1
  }
  if (panels.length) {
    for (const panel of panels) {
      countInText([panel.content, panel.dialogue, panel.narration, panel.imagePrompt, panelCastNames(panel).join(' ')].filter(Boolean).join('\n'))
    }
    return counts
  }
  // 无分镜（新管线常态）：按剧本文本逐行扫描，每行命中计 1 次
  if (scriptText?.trim()) {
    for (const line of scriptText.split('\n')) countInText(line.trim())
  }
  return counts
}

/** 资产展示类型顺序（与审核页左列、图片页分组一致）。 */
const ASSET_TYPE_ORDER: LongProjectAssetType[] = ['character', 'scene', 'prop']

/**
 * 按本章提取结果的顺序给资产排序，让生图工作台列表与「信息」审核页左列一一对应：
 * 先按类型（人物 → 场景 → 道具），组内按候选在 run 中的出现顺序。
 * 候选 → 资产的对应关系优先用 suggestedAssetId；新建资产在确认前没有 id，用名称/别名归一化补位。
 * 不在本次提取结果中的资产排在最后并保持原有相对顺序（稳定排序）；无 run 或无候选时原样返回。
 */
export function sortAssetsByExtractionOrder(assets: LongProjectAsset[], run: LongProjectAssetExtractionRun | null | undefined): LongProjectAsset[] {
  const candidates = (run?.candidates ?? []).filter((candidate) => candidate.decision !== 'ignore' && candidate.decision !== 'pending')
  if (!candidates.length) return assets
  const sequence = ASSET_TYPE_ORDER.flatMap((type) => candidates.filter((candidate) => candidate.type === type))
  const rank = new Map<string, number>()
  sequence.forEach((candidate, index) => {
    if (candidate.suggestedAssetId && !rank.has(candidate.suggestedAssetId)) rank.set(candidate.suggestedAssetId, index)
  })
  for (const asset of assets) {
    if (rank.has(asset.id)) continue
    const names = new Set([asset.name, ...asset.aliases].map(normalize).filter(Boolean))
    const index = sequence.findIndex((candidate) => candidate.type === asset.type && [candidate.name, ...candidate.aliases].some((name) => names.has(normalize(name))))
    if (index >= 0) rank.set(asset.id, index)
  }
  return assets
    .map((asset, index) => ({ asset, index }))
    .sort((a, b) => (rank.get(a.asset.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.asset.id) ?? Number.MAX_SAFE_INTEGER) || a.index - b.index)
    .map((item) => item.asset)
}

export async function extractChapterAssets(options: {
  model: ModelConfig
  template: PromptTemplate
  /** 本章漫画剧本（提取的唯一内容输入；含行号说明由 `buildScriptSourceText` 生成） */
  script: string
  existingAssets: LongProjectAsset[]
  /** 分镜仅用于候选出现次数统计（提取先于分镜时为空） */
  panels?: LongProjectStoryboardPanel[]
  prompt?: string
}) {
  const prompt = options.prompt ?? buildAssetExtractionPrompt(options.template.content, options.script, {
    existingAssets: options.existingAssets,
  })
  const result = await llmService.call({ modelConfig: options.model, userMessage: prompt })
  if (!result.success || !result.content) throw new Error(result.error || '模型没有返回内容')
  const candidates = parseAssetExtractionResponse(result.content, options.existingAssets)
  // 确定性统计每个候选在本章文本中的出现数（有分镜按分镜、无分镜按剧本行），供审核页参考重要性
  const counts = countCandidatesAppearances(candidates, options.panels ?? [], options.script)
  for (const candidate of candidates) candidate.panelAppearances = counts[candidate.id] ?? 0
  return { rawResponse: result.content, candidates }
}
