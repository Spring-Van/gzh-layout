import { llmService } from './llmService'
import { renderPromptTemplate } from './promptTemplateRegistry'
import { buildStyleContext } from './assetPromptService'
import { cellCountLabel, formatCellsForPrompt, serializeBindings } from './storyboardService'
import { buildBlockText, computeBlockImageNumbers, getBlocksByPosition } from '@comic/utils/sharedBlocks'
import { renderRefUsage, DEFAULT_REF_USAGE } from './refUsage'
import type { LongProjectAsset, LongProjectPanelArtwork, LongProjectStoryboardAssetBinding, LongProjectStoryboardPanel, LongProjectStoryboardSpeech, ModelConfig, PromptInsertPosition, SharedPromptBlock } from '@comic/types'
import { buildCastRoster, coerceCastList, extractJsonValues, type RawCastItem } from './panelCastService'

/**
 * 本环节**没有内置默认模板**：画面描述的拼法由用户自己的模板决定
 * （设置页新建 → 类型选「分镜画面描述」/「分镜画面描述（整章一次生成）」→ 点「填入推荐模板」得到底稿）。
 * 因此这里不再导出 DEFAULT_*_TEMPLATE，也不做任何"模板缺失时兜底"。
 */

/** 滑动窗口默认长度：推导第 i 镜时携带前 K 镜的上下文。 */
export const DEFAULT_PREV_PANEL_WINDOW = 2

/**
 * 章节分镜清单：每镜一行 `分镜N：正文`（静态拼接，不调模型）。
 *
 * **逐镜模板的 `{{本章分镜概要}}` 与整章模板的 `{{全章分镜}}` 共用这一个拼法**（2026-11-29）：
 * 分镜 = 剧本一行，`panel.content` 就是那一行原文，台词与旁白已经写在里面；
 * 早期的「序号／建议格数／出场资产／本页文字／分镜说明书」多段拼装只适用于页块协议的分镜，
 * 现在再拼一遍等于把同一句话拆成两份、还给模型塞一份过期的台词清单。
 */
export function buildChapterOutline(panels: LongProjectStoryboardPanel[]): string {
  return panels.map((panel) => `分镜${panel.order}：${panel.content}`).join('\n')
}

const ASSET_TYPE_LABEL: Record<LongProjectAsset['type'], string> = {
  character: '人物',
  scene: '场景',
  prop: '道具',
}

/**
 * 画面描述环节的「资产名册」：把资产库里**实际存在的规范名**提前交给模型。
 *
 * 为什么必须有这一段：资产提取与画面描述是两个互不相干的 LLM 环节，除了剧本原文
 * 没有任何共享词汇 —— 资产侧把场景起成「池家住宅开放式餐厨起居区」，描述侧按人话写
 * 「厨房」，生成完按名字绑定就是 0 命中（实测同一章 50 镜里只有 9 镜能对上，
 * 其余全靠章节默认状态硬凑）。把规范名 + 别名当输入交下去，模型写出来的就是库里的名字，
 * 绑定层零成本命中；别名同时兜住「剧本里叫上司、资产叫殷总」这类称谓差。
 *
 * **不按「本章已有绑定」过滤**（传进来的就是整份名册）：画面描述生成同时承担出场资产判定，
 * 过滤会把它没绑过的资产（首次推导、刚提取完、旁白里才第一次出场的人物）挡在名册外，
 * 模型就永远绑不上。范围由调用方决定 —— 长篇分镜页传「本章资产名册」，
 * 且**解析侧必须用同一份列表**，否则短编号会对不上（编号按列表顺序现算）。
 *
 * `includeCodes` 打开时，每个资产前加 `[A1]` 这类本次调用专用的短编号，
 * 每个状态前加 `A1-2`：模型用编号回答，程序译回 id —— 模型抄长 id 不可靠，抄短编号稳定。
 * 编号只在这一次调用内有效，**不落库**。
 */
export function buildAssetGlossaryText(
  assets: LongProjectAsset[],
  options?: {
    /**
     * 逐镜推导时传当前镜：给「本镜要用哪个视觉状态」的资产打上〔本镜：状态名〕。
     *
     * 状态本来就是绑定层的结论（出处区间 + 覆盖行定出来的），描述层如果不看它，
     * 就会按剧本自由写服装/年龄，写出来跟参考图打架：参考图是「高中·校园装」，
     * 描述写「她穿着职业套装」。状态只在这一镜成立，所以整章版没有这个标注。
     */
    focusPanel?: LongProjectStoryboardPanel
    /** 给资产与状态加本次调用专用的短编号（画面描述同时产出绑定 JSON 时必须打开）。 */
    includeCodes?: boolean
    /**
     * 说明段（项目级自定义文案）：缺省用 `DEFAULT_ASSET_ROSTER_NOTES`。纯文本，改啥显示啥。
     */
    notes?: string
  },
): string {
  if (!assets.length) return '（本章尚未建立资产：人物、场景、道具按剧本原文的称呼写，不要另起专名。）'
  // 当前镜已定的视觉状态（可能一镜多状态：换装过渡、变身前后同框）
  const focusStates = new Map<string, string[]>()
  for (const binding of options?.focusPanel?.assetBindings ?? []) {
    if (!binding.assetId || !binding.visualVersionName) continue
    const states = focusStates.get(binding.assetId) ?? []
    if (!states.includes(binding.visualVersionName)) states.push(binding.visualVersionName)
    focusStates.set(binding.assetId, states)
  }
  const rosterCodes = new Map(buildCastRoster(assets).entries.map((entry) => [entry.asset.id, entry]))
  const groups: Array<[LongProjectAsset['type'], string[]]> = [['character', []], ['scene', []], ['prop', []]]
  let hasStateNote = false
  for (const asset of assets) {
    const aliases = asset.aliases.map((alias) => alias.trim()).filter((alias) => alias && alias !== asset.name)
    const states = focusStates.get(asset.id)
    const stateNote = states?.length ? `〔本镜：${states.join('／')}〕` : ''
    if (stateNote) hasStateNote = true
    const aliasNote = aliases.length ? `（别名：${aliases.join('／')}）` : ''
    const rosterEntry = rosterCodes.get(asset.id)
    const codedStates = options?.includeCodes && rosterEntry?.variants.length
      ? `〔可绑定状态：${rosterEntry.variants.map((item) => `${item.code}=${item.variant.name}`).join('；')}〕`
      : ''
    const assetCode = options?.includeCodes && rosterEntry ? `[${rosterEntry.code}]` : ''
    groups.find(([type]) => type === asset.type)?.[1].push(`${assetCode}${asset.name}${stateNote}${aliasNote}${codedStates}`)
  }
  const lines = groups
    .filter(([, names]) => names.length)
    .map(([type, names]) => `${ASSET_TYPE_LABEL[type]}：${names.join('、')}`)
  if (!lines.length) return '（本章尚未建立资产：人物、场景、道具按剧本原文的称呼写，不要另起专名。）'
  const notes = (options?.notes ?? '').trim() || DEFAULT_ASSET_ROSTER_NOTES
  // 「按本镜状态画」这句只在名册里确实出现了〔本镜：…〕标注时才有意义，由代码自动前置，
  // 不进用户可编辑的说明段 —— 说明段写什么就显示什么，没有占位符、没有条件行。
  if (hasStateNote) lines.push(ASSET_ROSTER_FOCUS_NOTE)
  if (notes) lines.push(notes)
  return lines.join('\n')
}

