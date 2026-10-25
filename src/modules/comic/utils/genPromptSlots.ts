import type { GenPromptSlot } from '@comic/types'

/**
 * 候选提示词条（`GenPromptSlot`）的读取口径。
 *
 * 界面（编辑态）与生图（只读态）都要「知道现在选的是哪一条」，两边的兜底必须一致，
 * 否则会出现「界面显示第 1 条、发出去的是另一条」这种最难查的错位。
 */

/** 新建一条候选提示词（开关默认全开）。 */
export function createGenPromptSlot(id: string, text: string): GenPromptSlot {
  return { id, text, attachShared: true, useAssetRefs: true, uploadedRefs: [] }
}

/**
 * 归一一条候选提示词。
 *
 * **必须在读入时调用**：中间态数据里 `text` 可能是 `null`（旧版本写入 / 手改过的库），
 * 而模板里对提示词正文做了 `.trim()` —— 一条 null 就会让整个右栏渲染抛错、空白，
 * 且会连累父页面补丁（页签藏不住、下拉菜单关不掉）。开关同理，缺省一律按「开」。
 */
export function normalizeGenPromptSlot(slot: GenPromptSlot): GenPromptSlot {
  // 2026-10-25 起「基准参考图」改存 `baseImageId`（指向视觉状态参考图里的一张）。
  // 更早一版存的是 `refImageIds: string[]`（条级参考图，图不在参考图区里），读旧数据时取第一张迁移过来，
  // 之后写回就只有 `baseImageId` —— 别让两套字段长期并存。
  const legacyBaseImage = (slot as GenPromptSlot & { refImageIds?: string[] }).refImageIds?.[0]
  return {
    id: slot.id,
    text: typeof slot.text === 'string' ? slot.text : '',
    // 条名与基准参考图必须透传：归一化是读写都要过的口径，漏字段会被静默吞掉（机位图条退回「提示词 N」、基准图丢失）
    label: slot.label,
    baseImageId: slot.baseImageId ?? legacyBaseImage,
    attachShared: slot.attachShared !== false,
    useAssetRefs: slot.useAssetRefs !== false,
    uploadedRefs: [...(slot.uploadedRefs ?? [])],
  }
}

/**
 * 取当前选中的候选提示词条。**没有 `genPrompts` 时返回一条「全开」的虚拟条**，
 * 正文取 `imagePrompt` —— 老数据的行为与单输入框时代完全一致（不会变成什么都不发）。
 *
 * 只读兜底：虚拟条的 `id` 为空串，调用方不要拿它当可写标识。
 */
export function resolveActiveGenSlot(
  source: { genPrompts?: GenPromptSlot[]; activeGenPromptId?: string; imagePrompt?: string } | undefined | null,
): GenPromptSlot {
  const stored = source?.genPrompts ?? []
  const active = source?.activeGenPromptId
    ? stored.find((slot) => slot.id === source.activeGenPromptId)
    : undefined
  const picked = active ?? stored[0]
  if (picked) return normalizeGenPromptSlot(picked)
  return {
    id: '',
    text: source?.imagePrompt ?? '',
    attachShared: true,
    useAssetRefs: true,
    uploadedRefs: [],
  }
}

/**
 * 生成「用一份新提示词覆盖当前选中条」的数据补丁 —— 批量填充 / 导入回填 / 单条改写等
 * **所有从弹窗写回提示词的路径**都必须走这里，与 `resolveActiveGenSlot` 的读口径严格对齐：
 * - 没有候选条：写 `imagePrompt`（单输入框时代口径）；
 * - 有候选条：覆盖当前选中条（选中失效时第 1 条）的正文，并把选中锚定到该条；
 *   覆盖第 1 条时同步镜像 `imagePrompt`（不变式：`imagePrompt` ≡ 第 1 条正文，
 *   见 AssetVariantCard 的 `storedSlots` / `saveAndCloseEditModal`）。
 *
 * ⚠️ 直接只写 `imagePrompt` 会造成「写进了库、界面与生图读的却是候选条」的假写入 ——
 * 一旦该状态建过候选条（哪怕只有 1 条），`resolveActiveGenSlot` 就完全忽略 `imagePrompt`。
 */
export function buildOverwriteActiveSlotPatch(
  source: { genPrompts?: GenPromptSlot[]; activeGenPromptId?: string; imagePrompt?: string } | undefined | null,
  text: string,
): { imagePrompt?: string; genPrompts?: GenPromptSlot[]; activeGenPromptId?: string } {
  const stored = source?.genPrompts ?? []
  if (!stored.length) return { imagePrompt: text }
  const normalized = stored.map(normalizeGenPromptSlot)
  const active = source?.activeGenPromptId
    ? normalized.find((slot) => slot.id === source.activeGenPromptId)
    : undefined
  const picked = active ?? normalized[0]
  // 🔴 机位图条**不接受自动写入**：它的正文是九宫格机位规则（含 9 个固定机位与「以基准参考图为空间基准」），
  // 被批量生成 / 提取确认 / 导入回填当成普通描述覆盖后，画出来就不再是机位图，而界面上看不出被改过。
  // 落到第 1 条（普通条）而不是丢掉这次写入 —— 调用方本来就期望「写到当前正在编辑的那条」。
  // 名字常量与 `services/cameraSheetSpec.CAMERA_SHEET_SLOT_LABEL` 同值；这里内联是为了避免 utils → services 的反向依赖。
  const target = isCameraSheetLabeled(picked)
    ? (normalized.find((slot) => !isCameraSheetLabeled(slot)) ?? picked)
    : picked
  const patch: { imagePrompt?: string; genPrompts?: GenPromptSlot[]; activeGenPromptId?: string } = {
    genPrompts: normalized.map((slot) => (slot.id === target.id ? { ...slot, text } : slot)),
    activeGenPromptId: target.id,
  }
  if (target.id === normalized[0].id) patch.imagePrompt = text
  return patch
}

/** 这条是否机位图条（只认条名，与 `cameraSheetSpec.isCameraSheetSlot` 同一判据）。 */
function isCameraSheetLabeled(slot: GenPromptSlot): boolean {
  return (slot.label ?? '').includes('机位图')
}

/** 开关缺省一律按「开」判定（旧数据没有这两个字段）。 */
export function slotAttachShared(slot?: GenPromptSlot | null): boolean {
  return slot?.attachShared !== false
}

export function slotUseAssetRefs(slot?: GenPromptSlot | null): boolean {
  return slot?.useAssetRefs !== false
}
