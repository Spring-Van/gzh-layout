/**
 * 场景机位图（`cameraSheetSpec`）—— 纯常量 + 纯函数，无副作用、不写库。
 *
 * **机位图不是新的视觉状态，而是这个视觉状态里的一条提示词。**
 *
 * 沿革（别改回去）：
 * 1. 最早由程序按「出镜 ≥2 页 / 跨章复用 / 机位变化」机械补建状态 —— 规则算不出「会不会穿帮」，废；
 * 2. 后来改成用户手动新建一个 `origin:'manual'` 的「机位图」状态 —— 九宫格混进场景成品图，
 *    分镜稍不注意就把它当场景参考图，且要多占一个 tab、多一套参考图，用户明确否掉；
 * 3. 现在 = **候选提示词条**（`GenPromptSlot.label === '机位图'`）：同一个视觉状态、同一批成品图，
 *    只是多一条「照着一张参考图画 3×3 九宫格机位图」的提示词。
 *
 * 三个落点：
 * - **基准参考图**：弹窗里从本状态成品图选一张 → 地址只记在这条提示词上（`slot.baseImageId`，单张），
 *   **不进** `variant.referenceImageIds`。用户 2026-10-26 明确：切到机位图条时下方参考图区只显示这一张，
 *   普通提示词的参考图不跟着发给机位图（那批图机位图正文没引用，发了只会干扰九宫格）。
 *   所以机位图条的发送数组 = 共用属性图（拼了才发）+ 这一张，**图号恒为「共用属性图数 + 1」**。
 *   原图被删（成品图 / 参考图两个删除口都会清 `baseImageId`）→ 正文自动降级、生图前提示重新选图；
 * - **图号**：正文里写 `{基准图}` 占位符（**不写死「图3」**），显示与拼接时按实际发送顺序现算。
 *   共用属性开关、属性里加图都会让那张图换位，写死编号 = 静默照着另一张图画；
 * - **版式 / 分镜**：`resolveLayoutPrompt` 对机位图条返回空串（九宫格版式写在它自己的正文里，
 *   再拼场景全景版式会互相打架）；生成结果写 `generatedImageIds`（用户要求存进这个状态），
 *   同时记进 `variant.cameraSheetImageIds`，分镜取图据此排除 —— 九宫格绝不进漫画格参考图。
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
 * 正文里「基准参考图图号」的占位符。
 *
 * 🔴 **正文里绝不写死「图3」**：实际发送的图片数组 = 共用属性图（拼了才发）+ 这条自己的基准图，
 * 基准那张是第几张会随共用属性开关与图数位移；写死编号 = 某次改完配置后静默照着错图去画。
 * 存库存占位符，输入框与最终提示词都在用到的那一刻渲染成实际图号（`renderCameraSheetPrompt`）。
 */
export const CAMERA_SHEET_REF_TOKEN = '{基准图}'

/** 算不出图号时渲染成的降级措辞（也要能反解回占位符，否则保存一次就把占位符弄丢）。 */
export const CAMERA_SHEET_REF_FALLBACK = '指定的参考图'

/**
 * 机位图提示词的默认正文（新建机位图条时自动灌入，之后可自由改）。
 *
 * 空间事实（结构、材质、固定物件方位、光线）刻意**不复写** —— 那份事实在基准参考图上，
 * 复写一遍会在换图后失效；这里只说「与{基准图}一致，只改机位」。
 */