/** 「带〔本镜：状态名〕…」那句：名册里出现了〔本镜：…〕标注时由代码自动加在说明段之前。 */
export const ASSET_ROSTER_FOCUS_NOTE = '带〔本镜：状态名〕的资产，这一镜就按那个状态的外观画（年龄、服装、场地形态都以它为准），不要画成同一资产的其他状态。'

/**
 * 资产说明段的默认文案（用户可在长篇项目里整段改写，改啥显示啥）。
 * 说明段只是纯文本：不解析占位符、不按条件删行。逐镜专属的「按本镜状态画」那句由代码
 * 在名册里出现〔本镜：…〕标注时自动前置，与这段文案无关。
 */
export const DEFAULT_ASSET_ROSTER_NOTES = `名册内出现的资产，一律写规范名（不要用括号里的别名，也不要换成「上司」「那个女人」这类代称）。
出场资产 JSON 中只能使用方括号编号；状态编号只能取该资产后列出的状态编号。
名册外的次要对象（一次性路人、群众、只出现一次的临时地点或小物件）照常按画面需要画，但**不给姓名、不起专名、不写成资产名**，用「一个穿灰西装的中年男人」「街角便利店」这类可画但不可命名的写法；它们在剧本里有名字、有台词、承担剧情动作时，照剧本写，不要省略。`

/** 前文上下文条目：分镜 + 已推导的画面描述。 */
export interface PrevPanelContextEntry {
  panel: LongProjectStoryboardPanel
  prompt: string
}

/** 滑动窗口文本：前 K 镜的画面与已推导描述。 */
export function buildPrevPanelsContext(entries: PrevPanelContextEntry[]): string {
  if (!entries.length) return '当前是本章第一个分镜，无前文画面。'
  return entries.map(({ panel, prompt }) => {
    const head = `分镜${panel.order}${panel.shot ? `（${panel.shot}）` : ''}：${panel.content}`
    return prompt ? `${head}\n画面描述：${prompt}` : head
  }).join('\n\n')
}

/** 解析绑定对应的资产与视觉状态（生图参考图也按同一口径实时解析）。 */
export function resolvePanelBindings(panel: LongProjectStoryboardPanel, assets: LongProjectAsset[]): Array<{ asset: LongProjectAsset; variant: LongProjectAsset['variants'][number]; binding: LongProjectStoryboardAssetBinding }> {
  const result: Array<{ asset: LongProjectAsset; variant: LongProjectAsset['variants'][number]; binding: LongProjectStoryboardAssetBinding }> = []
  for (const binding of panel.assetBindings) {
    const asset = assets.find((item) => item.id === binding.assetId)
    if (!asset) continue
    const variant = asset.variants.find((item) => item.id === binding.visualVersionId)
      ?? (!binding.visualVersionId ? asset.variants.find((item) => item.name === binding.visualVersionName) ?? asset.variants[0] : undefined)
    if (!variant) continue
    result.push({ asset, variant, binding })
  }
  return result
}

/**
 * 视觉状态绑到分镜时能用的图 —— **生成图 + 自行上传的成品图**（2026-09-23 扩口径）。
 *
 * 「当前资产」区里三种来源都算这一状态的成品图：AI 生成、用户自己上传、
 * 以及引用其他章节同一个视觉状态（数据上是同一条记录，天然共享）。
 * 前两者存在变体上（`generatedImageIds` / `uploadedImageIds`），所以这里取两份之和。
 *
 * ⚠️ 用户上传的 `referenceImageIds`（参考图）**仍不在其列**：它只是「给这个状态自己生图」的输入参数，
 * 不进入分镜参考图清单，也不参与「被 N 镜取用」统计。
 *
 * 分镜缩略图候选、取图（`resolvePanelRefImage`）统一走这里，保证展示与生图同一口径。
 */
export function effectiveVariantRefImages(
  variant: Pick<LongProjectAsset['variants'][number], 'referenceImageIds' | 'generatedImageIds' | 'uploadedImageIds'>,
): string[] {
  return [...(variant.generatedImageIds ?? []), ...(variant.uploadedImageIds ?? [])]
}

/**
 * **分镜**能用的成品图（2026-10-25）：在 `effectiveVariantRefImages` 基础上排除机位图产出。
 *
 * 机位图现在是视觉状态里的一条提示词，产出的九宫格图按用户要求**存进同一个视觉状态**
 * （`generatedImageIds`），所以图墙里看得到它。但它是一张 3×3 资料图 ——
 * 一旦被分镜当成场景参考图取走，整页就会照着九宫格去画。
 *
 * 因此 `cameraSheetImageIds` 里的图只对「看图」（图墙 / 资产库缩略图）可见，对「分镜取图」不可见。
 * 分镜侧一律走本函数，不要直接用 `effectiveVariantRefImages`。
 */
export function storyboardVariantImages(
  variant: Pick<LongProjectAsset['variants'][number], 'referenceImageIds' | 'generatedImageIds' | 'uploadedImageIds' | 'cameraSheetImageIds'>,
): string[] {
  const excluded = new Set(variant.cameraSheetImageIds ?? [])
  if (!excluded.size) return effectiveVariantRefImages(variant)
  return effectiveVariantRefImages(variant).filter((url) => !excluded.has(url))
}

/**
 * 本镜实际使用的参考图 —— **单选口径，全项目唯一实现**。
 * 1. 分镜手动选过 `selectedImageIds[0]`，且该图仍存在于该视觉状态的生成图里 → 用它；
 * 2. 否则（从未选过 / 选中的图已被删除 / 选中的是上传参考图）→ 用生成图的**第一张**；
 * 3. 该状态没有任何生成图 → `undefined`（生图不带此资产的参考图，UI 提示「无参考图」）。
 *
 * 上传的 `referenceImageIds` 不在候选里。分镜页取图、资产工作台「N 镜在用」角标、
 * 资产卡图片标记三处必须共用此函数，否则会出现「标了在用其实没用」或「用了却没标」。
 */
