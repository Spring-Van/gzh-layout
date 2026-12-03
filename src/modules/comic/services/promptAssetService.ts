import type { LongProjectAsset, LongProjectStoryboardAssetBinding, LongProjectStoryboardCell, LongProjectStoryboardPanel } from '@comic/types'
import { buildAppearanceSpans, matchEvidenceBindings, type EvidenceAssetEntry } from './panelEvidenceService'

/**
 * 文本资产自动绑定引擎：
 * 1. 收集项目全部资产的名称/别名（≥2 字符）构建名称索引；
 * 2. 对视觉字段（画面/人物/动作/表情/备注/画面描述）做长名优先扫描，避免把对白里提到的画外角色误绑为视觉参考；
 * 3. 对有分格的分镜逐格扫描并写入格级绑定，再由格级绑定汇总页级绑定；
 * 4. 按规则增删文本绑定：出现名称且未绑定 → 自动添加；自动/手动绑定的名称消失 → 自动移除；
 * 5. 文字明确写出视觉状态时覆盖旧状态；手选状态仅作为仍在画面中的资产的初始锚点。
 *
 * **默认路径是「出处对位」**（2026-11-25）：资产提取时每个视觉状态已标好「出自哪一镜、原文哪一句」，
 * 分镜绑定先按它查表（零成本、状态确定），名字扫描与状态延续只补它没覆盖的资产。
 * 画面推导产出的绑定（`model`）不是必经步骤，只在推导同时给出「出场资产」区块时写入，结果记 `model` 来源压在上面。
 */

/** 名称索引条目：一个名称对应一个资产（长名优先排序用）。 */
export interface AssetNameEntry {
  name: string
  asset: LongProjectAsset
  /** 同一名称/别名指向多个资产时不自动绑定，交给审计提示人工确认。 */
  ambiguous?: boolean
}

function normalizedName(value: string): string {
  return value.trim().toLocaleLowerCase().replace(/[\s　]+/g, '')
}

/** 构建资产名称索引：资产名 + 全部别名，按名称长度降序（长名优先匹配）。 */
export function buildAssetNameIndex(assets: LongProjectAsset[]): AssetNameEntry[] {
  const entries: AssetNameEntry[] = []
  for (const asset of assets) {
    for (const name of [asset.name, ...asset.aliases]) {
      const trimmed = name.trim()
      if (trimmed.length >= 2) entries.push({ name: trimmed, asset })
    }
  }
  const assetIdsByName = new Map<string, Set<string>>()
  for (const entry of entries) {
    const key = normalizedName(entry.name)
    const ids = assetIdsByName.get(key) ?? new Set<string>()
    ids.add(entry.asset.id)
    assetIdsByName.set(key, ids)
  }
  return entries
    .map((entry) => ({ ...entry, ambiguous: (assetIdsByName.get(normalizedName(entry.name))?.size ?? 0) > 1 }))
    .sort((a, b) => b.name.length - a.name.length)
}

/** 文本中一处资产名命中区间（含位置，用于提示词编辑区高亮渲染与点击命中判定）。 */
export interface AssetSpan {
  start: number
  end: number
  asset: LongProjectAsset
}

/** 扫描文本中的资产名命中区间（长名优先、命中区间消费，避免短名嵌在长名内重复命中）。 */
export function detectAssetSpans(text: string, index: AssetNameEntry[]): AssetSpan[] {
  if (!text) return []
  const spans: AssetSpan[] = []
  for (const entry of index) {
    if (entry.ambiguous) continue
    let searchFrom = 0
    for (;;) {
      const pos = text.indexOf(entry.name, searchFrom)
      if (pos < 0) break
      searchFrom = pos + entry.name.length
      // 命中区间与已有区间重叠说明是更长名称的子串，跳过
      if (spans.some(({ start, end }) => pos < end && pos + entry.name.length > start)) continue
      spans.push({ start: pos, end: pos + entry.name.length, asset: entry.asset })
    }
  }
  return spans.sort((a, b) => a.start - b.start)
}

/** 扫描文本中出现的资产（长名优先、命中区间消费，避免短名嵌在长名内重复命中）。 */
export function detectAssetsInText(text: string, index: AssetNameEntry[]): Map<string, LongProjectAsset> {
  const detected = new Map(detectAssetSpans(text, index).map((span) => [span.asset.id, span.asset]))
  // 资产名中间可能被模型插入空格或全角空白（如“林 小雨”），绑定识别不应因此漏掉。
  const compactText = text.toLocaleLowerCase().replace(/[\s　]+/g, '')
  for (const entry of index) {
    if (entry.ambiguous) continue
    const compactName = entry.name.toLocaleLowerCase().replace(/[\s　]+/g, '')
    if (compactName.length >= 2 && compactText.includes(compactName)) detected.set(entry.asset.id, entry.asset)
  }
  return detected
}

/** 文本明确写出视觉状态名或状态标签时优先使用该状态；多状态同时出现时取最后提及者。 */
function variantMentionedInText(asset: LongProjectAsset, text: string): LongProjectAsset['variants'][number] | undefined {
  const all = variantMentionsInText(asset, text)
  return all.length ? all[all.length - 1].variant : undefined
}

interface VariantMention {
  variant: LongProjectAsset['variants'][number]
  /** 该状态在文本中的**最后**一次出现位置（紧凑文本下标） */
  position: number
}

/**
 * 文本提及的**全部**视觉状态，按首次提及顺序排列（去重）。
 *
 * 2026-09-22 起同一格/同一镜允许同一资产出现多个状态（`魔石碑亮起三段字符，随后变为七段` → 两个都绑），
 * `variantMentionedInText` 保留为「取最后提及者」的旧语义包装。
 */
function variantsMentionedInText(asset: LongProjectAsset, text: string): LongProjectAsset['variants'][number][] {
  return variantMentionsInText(asset, text).map((mention) => mention.variant)
}

function variantMentionsInText(asset: LongProjectAsset, text: string): VariantMention[] {
  const compactText = text.toLocaleLowerCase().replace(/[\s　]+/g, '')
  const byVariant = new Map<string, VariantMention>()
  for (const variant of asset.variants) {
    let best: VariantMention | undefined
    for (const cue of [variant.name, ...(variant.tags ?? [])]) {
      const compact = cue.trim().toLocaleLowerCase().replace(/[\s　]+/g, '')
      if (compact.length < 2 || !compactText.includes(compact)) continue
      const mention = { variant, position: compactText.lastIndexOf(compact) }
      if (!best || mention.position > best.position) best = mention
    }
    if (best && !byVariant.has(variant.id)) byVariant.set(variant.id, best)
  }
  return [...byVariant.values()].sort((a, b) => a.position - b.position)
}

