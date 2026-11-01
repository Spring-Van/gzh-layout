/**
 * 生图接口原始响应脱敏。
 *
 * 为什么必须脱敏：OpenAI 系的 `b64_json`、部分网关的 data URL 动辄几 MB，
 * 原样写进 `history.json` 会让整个生图工作台每次读写历史都卡住。
 * 这里做三件事：
 * 1. 按字段名（b64 / base64）和值形态（data:image/...）替换成占位文字；
 * 2. 超长字符串截断（防止未识别的 base64 混进来）；
 * 3. 整体 JSON 超过上限时只保留预览片段。
 */

/** 单值超过这个长度就截断：正常参数/提示词不会这么长，多半是 base64 */
const MAX_STRING_LENGTH = 2048

/** 原始响应整体的字符上限（写进历史记录后仍可控） */
const MAX_TOTAL_LENGTH = 16_384

/** base64 只含这些字符；URL 带 `:` `/` `.`，不会被误判 */
const BASE64_ALPHABET_RE = /^[A-Za-z0-9+/=\r\n]+$/

const DATA_URL_RE = /^data:([^;,]+);base64,/

/** 生成给人看的省略标记，保留原长度便于排查 */
function base64Placeholder(value: string, mime?: string): string {
  const kind = mime ? `${mime} ` : ''
  return `<${kind}base64 已省略，原始长度 ${value.length} 字符>`
}

/** 单条字符串脱敏：优先按字段名识别 base64，其次按值形态 */
function sanitizeString(value: string, key?: string): string {
  if (key && /(b64|base64)/i.test(key)) return base64Placeholder(value)

  const dataUrlMatch = DATA_URL_RE.exec(value)
  if (dataUrlMatch) return base64Placeholder(value, dataUrlMatch[1])

  // 没有任何分隔符的超长串基本只可能是 base64
  if (value.length > 256 && BASE64_ALPHABET_RE.test(value)) return base64Placeholder(value)

  if (value.length > MAX_STRING_LENGTH) {
    return `${value.slice(0, MAX_STRING_LENGTH)}…<已省略 ${value.length - MAX_STRING_LENGTH} 字符>`
  }
  return value
}

/** 递归脱敏对象/数组；保留原始结构，方便详情页继续按 JSON 展示 */
function sanitizeValue(value: unknown, key?: string): unknown {
  if (typeof value === 'string') return sanitizeString(value, key)
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(item => sanitizeValue(item))

  const result: Record<string, unknown> = {}
  for (const [childKey, childValue] of Object.entries(value as Record<string, unknown>)) {
    result[childKey] = sanitizeValue(childValue, childKey)
  }
  return result
}

/**
 * 对接口原始响应做脱敏与限长。
 *
 * @param raw - 接口返回的原始对象（未脱敏）
 * @param maxLength - 整体 JSON 字符上限，默认 16KB
 * @returns 可直接写入历史记录的脱敏对象；整体超限时返回带 `__truncated` 的预览对象
 */
export function sanitizeRawResponse(raw: unknown, maxLength = MAX_TOTAL_LENGTH): unknown {
  if (raw === undefined || raw === null) return undefined

  const cleaned = sanitizeValue(raw)

  let text: string
  try {
    text = JSON.stringify(cleaned)
  } catch {
    return { __truncated: true, preview: String(raw).slice(0, maxLength) }
  }

  if (!text || text.length <= maxLength) return cleaned

  return {
    __truncated: true,
    originalLength: text.length,
    preview: `${text.slice(0, maxLength)}…`
  }
}
