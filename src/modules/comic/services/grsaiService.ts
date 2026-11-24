/**
 * Grsai 统一生图服务
 * 基于新文档统一接口：POST /v1/api/generate + GET /v1/api/result
 * 支持所有 grsai 模型（nano-banana 系列、gpt-image-2 系列等）
 */

import { buildApiUrl } from './apiUrl'
import { abortableDelay } from './abortableDelay'
import type { ImageRequestLogSink } from '@/modules/image-log/types'

/** 生图任务结果 */
export interface GrsaiTaskResult {
  taskId: string
  status?: 'running' | 'succeeded' | 'failed' | 'violation'
  results?: Array<{ url: string }>
  progress?: number
  error?: string
  /** 接口原始响应（未脱敏，由上层统一脱敏后再写入历史） */
  raw?: unknown
}

/** 统一生图请求参数 */
export interface GrsaiGenerateOptions {
  /** 模型名称，如 nano-banana-2、gpt-image-2 等 */
  model: string
  /** 提示词 */
  prompt: string
  /** 参考图列表，支持 base64 与 url 链接 */
  images?: string[]
  /** 图片比例，如 "1:1"、"16:9"、"1024x1024" 等 */
  aspectRatio?: string
  /** 分辨率，1K/2K/4K（仅 nano-banana 系列支持） */
  imageSize?: string
  /** 图片质量，如 low/medium/high（仅 gpt-image-2 系列支持） */
  quality?: string
  /** 回复类型：json / stream / async */
  replyType?: 'json' | 'stream' | 'async'
  /** 自定义 base URL */
  baseUrl?: string
  /** 取消信号：轮询边界与请求本身都会检查 */
  signal?: AbortSignal
  /** 绘图日志：记录真实请求与响应（由统一入口注入） */
  log?: ImageRequestLogSink
}

export const grsaiService = {
  defaultBaseUrl: 'https://grsai.dakka.com.cn',

  /**
   * 统一生图接口，支持所有 grsai 模型
   * 新接口：POST /v1/api/generate
   */
  async generate(
    apiKey: string,
    options: GrsaiGenerateOptions
  ): Promise<GrsaiTaskResult> {
    const {
      model,
      prompt,
      images = [],
      aspectRatio,
      imageSize,
      quality,
      replyType = 'async',
      baseUrl,
      signal,
      log
    } = options

    const body: Record<string, unknown> = {
      model,
      prompt,
      images,
      replyType
    }
    if (aspectRatio) body.aspectRatio = aspectRatio
    if (imageSize) body.imageSize = imageSize
    if (quality) body.quality = quality

    // baseUrl 填到 /v1 也能用：归一规则见 apiUrl.ts（直接拼会变成 /v1/v1/api/generate）
    const url = buildApiUrl(baseUrl, '/v1/api/generate', this.defaultBaseUrl)
    const headers = {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    }
    const startedAt = Date.now()

    let response: Response
    try {
      response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal
      })
    } catch (error) {
      log?.recordExchange({
        method: 'POST',
        url,
        requestHeaders: headers,
        requestBody: body,
        startedAt,
        error: error instanceof Error ? error.message : '请求失败'
      })
      throw error
    }

    // clone 一份用于日志：响应体只会被读一次，日志失败不能影响主流程
    const responseText = await response.clone().text()
    log?.recordExchange({
      method: 'POST',
      url,
      requestHeaders: headers,
      requestBody: body,
      status: response.status,
      responseBody: responseText,
      startedAt
    })

    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`)
    }

    const result = await response.json()

    // 新接口直接返回扁平结构：{ id, status, results, progress, error }
    return {
      taskId: result.id || '',
      status: result.status,
      results: result.results,
      progress: result.progress,
      error: result.error,
      raw: result
    }
  },

  /**
   * 异步生成结果查询
   * 新接口：GET /v1/api/result?id=xxx
   */
  async queryResult(
    apiKey: string,
    taskId: string,
    baseUrl: string,
    signal?: AbortSignal,
    log?: ImageRequestLogSink
  ): Promise<GrsaiTaskResult> {
    const url = buildApiUrl(baseUrl, `/v1/api/result?id=${encodeURIComponent(taskId)}`, this.defaultBaseUrl)
    const headers = {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    }
    const startedAt = Date.now()

    let response: Response
    try {
      response = await fetch(url, {
        method: 'GET',
        headers,
        signal
      })
    } catch (error) {
      log?.recordExchange({
        method: 'GET',
        url,
        requestHeaders: headers,
        startedAt,
        error: error instanceof Error ? error.message : '查询失败'
      })
      throw error
    }

    const responseText = await response.clone().text()
    log?.recordExchange({
      method: 'GET',
      url,
      requestHeaders: headers,
      status: response.status,
      responseBody: responseText,
      startedAt
    })

    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`)
    }

    const result = await response.json()

    return {
      taskId,
      status: result.status,
      results: result.results,
      progress: result.progress,
      error: result.error,
      raw: result
    }
  },

  /**
   * 轮询等待任务完成
   * @param maxAttempts 最大轮询次数，默认 100
   * @param interval 轮询间隔（毫秒），默认 5000
   */
  async waitForCompletion(
    apiKey: string,
    taskId: string,
    baseUrl: string,
    onProgress?: (progress: number, status: string) => void,
    maxAttempts = 120,
    interval = 5000,
    signal?: AbortSignal,
    log?: ImageRequestLogSink
  ): Promise<GrsaiTaskResult> {
    let attempts = 0

    while (attempts < maxAttempts) {
      signal?.throwIfAborted()
      const result = await this.queryResult(apiKey, taskId, baseUrl, signal, log)

      if (onProgress && result.progress !== undefined) {
        onProgress(result.progress, result.status || 'unknown')
      }

      if (result.status === 'succeeded') {
        return result
      }

      if (result.status === 'failed' || result.status === 'violation') {
        throw new Error(`任务失败: ${result.error || (result.status === 'violation' ? '内容违规' : '未知错误')}`)
      }

      await abortableDelay(interval, signal)
      attempts++
    }

    throw new Error('任务超时')
  }
}
