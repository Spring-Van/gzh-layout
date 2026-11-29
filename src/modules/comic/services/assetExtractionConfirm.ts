import { v4 as uuidv4 } from 'uuid'
import type {
  LongProjectAsset,
  LongProjectAssetExtractionCandidate,
  LongProjectAssetExtractionRun,
  LongProjectAssetVariant,
  LongProjectChapterAsset,
  LongProjectExtractedState,
  LongProjectStoryboardAssetBinding,
  LongProjectStoryboardPanel,
} from '@comic/types'
import { getCandidateStates } from './assetExtractionService'
import {
  applyChapterEvidence,
  buildEvidenceRoster,
  formatEvidenceRefLabel,
  normalizeStateEvidence,
  resolveEvidenceRefs,
  scriptLinesOf,
} from './panelEvidenceService'
import type { ScriptLine } from './storyboardSync'
import { buildAssetNameIndex, syncPanelsAutoBindings } from './promptAssetService'
import { defaultVariant } from './storyboardService'
import { buildOverwriteActiveSlotPatch } from '@comic/utils/genPromptSlots'

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))]
}

/** 资产/状态名的归一化比较键（去空白 + 小写）：同一次提取里重复出现同名条目时据此合并。 */
function nameKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, '')
}

/**
 * 该视觉状态是否**不由提取产出**（用户手工新建 / 程序按机械规则补建，如场景「机位图」）。
 * 这类状态不参与「整表重建」：`extract` 模板永远不会输出它们，按候选重建就等于无条件删除。
 * 口径与 `LongProjectChapterAsset.origin` 一致：缺省一律按提取产出处理。
 */
function isManualVariant(variant: LongProjectAssetVariant): boolean {
  return variant.origin === 'manual'
}

/**
 * 覆盖候选后仍要保留的「非提取产出」状态，按已有顺序返回。
 * 被候选状态命中的（同名/同 id）不在此列 —— 它们由重建分支接管，不会重复。
 */
function preservableManualVariants(asset: LongProjectAsset, keptIds: Set<string>, keptNames: Set<string>): LongProjectAssetVariant[] {
  return asset.variants.filter((variant) => isManualVariant(variant)
    && !keptIds.has(variant.id)
    && !keptNames.has(variant.name.trim()))
}

/**
 * 资产至少要有一个视觉状态。
 *
 * 为什么必须有：生图的单位是**视觉状态**，不是资产 —— 资产提示词、出图、分镜绑定、
 * 章节引用全部落在 `variant` 上。只有字段没有状态的资产，在生图工作台里就是
 * 「0 个视觉状态 + 右侧整块空白」，既不能生成提示词也不能出图（用户实报）。
 *
 * 触发场景：模型输出 `## 棺木` 后直接写字段、漏掉了 `### 视觉状态：` 块。
 * 这类残稿一律补一个「全章默认」状态，视觉描述写「同资产字段」——
 * 场景与道具的字段行本身已是完整视觉定义，状态层不需要再写一遍。
 */
export function buildDefaultVariant(
  asset: Pick<LongProjectAsset, 'name' | 'type' | 'attributes'>,
  chapterId: string,
): LongProjectAssetVariant {
  const now = Date.now()
  const tokens = Object.values(asset.attributes ?? {})
    .flatMap((value) => String(value).split(/[·｜|、，,]/))
    .map((token) => token.trim())
    .filter((token) => token && token.length <= 12)
  return {
    id: uuidv4(),
    name: `全章·${asset.name}`,
    description: '同资产字段',
    anchor: '全章默认',
    firstAppearanceChapterId: chapterId,
    chapterRange: { startChapterId: chapterId },
    tags: [...new Set(tokens)].slice(0, 3),
    imagePrompt: '',
    referenceImageIds: [],
    sourceChapterIds: [chapterId],
    createdAt: now,
    updatedAt: now,
  }
}

/**
 * 由候选创建章节范围新资产（候选 → 新资产的字段映射）。
 * 提取自长篇主页面确认流程，供资产确认环节复用。
 */
