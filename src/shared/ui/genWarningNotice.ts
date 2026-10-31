/**
 * 生图「成功但有风险」的统一提示口径。
 *
 * 现在只有一个来源：`openaiImageService` 的兼容模式 —— 参考图以**链接**直发网关，
 * 而网关不认 `image` 字段时会**静默忽略**（不报错、正常出图，只是没用参考图）。
 * 响应里没有任何字段能证明网关收下了那几张图，所以只能事后提醒用户自己比对成图。
 *
 * 为什么不各处直接 `toast.warning(...)`：
 * - 批量生图是串行/并发循环，同一个提示会重复弹十几次，把屏幕刷满；
 * - 文案长得一模一样，重复弹没有信息量。
 * 所以这里按「同一句话 × 60 秒窗口」去重：一轮批量只弹一次，过一会儿再生成还会再提醒。
 */

/** 只依赖 `useToast()` 里的 warning 方法，避免把整个 toast 实例绑进来 */
export interface WarningNotifier {
  warning: (message: string, duration?: number) => number
}

/** 同一句提示的静默窗口：够跨过一轮批量，又不至于让用户永远看不到 */
const REPEAT_WINDOW_MS = 60_000

/** 提示文案偏长（要读两行），默认 3 秒不够 */
const WARNING_DURATION_MS = 9_000

let lastText = ''
let lastAt = 0

/**
 * 提示生图的风险信息（无 warning 时什么都不做）。
 *
 * @param notifier - `useToast()` 的返回值
 * @param warning - `GenerateResult.warning`
 * @returns 是否真的弹了（供调用方判断，一般用不上）
 */
export function notifyGenWarning(notifier: WarningNotifier, warning?: string | null): boolean {
  const text = (warning ?? '').trim()
  if (!text) return false

  const now = Date.now()
  if (text === lastText && now - lastAt < REPEAT_WINDOW_MS) return false

  lastText = text
  lastAt = now
  notifier.warning(text, WARNING_DURATION_MS)
  return true
}

/** 单测用：清掉去重记忆 */
export function resetGenWarningNotice(): void {
  lastText = ''
  lastAt = 0
}
