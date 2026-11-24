/**
 * Duomi（多米API）生图服务
 * 基于文档：POST /v1/images/generations?async=true + GET /v1/tasks/{id}
 * 文档地址：https://duomiapi.com/doc/55
 *
 * 文档要点（2026-10 版）：
 * - 暂时只有异步：创建接口返回任务 id，结果靠 GET /v1/tasks/{id} 轮询；
 * - 可选项 `model`（gpt-image-2 / gpt-image-2.5-flare / gpt-image-2.5-sunburst）、
 *   `size`（auto / 宽x高 / 比例串）、`image`（参考图，单张字符串或数组）、
 *   `quality`（思考深度，只接受 low / medium / high）、`background`。
 */

import { transportFetch } from './httpTransport'
import { buildApiUrl } from './apiUrl'
import { abortableDelay } from './abortableDelay'
import type { ImageRequestLogSink } from '@/modules/image-log/types'

/** 生图任务结果 */
export interface DuomiTaskResult {
  taskId: string
  state?: 'pending' | 'running' | 'succeeded' | 'error'
  imageUrl?: string
  fileName?: string
  progress?: number
  /** 任务失败时网关给的可读原因 */
  error?: string
  /** 网关原始响应（未脱敏，由上层统一脱敏后再写入历史） */
  raw?: unknown
}

/** 生图请求参数 */
export interface DuomiGenerateOptions {
  /** 模型名称，如 gpt-image-2、gpt-image-2.5-sunburst */
  model: string
  /** 提示词（文档上限 5000 字符） */
  prompt: string
  /** 图片尺寸：auto / 1024x1024 / '16:9' 这类比例串（文档三者都支持） */
  size?: string
  /** 参考图列表（文档允许字符串或数组，这里统一按数组发） */
  image?: string[]
  /** 思考深度：文档只有 low/medium/high，其它值会被丢弃 */
  quality?: string
  /** 自定义 base URL */
  baseUrl?: string
  /** 取消信号：请求本身与轮询间隔都会检查 */
  signal?: AbortSignal
  /** 绘图日志：记录真实请求与响应（由统一入口注入） */
  log?: ImageRequestLogSink
}

/** 多米网关默认地址：系统设置未填 baseUrl 时兜底 */
const DEFAULT_BASE_URL = 'https://duomiapi.com'

/** 文档里 quality 只开放这三档（OpenAI 风格的 auto 会被服务端判非法） */
const QUALITY_VALUES = ['low', 'medium', 'high'] as const
type DuomiQuality = (typeof QUALITY_VALUES)[number]

function normalizeQuality(value?: string): DuomiQuality | undefined {
  const normalized = (value || '').trim().toLowerCase()
  return (QUALITY_VALUES as readonly string[]).includes(normalized)
    ? (normalized as DuomiQuality)
    : undefined
}

/**
 * 拼接完整接口地址。归一规则见 `apiUrl.ts`。
 *
 * 为什么不能直接 `${baseUrl}/v1/images/generations`：用户按文档把 baseUrl 填到版本段
 * （https://duomiapi.com/v1）时，会拼成 /v1/v1/images/generations —— nginx 直接回 HTML 404，
 * 界面只看到「HTTP error! status: 404」，完全看不出是路径重复。实测过这个地址确实 404。
 */
function buildUrl(baseUrl: string | undefined, path: string): string {
  return buildApiUrl(baseUrl, path, DEFAULT_BASE_URL)
}

/**
 * 网关统一响应包装：业务错误（密钥不对、参数不合法）的 HTTP 状态码仍是 200，
 * 真实原因在 code/msg 里；成功时负载可能直接平铺，也可能包在 data 里。
 *
 * ⚠️ 校验类失败走的是 **OpenAI 风格**：`{"error":{"code":"invalid_request","message":"..."}}`，
 * 而且 HTTP 状态码是真的 400。只读 `msg` 会把它变成一句干巴巴的「HTTP error! status: 400」。
 */
interface DuomiEnvelope {
  code?: number
  msg?: string
  error?: { message?: string; code?: string } | string
  data?: unknown
}