export function createAssetFromCandidate(candidate: LongProjectAssetExtractionCandidate, chapterId: string): LongProjectAsset {
  const now = Date.now()
  const variants: LongProjectAssetVariant[] = getCandidateStates(candidate)
    .filter((state) => state.name.trim())
    .map((state) => ({
      id: uuidv4(), name: state.name.trim(), description: state.description, anchor: state.anchor,
      firstAppearanceChapterId: chapterId, chapterRange: { startChapterId: chapterId }, tags: state.tags, imagePrompt: state.imagePrompt,
      // 出处是分镜绑定的默认依据：新建状态时一并落库，否则这一状态只能靠名字命中
      evidence: normalizeStateEvidence(state.evidence, chapterId),
      referenceImageIds: [], sourceChapterIds: [chapterId], createdAt: now, updatedAt: now,
    }))
  return {
    id: uuidv4(), type: candidate.type, name: candidate.name, content: candidate.content || candidate.description, aliases: uniqueStrings(candidate.aliases),
    description: candidate.description || candidate.content, fixedTraits: [], attributes: candidate.attributes,
    sourceChapterIds: [chapterId], status: 'confirmed', scope: 'chapter',
    // 候选漏了 `### 视觉状态：` 块时兜一个默认状态，否则这条资产在生图工作台里是「0 个状态」的死条
    variants: variants.length ? variants : [buildDefaultVariant({ name: candidate.name, type: candidate.type, attributes: candidate.attributes }, chapterId)],
    createdAt: now, updatedAt: now,
  }
}

/**
 * 覆盖某候选后会被删掉的旧视觉状态。
 * 保留口径与 overrideAssetWithCandidate 完全一致：候选的建议 id 命中、或状态名与旧状态同名，都算留下。
 * 另有 `origin: 'manual'` 的状态（用户手工新建 / 程序补建的资料性状态，如场景「机位图」）**一律不算待删** ——
 * 它们不会被重建删除，列进"本次未出现"的删除提示会让用户以为成果要丢。
 * 审核页的「本次未出现」提示与确认前的影响面统计共用此函数，避免三处口径漂移。
 */
export function selectDroppedVariants(asset: LongProjectAsset, candidate: LongProjectAssetExtractionCandidate): LongProjectAssetVariant[] {
  const keptIds = new Set<string>()
  const keptNames = new Set<string>()
  for (const state of getCandidateStates(candidate)) {
    const name = state.name.trim()
    if (!name) continue
    if (state.suggestedVariantId) keptIds.add(state.suggestedVariantId)
    keptNames.add(name)
  }
  return asset.variants.filter((variant) => !isManualVariant(variant) && !keptIds.has(variant.id) && !keptNames.has(variant.name.trim()))
}

/**
 * 状态 → 目标视觉状态：优先归属建议 id，其次同名兜底。
 * 供重建变体与写章节引用共用，保证两处指向同一条状态。
 */
function resolveStateVariant(asset: LongProjectAsset, state: Pick<LongProjectExtractedState, 'name' | 'suggestedVariantId'>): LongProjectAssetVariant | undefined {
  const name = state.name.trim()
  return (state.suggestedVariantId ? asset.variants.find((variant) => variant.id === state.suggestedVariantId) : undefined)
    ?? asset.variants.find((variant) => nameKey(variant.name) === nameKey(name))
}

/**
 * 把一组候选（通常来自同一次提取、且都指向同一资产）合并到已有资产上（本次结果优先）：
 * 资产级 content/description/attributes 以候选为准（候选为空时回退已有值，避免把资产清空）；
 * 视觉状态按候选状态**整表重建**，本次未出现的旧状态一律删除
 * ——**唯一例外**是 `origin: 'manual'` 的状态（用户手工新建 / 程序补建的资料性状态），它们不来自候选，原样追加保留。
 *
 * ⚠️ 两条去重是必须的，否则会产出重复视觉状态（用户反馈的"没被覆盖反而新增"）：
 * 1. **同目标去重** —— 两个候选状态都命中同一条已有状态（模糊匹配典型场景：「少年」与「少年期」都命中「少年期」）时只保留第一条；
 * 2. **同名去重** —— 两个状态都没有命中、但名字相同（模型把同一状态列了两遍）时只新建一条。
 */