export function resolvePanelRefImage(
  variant: Pick<LongProjectAsset['variants'][number], 'referenceImageIds' | 'generatedImageIds' | 'uploadedImageIds' | 'cameraSheetImageIds'>,
  binding: Pick<LongProjectStoryboardAssetBinding, 'selectedImageIds'>,
): string | undefined {
  // 机位图产出（九宫格）不进分镜候选，见 `storyboardVariantImages`
  const images = storyboardVariantImages(variant)
  if (!images.length) return undefined
  const picked = binding.selectedImageIds?.[0]
  return picked && images.includes(picked) ? picked : images[0]
}

/** 格级绑定解析结果：资产 + 实际视觉状态 + 所在格序（0 起）。 */
export interface CellBindingResolution {
  asset: LongProjectAsset
  variant: LongProjectAsset['variants'][number]
  cellIndex: number
}

/**
 * 解析分镜各格「出场资产」声明的实际资产与视觉状态（按格序）。
 * 资产已删 / 状态悬空（id 找不到且资产无任何状态）的声明跳过。
 */
export function resolveCellBindings(panel: LongProjectStoryboardPanel, assets: LongProjectAsset[]): CellBindingResolution[] {
  const result: CellBindingResolution[] = []
  panel.cells?.forEach((cell, cellIndex) => {
    for (const binding of cell.assetBindings ?? []) {
      const asset = binding.assetId ? assets.find((item) => item.id === binding.assetId) : undefined
      if (!asset) continue
      const variant = asset.variants.find((item) => item.id === binding.visualVersionId)
        ?? (!binding.visualVersionId ? asset.variants.find((item) => item.name === binding.visualVersionName) ?? asset.variants[0] : undefined)
      if (!variant) continue
      result.push({ asset, variant, cellIndex })
    }
  })
  return result
}

/** 镜内资产状态条目：资产 + 视觉状态 + 出现的格序（0 起）。 */
export interface PanelAssetStateEntry {
  asset: LongProjectAsset
  variant: LongProjectAsset['variants'][number]
  /** 该状态出现的格序（0 起）；来自页级绑定（无格级声明）时为空数组。 */
  cellIndexes: number[]
  /** 页级绑定（手选图等用途）；该状态不是页级主状态时为 undefined。 */
  binding?: LongProjectStoryboardAssetBinding
}

/** 最终生图阶段所需的参考图清单最小结构，避免与 panelRefManifest 形成循环依赖。 */
export interface RuntimeRefManifest {
  images: string[]
  entries: Array<{
    index: number
    source: 'shared' | 'asset'
    label: string
    blockId?: string
    assetType?: LongProjectAsset['type']
    /** 资产条目：资产 id / 视觉状态 id（界面按它定位角标与绑定，不参与拼装）。 */
    assetId?: string
    variantId?: string
    variantName?: string
    cellIndexes?: number[]
    /** 用途描述模板（清单层已解析：资产覆盖 → 项目配置 → 默认）；缺省时用内置默认。 */
    usageTemplate?: string
  }>
}

/** 单独生成额外附加在核心清单末尾的参考图。 */
export interface RuntimeExtraReference {
  image: string
  label: string
}

/** 最终生图提示词的四段结构；界面预览与实际发送必须共用这一结果。 */
export interface FinalPromptSections {
  front: string
  references: string
  content: string
  back: string
}

/** 一条提示词的取图开关（决定这次请求实际发哪些图，进而决定图号怎么编）。 */
export interface PromptSlotRefOptions {
  /** 拼接共用属性：false = 共用属性的文字不拼、共用属性的图也不进这次请求。 */
  attachShared?: boolean
  /** 使用资产参考图：false = 资产生成图不进这次请求（仅分镜用；资产侧没有这个开关）。 */
  useAssetRefs?: boolean
}

/** 最终拼装选项。 */
export interface FinalPromptOptions {
  /** 拼接共用属性（前置 + 后置）：false = 两段文字都不拼。 */
  attachShared?: boolean
}

/**
 * 按某一条提示词的开关**裁剪清单并重编图号**。
 *
 * 关掉哪个开关，那类图就不进这次请求；剩下的图必须从「图1」重新编号 ——
 * 否则提示词里写「图3」而实际只发了两张，模型必然对不上。
 *
 * 不变式（与 `buildPanelRefManifest` 一致）：返回的 `images[i]` 就是「图 i+1」。
 * 额外上传图由 `buildFinalPromptSections` 接在 `images.length` 之后续编。
 */
export function slotRefManifest(
  manifest: RuntimeRefManifest | undefined,
  options: PromptSlotRefOptions = {},
): RuntimeRefManifest {
  if (!manifest) return { images: [], entries: [] }
  const attachShared = options.attachShared !== false
  const useAssetRefs = options.useAssetRefs !== false
  const kept: Array<{ entry: RuntimeRefManifest['entries'][number]; image: string }> = []
  manifest.entries.forEach((entry, position) => {
    const used = entry.source === 'shared' ? attachShared : useAssetRefs
    if (!used) return
    // images 与 entries 同序（清单层不变式），按原位置取图即可。
    kept.push({ entry, image: manifest.images[position] })
  })
  const entries = kept.map(({ entry }, index) => ({ ...entry, index: index + 1 }))
  return { images: kept.map(({ image }) => image), entries }
}

/**
 * 镜内资产状态展开（页级 ∪ 格级，生图参考图与工作台引用统计共用）：
 * - 以页级 `resolvePanelBindings` 为资产清单基座；
 * - 每个资产收集格级声明的状态（按格序，同状态多格合并 cellIndexes），每个状态一条目；
 * - 无任何可信格级声明的资产退化为页级绑定状态（cellIndexes: []）；
 * - 该状态条目与页级主状态一致时附页级 binding（生图手选图口径不丢）。
 */
export function resolvePanelAssetStates(panel: LongProjectStoryboardPanel, assets: LongProjectAsset[]): PanelAssetStateEntry[] {
  const byAsset = new Map<string, Map<string, { variant: LongProjectAsset['variants'][number]; cellIndexes: number[] }>>()
  for (const { asset, variant, cellIndex } of resolveCellBindings(panel, assets)) {
    const variants = byAsset.get(asset.id) ?? new Map()
    const entry = variants.get(variant.id) ?? { variant, cellIndexes: [] }
    if (!entry.cellIndexes.includes(cellIndex)) entry.cellIndexes.push(cellIndex)
    variants.set(variant.id, entry)
    byAsset.set(asset.id, variants)
  }
  // 页级允许多条同资产不同状态的绑定（多状态语义），逐条展开时按 (资产,状态) 去重，避免重复出图
  const emitted = new Set<string>()
  const entries: PanelAssetStateEntry[] = []
  const push = (asset: LongProjectAsset, variant: LongProjectAsset['variants'][number], cellIndexes: number[], binding?: LongProjectStoryboardAssetBinding) => {
    const key = `${asset.id}::${variant.id}`
    if (emitted.has(key)) return
    emitted.add(key)
    entries.push({ asset, variant, cellIndexes, binding })
  }
  for (const { asset, variant, binding } of resolvePanelBindings(panel, assets)) {
    const variantEntries = [...(byAsset.get(asset.id)?.values() ?? [])]
    if (!variantEntries.length) {
      push(asset, variant, [], binding)
      continue
    }
    for (const entry of variantEntries) {
      push(asset, entry.variant, entry.cellIndexes, entry.variant.id === binding.visualVersionId ? binding : undefined)
    }
    // 画面描述可能补充同一资产的另一状态；若格级尚未声明该状态，也要把页级状态带入参考图清单。
    if (!variantEntries.some((entry) => entry.variant.id === variant.id)) {
      push(asset, variant, [], binding)
    }
  }
  return entries
}