/** 网关返回的原始错误文案 → 给人看的话。键是实测遇到过的 message。 */
const GATEWAY_ERROR_HINTS: Record<string, string> = {
  fail_to_submit_task:
    '上游拒绝受理（fail_to_submit_task）：duomi 对**整个请求体**有 64KB 的硬限制，'
    + '超限就回这个错（不是排队失败，也不报"太大"）。因此参考图必须是图片链接——'
    + '请在参考图区把存储方式切成「云端」（上传图床换成链接），本地 base64 发不出去',
}

function describeGatewayError(body: DuomiEnvelope, status: number): string {
  const nested = typeof body.error === 'string' ? body.error : body.error?.message
  const raw = (body.msg || nested || '').trim()
  if (raw) return GATEWAY_ERROR_HINTS[raw] || raw
  // 什么原因字段都没有时也要给出线索：以前这里只报状态码，等于没报
  return `HTTP ${status}（响应：${JSON.stringify(body).slice(0, 200)}）`
}

/** 查询任务的负载（文档示例是平铺的，实际网关可能包一层 data） */
interface DuomiTaskPayload {
  id?: string
  state?: DuomiTaskResult['state']
  progress?: number
  msg?: string
  message?: string
  fail_reason?: string
  data?: {
    images?: Array<{ url?: string; file_name?: string }>
    description?: string
    error?: string
  }
}

/** code 非 0/200 即业务失败：只检查 response.ok 会把这类失败吞成「未获取到 taskId」 */
function throwIfGatewayError(body: DuomiEnvelope): void {
  const code = body.code
  if (typeof code === 'number' && code !== 0 && code !== 200) {
    throw new Error(body.msg || `请求失败（code ${code}）`)
  }
}

/**
 * 发请求并读出网关响应。
 *
 * 不在失败时先抛状态码：多米把可读原因放在 body 的 msg 里（例：200 + {"code":403,"msg":"..."}），
 * 先抛「HTTP error! status: 200」会把真正的原因整个丢掉。反过来，nginx 的 HTML 404 不是 JSON，
 * 这时报错必须带上**实际请求地址**，否则「status 404」根本看不出是 /v1 拼重复了。
 */
async function requestEnvelope(
  url: string,
  init: RequestInit,
  log?: ImageRequestLogSink
): Promise<DuomiEnvelope> {
  const startedAt = Date.now()
  let response: Response
  try {
    response = await transportFetch(url, init)
  } catch (error) {
    log?.recordExchange({
      method: init.method || 'GET',
      url,
      requestHeaders: init.headers,
      requestBody: init.body,
      startedAt,
      error: error instanceof Error ? error.message : '请求失败'
    })
    throw error
  }

  const text = (await response.text()).trim()
  log?.recordExchange({
    method: init.method || 'GET',
    url,
    requestHeaders: init.headers,
    requestBody: init.body,
    status: response.status,
    responseBody: text,
    startedAt
  })

  let body: DuomiEnvelope | undefined
  if (text) {
    try {
      body = JSON.parse(text) as DuomiEnvelope
    } catch {
      body = undefined
    }
  }

  if (!body) {
    const snippet = text ? `：${text.replace(/\s+/g, ' ').slice(0, 120)}` : ''
    throw new Error(`接口未返回 JSON（HTTP ${response.status}，${url}）${snippet}`)
  }

  if (!response.ok) throw new Error(describeGatewayError(body, response.status))
  throwIfGatewayError(body)
  return body
}

/**
 * 取出真实负载。文档示例是裸的 {id} / {state,...}，实际网关会包一层 data，
 * 两种都读，避免以后换了包装整条链路静默哑掉。
 *
 * ⚠️ 不能「有 data 就拆」：查询任务的**裸**响应本身就带 `data: { images, description }`，
 * 无脑拆会把内层图片容器当成任务负载，结果报「缺少 state」。所以只认长得像负载的那层。
 */
function unwrapPayload<T extends object>(body: DuomiEnvelope): T & { msg?: string } {
  const inner = body.data
  if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
    const record = inner as Record<string, unknown>
    const looksLikePayload =
      typeof record.state === 'string'
      || (typeof record.id === 'string' && !('images' in record))
    if (looksLikePayload) return inner as T & { msg?: string }
  }
  return body as T & { msg?: string }
}

