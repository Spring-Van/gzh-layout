import { v4 as uuidv4 } from 'uuid'
import { llmService } from './llmService'
import { defaultTemplateContent, renderPromptTemplate } from './promptTemplateRegistry'
import { stripMarkdownEmphasis } from '@comic/utils/markdown'
import type {
  LongProjectAsset,
  LongProjectAssetExtractionCandidate,
  LongProjectAssetExtractionRun,
  LongProjectAssetType,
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

/** 资产提取提示词的管线上下文：新管线下汇总原文分析、剧本与已有资产。 */
export interface AssetExtractionContext {
  /** 原文分析文档内容（管线第一环节产物） */
  analysis?: string
  /** 漫画剧本文档内容（管线第二环节产物） */
  script?: string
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
 * 剧本兜底底稿的说明头：与 buildExtractionSourceText 同源。
 * 提示词组装时据此判断「剧本是否已经整份进入章节底稿」，避免同一份剧本被渲染两遍。
 */
const SCRIPT_FALLBACK_HEADER = '（说明：本章从剧本开始创作，无原文；以下为漫画剧本全文，请以此作为提取底稿。）'
/** 无原文时，{{漫画剧本}} 段改为一句指路说明，不再重复整份剧本。 */
const SCRIPT_IN_SOURCE_NOTE = '（本章无原文：剧本全文已作为上方【章节原文】底稿提供，此处不再重复。）'

/**
 * 组装资产提取的"章节底稿"：原文优先；本章从剧本开始（无原文）时以漫画剧本兜底，
 * 并加说明头告知模型底稿来源，避免误把剧本当作原文。
 * 两者皆空时返回空串（调用方以此判定是否允许提取）。
 */
export function buildExtractionSourceText(original: string, script: string): string {
  const trimmedOriginal = original.trim()
  if (trimmedOriginal) return trimmedOriginal
  const trimmedScript = script.trim()
  if (!trimmedScript) return ''
  return `${SCRIPT_FALLBACK_HEADER}\n\n${trimmedScript}`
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
 * 组装"资产提取"提示词：章节底稿（原文，无原文时剧本兜底）+ 原文分析 + 漫画剧本 + 已有资产。
 * 变量：{{章节原文}} / {{原文分析}} / {{漫画剧本}} / {{已有资产}}；
 * 新管线（2026-09-18）资产提取先于分镜生成，不再提供 {{分镜概要}} 变量（模板侧注册同步移除）。
 */
export function buildAssetExtractionPrompt(templateContent: string, chapterContent: string, context: AssetExtractionContext = {}): string {
  const existingAssets = context.existingAssets ?? []
  // 无原文时剧本已整份拼进「章节原文」底稿：这里再渲染一遍等于同一份剧本双倍占 token
  const scriptInSource = Boolean(context.script?.trim()) && chapterContent.trimStart().startsWith(SCRIPT_FALLBACK_HEADER)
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
      章节原文: chapterContent,
      原文分析: context.analysis,
      漫画剧本: scriptInSource ? SCRIPT_IN_SOURCE_NOTE : context.script,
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
  chapterContent: string
  existingAssets: LongProjectAsset[]
  /** 新管线上下文：原文分析 / 剧本 / 分镜（用于提示词与出现次数统计） */
  analysis?: string
  script?: string
  panels?: LongProjectStoryboardPanel[]
  prompt?: string
}) {
  const prompt = options.prompt ?? buildAssetExtractionPrompt(options.template.content, options.chapterContent, {
    analysis: options.analysis,
    script: options.script,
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