/**
 * 共用属性分组文本（front / back 各一份）。
 *
 * 每个块拼成「属性名 → 图号行 → 描述正文」三段式（见 `buildBlockText`）；
 * 图号行**实时算、不落库**，因此改图 / 调顺序后下一次拼装自动生效。
 * back 组的图号恒为空（该组不支持参考图）。
 */
export function buildSharedBlockSection(
  blocks: SharedPromptBlock[] | undefined | null,
  position: PromptInsertPosition,
  manifest?: RuntimeRefManifest,
): string {
  const numMap = manifest
    ? manifest.entries.reduce<Map<string, number[]>>((map, entry) => {
        if (entry.source !== 'shared' || !entry.blockId) return map
        const numbers = map.get(entry.blockId) ?? []
        numbers.push(entry.index)
        map.set(entry.blockId, numbers)
        return map
      }, new Map())
    : computeBlockImageNumbers(blocks)
  return getBlocksByPosition(blocks, position)
    .map((block) => buildBlockText(block, numMap.get(block.id) ?? [], position))
    .filter(Boolean)
    .join('\n\n')
}

/**
 * 最终生图拼接：前置共用属性 + 动态参考图定义 + 画面描述（LLM / 人工）+ 后置共用属性。
 *
 * 每一段都套【】标签（`content` 段固定为【画面描述】）：裸正文夹在带标签的段落之间时，
 * 模型分不清「这段是画面内容还是画风约束 / 参考图用途」，容易漏读或多读。
 *
 * **这是共用属性进入提示词的唯一入口**（推导提示词里不再有它们）：
 * 1. 描述保持纯净 → 可单独复制到外部 AI、可人工编辑，不被固定文案污染；
 * 2. 改画风 / 换共用属性图 → 不必重跑 LLM，下次生图自动生效；
 * 3. 固定文案（尤其参考图用途声明）不会因模型改写而漏句、串图。
 *
 * 图号全部来自运行时清单，并与实际发送的图片数组保持同序。
 */
export function composeFinalPrompt(
  imagePrompt: string,
  blocks: SharedPromptBlock[] | undefined | null,
  manifest?: RuntimeRefManifest,
  extraReferences: RuntimeExtraReference[] = [],
  options: FinalPromptOptions = {},
): string {
  const sections = buildFinalPromptSections(imagePrompt, blocks, manifest, extraReferences, options)
  return [sections.front, sections.references, sections.content, sections.back].filter(Boolean).join('\n\n')
}

/**
 * 构建最终提示词的可展示区段：前置共用属性 → 参考图定义 → 画面内容 → 后置共用属性。
 * 固定区段只在运行时计算，不写入可编辑的画面描述字段。
 */
export function buildFinalPromptSections(
  imagePrompt: string,
  blocks: SharedPromptBlock[] | undefined | null,
  manifest?: RuntimeRefManifest,
  extraReferences: RuntimeExtraReference[] = [],
  options: FinalPromptOptions = {},
): FinalPromptSections {
  // 关闭「拼接共用属性」时前后置文字都不拼；对应的图也已由 slotRefManifest 从清单里剔除。
  const attachShared = options.attachShared !== false
  const front = attachShared ? buildSharedBlockSection(blocks, 'front', manifest) : ''
  const back = attachShared ? buildSharedBlockSection(blocks, 'back', manifest) : ''
  const assetLines = (manifest?.entries ?? [])
    .filter((entry) => entry.source === 'asset')
    .map((entry) => {
      const type = entry.assetType ?? 'character'
      const state = entry.variantName ? `（${entry.variantName}）` : ''
      const scope = entry.cellIndexes?.length ? `第${entry.cellIndexes.map((index) => index + 1).join('、')}格` : '整镜'
      // 「资产名（状态）」之后的整句由用户在用途模板里写（默认值即原硬编码文案），
      // 图号 / 资产名 / 状态名 / 格号始终由代码算，保证与真实发送的图片数组同序。
      const usage = renderRefUsage(entry.usageTemplate ?? DEFAULT_REF_USAGE[type], type, scope)
      return `图${entry.index} = ${entry.label}${state}${usage}`
    })
  const extraLines = extraReferences.map((entry, index) => `图${(manifest?.images.length ?? 0) + index + 1} = ${entry.label}。`)
  const referenceSection = [...assetLines, ...extraLines].length
    ? `【动态参考图】\n${[...assetLines, ...extraLines].join('\n')}`
    : ''
  // 画面描述是唯一由 LLM / 用户产出的正文段，同样要带标题；空描述不留孤零零的标题。
  const contentText = imagePrompt.trim()
  return {
    front,
    references: referenceSection,
    content: contentText ? `【画面描述】\n${contentText}` : '',
    back,
  }
}

/** 说明书字段（页面容量／剧情目的这类）：只有这些行进「分镜说明书」，避免与结构化字段重复。 */
const MANUAL_BLOCK_KEYS = new Set([
  '剧情目的', '剧情范围', '剧情内容', '页面容量', '页面容量评估', '页面结尾',
  '本页剧情目的', '本页剧情范围', '本页剧情内容',
])