export const duomiService = {
  /**
   * 创建异步生图任务
   * POST /v1/images/generations?async=true
   */
  async createTask(
    apiKey: string,
    options: DuomiGenerateOptions
  ): Promise<DuomiTaskResult> {
    const { model, prompt, size, image, quality, baseUrl, signal, log } = options

    const body: Record<string, unknown> = {
      model,
      prompt
    }
    if (size) body.size = size
    const normalizedQuality = normalizeQuality(quality)
    if (normalizedQuality) body.quality = normalizedQuality

    // 参考图**原样透传**，这里不做任何压缩/缩放/上传。
    // 网关卡的是整个请求体 ≤ 64KB，本地 base64 参考图会超限 —— 由用户在参考图区选「云端」
    // （上传图床后字段里存的就是 https 链接，体积约 100 字节）。
    if (image && image.length > 0) body.image = image

    const url = buildUrl(baseUrl, '/v1/images/generations?async=true')

    const envelope = await requestEnvelope(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        // 文档示例就是裸 key，不加 Bearer
        'Authorization': apiKey
      },
      body: JSON.stringify(body),
      signal
    }, log)

    const payload = unwrapPayload<{ id?: string; task_id?: string }>(envelope)
    const taskId = payload.id || payload.task_id || ''

    // 以前这里返回空串，上层只看到「未获取到 taskId」，看不出接口到底回了什么
    if (!taskId) {
      throw new Error(`接口未返回任务 id：${JSON.stringify(envelope).slice(0, 200)}`)
    }

    return { taskId }
  },

  /**
   * 查询异步任务结果
   * GET /v1/tasks/{id}
   */
  async queryTask(
    apiKey: string,
    taskId: string,
    baseUrl?: string,
    signal?: AbortSignal,
    log?: ImageRequestLogSink
  ): Promise<DuomiTaskResult> {
    const url = buildUrl(baseUrl, `/v1/tasks/${encodeURIComponent(taskId)}`)

    const envelope = await requestEnvelope(url, {
      method: 'GET',
      headers: {
        'Authorization': apiKey
      },
      signal
    }, log)

    const payload = unwrapPayload<DuomiTaskPayload>(envelope)
    if (!payload.state) {
      throw new Error(`任务结果缺少 state：${JSON.stringify(envelope).slice(0, 200)}`)
    }

    const images = payload.data?.images || []
    const firstImage = images[0]

    return {
      taskId,
      state: payload.state,
      imageUrl: firstImage?.url,
      fileName: firstImage?.file_name,
      progress: payload.progress,
      // 失败原因各网关放的位置不一样（data.error / fail_reason / description / msg），挨个退让
      error: payload.state === 'error'
        ? (payload.data?.error
          || payload.fail_reason
          || payload.data?.description
          || payload.msg
          || payload.message
          || '生成失败')
        : undefined,
      raw: envelope
    }
  },

  /**
   * 轮询等待任务完成
   * @param maxAttempts 最大轮询次数，默认 120
   * @param interval 轮询间隔（毫秒），默认 5000
   */
  async waitForCompletion(
    apiKey: string,
    taskId: string,
    baseUrl?: string,
    onProgress?: (progress: number, status: string) => void,
    maxAttempts = 120,
    interval = 5000,
    signal?: AbortSignal,
    log?: ImageRequestLogSink
  ): Promise<DuomiTaskResult> {
    let attempts = 0

    while (attempts < maxAttempts) {
      signal?.throwIfAborted()
      // 轮询同样要走系统设置里的地址，否则查询任务会落在错误的域名上
      const result = await this.queryTask(apiKey, taskId, baseUrl, signal, log)

      if (onProgress && result.progress !== undefined) {
        onProgress(result.progress, result.state || 'unknown')
      }

      if (result.state === 'succeeded') {
        return result
      }

      if (result.state === 'error') {
        throw new Error(`任务失败: ${result.error || '未知错误'}`)
      }

      await abortableDelay(interval, signal)
      attempts++
    }

    throw new Error('任务超时')
  }
}
