import type { LongProjectAsset, LongProjectAssetMention, LongProjectStoryboardAssetBinding } from '@comic/types'
import { splitAssetHighlight } from './assetHighlight'
import { visualContentRanges } from './visualPrompt'

/**
 * 「描述里每一处资产名用哪个视觉状态」的分配与继承。
 *
 * 绑定（`assetBindings`）按「资产 + 状态」去重，它只说「这一镜带了哪些状态、几张参考图」，
 * 不回答「文本里第 2 个『林小雨』是便装还是黑甲」。这份按**出现次序**记录的信息只服务界面：
 * 让每个 tag 能各自显示、各自改，而绑定始终是去重后的投影。
 */

/** 该资产已绑定的状态 id（去重、保持绑定顺序）。 */
function boundVariantIds(
  assetId: string,
  bindings: LongProjectStoryboardAssetBinding[],
): string[] {
  return [...new Set(
    bindings
      .filter((binding) => binding.assetId === assetId && binding.visualVersionId)
      .map((binding) => binding.visualVersionId as string),
  )]
}

/**
 * 扫出文本里每处资产名的 (assetId, occurrence)，歧义命中跳过。
 *
 * **只统计可视图层（画面内容）里的出现**：与绑定扫描/高亮/`[图N]` 标注同一口径，
 * 否则台词里的名字会占用 occurrence 序号，让画面里那处选中的状态错位。
 */
function scanOccurrences(
  text: string,
  assets: LongProjectAsset[],
): Array<{ assetId: string; occurrence: number }> {
  const counters = new Map<string, number>()
  const list: Array<{ assetId: string; occurrence: number }> = []
  for (const segment of splitAssetHighlight(text, assets, visualContentRanges(text))) {
    if (segment.hits.length !== 1) continue
    const assetId = segment.hits[0].assetId
    const occurrence = counters.get(assetId) ?? 0
    counters.set(assetId, occurrence + 1)
    list.push({ assetId, occurrence })
  }
  return list
}

/**
 * 按当前文本与绑定，生成每一处的状态选择（推导 / 导入落库后用）。
 *
 * - 该资产只绑了一个状态 → 每一处都用它；
 * - 绑了多个状态（换装过渡、变身前后）→ 按出现次序轮流分配；
 * - 没有绑定 → 这一处不写选择（界面显示「未选状态」）。
 */
export function buildAssetMentions(
  text: string,
  assets: LongProjectAsset[],
  bindings: LongProjectStoryboardAssetBinding[],
): LongProjectAssetMention[] {
  if (!text.trim()) return []
  const result: LongProjectAssetMention[] = []
  for (const { assetId, occurrence } of scanOccurrences(text, assets)) {
    const variantIds = boundVariantIds(assetId, bindings)
    if (!variantIds.length) continue
    const visualVersionId = variantIds.length === 1
      ? variantIds[0]
      : variantIds[occurrence % variantIds.length]
    result.push({ assetId, occurrence, visualVersionId })
  }
  return result
}

/**
 * 文本被编辑后修正既有选择（手改描述、增删字时用）。
 *
 * 优先保留用户**原来那一处**的选择（按 `资产 + 出现次序` 对齐），
 * 该状态已不在绑定里、或这一处是新出现的，才回落到 `buildAssetMentions` 的分配。
 * 这样「删掉一句话」不会把后面几处的手选状态整体错位重来。
 */
export function reconcileAssetMentions(
  text: string,
  assets: LongProjectAsset[],
  bindings: LongProjectStoryboardAssetBinding[],
  previous: LongProjectAssetMention[] | undefined,
): LongProjectAssetMention[] {
  if (!text.trim()) return []
  const previousMap = new Map(
    (previous ?? []).map((item) => [`${item.assetId}::${item.occurrence}`, item.visualVersionId]),
  )
  const fallback = new Map(
    buildAssetMentions(text, assets, bindings).map((item) => [`${item.assetId}::${item.occurrence}`, item.visualVersionId]),
  )
  const result: LongProjectAssetMention[] = []
  for (const { assetId, occurrence } of scanOccurrences(text, assets)) {
    const key = `${assetId}::${occurrence}`
    const bound = boundVariantIds(assetId, bindings)
    const kept = previousMap.get(key)
    // 只有「状态仍在该资产的绑定里」才沿用，否则会出现 tag 显示一个根本不发图的状态
    const visualVersionId = kept && bound.includes(kept) ? kept : fallback.get(key)
    if (visualVersionId) result.push({ assetId, occurrence, visualVersionId })
  }
  return result
}