function applyCandidatesToAsset(
  asset: LongProjectAsset,
  candidates: LongProjectAssetExtractionCandidate[],
  states: LongProjectExtractedState[],
  chapterId: string,
): LongProjectAsset {
  const now = Date.now()
  const seen = new Set<string>()
  const variants: LongProjectAssetVariant[] = []
  for (const state of states) {
    const name = state.name.trim()
    if (!name) continue
    const existing = resolveStateVariant(asset, state)
    // 去重键：命中已有状态用其 id，否则用归一化后的状态名
    const dedupeKey = existing ? `id:${existing.id}` : `name:${nameKey(name)}`
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)
    if (!existing) {
      variants.push({ id: uuidv4(), name, description: state.description, anchor: state.anchor, firstAppearanceChapterId: chapterId, chapterRange: { startChapterId: chapterId }, tags: state.tags, imagePrompt: state.imagePrompt, evidence: normalizeStateEvidence(state.evidence, chapterId), referenceImageIds: [], sourceChapterIds: [chapterId], createdAt: now, updatedAt: now })
      continue
    }
    // 候选带「绘画提示词」时覆盖当前选中条（读写口径对齐）——只写 imagePrompt 会被已有候选条遮蔽成假写入；
    // 候选没带时不动提示词层，...existing 原样保留 imagePrompt 与 genPrompts
    const promptPatch = state.imagePrompt ? buildOverwriteActiveSlotPatch(existing, state.imagePrompt) : {}
    variants.push({
      ...existing,
      name,
      description: state.description || existing.description,
      anchor: state.anchor || existing.anchor,
      ...promptPatch,
      tags: state.tags?.length ? state.tags : existing.tags,
      // 出处按章替换（本次提取以本章结果为准），别章的照旧保留
      evidence: applyChapterEvidence(existing.evidence, normalizeStateEvidence(state.evidence, chapterId), chapterId),
      sourceChapterIds: uniqueStrings([...existing.sourceChapterIds, chapterId]),
      updatedAt: now,
    })
  }
  // 别名以本次提取结果为准（覆盖），而不是与旧别名求并集 ——
  // 并集会让改过名 / 已不再使用的旧别名永久累积，一旦撞上别的资产名字或别名，
  // `buildAssetNameIndex` 就会把该资产判为「歧义」并让它整个退出自动绑定识别。
  // 本次候选完全没给别名时保留原值，避免把资产清空。
  const candidateAliases = uniqueStrings(candidates.flatMap((candidate) => candidate.aliases))
  const merged = candidates.reduce<LongProjectAsset>((acc, candidate) => ({
    ...acc,
    content: candidate.content || acc.content || candidate.description,
    description: candidate.description || acc.description,
    aliases: candidateAliases.length ? candidateAliases : acc.aliases,
    attributes: { ...acc.attributes, ...candidate.attributes },
    sourceChapterIds: uniqueStrings([...acc.sourceChapterIds, chapterId]),
  }), asset)
  const preserved = preservableManualVariants(asset, new Set(variants.map((variant) => variant.id)), new Set(variants.map((variant) => variant.name.trim())))
  const nextVariants = variants.length ? [...variants, ...preserved] : asset.variants
  return {
    ...merged,
    // 非提取产出的状态（`origin: 'manual'`，如场景「机位图」）追加在重建结果之后：
    // 它们不来自候选，按候选重建就等于无条件删除 —— 那是已经生成过图的空间锚定资料，删掉不可恢复。
    // 候选一个有效状态都没给时保持原口径（不做任何删除），`asset.variants` 本身就含这些 manual 状态。
    // 最后兜底：连旧状态也没有（新资产 / 候选全被过滤掉）时补一个默认状态，
    // 否则确认完会留下「有字段、0 个视觉状态」的空壳资产，生图工作台里既不能生成提示词也不能出图。
    variants: nextVariants.length ? nextVariants : [buildDefaultVariant(merged, chapterId)],
    updatedAt: now,
  }
}

/**
 * 单候选版本的覆盖（本次结果优先）：等价于「只有一个候选」的 applyCandidatesToAsset。
 * 保留导出：调用方与测试按单候选语义使用；多候选归组在 buildExtractionConfirmResult 里统一处理。
 */
export function overrideAssetWithCandidate(asset: LongProjectAsset, candidate: LongProjectAssetExtractionCandidate, chapterId: string): LongProjectAsset {
  return applyCandidatesToAsset(asset, [candidate], getCandidateStates(candidate).filter((state) => state.name.trim()), chapterId)
}

