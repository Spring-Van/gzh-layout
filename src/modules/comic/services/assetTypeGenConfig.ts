/**
 * 资产按类型分开的生图配置（`assetTypeGenConfig`）—— 纯函数，无副作用、不写库。
 *
 * 2026-10-25 起：人物 / 场景 / 道具**各一套**生图配置（模型、比例、分辨率、质量、共用属性、版式），
 * 最终拼接的绘画提示词也各拼各的一套。本模块只做三件事：
 *
 * 1. **读**：`resolveTypeGenConfig` 把「按类型配置」解析成一份完整的单类型配置；
 *    老项目没有 `byType` 时回落到旧的扁平字段（`imageModelId` / `sharedBlocks` / `layoutPrompts[type]` …），
 *    升级后行为不变，不需要数据迁移脚本。
 * 2. **写**：`withTypeGenConfig` / `syncTypeGenConfig` 只改 `byType`，不再写扁平字段
 *    （扁平字段留着当「老数据回落」，写回去只会让两套数据打架）。
 * 3. **判**：`isLegacyConfig` 供 UI 提示「这份配置还是旧版单一模型，改一次就会分成三份」。
 *
 * ⚠️ 三类配置之间**不共享引用**：`syncTypeGenConfig` 一律深拷贝，
 * 否则改人物的共用属性会顺手改到场景（它们会是同一个数组 / 同一个块对象）。
 */

import type { AssetGenConfig, AssetTypeGenConfig, LongProjectAssetType } from '@comic/types'

/** 三类资产 + UI 标签（顺序即配置抽屉的类型 tab 顺序）。 */
export const ASSET_GEN_TYPE_FIELDS: ReadonlyArray<{ type: LongProjectAssetType; label: string }> = [
  { type: 'character', label: '人物' },
  { type: 'scene', label: '场景' },
  { type: 'prop', label: '道具' },
]

/** 一份空白类型配置。 */
export function emptyTypeGenConfig(): AssetTypeGenConfig {
  return { imageModelId: '', aspectRatio: '', resolution: '', quality: '', sharedBlocks: [], layoutPrompt: undefined }
}

/** 深拷贝一份类型配置（共用属性里的块对象也要拷，避免两类型共享同一个块）。 */
export function cloneTypeGenConfig(config: AssetTypeGenConfig): AssetTypeGenConfig {
  return JSON.parse(JSON.stringify(config)) as AssetTypeGenConfig
}

/**
 * 解析某一资产类型的生图配置。
 *
 * 两条来源，优先级从高到低：
 * 1. `config.byType[type]` —— 新结构，改过配置的项目都有；
 * 2. 旧扁平字段 —— 老项目、以及「从没打开过配置抽屉」的项目。
 *
 * @param config - 项目级资产生图配置（可能为空 = 从没配过）
 * @param type - 资产类型
 * @returns 一份字段齐全的单类型配置（缺的补空串 / 空数组，调用方不用再判空）
 */
export function resolveTypeGenConfig(
  config: AssetGenConfig | undefined | null,
  type: LongProjectAssetType,
): AssetTypeGenConfig {
  const own = config?.byType?.[type]
  if (own) {
    return {
      imageModelId: own.imageModelId ?? '',
      aspectRatio: own.aspectRatio ?? '',
      resolution: own.resolution ?? '',
      quality: own.quality ?? '',
      sharedBlocks: own.sharedBlocks ?? [],
      // 版式**不在这里兜底**：undefined = 从没配过（`resolveLayoutPrompt` 用推荐文本），
      // '' = 用户主动清空（不拼）。在这里填默认值会把「清空」这个状态吃掉。
      layoutPrompt: own.layoutPrompt,
      concurrency: own.concurrency ?? config?.concurrency ?? 1,
    }
  }
  return {
    imageModelId: config?.imageModelId ?? '',
    aspectRatio: config?.aspectRatio ?? '',
    resolution: config?.resolution ?? '',
    quality: config?.quality ?? '',
    sharedBlocks: config?.sharedBlocks ?? [],
    layoutPrompt: config?.layoutPrompts?.[type],
    concurrency: config?.concurrency ?? 1,
  }
}

/**
 * 写回一份类型配置。**只动 `byType[type]`**：其余类型、以及提示词弹窗记住的
 * `promptModelId` / `promptTemplateId` / `concurrency` 原样保留。
 */
export function withTypeGenConfig(
  config: AssetGenConfig | undefined | null,
  type: LongProjectAssetType,
  next: AssetTypeGenConfig,
): AssetGenConfig {
  return {
    ...(config ?? {}),
    byType: {
      ...(config?.byType ?? {}),
      [type]: cloneTypeGenConfig(next),
    },
  }
}

/**
 * 把某一类型的配置复制给另外几类（配置抽屉的「同步到其他类型」）。
 *
 * **只同步两 tab 的内容**（用户 2026-10-26 定）：
 * - 绘画模型 tab：`imageModelId / aspectRatio / resolution / quality`；
 * - 共用属性 tab：`sharedBlocks`。
 *
 * 🔴 **版式 `layoutPrompt` 绝不能跨类型复制**：三类版式是互斥的物理约束
 * （人物 1×4 非等宽 / 场景空间全景「不出现人物与动物」/ 道具三视图「不出现人物、不出现手持」），
 * 拷过去会被拼进对方最终提示词的 `【X版式】` 段 —— 从道具同步到人物 = 人物生图写着「不出现人物」，直接画不出人。
 * 目标类型保留自己的版式（含 `undefined`＝从没配过→用推荐文本、`''`＝主动清空→不拼，两种状态都要原样带着）。
 * `concurrency` 同理保留目标原值（抽屉里没有入口，它本来就回落到全局）。
 *
 * 深拷贝：复制过去的共用属性块必须是**独立的块对象**，否则改一类的属性会连带改另一类。
 *
 * @param config - 当前配置
 * @param from - 源类型
 * @param targets - 目标类型（自动剔除源类型）
 */
export function syncTypeGenConfig(
  config: AssetGenConfig | undefined | null,
  from: LongProjectAssetType,
  targets: LongProjectAssetType[],
): AssetGenConfig {
  const source = resolveTypeGenConfig(config, from)
  const byType = { ...(config?.byType ?? {}) }
  for (const target of targets) {
    if (target === from) continue
    const own = resolveTypeGenConfig(config, target)
    byType[target] = {
      ...cloneTypeGenConfig(source),
      layoutPrompt: own.layoutPrompt,
      concurrency: own.concurrency,
    }
  }
  return { ...(config ?? {}), byType }
}

/** 这份配置是否仍然是「旧版单一模型」（从没按类型分开过）—— UI 用来提示一次。 */
export function isLegacyAssetGenConfig(config: AssetGenConfig | undefined | null): boolean {
  return !config?.byType || Object.keys(config.byType).length === 0
}