/** 去掉台词正文两端可能残留的引号（旧数据 / 手工编辑可能带）。 */
function stripQuotes(text: string): string {
  return text.replace(/^[“"‘'「『]+/, '').replace(/[”"’'」』]+$/, '').trim()
}

/** 页级台词的有序清单：新数据直接读 `speech`；旧数据从 dialogue / narration 拆回来。 */
function pageSpeechLines(panel: LongProjectStoryboardPanel): LongProjectStoryboardSpeech[] {
  if (panel.speech?.length) return panel.speech
  const items: LongProjectStoryboardSpeech[] = []
  for (const raw of (panel.dialogue ?? '').split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const said = line.match(/^(.{1,12}?)(?:（(心声|画外)）)?\s*[：:]\s*([\s\S]*)$/)
    if (said) {
      items.push({ kind: (said[2] as '心声' | '画外') ?? '对白', speaker: said[1].trim(), text: stripQuotes(said[3]) })
    } else {
      items.push({ kind: '对白', text: stripQuotes(line) })
    }
  }
  for (const raw of (panel.narration ?? '').split('\n')) {
    const line = raw.trim()
    if (line) items.push({ kind: '旁白', text: stripQuotes(line) })
  }
  return items
}

/** 一条台词/旁白 → 提示词里的写法（说话人不能省，正文用中文引号包住）。 */
function formatSpeechForPrompt(item: LongProjectStoryboardSpeech): string {
  const body = stripQuotes(item.text)
  if (item.kind === '旁白') return `旁白：${body}`
  const who = item.speaker?.trim() ? `${item.speaker.trim()}：` : ''
  return `${item.kind}：${who}“${body}”`
}

/** 从 blockText 里只挑说明书行（结构化字段已单独给出，不能再重复一遍）。 */
function manualBlockLines(blockText: string | undefined): string[] {
  if (!blockText?.trim()) return []
  const out: string[] = []
  let keep = false
  for (const raw of blockText.split('\n')) {
    const line = raw.trim()
    if (!line) { keep = false; continue }
    const matched = line.match(/^[-*]?\s*([^：:]{1,12})[：:]\s*([\s\S]*)$/)
    if (matched) {
      keep = MANUAL_BLOCK_KEYS.has(matched[1].trim())
      if (keep) out.push(line)
      continue
    }
    if (keep) out.push(line)
  }
  return out
}

/**
 * 页级分镜的信息文本（无 cells 的新协议）。
 *
 * 分格已下移到画面描述层，所以这里**不再给格数与结构**，改成给足三样东西：
 * ① 整页视觉锚点（画面 + 出场资产的状态）；② 本页全部文字（按原文顺序，一条不漏）；
 * ③ 分镜说明书（剧情目的／范围／内容／容量／结尾）。
 *
 * 注意：**绝不写图号**。参考图清单与图号由 `composeFinalPrompt` 在生图前按当前图片顺序现算，
 * 写进这里会让增删图后的编号对不上。
 */
function buildPageLevelInfoText(panel: LongProjectStoryboardPanel): string {
  const head: string[] = [`分镜序号：${panel.order}`]
  if (panel.title?.trim()) head.push(`页面标题：${panel.title.trim()}`)
  head.push(
    panel.cellCountHint
      ? `建议格数：${panel.cellCountHint} 格（参考值——按本页信息量可增可减，最终格数与版面结构由你决定）`
      : '建议格数：未指定（由你按本页信息量决定）',
  )
  if (panel.shot?.trim()) head.push(`页面景别：${panel.shot.trim()}`)
  head.push(`画面：${panel.content}`)
  const assets = serializeBindings(panel.assetBindings ?? [])
  if (assets) head.push(`出场资产：${assets}`)

  const speech = pageSpeechLines(panel)
  const speechBlock = speech.length
    ? `\n\n【本页文字】（按阅读顺序，全部要落到某一格上：一条不少、一字不改、不许合并成一条）\n${speech
      .map((item, index) => `${index + 1}. ${formatSpeechForPrompt(item)}`)
      .join('\n')}`
    : '\n\n【本页文字】\n无（本页没有任何台词与旁白，不要凭空加）'

  const manual = manualBlockLines(panel.blockText)
  const manualBlock = manual.length
    ? `\n\n【分镜说明书】（这页要传达什么、内容密还是疏、怎么收尾；这是给你判断的，不要画成文字气泡）\n${manual.join('\n')}`
    : ''

  return `${head.join('\n')}${speechBlock}${manualBlock}`
}

/** 单镜信息文本（逐镜与全章两种模式共用同一拼法）。 */
export function buildPanelInfoText(panel: LongProjectStoryboardPanel): string {
  // 新页级协议不产 cells：分格交给画面描述层，走页级说明书拼法
  const cellCount = panel.cells?.length ?? 0
  if (!cellCount) return buildPageLevelInfoText(panel)
  // 旧数据（有 cells）：把每格的 景别/镜头/画面/人物/出场资产/动作/表情/音效/光效/台词类 一并交给模型，
  // 避免只看到汇总后的「画面」而丢细节（台词类供画面描述层安排气泡与旁白框）
  const cellDetail = formatCellsForPrompt(panel.cells!)
  // 页面结构必须显式给出：画面描述层要依据分镜声明的格数标签决定分格结构与主格位置，
  // 只靠「分格详情里有几格」推断会丢掉页头声明的结构意图。
  const structure = `${panel.cellLabel?.trim() || cellCountLabel(cellCount)}（本页 ${cellCount} 格）`
  return `分镜序号：${panel.order}${panel.title?.trim() ? `\n页面标题：${panel.title.trim()}` : ''}
页面结构：${structure}
镜头：${panel.shot || '未指定'}
画面内容：${panel.content}${cellDetail ? `\n分格详情：\n${cellDetail}` : ''}${panel.imagePrompt ? `\n分镜参考描述：${panel.imagePrompt}` : ''}`
}

/**
 * 画面描述的**返回协议**（追加在模板渲染结果之后，单镜 / 整章共用一套口径）。
 *
 * 为什么是「一个 JSON」而不是「Markdown 正文 + 末尾附加区块」：
 * 1. `imagePrompt` 要原样发给生图模型，正文与旁路数据（出场资产）必须结构上分开，
 *    不能靠文本标记切分 —— 模型少写一个 `【出场资产】`、多写一行解释，切分就坏；
 * 2. 键用中文、语义自解释（画面描述 / 出场资产 / 资产编号），模型照抄不容易走样；
 * 3. `画面描述` 是**字符串数组**：整页 Markdown 几十行，塞进 JSON 字符串要逐处转义 `\n`，
 *    模型必漏；数组一行一个元素，零转义、解析稳定。
 *
 * 为什么固定追加而不写进模板：模板是用户可编辑的，协议一旦可改，解析就要兼容无穷多种写法；
 * 版面怎么写才是模板该管的东西。
 */
/**
 * 追加在模板之后的返回协议标题行。
 *
 * 复制到外部 AI 时用 `.split(PANEL_OUTPUT_SPEC_TITLE)` 把逐镜重复的协议切掉，只留一份。
 */
export const PANEL_OUTPUT_SPEC_TITLE = '【输出格式（程序解析，必须严格遵守）】'

function panelOutputSpec(scope: 'single' | 'chapter'): string {
  if (scope === 'single') {
    return `${PANEL_OUTPUT_SPEC_TITLE}

只输出**一个 JSON 对象**：不要解释文字、不要代码块围栏、不要 Markdown 标题、不要分镜分段标记。

{
  "分镜序号": 1,
  "画面描述": [
    "漫画版面：3 格 · 上下错位双格，下格略宽并右偏，主格在下，阅读顺序：自上而下、自左而右。",
    "第1格：",
    "景别与镜头：中景，平视。",
    "画面内容：……",
    "表现元素：无",
    "文字元素：无"
  ],
  "出场资产": [{"资产编号": "A1", "状态编号": ["A1-2"], "原文依据": "本镜原文里的一句话"}]
}

字段：
- 分镜序号：数字，照抄提示词里的「分镜序号」，不要改、不要省。
- 画面描述：字符串数组，**一行一个元素**，按顺序拼起来就是这一镜的最终画面正文；元素里不要再嵌换行。
- 出场资产：数组，只写画面里**真正出现**的资产（画得出、或有声音在场）；旁白顺带提到、回忆里的人、比喻里的东西一律不写。这一镜没有名册资产就写 []。
  - 资产编号：只能取资产名册里方括号内的编号（A1 / S1 / P1），不许自己编号。
  - 状态编号：只能取该资产后「可绑定状态」里列出的编号；同一资产多状态（换装过渡、变身前后）就写多个；判不出状态写 []。
  - 原文依据：一句本镜原文，说明它为什么在场；拿不准就写空字符串。

整段输出只有这一个 JSON 对象：第一个字符是「{」，最后一个字符是「}」。**本协议优先于上文任何「只输出 Markdown／不要 JSON／不要代码块」的约束**——正文放在 画面描述 数组里，不是放在 JSON 外面。`
  }
  return `${PANEL_OUTPUT_SPEC_TITLE}

只输出**一个 JSON 对象**：不要解释文字、不要代码块围栏、不要 Markdown 标题、不要分镜分段标记。

{
  "分镜": [
    {"分镜序号": 1, "画面描述": ["漫画版面：……", "第1格：", "景别与镜头：……"], "出场资产": [{"资产编号": "A1", "状态编号": ["A1-1"], "原文依据": "本镜原文里的一句话"}]},
    {"分镜序号": 2, "画面描述": ["……"], "出场资产": []}
  ]
}

字段：
- 分镜：数组，**每个分镜一条**，序号与提示词里给定的分镜序号完全一致（按序号递增，不遗漏、不新增、不打乱顺序）。
- 分镜序号：数字，照抄该镜的序号。
- 画面描述：字符串数组，**一行一个元素**，按顺序拼起来就是该镜的最终画面正文；元素里不要再嵌换行。
- 出场资产：该镜出场资产的数组，口径同下；该镜没有名册资产就写 []。
  - 资产编号：只能取资产名册里方括号内的编号（A1 / S1 / P1），不许自己编号。
  - 状态编号：只能取该资产后「可绑定状态」里列出的编号；同一资产多状态就写多个；判不出状态写 []。
  - 原文依据：一句本镜原文，说明它为什么在场；拿不准就写空字符串。

整段输出只有这一个 JSON 对象：第一个字符是「{」，最后一个字符是「}」。**本协议优先于上文任何「只输出 Markdown／不要 JSON／不要代码块」的约束**——正文放在 画面描述 数组里，不是放在 JSON 外面。`
}

/**
 * 拼装**逐镜**推导提示词（panel-prompt）。
 *
 * 变量：{{当前分镜}} / {{镜头}} / {{前文分镜}} / {{本章分镜概要}} / {{资产名册}} / {{目标生图模型}}；
 * 是否进入提示词完全由模板决定——模板没写的变量不会出现（无自动追加兜底）。
 *
 * **不含共用属性、参考图清单或图号**：这些内容只由 `composeFinalPrompt` 在生图时
 * 根据当前图片顺序动态拼接，既不进模型输入也不进 `imagePrompt` 字段。
 *
 * 模型按末尾的固定协议返回**一个 JSON 对象**（分镜序号 / 画面描述 / 出场资产），
 * `parsePanelPromptOutput` 只把 `画面描述` 拼成 Markdown 交给 `imagePrompt`，
 * `出场资产` 单独译成绑定 —— JSON 结构本身就是切分点，没有文本标记可切坏。
 */
export function buildPanelPromptPrompt(options: {
  templateContent: string
  panel: LongProjectStoryboardPanel
  chapterOutline: string
  prevEntries: PrevPanelContextEntry[]
  targetImageModel?: string
  /** 本章资产（渲染 `{{资产名册}}`）：名字对不上，描述与资产就永远绑不到一起。 */
  assets?: LongProjectAsset[]
  /** 名册末尾说明段（项目级自定义文案），缺省用内置默认。 */
  rosterNotes?: string
}): string {
  const { panel } = options
  const rendered = renderPromptTemplate({
    type: 'panel-prompt',
    content: options.templateContent,
    values: {
      当前分镜: buildPanelInfoText(panel),
      镜头: panel.shot ?? '',
      前文分镜: buildPrevPanelsContext(options.prevEntries),
      本章分镜概要: options.chapterOutline,
      // 名册：列全部已确认资产 + 本次调用专用短编号，逐镜附上本镜已定状态
      资产名册: buildAssetGlossaryText(options.assets ?? [], { focusPanel: panel, includeCodes: true, notes: options.rosterNotes }),
      目标生图模型: options.targetImageModel ?? '',
    },
  })
  return `${rendered}\n\n${panelOutputSpec('single')}`
}

/**
 * 拼装**整章一次生成**的提示词（panel-prompt-chapter）。
 *
 * 与逐镜模板的差异（这是两个模板类型，不是同一个）：
 * - `{{当前分镜}}` → `{{全章分镜}}`（全章所有镜，一次交给模型）；
 * - **不需要** `{{镜头}}` / `{{前文分镜}}` / `{{本章分镜概要}}`：全章分镜原文里已经包含全部镜头与上下文。
 *
 * `{{全章分镜}}` 与逐镜模板的 `{{本章分镜概要}}` **同一拼法**（`buildChapterOutline`，每镜一行
 * `分镜N：剧本原文`）：分镜就是剧本一行，不再按页块协议拼「建议格数／出场资产／本页文字／说明书」。
 *
 * 与逐镜模板一致：**不含共用属性、参考图清单或图号**，这些内容在生图时动态拼接；
 * 返回同样是协议 JSON（`{"分镜":[…]}`），由 `parseChapterPanelPrompts` 逐镜对位。
 */
export function buildChapterPanelPromptPrompt(options: {
  templateContent: string
  panels: LongProjectStoryboardPanel[]
  targetImageModel?: string
  /** 本章资产（渲染 `{{资产名册}}`）：与逐镜版同一份名册，保证两处用词一致。 */
  assets?: LongProjectAsset[]
  /** 名册末尾说明段（与逐镜版同一份文案），缺省用内置默认。 */
  rosterNotes?: string
}): string {
  const { panels } = options
  const rendered = renderPromptTemplate({
    type: 'panel-prompt-chapter',
    content: options.templateContent,
    values: {
      全章分镜: buildChapterOutline(panels),
      资产名册: buildAssetGlossaryText(options.assets ?? [], { includeCodes: true, notes: options.rosterNotes }),
      目标生图模型: options.targetImageModel ?? '',
    },
  })
  return `${rendered}\n\n${panelOutputSpec('chapter')}`
}

/** 一段模型输出拆开后的结果。 */
export interface PanelPromptOutput {
  /** 画面描述正文（Markdown），可直接作为生图正文。 */
  body: string
  /** 模型声明的出场资产（编号形态，未校验）。 */
  cast: RawCastItem[]
  /**
   * `json` = 按协议解析到了画面描述；`text` = 没拿到 JSON，整段原文当正文。
   *
   * `text` 时绑定交给确定性名称扫描兜底 —— 宁可绑得糙，也不要因为模型多写一句
   * 「好的，以下是结果」就把这一镜的描述丢掉。
   */
  source: 'json' | 'text'
}

/** 分镜对象里的字段名：中文是协议，其余键名只为容错。 */
const PANEL_ORDER_KEYS = ['分镜序号', '镜号', 'order', 'panel', 'index'] as const
const PANEL_BODY_KEYS = ['画面描述', '正文', '描述', 'body', 'prompt'] as const
const PANEL_CAST_KEYS = ['出场资产', '出场资产清单', 'cast'] as const
/** 整章对象里装分镜列表的键。 */
const CHAPTER_PANELS_KEYS = ['分镜', '分镜列表', 'panels', 'entries'] as const

function pickField(record: Record<string, unknown>, keys: readonly string[]): unknown {
  for (const key of keys) {
    const value = record[key]
    if (value !== undefined && value !== null) return value
  }
  return undefined
}

/** `画面描述` 既可能是按行拆好的数组（协议），也可能被写成带换行的整段字符串（容错）。 */
function readBodyText(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map((line) => String(line ?? '').replace(/\r/g, '')).join('\n')
  return ''
}

function readPanelOrder(value: unknown): number {
  const order = Number(value)
  return Number.isFinite(order) && order > 0 ? order : 0
}

interface ParsedPanelEntry {
  /** 0 = 模型没给（或给的不是数字），由调用方按数组顺序兜底对位。 */
  order: number
  body: string
  cast: RawCastItem[]
}

/** 单个分镜对象 → 条目；不是分镜对象（没有画面描述）返回 null。 */
function readPanelEntry(value: unknown): ParsedPanelEntry | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const body = readBodyText(pickField(record, PANEL_BODY_KEYS)).trim()
  if (!body) return null
  return {
    order: readPanelOrder(pickField(record, PANEL_ORDER_KEYS)),
    body,
    cast: coerceCastList(pickField(record, PANEL_CAST_KEYS)),
  }
}

/**
 * 从任意 JSON 值里收出全部分镜条目。
 *
 * 三种形态都认：单个分镜对象、`{"分镜":[…]}`（协议形态）、直接给数组。
 * 顺序即模型输出顺序，未排序 —— 对位在调用方按 `分镜序号` 做。
 */
function collectPanelEntries(value: unknown, depth = 0): ParsedPanelEntry[] {
  if (depth > 4 || !value) return []
  if (Array.isArray(value)) {
    const entries: ParsedPanelEntry[] = []
    for (const item of value) {
      const entry = readPanelEntry(item)
      if (entry) entries.push(entry)
      else entries.push(...collectPanelEntries(item, depth + 1))
    }
    return entries
  }
  if (typeof value !== 'object') return []
  const entry = readPanelEntry(value)
  if (entry) return [entry]
  const record = value as Record<string, unknown>
  const nested = pickField(record, CHAPTER_PANELS_KEYS)
  return nested ? collectPanelEntries(nested, depth + 1) : []
}

/** 文本里的第一段可用分镜条目（解释文字、代码块围栏、多段并列 JSON 都能容忍）。 */
function firstParsedPanels(text: string): ParsedPanelEntry[] {
  for (const chunk of extractJsonValues(text)) {
    const entries = collectPanelEntries(chunk)
    if (entries.length) return entries
  }
  return []
}

/**
 * 单镜输出解析：`{"分镜序号":…,"画面描述":[…],"出场资产":[…]}`。
 *
 * 找得到 JSON 就取第一条（模型偶尔回整章数组也照收）；找不到就把原文当正文，
 * 绝不因为协议不达标而丢掉用户已经付过钱的那段描述。
 */
export function parsePanelPromptOutput(text: string): PanelPromptOutput {
  const source = String(text ?? '')
  const [entry] = firstParsedPanels(source)
  if (entry) return { body: entry.body, cast: entry.cast, source: 'json' }
  return { body: source.trim(), cast: [], source: 'text' }
}

/** 全章解析结果：分镜 id → 该镜画面描述 + 该镜出场资产。 */
export interface ChapterPromptParseResult {
  /** 成功对位的条目（按分镜 order 递增）。 */
  entries: Array<{ panelId: string; order: number; prompt: string; cast: RawCastItem[] }>
  /** 模型没给出（或给出空画面描述）的镜序号。 */
  missingOrders: number[]
  /**
   * 对位方式：
   * - `order` = 按模型给的 `分镜序号`（正常口径）；
   * - `position` = 序号全对不上，退化按输出顺序 —— UI 必须提示用户逐镜核对；
   * - `none` = 一条都没解析出来（模型没按 JSON 协议返回）。
   */
  matchedBy: 'order' | 'position' | 'none'
}

/**
 * 解析「整章一次生成」的输出：`{"分镜":[{"分镜序号":1,"画面描述":[…],"出场资产":[…]}, …]}`。
 *
 * 对位口径：
 * 1. 优先按 `分镜序号` 对位 —— 模型顺序乱了也不影响（长章输出顺序漂移很常见）；
 * 2. 序号全部缺失 / 全对不上时，退化为「按数组顺序对位」，并通过 `matchedBy` 让调用方
 *    提示用户核对（宁可提示一下，也不要把第 3 镜的描述写到第 2 镜头上）。
 */
export function parseChapterPanelPrompts(
  text: string,
  panels: Array<Pick<LongProjectStoryboardPanel, 'id' | 'order'>>,
): ChapterPromptParseResult {
  const ordered = [...panels].sort((left, right) => left.order - right.order)
  const parsed = firstParsedPanels(String(text ?? ''))
  const byOrder = new Map<number, ParsedPanelEntry>()
  for (const entry of parsed) {
    if (entry.order > 0 && !byOrder.has(entry.order)) byOrder.set(entry.order, entry)
  }
  // 序号没有一个对上（模型漏写 / 写成「第1镜」这类文字）→ 按输出顺序对位
  const byPosition = ordered.some((panel) => byOrder.has(panel.order)) ? null : parsed
  const entries: ChapterPromptParseResult['entries'] = []
  const missingOrders: number[] = []
  ordered.forEach((panel, index) => {
    const entry = byOrder.get(panel.order) ?? byPosition?.[index]
    if (!entry?.body) {
      missingOrders.push(panel.order)
      return
    }
    entries.push({ panelId: panel.id, order: panel.order, prompt: entry.body, cast: entry.cast })
  })
  const matchedBy = !entries.length ? 'none' : byPosition ? 'position' : 'order'
  return { entries, missingOrders, matchedBy }
}

/** 单镜推导执行：一次 LLM 调用只返回当前分镜的画面描述。 */
export async function inferPanelPrompt(options: {
  model: ModelConfig
  prompt: string
}): Promise<string> {
  const result = await llmService.call({ modelConfig: options.model, userMessage: options.prompt })
  if (!result.success || !result.content) throw new Error(result.error || '模型没有返回内容')
  const prompt = result.content.trim()
  if (!prompt) throw new Error('模型返回内容为空')
  return prompt
}

/**
 * 画面描述参与「自动绑定扫描」的唯一口径：返回可用于扫描的描述文本，不可用则 undefined。
 *
 * `promptStatus === 'stale'` 已明确宣告「这份描述是照着另一版正文写的」，再拿它当绑定依据，
 * 就会把别的页的资产绑到这一页上（历史 bug：P02 绑上「中年测验员」+「测验魔石碑」，
 * 而这两个名字只存在于过期的画面描述里，分镜正文中根本没有）。
 *
 * 所有把描述并入绑定扫描文本的地方都必须过这里，不要各自读 `artwork.imagePrompt`。
 */
export function bindingScanPrompt(artwork?: LongProjectPanelArtwork): string | undefined {
  if (!artwork || artwork.promptStatus === 'stale') return undefined
  return artwork.imagePrompt?.trim() ? artwork.imagePrompt : undefined
}

/** 迁移结果：新分镜可用的工件列表 + 本次未能继承的既有描述条数（供调用方提示用户重推）。 */
export interface ArtworkMigrationResult {
  artworks: LongProjectPanelArtwork[]
  /** 属于上一版分镜、但正文已变或序号无对应而没能跟过来的描述条数 */
  droppedPromptCount: number
}

/**
 * 重跑/重新导入分镜后迁移已有画面工件（panelArtworks）。
 *
 * 归属判据只有一条：**新页与旧页「同序号」且正文逐字相同，才认作同一页**。
 * - 正文相同且描述未被判过期 → 描述与成图整体迁到新 panelId（描述仍然精确对应当前画面）；
 * - 正文已变、或描述本身已标 stale → 这一页手上那份描述写的不是当前画面：
 *   描述直接丢弃（留着只会被误用、误绑），只把成图（用户的劳动成果）迁到新页；
 * - 分页结构重划（页数变化）时同序号页正文必然不同，于是自然全部不继承，无需另判页数；
 * - 无法对位 / 已被占用：原样保留，仅不再被新分镜引用（进行中的 genStatus 随迁移转 failed）。
 */
export function migratePanelArtworks(
  artworks: LongProjectPanelArtwork[],
  oldPanels: LongProjectStoryboardPanel[],
  newPanels: LongProjectStoryboardPanel[],
  chapterId: string,
): ArtworkMigrationResult {
  const oldPanelById = new Map(oldPanels.map((panel) => [panel.id, panel]))
  const newPanelByOrder = new Map(newPanels.map((panel) => [panel.order, panel]))
  const migrated = new Set<string>()
  let droppedPromptCount = 0
  // 没有上一版分镜可对位（首次生成 / 上一版不存在）时什么都别动，避免把已有工件全判成无归属
  if (!oldPanels.length) return { artworks, droppedPromptCount }

  const next: LongProjectPanelArtwork[] = []
  /** 属于本章、却没跟过来的描述 → 计入回执，让用户知道要重推哪些 */
  const countDropped = (artwork: LongProjectPanelArtwork) => {
    if (artwork.imagePrompt?.trim()) droppedPromptCount++
  }
  for (const artwork of artworks) {
    if (artwork.chapterId !== chapterId) {
      next.push(artwork)
      continue
    }
    const oldPanel = oldPanelById.get(artwork.panelId)
    const target = oldPanel ? newPanelByOrder.get(oldPanel.order) : undefined
    // 找不到对应新页（旧版页被删）或该页已被别的旧记录占用 → 这条工件没有归属，丢弃
    if (!oldPanel || !target || migrated.has(target.id)) {
      countDropped(artwork)
      continue
    }
    migrated.add(target.id)
    const genStatus: LongProjectPanelArtwork['genStatus'] =
      artwork.genStatus === 'running' ? 'failed' : artwork.genStatus

    // 能跟到新页的条件有两个，缺一不可：
    // ① 同序号正文逐字相同 —— 描述写的还是这一页的画面；
    // ② 描述自身没被判过期 —— 已标 stale 说明它对着的正文早就变过（历史欠账不会自己还清）。
    const inheritable = oldPanel.content === target.content && artwork.promptStatus !== 'stale'
    if (inheritable) {
      next.push({ ...artwork, panelId: target.id, genStatus, updatedAt: Date.now() })
      continue
    }

    // 不可继承：这份描述写的不是当前画面（正文已变，或它本身已过期），直接丢弃 ——
    // 留着只会被误用、误绑（历史上的 P02 幽灵绑定就来自它）。
    // 成图是用户的劳动成果，仍迁到新页。
    countDropped(artwork)
    const hasImage = Boolean(artwork.selectedImageId) || Boolean(artwork.generatedImageIds?.length)
    if (hasImage) {
      // 连同候选提示词条一起清掉：它们写的也是「上一版正文」，留着会与已清空的描述脱节
      // （第 1 条本该镜像 imagePrompt，留着旧正文就变成一份没有来源的孤儿文本）。
      next.push({
        ...artwork,
        panelId: target.id,
        imagePrompt: undefined,
        genPrompts: undefined,
        activeGenPromptId: undefined,
        promptSource: undefined,
        promptStatus: 'none',
        genStatus,
        updatedAt: Date.now(),
      })
    }
  }

  return { artworks: next, droppedPromptCount }
}

/** 组合导出：风格上下文构建（与资产提示词同一口径）。 */
export { buildStyleContext }
export type { SharedPromptBlock }