/** 资产提取确认的数据变换结果：整体替换 assets / chapterAssets。 */
export interface ExtractionConfirmResult {
  assets: LongProjectAsset[]
  chapterAssets: LongProjectChapterAsset[]
}

/** 孤儿扫描结果：没有任何章节引用的视觉状态与章节范围资产。 */
export interface OrphanScanResult {
  /** 所在资产仍被引用、但自己没有任何章节引用（也没有分镜绑定保护）的视觉状态 */
  variants: Array<{ assetId: string; assetName: string; variantId: string; variantName: string; hasImages: boolean }>
  /** scope 为 chapter、且没有任何章节引用的整条资产 */
  assets: Array<{ assetId: string; assetName: string; variantCount: number }>
}

/**
 * 扫描"孤儿数据"：历史累积下来、已经没有任何章节在用的视觉状态与章节资产。
 * 判定只看章节引用（`LongProjectChapterAsset`），因为分镜绑定（visualVersionId）本身要靠章节引用才站得住脚，
 * 悬空绑定由调用方在删除后跑 `repairDanglingBindings` 兜底。
 * 两条豁免，避免误删：
 * 1. 资产存在 `variantId` 为空的引用（旧数据语义为"引用该资产全部状态"）→ 该资产的全部状态豁免；
 * 2. 只清理 `scope === 'chapter'` 的资产，项目级资产（用户手工维护的素材）不动。
 */
export function findOrphanEntries(assets: LongProjectAsset[], chapterAssets: LongProjectChapterAsset[]): OrphanScanResult {
  const referencedAssetIds = new Set(chapterAssets.map((entry) => entry.assetId))
  const referencedVariantIds = new Set(chapterAssets.map((entry) => entry.variantId).filter((id): id is string => Boolean(id)))
  /** 存在"整资产引用"的资产：状态级判定豁免 */
  const wholeAssetReferenced = new Set(chapterAssets.filter((entry) => !entry.variantId).map((entry) => entry.assetId))
  const result: OrphanScanResult = { variants: [], assets: [] }
  for (const asset of assets) {
    if (!referencedAssetIds.has(asset.id)) {
      if (asset.scope === 'chapter') result.assets.push({ assetId: asset.id, assetName: asset.name, variantCount: asset.variants.length })
      continue
    }
    if (wholeAssetReferenced.has(asset.id)) continue
    for (const variant of asset.variants) {
      if (referencedVariantIds.has(variant.id)) continue
      result.variants.push({
        assetId: asset.id,
        assetName: asset.name,
        variantId: variant.id,
        variantName: variant.name,
        hasImages: Boolean(variant.referenceImageIds?.length || variant.generatedImageIds?.length),
      })
    }
  }
  return result
}

/**
 * 修复章节资产引用（`LongProjectChapterAsset`）上的悬空指针。
 *
 * 为什么必须单独做：覆盖式确认只重建**当前章节**的引用（`buildExtractionConfirmResult` 里
 * `filter(entry => entry.chapterId !== chapterId)`），被删掉的视觉状态如果正被**别的章节**引用，
 * 那些引用会留下悬空 `variantId` —— 章节资产面板会显示一个不存在的状态，且不会再被任何清理逻辑发现。
 *
 * 口径与分镜绑定的悬空修复一致（`repairDanglingBindings`）：
 * - 状态悬空 → 回落到该**引用方章节**适用的默认状态；连默认状态都推不出时退化为「引用该资产全部状态」；
 * - 资产整条已不存在 → 引用本身没有意义，直接丢弃。
 */
export function repairDanglingChapterAssets(
  chapterAssets: LongProjectChapterAsset[],
  assets: LongProjectAsset[],
  chapterOrders: Record<string, number>,
): { chapterAssets: LongProjectChapterAsset[]; reassigned: number; dropped: number } {
  const assetById = new Map(assets.map((asset) => [asset.id, asset]))
  let reassigned = 0
  let dropped = 0
  const next: LongProjectChapterAsset[] = []
  for (const entry of chapterAssets) {
    const asset = assetById.get(entry.assetId)
    if (!asset) {
      dropped += 1
      continue
    }
    if (!entry.variantId || asset.variants.some((variant) => variant.id === entry.variantId)) {
      next.push(entry)
      continue
    }
    reassigned += 1
    const fallback = defaultVariant(asset, entry.chapterId, chapterOrders)
    next.push({ ...entry, variantId: fallback?.id, updatedAt: Date.now() })
  }
  return { chapterAssets: next, reassigned, dropped }
}

