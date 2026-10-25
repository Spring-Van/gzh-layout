/**
 * 场景机位图（`cameraSheetSpec`）—— 纯常量 + 纯函数，无副作用、不写库。
 *
 * **2026-10-25 二次改版：机位图不是新的视觉状态，而是这个视觉状态里的一条提示词。**
 *
 * 沿革（别改回去）：
 * 1. 最早由程序按「出镜 ≥2 页 / 跨章复用 / 机位变化」机械补建状态 —— 规则算不出「会不会穿帮」，废；
 * 2. 后来改成用户手动新建一个 `origin:'manual'` 的「机位图」状态 —— 九宫格混进场景成品图，
 *    分镜稍不注意就把它当场景参考图，且要多占一个 tab、多一套参考图，用户明确否掉；
 * 3. 现在 = **候选提示词条**（`GenPromptSlot.label === '机位图'`）：同一个视觉状态、同一批成品图，
 *    只是多一条「按母图的空间画 3×3 九宫格机位图」的提示词。
 *
 * 三个落点：
 * - **母图**：`slot.refImageIds`（条级参考图，只服务这一条）。用户在该状态的成品图里选一张，
 *   拼接时排在图片数组**最末**，图号由 `composeAssetPrompt` 现算；
 * - **版式**：`resolveLayoutPrompt` 对机位图条返回空串（九宫格版式写在它自己的正文里，
 *   再拼场景全景版式会互相打架）。判定同时看**条名**与历史**状态名**（老数据还在）；
 * - **分镜**：生成结果按用户要求仍写 `variant.generatedImageIds`，同时记进
 *   `variant.cameraSheetImageIds`，`resolvePanelRefImage` 据此排除 —— 九宫格绝不进漫画格参考图。
 */

import { v4 as uuidv4 } from 'uuid'
import type { GenPromptSlot } from '@comic/types'
import { createGenPromptSlot } from '@comic/utils/genPromptSlots'

/**
 * 机位图条的名字（也用作提示词小 button 的文案）。
 * ⚠️ 判定、命名、界面文案共用这一个常量，不要另写字面量。
 */
export const CAMERA_SHEET_SLOT_LABEL = '机位图'

/** 历史数据里「机位图**状态**」的名字根 —— 只用于兼容豁免（版式跳过 / 分镜默认状态避开）。不要再用它建状态。 */
export const CAMERA_SHEET_VARIANT_NAME = CAMERA_SHEET_SLOT_LABEL

/**
 * 机位图提示词的默认正文（新建机位图条时自动灌入，之后可自由改）。
 *
 * 🔴 **正文里不写图号**（不写「图1」「参考图1」）：实际发送的图片数组 =
 * 共用属性图 + 状态参考图 + 母图，母图是第几张会随配置与增删位移；
 * 写死编号 = 某次改完配置后静默照着错图去画。
 * 图号声明由 `composeAssetPrompt` 在拼接那一刻现算成「【场景母图】图N = 母图…」。
 *
 * 空间事实（结构、材质、固定物件方位、光线）刻意**不复写** —— 那份事实在母图上，
 * 复写一遍会在母图更新后失效；这里只说「与母图一致，只改机位」。
 */
export const CAMERA_SHEET_SLOT_PROMPT = [
  '以母图所示的这个空间为唯一空间基准，画在同一张图的 3×3 九宫格内，9 个互不重复的机位；每格左上角标一个阿拉伯数字（1–9，单字符，不写其他文字）。',
  '机位语义固定：1 高位俯视看整体布局｜2 正面广角主视角｜3 左前 45° 中景｜4 右前 45° 中景｜5 电影主机位（空间中部）｜6 反打机位（与第 2 格相对）｜7 内部向外（窗边或门口看向内）｜8 侧面横向（平移视角）｜9 低机位（地面向上）。',
  '空间结构、材质、固定物件的位置与朝向、光源方向必须与母图完全一致，9 格共享同一套空间，只改机位；标志物在 9 格之间的相对位置互相自洽。',
  '画面只有该空间本身，不出现人物与动物；除每格的单字符数字外不出现任何文字与水印。',
].join('\n')

/** 名称是否含「机位图」（历史状态名：`机位图` / `夜间·机位图`）。 */
export function isCameraSheetVariant(name: string | undefined | null): boolean {
  return (name ?? '').includes(CAMERA_SHEET_VARIANT_NAME)
}

/**
 * 这条候选提示词是否是机位图条。
 *
 * 判定只按 `label`（含「机位图」即可，兼容「夜间·机位图」这类写法），**不做正文文本匹配**：
 * 正文用户随时会改写，靠内容猜会误伤；`refImageIds` 有值也不能当判据 ——
 * 它只是「本条自带参考图」的通用字段，将来别的条也可能用。
 */
export function isCameraSheetSlot(slot: GenPromptSlot | undefined | null): boolean {
  return (slot?.label ?? '').includes(CAMERA_SHEET_SLOT_LABEL)
}

/** 该视觉状态里已有的机位图条（正常最多一条）。 */
export function findCameraSheetSlot(slots: GenPromptSlot[] | undefined | null): GenPromptSlot | undefined {
  return (slots ?? []).find((slot) => isCameraSheetSlot(slot))
}

/**
 * 构造机位图条（正文自动灌模板、默认拼接共用属性、母图挂条上）。
 *
 * `attachShared` 默认 **true**（用户要求「默认拼接」）：九宫格与场景默认图要同一套画风/风格约束，
 * 关掉它等于让九宫格单独换一个画风。共用属性的图照样进请求，图号由拼接时现算。
 */
export function buildCameraSheetSlot(baseImage: string, options: { id?: string } = {}): GenPromptSlot {
  return {
    ...createGenPromptSlot(options.id ?? uuidv4(), CAMERA_SHEET_SLOT_PROMPT),
    label: CAMERA_SHEET_SLOT_LABEL,
    refImageIds: baseImage ? [baseImage] : [],
    attachShared: true,
  }
}
