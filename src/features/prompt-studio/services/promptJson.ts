/**
 * 模型输出解析：剥掉 ```json 围栏、截取首个 JSON 对象，并做结构归一化。
 * 放在单独文件里，避免各服务重复实现。
 */

/** 从模型回复里取出 JSON 文本；取不到返回 null */
export function extractJsonText(raw: string): string | null {
  const text = raw.trim()
  const fenced = text.match(/```(?:json|JSON)?\s*([\s\S]*?)```/)
  const candidate = fenced ? fenced[1].trim() : text
  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start === -1 || end === -1 || end <= start) return null
  return candidate.slice(start, end + 1)
}

/** 宽松解析：失败返回 null，由调用方决定是否重试 */
export function parseJsonLoose<T = unknown>(raw: string): T | null {
  const jsonText = extractJsonText(raw)
  if (!jsonText) return null
  try {
    return JSON.parse(jsonText) as T
  } catch {
    return null
  }
}

/** 把任意值归一化成字符串数组（过滤空值、去重） */
export function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const items = value
    .filter((item): item is string => typeof item === 'string')
    .map(item => item.trim())
    .filter(Boolean)
  return [...new Set(items)]
}

/** 归一化字符串字段 */
export function toText(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value.trim() : fallback
}
