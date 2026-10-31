/**
 * 第三方接口地址拼接（生图 / 任务查询共用）。
 *
 * 一路踩过的坑都收在这里：
 * 1. 早期写过相对路径（'/duomi-api'），vite 里没有该代理 → 请求打到渲染进程自身被 404；
 * 2. baseUrl 直接和 '/v1/...' 拼接，而用户按文档/设置页提示把地址填到版本段
 *    （https://duomiapi.com/v1）→ 拼成 /v1/v1/images/generations，nginx 回 HTML 404，
 *    界面只剩一句「HTTP error! status: 404」，完全看不出是路径重复。
 *
 * 规则：先把 baseUrl 归一成站点根，再统一补接口路径。
 * - 整段接口地址（https://host/v1/images/generations 或 .../edits）→ 取站点根
 * - 只填到版本段（https://host/v1）→ 取站点根，**也覆盖 https://host/proxy/v1 这类反代前缀**
 * - 站点根 / 末尾带斜杠 → 原样（只去尾部斜杠）
 *
 * ⚠️ 只归一 '/v1' 这一段：别写成「去掉任何版本段」的通用规则，第三方路径前缀
 * （/openai、/api）必须原样保留。
 */
export function buildApiUrl(
  baseUrl: string | undefined,
  path: string,
  defaultBaseUrl?: string
): string {
  const base = (baseUrl || '').trim() || (defaultBaseUrl || '').trim()
  if (!base) return path

  const root = base
    .replace(/\/+$/, '')
    .replace(/\/v1\/images\/(?:generations|edits)$/i, '')
    .replace(/\/v1$/i, '')

  return `${root}${path}`
}
