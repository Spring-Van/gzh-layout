import { llmService } from './llmService'
import { defaultTemplateContent, renderPromptTemplate } from './promptTemplateRegistry'
import { formatScriptLineWithNumber, readScriptLines, SCRIPT_LINE_SEPARATOR } from './storyboardSync'
import { parseAssetExtractionJson } from './assetExtractionJsonParser'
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


function normalize(value: string): string {
  return value.trim().toLocaleLowerCase().replace(/[\s　]+/g, '')
}




function matchExistingAsset(candidate: Pick<LongProjectAssetExtractionCandidate, 'type' | 'name' | 'aliases'>, assets: LongProjectAsset[]): string | undefined {
  const names = new Set([candidate.name, ...candidate.aliases].map(normalize).filter(Boolean))
  return assets.find((asset) => asset.type === candidate.type && [asset.name, ...asset.aliases].some((name) => names.has(normalize(name))))?.id
}


// 候选字段 ⇄ Markdown 的纯函数已抽到 `assetCandidateContent`（JSON 解析器与审核页共用，避免循环依赖）。
// 这里重新导出保持既有调用点与测试不变；getCandidateStates 本模块确认落库路径也要用。
import { getCandidateStates } from './assetCandidateContent'
export {
  parseEvidenceValue, serializeEvidenceValue, parseCandidateContent, serializeCandidateContent, getCandidateStates,
  type ParsedCandidateFields,
} from './assetCandidateContent'
export { looksLikeLineSpecsOnly, parseEvidenceLineSpecs } from '@comic/utils/evidenceSpec'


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

/**
 * 解析模型返回的资产提取结果（**JSON 协议**，见 `assetExtractionJsonParser`），
 * 再与项目已有资产做归属匹配。解析失败直接抛 `AssetExtractionJsonError`，不做旧 Markdown 协议回退。
 */
export function parseAssetExtractionResponse(content: string, existingAssets: LongProjectAsset[]): LongProjectAssetExtractionCandidate[] {
  return parseAssetExtractionJson(content).map((candidate) => {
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