/** 按孤儿扫描结果剔除视觉状态与章节资产，返回新的 assets（无变化时返回原引用）。 */
export function pruneOrphanEntries(assets: LongProjectAsset[], scan: OrphanScanResult): LongProjectAsset[] {
  if (!scan.variants.length && !scan.assets.length) return assets
  const droppedAssetIds = new Set(scan.assets.map((item) => item.assetId))
  const droppedVariantIds = new Set(scan.variants.map((item) => item.variantId))
  return assets
    .filter((asset) => !droppedAssetIds.has(asset.id))
    .map((asset) => {
      const variants = asset.variants.filter((variant) => !droppedVariantIds.has(variant.id))
      return variants.length === asset.variants.length ? asset : { ...asset, variants, updatedAt: Date.now() }
    })
}

/**
 * 资产提取确认的纯数据变换：以本次审核结果作为当前章节唯一生效版本（唯一行为，无模式选择）。
 * 每次确认前移除本章旧章节引用（**手工引用 `origin: 'manual'` 除外**）与未被引用的章节资产，再按候选生成或覆盖：
 * 命中已有资产 → 整表重建视觉状态（同名状态复用原 id 保住已生成的图），本次未出现的旧状态删除
 * （`origin: 'manual'` 的状态除外，见 `applyCandidatesToAsset`）；
 * 同一资产同一视觉状态只保留一条章节引用。历史提取任务仍保留，由调用方标记 confirmed。
 *
 * ⚠️ **先按资产归组，再一次性重建**：模型把同一资产拆成多个候选（或同一次提取里同名条目重复）
 * 时，逐条覆盖会让后一条把前一条的状态整表冲掉（丢状态），或对同一状态重复生成条目（重复状态）。
 * 归组后同资产的所有候选状态合并重建，同目标/同名的状态只保留第一条。
 *
 * `scriptText`（本章剧本正文）用于**校验状态出处**：模型数错的行号按原句纠正、原句在剧本里
 * 找不到的条目作废（宁可没绑定，也不要绑错人）。不传时原样落库，由对位阶段再做一次文本判定。
 */