export const CAMERA_SHEET_SLOT_PROMPT = [
  `以${CAMERA_SHEET_REF_TOKEN}所示的这个空间为唯一空间基准，画在同一张图的 3×3 九宫格内，9 个互不重复的机位；每格左上角标一个阿拉伯数字（1–9，单字符，不写其他文字）。`,
  '机位语义固定：1 高位俯视看整体布局｜2 正面广角主视角｜3 左前 45° 中景｜4 右前 45° 中景｜5 电影主机位（空间中部）｜6 反打机位（与第 2 格相对）｜7 内部向外（窗边或门口看向内）｜8 侧面横向（平移视角）｜9 低机位（地面向上）。',
  `空间结构、材质、固定物件的位置与朝向、光源方向必须与${CAMERA_SHEET_REF_TOKEN}完全一致，9 格共享同一套空间，只改机位；标志物在 9 格之间的相对位置互相自洽。`,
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
 * 正文用户随时会改写，靠内容猜会误伤。
 */
export function isCameraSheetSlot(slot: GenPromptSlot | undefined | null): boolean {
  return (slot?.label ?? '').includes(CAMERA_SHEET_SLOT_LABEL)
}

/** 该视觉状态里已有的机位图条（正常最多一条）。 */
export function findCameraSheetSlot(slots: GenPromptSlot[] | undefined | null): GenPromptSlot | undefined {
  return (slots ?? []).find((slot) => isCameraSheetSlot(slot))
}

/**
 * 生成正文 → 显示 / 拼接用的文本：把 `{基准图}` 换成实际图号。
 *
 * @param refNumber - 基准参考图在**本次实际发送数组**里的序号（1 起）。
 *   传 0 / undefined = 算不出（图被删了、或还没选）→ 降级成「指定的参考图」，
 *   比留一个指向别人的假图号安全（模型会去找「指定」的那张，而不是照着第 N 张乱画）。
 */
export function renderCameraSheetPrompt(text: string | undefined | null, refNumber?: number): string {
  const raw = text ?? ''
  if (!raw.includes(CAMERA_SHEET_REF_TOKEN)) return raw
  const label = refNumber && refNumber > 0 ? `图${refNumber}` : CAMERA_SHEET_REF_FALLBACK
  return raw.split(CAMERA_SHEET_REF_TOKEN).join(label)
}

/**
 * 显示文本 → 存库正文：把渲染出来的「图N」还原成占位符。
 *
 * 输入框显示的是带图号的成品句（用户要能看懂），但库里必须存占位符 ——
 * 否则用户改完一个字保存，就把当时的图号写死进了正文。用 `(?!\d)` 挡住「图3」误伤「图30」。
 *
 * `refNumber` 无效（还没选图 / 那张图已被删）时**反解降级措辞** ——
 * 否则显示值里没有「图N」可替换，占位符就这么丢了，之后重新选图也不会再自动更新。
 */
export function encodeCameraSheetRef(display: string, refNumber?: number): string {
  if (refNumber && refNumber > 0) {
    return display.replace(new RegExp(`图${refNumber}(?!\\d)`, 'g'), CAMERA_SHEET_REF_TOKEN)
  }
  return display.split(CAMERA_SHEET_REF_FALLBACK).join(CAMERA_SHEET_REF_TOKEN)
}

/**
 * 构造机位图条（正文自动灌模板、默认拼接共用属性、基准图记在 `baseImageId`）。
 *
 * `attachShared` 默认 **true**（用户要求「默认拼接」）：九宫格与场景默认图要同一套画风/风格约束，
 * 关掉它等于让九宫格单独换一个画风。共用属性的图照样进请求，图号由显示/拼接时现算。
 *
 * ⚠️ `baseImageId` 是这条自己的一份参考图，**不需要**（也不要）另外塞进 `variant.referenceImageIds` ——
 * 塞进去会让普通提示词生图时也收到这张九宫格基准图。发送数组见 `cameraSheetRefImages`。
 */
export function buildCameraSheetSlot(baseImage: string, options: { id?: string } = {}): GenPromptSlot {
  return {
    ...createGenPromptSlot(options.id ?? uuidv4(), CAMERA_SHEET_SLOT_PROMPT),
    label: CAMERA_SHEET_SLOT_LABEL,
    baseImageId: baseImage || undefined,
    attachShared: true,
  }
}

/**
 * 机位图条本次实际发送的参考图（顺序决定图号）：**共用属性图 + 它自己那一张基准图**。
 *
 * 与普通提示词条刻意不同：普通条发「共用属性图 + 状态参考图」，机位图条只发自己的基准图。
 * 所以基准图的图号恒为 `shared.length + 1`，与状态参考图怎么增删都无关。
 * `slot` 为空（没建过机位图条）或没选基准图 → 只发共用属性图。
 *
 * @param sharedImages - 已按「拼接共用属性」开关过滤过的共用属性参考图（关了就是空数组）
 */
export function cameraSheetRefImages(sharedImages: readonly string[], slot: GenPromptSlot | undefined | null): string[] {
  const base = slot?.baseImageId
  return base ? [...sharedImages, base] : [...sharedImages]
}