/** 一格参与资产识别的全部文本字段。不能只扫描画面，否则人物/道具写在字段里会漏绑。 */
export function cellScanText(cell: LongProjectStoryboardCell): string {
  return [
    cell.content, cell.cast, cell.action, cell.expression, cell.note,
  ].filter(Boolean).join('\n')
}

/** 分镜参与自动绑定的页级扫描文本：旧数据画面 + 画面描述；对白/旁白不等于画面出场。 */
export function panelScanText(panel: LongProjectStoryboardPanel): string {
  return [panel.content, panel.imagePrompt].filter(Boolean).join('\n')
}

/**
 * 画面描述里的「文字元素」段整段剔除：描述按格写成
 * `第N格：景别与镜头／画面内容／表现元素／文字元素`，台词、旁白、心声全在最后一段。
 *
 * 必须剔掉才能拿描述做绑定扫描 —— 「当然是池年了！」只是台词里提到的人，
 * 扫进来就会把一个没出场的角色绑上参考图。这是双源绑定里最容易踩的一脚。
 */
function stripPromptTextElements(prompt: string): string {
  const kept: string[] = []
  let skipping = false
  for (const line of prompt.split('\n')) {
    const trimmed = line.trim()
    if (/^文字元素\s*[:：]/.test(trimmed)) { skipping = true; continue }
    if (skipping && (/^第\s*\d+\s*格/.test(trimmed) || /^景别与镜头\s*[:：]/.test(trimmed) || /^##\s/.test(trimmed) || /^漫画版面\s*[:：]/.test(trimmed))) {
      skipping = false
    }
    if (!skipping) kept.push(line)
  }
  return kept.join('\n')
}

/**
 * 绑定扫描文本（**双源**，2026-11-29）：
 *
 * - 已经生成画面描述 → **只扫描述**（剔除文字元素）。描述是这一镜画面的唯一事实来源：
 *   写了哪个场景、谁在场、手里拿什么，都在里面；而剧本原文里的台词「提到」谁并不等于出场。
 * - 还没生成描述 → 退回剧本原文，行为与旧版一致（此时只能靠出处的声明区间）。
 *
 * 配合 `computeAutoBindings` 的阻断规则：有描述时不再用 `blockedAutoAssetIds` 挡新增
 * （描述说了算），没描述时仍然挡（声明之外不算在场）——两条规则各管一个阶段，不互相污染。
 */
export function buildPanelBindingScanText(panel: LongProjectStoryboardPanel): string {
  const prompt = panel.imagePrompt?.trim()
  if (!prompt) return panel.content ?? ''
  return stripPromptTextElements(prompt)
}

function bindingKey(binding: Pick<LongProjectStoryboardAssetBinding, 'assetId' | 'assetName'>): string {
  return binding.assetId ?? normalizedName(binding.assetName)
}

/**
 * 绑定的**身份键**：`资产 + 视觉状态`。
 *
 * 2026-09-22 起同一资产允许在同一镜（页级）或同一格（格级）持有多个视觉状态 ——
 * 分镜画面需要几个状态就出几张参考图，去重与匹配一律按 `assetId::visualVersionId`，
 * 不再按 assetId 折叠（那会把多状态抹平成一个）。
 * 没有状态的绑定以空状态位参与键（`资产::`），与「有状态」的绑定互不冲突。
 */
export function bindingIdentityKey(binding: LongProjectStoryboardAssetBinding): string {
  const asset = binding.assetId ?? normalizedName(binding.assetName)
  return `${asset}::${binding.visualVersionId ?? ''}`
}

/**
 * 按「资产 + 状态」去重合并绑定列表：资产按首次出现顺序分组，同资产的多个状态按首次出现顺序排列。
 * 格级 → 页级汇总（`summarizeCellBindings` / `summarizeCellBindingsForSync`）共用这一条口径，
 * 保证 `格1 便装 + 格2 战斗服` 汇总成 `林小雨（便装）、林小雨（战斗服）` 而不是只留镜末状态。
 */
export function mergeBindingsByIdentity(bindings: Iterable<LongProjectStoryboardAssetBinding>): LongProjectStoryboardAssetBinding[] {
  const assetOrder: string[] = []
  const byAsset = new Map<string, Map<string, LongProjectStoryboardAssetBinding>>()
  for (const binding of bindings) {
    const assetKey = binding.assetId ?? normalizedName(binding.assetName)
    let variants = byAsset.get(assetKey)
    if (!variants) {
      variants = new Map()
      byAsset.set(assetKey, variants)
      assetOrder.push(assetKey)
    }
    const key = bindingIdentityKey(binding)
    if (!variants.has(key)) variants.set(key, { ...binding })
  }
  return assetOrder.flatMap((assetKey) => [...byAsset.get(assetKey)!.values()])
}

function sameBinding(a: LongProjectStoryboardAssetBinding, b: LongProjectStoryboardAssetBinding): boolean {
  return bindingKey(a) === bindingKey(b)
    && a.visualVersionId === b.visualVersionId
    && a.visualVersionName === b.visualVersionName
    && a.matchSource === b.matchSource
}

/**
 * 强绑定（`manual` / `model`）是否已经替这个资产**定下了视觉状态**。
 *
 * 只有「定了状态」才让出处/区间让位。**无状态**的强绑定（判定只说「这个人在场」、
 * 手绑时没选状态）等于没回答「穿什么」—— 出处正好知道，应该由它补上，而不是继续挡住。
 * 早期一律「有 manual/model 就 continue」，结果出处写了 `分镜 20-40｜高中校服`，
 * 分镜 20 却因为一条无状态的判定绑定而永远拿不到状态（用户实报的「状态绑不上」同族问题）。
 */
function resolveStrongBinding(
  bindings: LongProjectStoryboardAssetBinding[],
  indexes: number[],
): { decided: boolean; statelessIndex?: number } {
  let statelessIndex: number | undefined
  for (const index of indexes) {
    const binding = bindings[index]
    if (binding.matchSource !== 'manual' && binding.matchSource !== 'model') continue
    if (binding.visualVersionId) return { decided: true }
    if (statelessIndex === undefined) statelessIndex = index
  }
  return { decided: false, statelessIndex }
}

/**
 * 把「出处对位」的结果合进这一镜的绑定（重算口径：**每次先清掉旧的 evidence 层再重来**）。
 *
 * 优先级规则（与 `types` 里 `matchSource` 注释一致）：
 * - 该资产已有 `manual` / `model` → 出处让位（人工点选与 AI 重判都高于默认对位）；
 *   但**无状态**的强绑定只算「在场」，状态由出处补上（见 `resolveStrongBinding`）；
 * - 同资产同状态已有绑定 → 只把来源改标 `evidence`，**位置不变**（参考图图号不跳）；
 * - 同资产不同状态 → 追加一条（一镜多状态是合法的，不能被折叠成一个）；
 * - 该资产已被出处定过状态 → 这一镜的 `auto-text` 一律清掉。不清会出现「出处说是战斗服、
 *   扫描按延续又留了一条便装」，同一人物同一镜挂两套衣服两张参考图。
 */
function applyEvidenceLayer(
  existing: LongProjectStoryboardAssetBinding[],
  evidence: LongProjectStoryboardAssetBinding[],
): { bindings: LongProjectStoryboardAssetBinding[]; appliedAssetIds: Set<string> } {
  const appliedAssetIds = new Set<string>()
  if (!evidence.length) {
    // 没有任何出处命中：清掉上一轮的 evidence 绑定（文本改过了，出处已不再支撑它）
    const stripped = existing.filter((binding) => binding.matchSource !== 'evidence')
    return { bindings: stripped.length === existing.length ? existing : stripped, appliedAssetIds }
  }
  const next = [...existing]
  const appended: LongProjectStoryboardAssetBinding[] = []
  for (const incoming of evidence) {
    const indexes = next.reduce<number[]>((acc, binding, index) => {
      if (binding.assetId === incoming.assetId) acc.push(index)
      return acc
    }, [])
    // 出处证明「这个资产在这一镜」，与它是否让位给 manual/model 无关：让位时这条证明依然成立，
    // `computeAutoBindings` 要靠它保住用户手选的绑定（剧本行常只写动作，名字没出现）。
    if (incoming.assetId) appliedAssetIds.add(incoming.assetId)
    const strong = resolveStrongBinding(next, indexes)
    if (strong.decided) continue
    if (strong.statelessIndex !== undefined && incoming.visualVersionId) {
      // 只在场没状态：保留原来源（在场结论是它下的），把「穿什么」补上
      next[strong.statelessIndex] = {
        ...next[strong.statelessIndex],
        visualVersionId: incoming.visualVersionId,
        visualVersionName: incoming.visualVersionName,
        referenceImageIds: incoming.referenceImageIds,
      }
      continue
    }
    const sameState = indexes.find((index) => next[index].visualVersionId === incoming.visualVersionId)
    if (sameState !== undefined) {
      if (next[sameState].matchSource !== 'evidence') {
        next[sameState] = {
          ...next[sameState],
          assetName: incoming.assetName,
          visualVersionName: incoming.visualVersionName,
          matchSource: 'evidence',
        }
      }
      continue
    }
    appended.push(incoming)
  }
  const kept = next.filter((binding) => {
    if (binding.matchSource === 'evidence') {
      return evidence.some((item) => item.assetId === binding.assetId && item.visualVersionId === binding.visualVersionId)
    }
    if (binding.matchSource === 'auto-text' && binding.assetId && appliedAssetIds.has(binding.assetId)) return false
    return true
  })
  return { bindings: appended.length ? [...kept, ...appended] : kept, appliedAssetIds }
}

/**
 * 把「出处锚点展开的出场区间」合进这一镜的绑定（`panelEvidenceService.buildAppearanceSpans`）。
 *
 * 让位规则与出处层一致（manual / model 优先），另有两条必须做：
 * - **先清旧 span**：区间每次按当前文本重算，改字 / 合并 / 拆分后旧结果不能残留；
 * - **auto-text 同状态改标 span**：auto-text 在「名字消失」时会被清掉（那一镜只写代词就会被删），
 *   而区间已经证明他在场，改标后不再参与名字清理。
 */
function applySpanLayer(
  existing: LongProjectStoryboardAssetBinding[],
  spans: LongProjectStoryboardAssetBinding[],
): LongProjectStoryboardAssetBinding[] {
  const base = existing.filter((binding) => binding.matchSource !== 'span')
  if (!spans.length) return base.length === existing.length ? existing : base
  const next = [...base]
  let changed = base.length !== existing.length
  /**
   * 区间已经定了这个资产的视觉状态：本镜其余 `auto-text` 状态一律清掉。
   *
   * 不清理会「一镜两套衣服」：分镜 25 的池年由区间绑成「高中·校园装」，
   * 但历史扫描留下的一条 `auto-text`「成年·家居衬衫装」还在，两条同时挂着，
   * 生图就取到两张互斥的参考图。区间是声明，扫描只是兜底 —— 声明在场时兜底必须让位。
   */
  const dropOtherAutoStates = (assetId: string | undefined, keepVariantId: string | undefined) => {
    if (!assetId) return
    const kept = next.filter((binding) => !(
      binding.assetId === assetId
      && binding.matchSource === 'auto-text'
      && binding.visualVersionId !== keepVariantId
    ))
    if (kept.length === next.length) return
    next.splice(0, next.length, ...kept)
    changed = true
  }
  for (const incoming of spans) {
    const indexes = next.reduce<number[]>((acc, binding, index) => {
      if (binding.assetId === incoming.assetId) acc.push(index)
      return acc
    }, [])
    // 人工点选与 AI 重判都高于区间推断；但**无状态**的强绑定只算「在场」，状态由区间补上
    const strong = resolveStrongBinding(next, indexes)
    if (strong.decided) continue
    if (strong.statelessIndex !== undefined && incoming.visualVersionId) {
      next[strong.statelessIndex] = {
        ...next[strong.statelessIndex],
        visualVersionId: incoming.visualVersionId,
        visualVersionName: incoming.visualVersionName,
        referenceImageIds: incoming.referenceImageIds,
      }
      dropOtherAutoStates(incoming.assetId, incoming.visualVersionId)
      changed = true
      continue
    }
    const sameState = indexes.find((index) => next[index].visualVersionId === incoming.visualVersionId)
    if (sameState !== undefined) {
      // 出处点命中比区间更强（留着 evidence）；只有 auto-text 需要改标，避免被名字清理误删
      if (next[sameState].matchSource === 'auto-text') {
        next[sameState] = {
          ...next[sameState],
          matchSource: 'span',
          referenceImageIds: next[sameState].referenceImageIds?.length
            ? next[sameState].referenceImageIds
            : incoming.referenceImageIds,
        }
        changed = true
      }
      dropOtherAutoStates(incoming.assetId, incoming.visualVersionId)
      continue
    }
    // 同资产不同状态：区间是合法的第二条（一镜多状态）
    next.push(incoming)
    dropOtherAutoStates(incoming.assetId, incoming.visualVersionId)
    changed = true
  }
  return changed ? next : existing
}

/**
 * 单个资产的自动绑定扫描（格级 / 页级共用一套口径）。
 *
 * 2026-09-22 起**同一资产允许多个状态**：
 * - 文本提及的状态**全部**绑定（`魔石碑亮起三段，随后变七段` → 两条绑定、出两张参考图）；
 *   已有 auto-text 槽位按序复用（保持列表位置，避免图号跳动），不够的追加，多余的移除；
 * - **manual 绑定是用户锚点，永不自动改写、不因文本提及其他状态而被覆盖**；
 * - 文本未提及任何状态时：维持既有绑定不动（多状态下「该改哪条」无从判断）；
 *   仅在「完全没有绑定」或「唯一一条缺状态」时用延续/默认兜底 —— 与旧单状态行为一致。
 */
function scanAssetBindingsForAsset(
  bindings: LongProjectStoryboardAssetBinding[],
  asset: LongProjectAsset,
  mentioned: LongProjectAsset['variants'][number][],
  resolveVariant: (asset: LongProjectAsset, text?: string) => LongProjectAsset['variants'][number] | undefined,
  text: string,
): { next: LongProjectStoryboardAssetBinding[]; changed: boolean } {
  const next = [...bindings]
  let changed = false
  const isAsset = (binding: LongProjectStoryboardAssetBinding) => binding.assetId === asset.id
  const autoSlots = () => next.reduce<number[]>((acc, binding, index) => {
    if (isAsset(binding) && binding.matchSource === 'auto-text') acc.push(index)
    return acc
  }, [])
  const makeBinding = (variant: LongProjectAsset['variants'][number] | undefined): LongProjectStoryboardAssetBinding => ({
    assetId: asset.id,
    assetName: asset.name,
    visualVersionId: variant?.id,
    visualVersionName: variant?.name,
    matchSource: 'auto-text',
    referenceImageIds: variant?.referenceImageIds ?? [],
  })

  if (mentioned.length) {
    const mentionedIds = new Set(mentioned.map((variant) => variant.id))
    const slots = autoSlots()
    let slotCursor = 0
    mentioned.forEach((variant) => {
      // 非 auto 来源（model / manual / chapter-range）已有这个「资产+状态」→ 不重复建
      if (next.some((binding) => isAsset(binding) && binding.matchSource !== 'auto-text' && binding.visualVersionId === variant.id)) return
      if (slotCursor < slots.length) {
        const index = slots[slotCursor]
        slotCursor += 1
        if (next[index].visualVersionId !== variant.id) {
          next[index] = { ...next[index], visualVersionId: variant.id, visualVersionName: variant.name, referenceImageIds: variant.referenceImageIds ?? [], selectedImageIds: undefined }
          changed = true
        }
        return
      }
      next.push(makeBinding(variant))
      changed = true
    })
    // 移除不再被提及的 auto 槽位（从后往前删，避免下标失效）
    for (let index = next.length - 1; index >= 0; index -= 1) {
      const binding = next[index]
      if (isAsset(binding) && binding.matchSource === 'auto-text' && binding.visualVersionId && !mentionedIds.has(binding.visualVersionId)) {
        next.splice(index, 1)
        changed = true
      }
    }
    return { next, changed }
  }

  const existing = next.filter(isAsset)
  if (!existing.length) {
    next.push(makeBinding(resolveVariant(asset, text)))
    return { next, changed: true }
  }
  if (existing.length === 1 && !existing[0].visualVersionId) {
    const variant = resolveVariant(asset, text)
    if (variant) {
      const index = next.indexOf(existing[0])
      next[index] = { ...existing[0], visualVersionId: variant.id, visualVersionName: variant.name, referenceImageIds: variant.referenceImageIds ?? [], selectedImageIds: undefined }
      return { next, changed: true }
    }
  }
  return { next, changed }
}

/** 格级自动绑定：扫描这一格的所有可见/可听字段，保证人物字段和画面字段都能触发绑定。 */
export function computeCellAutoBindings(
  cell: LongProjectStoryboardCell,
  index: AssetNameEntry[],
  resolveVariant: (asset: LongProjectAsset, text?: string) => LongProjectAsset['variants'][number] | undefined,
): LongProjectStoryboardAssetBinding[] | null {
  const text = cellScanText(cell)
  const detected = detectAssetsInText(text, index)
  const current = cell.assetBindings ?? []
  const next = current.filter((binding) => {
    if (!['auto-text', 'manual'].includes(binding.matchSource) || !binding.assetId) return true
    return detected.has(binding.assetId)
  })
  let changed = next.length !== current.length
  for (const [, asset] of detected) {
    const result = scanAssetBindingsForAsset(next, asset, variantsMentionedInText(asset, text), resolveVariant, text)
    if (result.changed) changed = true
    next.splice(0, next.length, ...result.next)
  }
  return changed ? next : null
}

/** 格级绑定汇总到页级：按「资产+状态」去重（同一资产的多个状态各留一条），保留首次出现顺序。 */
function summarizeCellBindingsForSync(cells: LongProjectStoryboardCell[]): LongProjectStoryboardAssetBinding[] {
  return mergeBindingsByIdentity(cells.flatMap((cell) => cell.assetBindings ?? []))
}

/** 自动绑定完整性审计：返回文本已命中、但当前格没有对应绑定的资产。 */
export interface PanelBindingAuditIssue {
  cellIndex: number
  asset?: LongProjectAsset
  label: string
  reason: 'missing-binding' | 'ambiguous-name' | 'unmatched-asset' | 'missing-variant'
  /** 名称有歧义时的候选资产（reason = 'ambiguous-name'），供一键补绑直接选用。 */
  candidates?: LongProjectAsset[]
}

/** 审计原因 → 界面文案（toast 与中栏待核对区共用，保证同一问题两处措辞一致）。 */
export const PANEL_BINDING_AUDIT_REASON_TEXT: Record<PanelBindingAuditIssue['reason'], string> = {
  'missing-binding': '未绑定',
  'ambiguous-name': '名称有歧义',
  'unmatched-asset': '资产未匹配',
  'missing-variant': '未确定视觉状态',
}

/** 面向界面展示的去重审计摘要，保留失败原因以便用户知道下一步该怎么处理。 */
export function formatPanelBindingAuditIssues(issues: PanelBindingAuditIssue[]): string[] {
  return [...new Set(issues.map((issue) => `${issue.label}（${PANEL_BINDING_AUDIT_REASON_TEXT[issue.reason]}）`))]
}

/** 单个分镜的绑定健康度（导入 / 生成后的即时自检）。 */
export interface PanelBindingHealth {
  order: number
  bindingCount: number
  /** 绑定存在但资产在资产库中找不到（名字写错 / 资产已被删） */
  unmatchedCount: number
  /** 资产命中但视觉状态未确定（模型没写状态名且同章多状态无唯一默认） */
  missingVariantCount: number
  /** 已确定的绑定摘要：`林小雨（便装）、训练场（全章默认）` */
  summary: string
  /** 风险描述（无风险为空串），可直接展示给用户 */
  risk: string
}

/**
 * 逐镜统计资产绑定健康度：把「模型声明 → 解析 → 落库绑定」的结果摊开，
 * 让导入后立刻能区分是「模型没声明出场资产」「资产名没匹配上」还是「状态没确定」。
 *
 * 与 `auditPanelAssetBindings` 的分工：审计靠扫描文本找**漏绑**（需要文本里出现资产名），
 * 本函数只看**已落库的绑定**本身，因此能覆盖「模型整行没写」这种审计扫不到的情形。
 */
export function summarizePanelBindingHealth(panel: LongProjectStoryboardPanel, assets: LongProjectAsset[]): PanelBindingHealth {
  const byId = new Map(assets.map((asset) => [asset.id, asset]))
  const bindings = panel.assetBindings ?? []
  const labels: string[] = []
  let unmatchedCount = 0
  let missingVariantCount = 0
  for (const binding of bindings) {
    const asset = binding.assetId ? byId.get(binding.assetId) : undefined
    if (!asset) {
      unmatchedCount += 1
      labels.push(binding.assetName?.trim() || '未知资产')
      continue
    }
    const variant = binding.visualVersionId
      ? asset.variants.find((item) => item.id === binding.visualVersionId)
      : undefined
    if (!variant && asset.variants.length) missingVariantCount += 1
    labels.push(variant ? `${asset.name}（${variant.name}）` : asset.name)
  }
  const risks: string[] = []
  if (!bindings.length) risks.push('无出场资产声明')
  if (unmatchedCount) risks.push(`${unmatchedCount} 项资产未匹配`)
  if (missingVariantCount) risks.push(`${missingVariantCount} 项状态未确定`)
  return {
    order: panel.order,
    bindingCount: bindings.length,
    unmatchedCount,
    missingVariantCount,
    summary: labels.join('、'),
    risk: risks.join('；'),
  }
}

/** 整章绑定体检汇总（导入完成后的提示语用）。 */
export function summarizePanelsBindingHealth(panels: LongProjectStoryboardPanel[], assets: LongProjectAsset[]) {
  const healths = panels.map((panel) => summarizePanelBindingHealth(panel, assets))
  return {
    healths,
    bindingCount: healths.reduce((sum, item) => sum + item.bindingCount, 0),
    unmatchedCount: healths.reduce((sum, item) => sum + item.unmatchedCount, 0),
    missingVariantCount: healths.reduce((sum, item) => sum + item.missingVariantCount, 0),
    missingPanelCount: healths.filter((item) => item.bindingCount === 0).length,
  }
}

export function auditPanelAssetBindings(panel: LongProjectStoryboardPanel, index: AssetNameEntry[]): PanelBindingAuditIssue[] {
  const assets = new Map(index.map((entry) => [entry.asset.id, entry.asset]))
  const ambiguousGroups = new Map<string, AssetNameEntry[]>()
  for (const entry of index.filter((item) => item.ambiguous)) {
    const key = normalizedName(entry.name)
    ambiguousGroups.set(key, [...(ambiguousGroups.get(key) ?? []), entry])
  }
  const issues: PanelBindingAuditIssue[] = []
  // 页级绑定 id 集合：格级与页级是同一份声明的两个视图（生图取图以页级为准），
  // 任一有绑定就不算漏绑 —— 否则「只写页级」的旧数据会被逐格误报未绑定。
  const pageBoundIds = new Set((panel.assetBindings ?? []).map((binding) => binding.assetId).filter(Boolean) as string[])
  const auditBindings = (bindings: LongProjectStoryboardAssetBinding[], cellIndex: number) => {
    for (const binding of bindings) {
      const asset = binding.assetId ? assets.get(binding.assetId) : undefined
      if (!asset) {
        issues.push({ cellIndex, label: binding.assetName || '未知资产', reason: 'unmatched-asset' })
        continue
      }
      const variant = asset.variants.find((item) => item.id === binding.visualVersionId)
        ?? (!binding.visualVersionId ? asset.variants.find((item) => item.name === binding.visualVersionName) : undefined)
      if (asset.variants.length && !variant) issues.push({ cellIndex, asset, label: asset.name, reason: 'missing-variant' })
    }
  }
  const auditText = (text: string, bindings: LongProjectStoryboardAssetBinding[], cellIndex: number) => {
    const bound = new Set([
      ...bindings.map((binding) => binding.assetId).filter(Boolean),
      ...pageBoundIds,
    ] as string[])
    for (const asset of detectAssetsInText(text, index).values()) {
      if (!bound.has(asset.id)) issues.push({ cellIndex, asset, label: asset.name, reason: 'missing-binding' })
    }
    const compactText = normalizedName(text)
    for (const [name, entries] of ambiguousGroups) {
      const candidates = [...new Map(entries.map((entry) => [entry.asset.id, entry.asset])).values()]
      if (!compactText.includes(name) || candidates.some((asset) => bound.has(asset.id))) continue
      issues.push({ cellIndex, label: `${entries[0].name}（候选：${candidates.map((asset) => asset.name).join(' / ')}）`, reason: 'ambiguous-name', candidates })
    }
  }
  if (!panel.cells?.length) {
    auditBindings(panel.assetBindings ?? [], -1)
    auditText(panelScanText(panel), panel.assetBindings ?? [], -1)
    return issues
  }
  panel.cells.forEach((cell, cellIndex) => {
    auditBindings(cell.assetBindings ?? [], cellIndex)
    auditText(cellScanText(cell), cell.assetBindings ?? [], cellIndex)
  })
  // 页级还可能保存画面描述单独提到的资产，以及手动绑定；同样校验悬空资产/状态与歧义名称。
  auditBindings(panel.assetBindings ?? [], -1)
  auditText(panel.imagePrompt ?? '', panel.assetBindings ?? [], -1)
  return issues
}

/**
 * 「本镜绑定待核对」项：把审计问题翻译成**一个明确的解法 + 现成的候选**。
 *
 * 审计只负责发现问题，本结构负责让每个问题都能一步解决：
 * - `add`：补一条绑定（文本已命中但未绑 → 候选已定；歧义名 → 候选为同名资产列表）；
 * - `set-variant`：绑定已存在但视觉状态未定 → 选一个状态（取图时状态未定会被直接丢弃，这是漏图主因）；
 * - `remove`：绑定指向的资产在库里找不到（名字写错 / 资产已删）→ 移除或换绑。
 */
export interface PanelBindingFix {
  /** 列表 key（同一分镜内唯一） */
  id: string
  reason: PanelBindingAuditIssue['reason']
  /** 涉及的格序号（0 起；-1 = 仅页级声明） */
  cellIndex: number
  /** 展示标签：资产名 / 歧义名（含候选）/ 未匹配的原始名 */
  label: string
  /** 动作类型 */
  action: 'add' | 'set-variant' | 'remove'
  /** 目标资产：`add`/`set-variant` 已确定；歧义名与未匹配需用户先选 */
  asset?: LongProjectAsset
  /** 需要用户先选资产时的候选（歧义名有多个候选；未匹配时为空 = 从全库选） */
  candidates?: LongProjectAsset[]
  /** 已有绑定在 `panel.assetBindings` 中的下标（`set-variant` / `remove` 用） */
  bindingIndex?: number
}

/**
 * 审计问题 → 可执行操作项（同资产的同类问题去重，保留首次出现的格序号）。
 *
 * 去重的意义：同一资产漏绑往往在多个格同时命中（同一页第1格和第3格都写了它），
 * 但解法只有一个 —— 补一条页级绑定，所以列表里只该出现一行。
 */
export function buildPanelBindingFixes(panel: LongProjectStoryboardPanel, index: AssetNameEntry[]): PanelBindingFix[] {
  const fixes: PanelBindingFix[] = []
  const seen = new Set<string>()
  for (const issue of auditPanelAssetBindings(panel, index)) {
    if (issue.reason === 'unmatched-asset') {
      const key = `remove:${issue.label}`
      if (seen.has(key)) continue
      seen.add(key)
      // 未匹配的绑定没有 assetId（资产已删或名字写错），只能按名字定位原绑定
      const bindingIndex = panel.assetBindings.findIndex((binding) => (binding.assetName ?? '').trim() === issue.label.trim())
      fixes.push({
        id: key, reason: issue.reason, cellIndex: issue.cellIndex, label: issue.label,
        action: 'remove',
        bindingIndex: bindingIndex >= 0 ? bindingIndex : undefined,
      })
      continue
    }
    if (issue.reason === 'ambiguous-name') {
      const key = `ambiguous:${issue.label}`
      if (seen.has(key)) continue
      seen.add(key)
      fixes.push({
        id: key, reason: issue.reason, cellIndex: issue.cellIndex, label: issue.label,
        action: 'add',
        candidates: issue.candidates,
      })
      continue
    }
    const asset = issue.asset
    if (!asset) continue
    const key = `${issue.reason}:${asset.id}`
    if (seen.has(key)) continue
    seen.add(key)
    const bindingIndex = panel.assetBindings.findIndex((binding) => binding.assetId === asset.id)
    fixes.push({
      id: key,
      reason: issue.reason,
      cellIndex: issue.cellIndex,
      label: asset.name,
      action: issue.reason === 'missing-variant' ? 'set-variant' : 'add',
      asset,
      bindingIndex: bindingIndex >= 0 ? bindingIndex : undefined,
    })
  }
  return fixes
}

/**
 * 计算分镜绑定在自动规则下的增量变更（纯函数，不修改入参）。
 * 规则：
 * - 文本中出现资产名且未绑定 → 新增 auto-text 绑定；
 * - auto-text / manual 绑定且资产名（含别名）从文本中消失 → 移除（文本是绑定的事实来源：
 *   画面上不再出现的资产不该继续占参考图位）；
 * - 文字明确写出的**每个**视觉状态都各有一条绑定（同一资产可多条，见 `scanAssetBindingsForAsset`）；
 * - manual 绑定是用户锚点，不自动改写；model/chapter-range/unmatched 不改动。
 * @returns 变更后的绑定数组；无变化时返回 null（避免无谓的持久化）
 */
export function computeAutoBindings(
  panel: LongProjectStoryboardPanel,
  index: AssetNameEntry[],
  resolveVariant: (asset: LongProjectAsset, text?: string) => LongProjectAsset['variants'][number] | undefined,
  /**
   * 本镜**不许名字扫描补绑**的资产：本章按声明覆盖（`buildAppearanceSpans` 的 declared 模式）
   * 而这一镜又不在声明区间内。
   *
   * 为什么需要：声明是清单，区间之间就是不在场。可台词里常常「提到」某个人
   * （分镜 16「当然是池年了！」只是女同学在起哄，池年并没有出场），名字扫描会把他当成在场，
   * 再挑一个章节默认状态（成年·通勤）绑上 —— 用户看到的就是「这一镜跟出处完全对不上」。
   */
  blockedAutoAssetIds?: Set<string>,
): LongProjectStoryboardAssetBinding[] | null {
  const text = buildPanelBindingScanText(panel)
  // 有画面描述 → 描述是画面真相，允许它补充出处没写到的资产（状态仍让位给出处/延续）；
  // 没描述 → 只有剧本原文，声明之外不算在场（旧规则，防止台词里提到的名字被绑上参考图）。
  const hasPrompt = Boolean(panel.imagePrompt?.trim())
  const detected = detectAssetsInText(text, index)
  const next = panel.assetBindings.filter((binding) => {
    // 存量里已经挂错的扫描绑定同样要清掉，否则光「不再新增」永远修不干净
    if (binding.assetId && binding.matchSource === 'auto-text' && blockedAutoAssetIds?.has(binding.assetId)) return false
    // 2026-12-03 用户口径：**以描述文本为准**。
    // 以前 `model`（画面推导判定）与 `manual`（本镜资产手勾）不受文本约束，于是在描述里删掉角色名后
    // 绑定仍然挂着，只能逐条手动清。现在这三类都跟文本走：名字还在就留，名字没了就删。
    // 想让某个资产不占参考图位就不写它的名字；想补上就把名字写进描述（手动勾的也一样）。
    if (!['auto-text', 'manual', 'model'].includes(binding.matchSource) || !binding.assetId) return true
    // 例外：本镜**还没有描述**时无从判断（auto-text 仍然跟剧本原文走，manual/model 保持不动）
    if (binding.matchSource !== 'auto-text' && !hasPrompt) return true
    return detected.has(binding.assetId)
  })

  let changed = next.length !== panel.assetBindings.length
  for (const [, asset] of detected) {
    if (!hasPrompt && blockedAutoAssetIds?.has(asset.id)) continue
    const result = scanAssetBindingsForAsset(next, asset, variantsMentionedInText(asset, text), resolveVariant, text)
    if (result.changed) changed = true
    next.splice(0, next.length, ...result.next)
  }
  return changed ? next : null
}

/**
 * 对一组分镜执行自动绑定同步，返回新的分镜数组（未变化的分镜保持原引用）。
 * 视觉状态解析：文字明确状态 → 本镜/上一镜延续 → 当前镜手选初始状态 → 章节范围默认。
 */
export interface SyncPanelsBindingsOptions {
  /**
   * 本章「视觉状态 → 出处」名册（`panelEvidenceService.buildEvidenceRoster`）。
   * 给了就先按出处对位（默认路径），名字扫描与状态延续只补它没覆盖的资产；不给则退回纯扫描。
   */
  evidenceRoster?: EvidenceAssetEntry[]
}

/**
 * 去掉用户手动移除过的身份（`panel.mutedBindingKeys`）。
 *
 * 自动层（出处 / 区间 / 名字扫描）是**每次重算**出来的，用户删掉一条绑定后下次改剧本
 * 又会被算回来 —— 这里在出口统一滤掉，保证「移除」是一次性说完的事。
 * 重新勾选同一身份由写入方把键从 `mutedBindingKeys` 里删掉，不在这里判断。
 */
function dropMutedBindings(panel: LongProjectStoryboardPanel): LongProjectStoryboardPanel {
  const muted = panel.mutedBindingKeys
  if (!muted?.length) return panel
  const mutedSet = new Set(muted)
  const filtered = panel.assetBindings.filter((binding) => !mutedSet.has(bindingIdentityKey(binding)))
  return filtered.length === panel.assetBindings.length ? panel : { ...panel, assetBindings: filtered }
}

export function syncPanelsAutoBindings(
  panels: LongProjectStoryboardPanel[],
  index: AssetNameEntry[],
  fallbackVariant: (asset: LongProjectAsset) => LongProjectAsset['variants'][number] | undefined,
  options?: SyncPanelsBindingsOptions,
): LongProjectStoryboardPanel[] {
  const roster = options?.evidenceRoster ?? []
  // 出处声明 → 每镜的绑定清单（场景／人物／道具都照声明，只绑写到的镜）。全章先算一次，逐镜只查表。
  const spanMap = roster.length
    ? buildAppearanceSpans({ panels, roster })
    : new Map<string, LongProjectStoryboardAssetBinding[]>()
  /**
   * 本章「照声明覆盖」的资产：**只要写了出处号就是清单**（单点也算），声明之外的镜不算在场，
   * 名字扫描（含画面描述扫描）不许补绑。三类资产统一这一条，区别只在 span 层：
   * - 场景／道具：只绑声明写到的镜，不做任何延续；
   * - 人物：有真区间（终 > 始）时同样只绑声明内；全是单点时才由 span 层做「首末之间连续」
   *   （代词镜「他」的兜底，2026-11-26 的设计）。但那只是 span，不再让扫描在声明外另开一条。
   *
   * 为什么必须挡住扫描：台词/旁白「提到」名字不等于人物出场 —— 分镜 16「当然是池年了！」只是
   * 女同学起哄（池年没出场）；池夫人只在第 32 镜露面，却被第 10 镜「池夫人闺蜜的女儿」、
   * 第 31 镜「池夫人的理想儿媳」绑上了一条 auto-text。用户看到的都是「跟出处完全对不上」。
   */
  const declaredAssetIds = new Set(
    roster
      .filter((entry) => entry.variants.some((variant) => variant.ranges.length > 0))
      .map((entry) => entry.assetId),
  )
  // 记录每个资产最近一次绑定的视觉状态（跨分镜延续）
  const lastVariantByAsset = new Map<string, string>()
  return panels.map((source) => {
    const spanBindings = spanMap.get(source.id) ?? []
    const blockedAutoAssetIds = declaredAssetIds.size
      ? new Set([...declaredAssetIds].filter((assetId) => !spanBindings.some((binding) => binding.assetId === assetId)))
      : undefined
    // 出处对位（默认路径，零成本）：每次按当前文本重算一遍，结构操作（合并/拆分/删除）自动跟随。
    const evidence = roster.length
      ? matchEvidenceBindings({ panelText: source.content ?? '', scriptLine: source.scriptLine, roster })
      : []
    const { bindings: mergedBindings } = applyEvidenceLayer(source.assetBindings, evidence)
    // 区间层：点了名的镜由 evidence 定，没点名但人在段内的镜由 span 定
    const withSpan = applySpanLayer(mergedBindings, spanBindings)
    const panel = withSpan === source.assetBindings ? source : { ...source, assetBindings: withSpan }
    // 当前镜的手选状态是本镜初始锚点；一旦后续格文字明确切换状态，延续链随文字继续向后。
    const visibleAssets = detectAssetsInText([
      buildPanelBindingScanText(panel),
      ...(panel.cells ?? []).map(cellScanText),
    ].join('\n'), index)
    for (const binding of panel.assetBindings) {
      if (binding.matchSource === 'manual' && binding.assetId && binding.visualVersionId && visibleAssets.has(binding.assetId)) {
        lastVariantByAsset.set(binding.assetId, binding.visualVersionId)
      }
    }
    const resolveVariant = (asset: LongProjectAsset, text = '') => {
      const mentioned = variantMentionedInText(asset, text)
      if (mentioned) return mentioned
      const lastId = lastVariantByAsset.get(asset.id)
      const continued = lastId ? asset.variants.find((v) => v.id === lastId) : undefined
      return continued ?? fallbackVariant(asset)
    }
    if (panel.cells?.length) {
      let cellsChanged = false
      const cells = panel.cells.map((cell) => {
        const nextCellBindings = computeCellAutoBindings(cell, index, resolveVariant)
        const nextCell = nextCellBindings ? { ...cell, assetBindings: nextCellBindings } : cell
        if (nextCell !== cell) cellsChanged = true
        for (const binding of nextCell.assetBindings ?? []) {
          if (binding.assetId && binding.visualVersionId) lastVariantByAsset.set(binding.assetId, binding.visualVersionId)
        }
        return nextCell
      })
      // 画面描述可能提到资产但无法定位到具体格，先作为页级自动绑定保留，避免完全丢失。
      // 键一律是「资产+状态」（bindingIdentityKey）：格级声明了 七段，页级画面描述又补了 九段 → 两条都保留。
      const summarizedCellBindings = summarizeCellBindingsForSync(cells)
      const cellKeys = new Set(summarizedCellBindings.map(bindingIdentityKey))
      const pageScanPanel = { ...panel, content: '', dialogue: undefined, narration: undefined, cells: undefined }
      const pageBindings = computeAutoBindings(pageScanPanel, index, resolveVariant)
      const resolvedPageBindings = pageBindings ?? panel.assetBindings
      const pageAuto = resolvedPageBindings.filter((binding) => binding.matchSource === 'auto-text' && !cellKeys.has(bindingIdentityKey(binding)))
      const pageOverrideKeys = new Set(pageAuto.map(bindingIdentityKey))
      const previousByKey = new Map(panel.assetBindings.map((binding) => [bindingIdentityKey(binding), binding]))
      const cellBindings = summarizedCellBindings.filter((binding) => !pageOverrideKeys.has(bindingIdentityKey(binding))).map((binding) => {
        const previous = previousByKey.get(bindingIdentityKey(binding))
        if (previous && previous.visualVersionId === binding.visualVersionId && previous.selectedImageIds?.length) {
          return { ...binding, selectedImageIds: [...previous.selectedImageIds] }
        }
        return binding
      })
      const retainedPage = resolvedPageBindings.filter((binding) => binding.matchSource !== 'auto-text' && !cellKeys.has(bindingIdentityKey(binding)))
      const nextBindings = [...cellBindings, ...retainedPage, ...pageAuto]
      const bindingsChanged = nextBindings.length !== panel.assetBindings.length
        || nextBindings.some((binding, i) => !sameBinding(binding, panel.assetBindings[i]))
      if (!cellsChanged && !bindingsChanged) return dropMutedBindings(panel)
      return dropMutedBindings({ ...panel, cells: cellsChanged ? cells : panel.cells, assetBindings: nextBindings })
    }

    const nextBindings = computeAutoBindings(panel, index, resolveVariant, blockedAutoAssetIds)
    // 无论是否变更，都更新延续状态（取该分镜绑定后的最新视觉状态）
    for (const binding of nextBindings ?? panel.assetBindings) {
      if (binding.assetId && binding.visualVersionId) lastVariantByAsset.set(binding.assetId, binding.visualVersionId)
    }
    if (!nextBindings) return dropMutedBindings(panel)
    // **画面推导的出场资产优先**（model）：某资产已由推导区块写进 model 绑定，扫描就不再给同一资产追加
    // auto-text 状态 —— 「谁在场、哪个视觉状态」由判定一次说清，扫描只补判定没提的资产。
    // 不做这一步，判定完一推导画面，自动扫描就会给同一人物再造一条 auto-text，参考图变两张。
    const judgedAssetIds = new Set(
      nextBindings.filter((binding) => binding.matchSource === 'model' && binding.assetId).map((binding) => binding.assetId),
    )
    const pruned = judgedAssetIds.size
      ? nextBindings.filter((binding) => !(binding.matchSource === 'auto-text' && binding.assetId && judgedAssetIds.has(binding.assetId)))
      : nextBindings
    return dropMutedBindings({ ...panel, assetBindings: pruned })
  })
}

/**
 * 手动锚点后的状态延续重算（纯函数，不修改入参）。
 * 某资产在 fromPanelOrder 镜被手动固定为 anchorVariantId 后，重算其后各镜该资产的绑定：
 * - auto-text 绑定跟随延续状态（初始 = 锚点状态；含 visualVersionName 同步更新）；
 * - model/manual/chapter-range 绑定不动，并以其为新延续起点；
 * - 延续状态悬空（资产已删该状态）时跳过。
 * @param panels 本章全部分镜（按 order 升序）
 * @param assetId 手动锚定的资产 ID
 * @param anchorVariantId 锚定的视觉状态 ID
 * @param fromPanelOrder 锚点所在分镜的 order（含，其后各镜参与重算）
 * @param assets 项目资产库（查找锚定资产与其状态）
 * @returns 变更后的分镜数组；无任何变化返回 null（避免无谓持久化）
 */
export function reapplyVariantContinuation(
  panels: LongProjectStoryboardPanel[],
  assetId: string,
  anchorVariantId: string,
  fromPanelOrder: number,
  assets: LongProjectAsset[],
): LongProjectStoryboardPanel[] | null {
  const asset = assets.find((item) => item.id === assetId)
  if (!asset) return null
  let lastVariantId = anchorVariantId
  let changed = false
  const next = panels.map((panel) => {
    if (panel.order <= fromPanelOrder) return panel
    // 多状态镜（同资产多条绑定）参与延续无从判断该跟哪条 → 整镜跳过，只把非 auto 状态并入延续起点
    const assetBindings = panel.assetBindings.filter((item) => item.assetId === assetId)
    if (!assetBindings.length) return panel
    if (assetBindings.length > 1) {
      for (const binding of assetBindings) {
        if (binding.matchSource !== 'auto-text' && binding.visualVersionId) lastVariantId = binding.visualVersionId
      }
      return panel
    }
    const binding = assetBindings[0]
    if (binding.matchSource === 'auto-text') {
      if (binding.visualVersionId === lastVariantId) return panel
      const variant = asset.variants.find((item) => item.id === lastVariantId)
      if (!variant) return panel // 延续状态悬空（资产已删该状态）→ 跳过
      changed = true
      return {
        ...panel,
        assetBindings: panel.assetBindings.map((item) =>
          item === binding
            ? { ...item, visualVersionId: variant.id, visualVersionName: variant.name, referenceImageIds: variant.referenceImageIds ?? [] }
            : item),
      }
    }
    // model/manual/chapter-range 绑定不动，并以其为新延续起点
    if (binding.visualVersionId) lastVariantId = binding.visualVersionId
    return panel
  })
  return changed ? next : null
}