export function buildExtractionConfirmResult(
  run: LongProjectAssetExtractionRun,
  chapterId: string,
  currentAssets: LongProjectAsset[],
  currentChapterAssets: LongProjectChapterAsset[],
  scriptText?: string,
): ExtractionConfirmResult {
  const scriptLines: ScriptLine[] = scriptLinesOf(scriptText)
  // 出处先校验再进重建：下游（状态落库 / 章节引用）拿到的就是「行号可信、原句可查」的干净数据。
  const preparedRun: LongProjectAssetExtractionRun = scriptLines.length && run.candidates.some((candidate) => candidate.states?.some((state) => state.evidence?.length))
    ? {
        ...run,
        candidates: run.candidates.map((candidate) => (candidate.states?.length
          ? {
              ...candidate,
              states: candidate.states.map((state) => (state.evidence?.length
                ? { ...state, evidence: resolveEvidenceRefs(state.evidence, scriptLines, chapterId).refs }
                : state)),
            }
          : candidate)),
      }
    : run
  const currentChapterEntries = currentChapterAssets.filter((entry) => entry.chapterId === chapterId)
  const currentChapterAssetIds = new Set(currentChapterEntries.map((entry) => entry.assetId))
  const referencedByOtherChapters = new Set(currentChapterAssets
    .filter((entry) => entry.chapterId !== chapterId)
    .map((entry) => entry.assetId))
  const suggestedAssetIds = new Set(preparedRun.candidates.map((candidate) => candidate.suggestedAssetId).filter(Boolean) as string[])
  const nextAssets = currentAssets
    .filter((asset) => asset.scope !== 'chapter' || !currentChapterAssetIds.has(asset.id) || referencedByOtherChapters.has(asset.id) || suggestedAssetIds.has(asset.id))
    .map((asset) => ({ ...asset, variants: [...asset.variants] }))
  // 手工引用（`origin: 'manual'`，用户在生图工作台「引用其他章节的图」建的）**保留**：
  // 这次重建只重做本次提取来源的引用，否则用户关联好的跨章节引用会在下次提取后凭空消失。
  const nextChapterAssets = currentChapterAssets.filter((entry) => entry.chapterId !== chapterId || entry.origin === 'manual')

  const active = preparedRun.candidates.filter((candidate) => candidate.decision !== 'ignore' && candidate.decision !== 'pending')

  // 1) 先把每个候选落到具体资产：① 解析期命中已有资产；② 本次提取里同类型同名的候选（模型重复列出同一资产时不该造两条）；
  //    ③ 都命中不了才新建。新增的资产立刻登记，供后续同名候选复用。
  const assetIdByKey = new Map<string, string>()
  const targetAssetId = new Map<string, string>()
  for (const candidate of active) {
    const key = `${candidate.type}:${nameKey(candidate.name)}`
    let assetId = candidate.suggestedAssetId && nextAssets.some((item) => item.id === candidate.suggestedAssetId) ? candidate.suggestedAssetId : assetIdByKey.get(key)
    if (!assetId) {
      const created = createAssetFromCandidate(candidate, chapterId)
      nextAssets.push(created)
      assetId = created.id
    }
    assetIdByKey.set(key, assetId)
    targetAssetId.set(candidate.id, assetId)
  }

  // 2) 按资产归组后一次性重建（同资产多候选合并，状态去重）
  const grouped = new Map<string, LongProjectAssetExtractionCandidate[]>()
  for (const candidate of active) {
    const assetId = targetAssetId.get(candidate.id)
    if (!assetId) continue
    grouped.set(assetId, [...(grouped.get(assetId) ?? []), candidate])
  }

  // 同一资产同一视觉状态只保留一条章节引用，避免多状态/多候选指向同一状态时产生重复数据
  const chapterEntryKeys = new Set<string>()
  for (const [assetId, candidates] of grouped) {
    const index = nextAssets.findIndex((item) => item.id === assetId)
    if (index < 0) continue
    // 保留「状态 → 来源候选」的对应关系：章节引用的依据与归属标记按各自来源候选取，不被同组其他候选串味
    const stateOwners = candidates.flatMap((candidate) => getCandidateStates(candidate)
      .filter((state) => state.name.trim())
      .map((state) => ({ state, candidate })))
    const updated = applyCandidatesToAsset(nextAssets[index], candidates, stateOwners.map((item) => item.state), chapterId)
    nextAssets[index] = updated
    // 每个视觉状态一条章节引用；无状态资产保留一条无 variant 引用
    const entries = stateOwners.length ? stateOwners : [{ state: null, candidate: candidates[0] }]
    for (const { state, candidate } of entries) {
      const variant = state
        ? resolveStateVariant(updated, state)
        // 候选没给状态、资产只剩兜底那一个状态时，直接指向它，别写成「引用全部状态」
        : (updated.variants.length === 1 ? updated.variants[0] : undefined)
      const entryKey = `${updated.id}:${variant?.id ?? ''}`
      if (chapterEntryKeys.has(entryKey)) continue
      chapterEntryKeys.add(entryKey)
      nextChapterAssets.push({
        id: uuidv4(), chapterId, assetId: updated.id, variantId: variant?.id,
        appearance: candidate.suggestedAssetId ? 'reused' : 'introduced',
        // 本章依据优先用**该状态自己的出处**（分镜绑定用的就是它）；状态没给出处时才退回候选级原文依据，
        // 否则同一资产的每个状态会共用同一批句子，审核页看不出「这个状态是怎么来的」。
        // 「只有号段」的出处（没有原句）用区间文案展示，不能落一串空字符串。
        evidence: state?.evidence?.length
          ? state.evidence.map(formatEvidenceRefLabel).filter(Boolean)
          : candidate.evidence,
        sourceExtractionRunId: run.id, createdAt: Date.now(), updatedAt: Date.now(),
      })
    }
  }
  return { assets: nextAssets, chapterAssets: nextChapterAssets }
}

