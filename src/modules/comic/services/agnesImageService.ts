/** Agnes Image API 适配器。
 *
 * Agnes 与 OpenAI Images API 共用 generations 路径，但参数略有差异：
 * size 使用 1K/2K/3K/4K，ratio 单独传递；参考图和 response_format
 * 必须放在 extra_body 中。
 */
import { comicProxy } from '@/api/comic'
import { sanitizeRawResponse } from './rawResponse'
import type { ImageRequestLogSink } from '@/modules/image-log/types'

export interface AgnesGenerateOptions {
  model: string
  prompt: string
  size: string
  ratio?: string
  images?: string[]
  baseUrl?: string
  responseFormat?: 'url' | 'b64_json'
  /** 取消信号：IPC 代理无法中断已发出的请求，但能在请求前后立即停止 */
  signal?: AbortSignal
  /** 绘图日志：记录真实请求与响应（由统一入口注入） */
  log?: ImageRequestLogSink
}

/** Agnes 生图结果（含实际参数与原始响应） */
export interface AgnesTaskResult {
  success: boolean
  images: string[]
  actualParams?: {
    revisedPrompt?: string
    imageCount?: number
  }
  raw?: unknown
  error?: string
}

interface AgnesImageItem {
  url?: string | null
  b64_json?: string | null
  revised_prompt?: string | null
}

interface AgnesResponse {
  data?: AgnesImageItem[]
  error?: { message?: string } | string
}

const DEFAULT_BASE_URL = 'https://apihub.agnes-ai.com'

function buildTargetUrl(baseUrl?: string): string {
  const base = (baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '')
  if (/\/v1\/images\/generations$/i.test(base)) return base
  if (/\/v1$/i.test(base)) return `${base}/images/generations`
  return `${base}/v1/images/generations`
}

function b64ToDataUrl(value: string): string {
  return value.startsWith('data:') ? value : `data:image/png;base64,${value}`
}

function errorMessage(payload: AgnesResponse, status: number): string {
  if (typeof payload.error === 'string') return payload.error
  if (payload.error?.message) return payload.error.message
  return `Agnes API 错误 (${status})`
}

export const agnesImageService = {
  async generate(apiKey: string, options: AgnesGenerateOptions): Promise<AgnesTaskResult> {
    options.signal?.throwIfAborted()
    const body: Record<string, unknown> = {
      model: options.model || 'agnes-image-2.5-flash',
      prompt: options.prompt,
      // Agnes 要求 size 必填；兼容历史精确尺寸写法。
      size: options.size || '1K',
      extra_body: {
        response_format: options.responseFormat || 'url',
        ...(options.images?.length ? { image: options.images } : {}),
      },
    }
    if (options.ratio) body.ratio = options.ratio

    const targetUrl = buildTargetUrl(options.baseUrl)
    const headers = { Authorization: `Bearer ${apiKey}` }
    const startedAt = Date.now()

    let response: Awaited<ReturnType<typeof comicProxy.proxy>>
    try {
      response = await comicProxy.proxy({
        method: 'POST',
        targetUrl,
        headers,
        body: JSON.stringify(body),
      })
    } catch (error) {
      options.log?.recordExchange({
        method: 'POST',
        url: targetUrl,
        requestHeaders: headers,
        requestBody: body,
        startedAt,
        error: error instanceof Error ? error.message : '请求失败',
      })
      throw error
    }

    options.log?.recordExchange({
      method: 'POST',
      url: targetUrl,
      requestHeaders: headers,
      requestBody: body,
      status: response.status,
      responseBody: response.data,
      startedAt,
    })
    options.signal?.throwIfAborted()
    const payload = (response.data || {}) as AgnesResponse
    if (response.status < 200 || response.status >= 300) {
      return { success: false, images: [], error: errorMessage(payload, response.status) }
    }

    const data = Array.isArray(payload.data) ? payload.data : []
    const images = data.flatMap(item => {
      if (item.b64_json) return [b64ToDataUrl(item.b64_json)]
      if (item.url) return [item.url]
      return []
    })
    return images.length
      ? {
        success: true,
        images,
        actualParams: {
          revisedPrompt: data[0]?.revised_prompt || undefined,
          imageCount: images.length,
        },
        // b64_json 会被脱敏，避免把数 MB 的 base64 写进历史
        raw: sanitizeRawResponse(payload),
      }
      : { success: false, images: [], error: 'Agnes 接口未返回可识别的图片数据' }
  },
}

export { buildTargetUrl as buildAgnesTargetUrl }
