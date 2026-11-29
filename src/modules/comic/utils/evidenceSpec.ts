import { stripScriptLineNumberPrefix } from '../services/storyboardSync'

/**
 * 「出处号段」的解析工具（纯函数，无副作用、无依赖）。
 *
 * 单独成文件是为了让**解析层**（`assetExtractionService`，要拉 LLM 服务）与
 * **对位层**（`panelEvidenceService`，纯字符串）共用同一份口径，又不互相 import。
 */

/**
 * 「只有号段、没有原句」的出处：`分镜1、2、3、15-25`。
 *
 * 这是**合法写法**，不是格式错误：模型偷懒会漏掉「｜原句」，用户手写时也常只报号。
 * 早前解析器只认带「｜」的形态，这种值会被当成**原句文本**（`scriptLine` 为空）→
 * 归一化时又因为「不是一句原句」被丢掉 → 那个状态一条都绑不上。
 * 实际案例：`出处：分镜1、2、3、15、16、…、25` 的分镜全空。
 */
const SPECS_ONLY_PATTERN = /^(?:分镜|镜|第)?\s*[\d\s、,，\-~～—–至到号行镜]+$/

/** 值是不是「只有号段」（至少一个数字、且整段只有号段字符）。 */
export function looksLikeLineSpecsOnly(value: string): boolean {
  const trimmed = stripScriptLineNumberPrefix(value).trim()
  return Boolean(trimmed) && /\d/.test(trimmed) && SPECS_ONLY_PATTERN.test(trimmed)
}

/**
 * 号段 → 合并后的连续区间。
 *
 * 认三种写法，等价处理：
 * - 逐镜列举 `3、4、5、6`（**模板要求的写法**：模型必须逐镜核对，不敢概括）；
 * - 区间 `3-6` / `3 到 6` / `3～6`；
 * - 混写 `3、4、5-7、9`。
 *
 * 合并相邻（`3、4、5` → `3-5`）后绑定层只认区间 —— 这样「逐镜报数」不会让数据膨胀，
 * 但生成时模型确实是一镜一镜过的，这是「按状态写区间」最容易漏的地方。
 */
export function parseEvidenceLineSpecs(spec: string): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = []
  const pattern = /(\d+)\s*(?:[-~～—–至到]\s*(\d+))?/g
  let matched: RegExpExecArray | null
  while ((matched = pattern.exec(spec))) {
    const a = Number(matched[1])
    const b = matched[2] ? Number(matched[2]) : a
    if (!a) continue
    ranges.push({ start: Math.min(a, b), end: Math.max(a, b) })
  }
  const out: Array<{ start: number; end: number }> = []
  for (const range of ranges.sort((x, y) => x.start - y.start)) {
    const last = out[out.length - 1]
    if (last && range.start <= last.end + 1) last.end = Math.max(last.end, range.end)
    else out.push({ ...range })
  }
  return out
}