/**
 * 解除「本次出处明确覆盖」的静音身份（只在**重新确认本章资产**时跑）。
 *
 * 为什么需要这一步：手动移除会写进 `panel.mutedBindingKeys`，自动层出口统一把它滤掉
 * （否则「删了下次改剧本又回来」）。但重新确认资产是**整章重建**的强操作 —— 出处按本次结果重写，
 * 若继续按旧静音表过滤，就会出现「重新确认了，分镜 1 还是不绑」的僵局：
 * 用户手改出处 `分镜 1、2｜…` 重新确认，静音表里那条 `资产::状态` 还在，binding 永远加不回来。
 *
 * 解除范围 = **本次出处声明覆盖到的这一镜**（区间内，或无原句的单点声明）：
 * - 声明是显式的，重新确认等于用户再次确认了这份清单，这次确认会把它绑上；
 * - 名字扫描、状态延续这些**推断**出来的身份一概不动 —— 推断不是声明，
 *   用户删掉的不能因为一次重新确认就复活（否则「删了又回来」）；
 * - 本次出处没提到的身份继续静音，原承诺不受影响。
 */
export function releaseMutedBindingsByEvidence(
  panels: LongProjectStoryboardPanel[],
  assets: LongProjectAsset[],
  chapterId: string,
): LongProjectStoryboardPanel[] {
  if (!panels.some((panel) => panel.mutedBindingKeys?.length)) return panels
  const roster = buildEvidenceRoster(assets, chapterId)
  if (!roster.length) return panels
  /** 键与 `bindingIdentityKey` 同口径（都有 assetId 时就是 `assetId::variantId`）。 */
  const keyOf = (assetId: string, variantId: string) => `${assetId}::${variantId}`
  return panels.map((panel) => {
    const muted = panel.mutedBindingKeys
    if (!muted?.length) return panel
    const line = typeof panel.scriptLine === 'number' ? panel.scriptLine + 1 : panel.order
    const declared = new Set<string>()
    for (const asset of roster) {
      for (const variant of asset.variants) {
        // 「本镜被本次出处明确声明」= 落在区间内，或落在无原句的单点声明上。
        // 与 `buildAppearanceSpans` 的落绑定口径保持一致：只要这次确认会把它绑上，
        // 旧静音就该解除，否则又变成「重新确认了还是不绑」。
        const inRange = variant.ranges.some((range) => line >= range.start && line <= range.end)
        if (inRange || variant.declaredLines.has(line)) {
          declared.add(keyOf(asset.assetId, variant.variantId))
        }
      }
    }
    if (!declared.size) return panel
    const next = muted.filter((key) => !declared.has(key))
    if (next.length === muted.length) return panel
    return { ...panel, mutedBindingKeys: next.length ? next : undefined }
  })
}

/**
 * 重置本章分镜的「AI 判定」层（只在**重新确认本章资产**时跑）。
 *
 * 为什么必须重置：判定的结论（`matchSource: 'model'`）优先级高于出处 —— 它的定位是
 * 「自动对位不准时让模型重判一次」，重判理应胜过默认对位。但重新确认资产是**整章重建**：
 * 出处按本次结果重写，旧判定赖以成立的前提（旧视觉状态、旧出处）已经不存在。
 * 继续保留就会出现「出处明明写 1-3 是高中，分镜 3 绑的却是成年通勤装」——
 * 真实案例：沈简·高中 `1-3 / 15-25` 落库完全正确，分镜 1、3 仍被旧判定压成成年。
 *
 * 保留 `manual`：用户亲手点的锚点连判定都要让位，重建资产更不该动它。
 * 其余层（evidence / span / auto-text）由 `syncPanelsAutoBindings` 按新出处全量重算。
 */
export function resetModelBindings(panels: LongProjectStoryboardPanel[]): LongProjectStoryboardPanel[] {
  let changed = false
  const next = panels.map((panel) => {
    const bindings = panel.assetBindings ?? []
    if (!bindings.some((binding) => binding.matchSource === 'model')) return panel
    changed = true
    return { ...panel, assetBindings: bindings.filter((binding) => binding.matchSource !== 'model') }
  })
  return changed ? next : panels
}

