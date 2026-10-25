/**
 * 场景机位图（`cameraSheetSpec`）—— 纯常量 + 纯函数，无副作用、不写库。
 *
 * **2026-10-25 起机位图不再由程序按机械规则补建**（原来的「出镜 ≥2 页 / 跨章复用 / 机位变化」
 * 三条自动判定已删除），改为**用户自己判断**：在场景资产上点「+ 机位图」新建一个视觉状态，
 * 提示词由用户自己写，或一键填入本文件里的默认机位提示词。
 *
 * 为什么改成手动：
 * 1. 机械规则只看「绑定页数 / 章节数 / 机位语汇」，判断不了「这个空间复用起来会不会穿帮」——
 *    用户看一眼场景图就知道要不要，程序算一堆还是得人来复核；
 * 2. 机位图的版式曾经写在 `asset-prompt` 系统模板里（状态名含「机位图」时由模板输出九宫格版式），
 *    这让模板里塞了一条只服务极少数状态的例外规则，还让「改版式」要改模板而不是改配置。
 *    现在模板只管主体自身，机位图完全走「状态自己的绘画提示词」这条路。
 *
 * 落点分工：
 * - **版式**：`resolveLayoutPrompt` 仍然跳过机位图状态（否则场景全景版式会和九宫格打架）；
 * - **提示词**：本文件只提供一份**默认填充文本**，用户点「填入默认机位提示词」写进
 *   `variant.imagePrompt`，之后照常可改、可重新生成；
 * - **分镜**：`origin: 'manual'` 让 `storyboardService.defaultVariant` 跳过它，
 *   分镜一律绑定场景的默认状态（九宫格图绝不能当场景参考图塞进漫画格）。
 */

import { v4 as uuidv4 } from 'uuid'
import type { LongProjectAssetVariant } from '@comic/types'

/** 「机位图」状态的固定名根 —— `resolveLayoutPrompt` 按这个名字判断是否跳过场景版式。不要改。 */
export const CAMERA_SHEET_VARIANT_NAME = '机位图'

/** 机位图状态的剧情锚点：写明它不参与分镜画面，防止分镜把参考图绑到九宫格上。 */
export const CAMERA_SHEET_VARIANT_ANCHOR =
  '空间锚定资料，不参与分镜画面；分镜一律绑定该场景的默认状态。'

/**
 * 机位图状态的默认绘画提示词（「填入默认机位提示词」写的就是这段）。
 *
 * 它承担两件事：**九宫格版式**（模板不再输出版式）与**机位语义表**（9 格各是什么机位）。
 * 空间事实（结构、材质、固定物件方位、光线）刻意**不复写** —— 那份事实在同场景默认状态里，
 * 复写一遍会在默认状态变更后失效；这里只说「与默认状态一致，只改机位」。
 */
export const CAMERA_SHEET_DEFAULT_PROMPT = [
  '同一空间画在一张图的 3×3 九宫格内，9 个互不重复的机位；每格左上角标一个阿拉伯数字（1–9，单字符，不写其他文字）。',
  '机位语义固定：1 高位俯视看整体布局｜2 正面广角主视角｜3 左前 45° 中景｜4 右前 45° 中景｜5 电影主机位（空间中部）｜6 反打机位（与第 2 格相对）｜7 内部向外（窗边或门口看向内）｜8 侧面横向（平移视角）｜9 低机位（地面向上）。',
  '空间结构、材质、固定物件的位置与朝向、光源方向必须与同一场景的默认状态完全一致，9 格共享同一套空间，只改机位；标志物在 9 格之间的相对位置互相自洽。',
  '画面只有该空间本身，不出现人物与动物；除每格的单字符数字外不出现任何文字与水印。',
].join('\n')

/** 名称是否是机位图状态（含「夜间·机位图」这类带前缀的写法）。 */
export function isCameraSheetVariant(name: string | undefined | null): boolean {
  return (name ?? '').includes(CAMERA_SHEET_VARIANT_NAME)
}

/**
 * 取一个不重复的机位图状态名：已有「机位图」就叫「机位图2」「机位图3」…
 * 允许同一场景建多个机位图（比如白天/夜间各一套），名称必须能区分。
 */
export function nextCameraSheetVariantName(existingNames: string[]): string {
  const used = new Set(existingNames.map((name) => (name ?? '').trim()))
  if (!used.has(CAMERA_SHEET_VARIANT_NAME)) return CAMERA_SHEET_VARIANT_NAME
  let index = 2
  while (used.has(`${CAMERA_SHEET_VARIANT_NAME}${index}`)) index += 1
  return `${CAMERA_SHEET_VARIANT_NAME}${index}`
}

/**
 * 构造一个「机位图」状态草稿（空白提示词起步，由用户自己写或点「填入默认机位提示词」）。
 *
 * `origin: 'manual'` 是**必须的**：资产提取确认会按候选状态整表重建状态，
 * 而 `extract` 模板永远不会输出机位图 —— 没有这个标记，用户下一次确认提取结果时
 * 这条状态会被静默删除、已经生成好的九宫格图一起丢。
 */
export function buildCameraSheetVariantDraft(options: {
  existingNames?: string[]
  sourceChapterId?: string
} = {}): LongProjectAssetVariant {
  const now = Date.now()
  return {
    id: uuidv4(),
    name: nextCameraSheetVariantName(options.existingNames ?? []),
    anchor: CAMERA_SHEET_VARIANT_ANCHOR,
    referenceImageIds: [],
    origin: 'manual',
    sourceChapterIds: options.sourceChapterId ? [options.sourceChapterId] : [],
    createdAt: now,
    updatedAt: now,
  }
}
