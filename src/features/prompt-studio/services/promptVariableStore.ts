/**
 * 变量填写值的本地暂存。
 *
 * 定位：变量值是「填稿」而非常规项目数据——它随填随改、含用户粘贴的长文本，
 * 不适合写进 prompt-studio.json（每次落盘都会把长文本一起搬运）。
 * 因此按 `项目 + 变量名` 存在 localStorage：重新打开弹窗自动带出，关掉应用也还在。
 *
 * 口径：
 * - 只按项目隔离，不区分「结果区 / 试跑 / 对比」——同一个 {{章节原文}} 填一次各处都用；
 * - 只暂存非空值，清空某个变量等于删掉它的暂存；
 * - 当前正文里不存在的变量名不会被读取（也不从存储里删），切回旧模板时还能用。
 */

const STORAGE_PREFIX = 'prompt-studio:vars:'

function storageKey(scope: string): string {
  return `${STORAGE_PREFIX}${scope || 'draft'}`
}

/** 读取项目下所有暂存值；存储不可用或内容损坏时返回空对象 */
export function loadVariableValues(scope: string): Record<string, string> {
  try {
    const raw = globalThis.localStorage?.getItem(storageKey(scope))
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return {}
    const result: Record<string, string> = {}
    for (const [name, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'string' && value.trim()) result[name] = value
    }
    return result
  } catch {
    return {}
  }
}

/**
 * 暂存当前填写的值。
 *
 * `activeNames` 是当前正文里的变量名：这些以 `values` 为准（清空即删），
 * 其余名字（属于别的模板）继续留在存储里，不会被这次保存抹掉。
 */
export function persistVariableValues(
  scope: string,
  values: Record<string, string>,
  activeNames: string[],
): void {
  try {
    const next = loadVariableValues(scope)
    for (const name of activeNames) {
      const value = values[name]
      if (value && value.trim()) next[name] = value
      else delete next[name]
    }
    const key = storageKey(scope)
    if (!Object.keys(next).length) globalThis.localStorage?.removeItem(key)
    else globalThis.localStorage?.setItem(key, JSON.stringify(next))
  } catch {
    // 隐私模式/配额满等情况：退化为不暂存，不影响填写本身
  }
}

/** 清掉某项目下全部暂存值 */
export function clearVariableValues(scope: string): void {
  try {
    globalThis.localStorage?.removeItem(storageKey(scope))
  } catch {
    // 同上：清不掉也不阻断流程
  }
}

/** 读取时只取当前正文里确实存在的变量（避免无关旧值出现在「已不在正文里」提醒中） */
export function pickVariableValues(
  saved: Record<string, string>,
  names: readonly string[],
): Record<string, string> {
  const result: Record<string, string> = {}
  for (const name of names) {
    if (name && saved[name]) result[name] = saved[name]
  }
  return result
}