/**
 * 资产确认后按文本自动回填分镜绑定：
 * 逐格重扫画面、人物、动作、表情与备注，出现资产名且未绑定 → 自动添加
 * （明确状态名优先，其次延续上一格/镜视觉状态，否则章节范围默认）；
 * auto-text 绑定且名称消失 → 自动移除；其余来源绑定不动。
 */
export function backfillPanelAutoBindings(
  panels: LongProjectStoryboardPanel[],
  assets: LongProjectAsset[],
  chapterId: string,
  chapterOrders: Record<string, number>,
): LongProjectStoryboardPanel[] {
  return syncPanelsAutoBindings(panels, buildAssetNameIndex(assets), (asset) => defaultVariant(asset, chapterId, chapterOrders), {
    // 确认完立刻按刚落库的出处回填一遍：用户不用再点任何「绑定」按钮，绑定在确认那一刻就到位了
    evidenceRoster: buildEvidenceRoster(assets, chapterId),
  })
}

/**
 * 修复分镜上指向已被删除视觉状态的悬空绑定（覆盖模式专用兜底）：
 * auto-text 绑定会被 backfillPanelAutoBindings 重算，但 model / manual / chapter-range 来源的绑定
 * 只做增删不改内容，覆盖删掉视觉状态后其 visualVersionId 会悬空 → 回落到章节范围默认状态；
 * 顺带同步资产改名后的 assetName。**资产已被整条删除的绑定直接移除**（留下就是幽灵资产）；
 * 没有 assetId 的绑定（文本写了名字但没匹配到资产）保持原样，交给待核对区换绑。
 *
 * ⚠️ **页级与格级「出场资产」声明必须同一口径修复**：生图取图与画面描述都按
 * `resolvePanelAssetStates`（页级 ∪ 格级）消费，若只修页级，会出现
 * 「界面仍显示已删状态名、生图实际按回落状态取图」的口径分裂。两者共用 repairBinding。
 */
export function repairDanglingBindings(
  panels: LongProjectStoryboardPanel[],
  assets: LongProjectAsset[],
  chapterId: string,
  chapterOrders: Record<string, number>,
): LongProjectStoryboardPanel[] {
  const assetById = new Map(assets.map((asset) => [asset.id, asset]))
  /**
   * 修一条绑定：资产改名 → 同步 assetName；状态悬空 → 回落默认状态；资产已删除 → 移除整条。
   * 返回 `null` 表示该绑定应当被剔除。返回原对象 = 无需改动。
   */
  const repairBinding = (binding: LongProjectStoryboardAssetBinding): LongProjectStoryboardAssetBinding | null => {
    // 没有 assetId 的绑定是「文本里写了名字但没匹配到资产」，留着交给中栏待核对区换绑，不能删
    if (!binding.assetId) return binding
    const asset = assetById.get(binding.assetId)
    // 资产已被删除：这条绑定指向的资产已经不存在，留着只会让界面显示幽灵资产、取图时取不到东西
    if (!asset) return null
    const nameChanged = binding.assetName !== asset.name
    // 无视觉状态绑定时不主动补，只同步资产名
    const dangling = Boolean(binding.visualVersionId) && !asset.variants.some((variant) => variant.id === binding.visualVersionId)
    if (!dangling) return nameChanged ? { ...binding, assetName: asset.name } : binding
    const fallback = defaultVariant(asset, chapterId, chapterOrders)
    return {
      ...binding,
      assetName: asset.name,
      visualVersionId: fallback?.id,
      visualVersionName: fallback?.name,
      referenceImageIds: fallback?.referenceImageIds ?? [],
    }
  }
  return panels.map((panel) => {
    let changed = false
    const assetBindings = panel.assetBindings.flatMap((binding) => {
      const next = repairBinding(binding)
      if (next !== binding) changed = true
      return next ? [next] : []
    })
    const cells = panel.cells?.map((cell) => {
      if (!cell.assetBindings?.length) return cell
      let cellChanged = false
      const nextBindings = cell.assetBindings.flatMap((binding) => {
        const next = repairBinding(binding)
        if (next !== binding) cellChanged = true
        return next ? [next] : []
      })
      if (!cellChanged) return cell
      changed = true
      return { ...cell, assetBindings: nextBindings }
    })
    return changed ? { ...panel, assetBindings, ...(cells ? { cells } : {}) } : panel
  })
}
