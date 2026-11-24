/**
 * OpenAI Images API 生图服务
 * 支持两种模式：
 * 1. 标准模式：multipart/form-data 上传参考图到 /v1/images/edits
 * 2. 兼容模式：JSON body 传 URL 到 /v1/images/generations（适用于中转站）
 *
 * 改造为通过 Electron IPC 调用主进程代理，替代原 fetch('/api/openai-proxy')
 * 同步接口，直接返回图片数据，无需轮询
 */

import type { OpenAIImageParams } from '@comic/types';
import { comicImage, comicProxy } from '@/api/comic';
import { buildApiUrl } from './apiUrl';
import { sanitizeRawResponse } from './rawResponse';
import type { ImageRequestLogSink } from '@/modules/image-log/types';

/** 生图任务结果 */
export interface OpenAITaskResult {
  success: boolean
  /** 生成的图片 data URL 列表 */
  images: string[]
  /** 模型改写后的提示词列表 */
  revisedPrompts: string[]
  /** 实际生效的参数 */
  actualParams?: {
    size?: string
    quality?: string
    output_format?: string
    revisedPrompt?: string
  }
  /** 接口原始响应（已脱敏，可直接写入历史） */
  raw?: unknown
  error?: string
  /**
   * 成功但结论可能不可靠时的软提示（不阻断出图）。
   *
   * 目前只有一个来源：兼容模式把参考图**以链接形式直发网关**，而网关不认 `image`
   * 字段时是**静默忽略** —— 不报错、正常出图，只是完全没参考图。这件事没有任何
   * 响应字段能证明（回执里没有「我收到几张图」这一项），所以只能事后提醒用户
   * 自己比对成图与参考图。
   */
  warning?: string
}

/** 生图请求参数 */
export interface OpenAIGenerateOptions {
  /** 模型名称，如 gpt-image-2 */
  model: string
  /** 提示词 */
  prompt: string
  /** 参考图列表（URL 或 data URL） */
  images?: string[]
  /** 图片尺寸，如 auto, 1024x1024, 1536x1024, 1024x1536 */
  size?: string
  /** 图片质量：auto/low/medium/high */
  quality?: string
  /** OpenAI 专属额外参数 */
  extraParams?: OpenAIImageParams
  /** 自定义 base URL */
  baseUrl?: string
  /** 取消信号：IPC 代理无法中断已发出的请求，但能在请求前后立即停止 */
  signal?: AbortSignal
  /** 绘图日志：记录真实请求与响应（由统一入口注入） */
  log?: ImageRequestLogSink
}

/** OpenAI Images API 响应中的单个图片项 */
interface ImageResponseItem {
  b64_json?: string
  url?: string
  revised_prompt?: string
  size?: string
  quality?: string
  output_format?: string
}

/** OpenAI Images API 响应结构 */
interface ImageApiResponse {
  data: ImageResponseItem[]
  size?: string
  quality?: string
  output_format?: string
}

/**
 * 将 URL 或 data URL 转换为 PNG Blob
 *
 * 注意这里**不直接 fetch 远端地址**：渲染进程 fetch 远端图片受同源策略约束，
 * 图床/CDN 没回 `Access-Control-Allow-Origin` 时只会抛一句 "Failed to fetch"
 * （而 `<img>` 显示不受影响，所以图在界面上是看得见的）。详见 `readImageBlob`。
 *
 * @param url - 图片 URL 或 data URL
 * @returns PNG 格式的 Blob
 */
async function urlToPngBlob(url: string): Promise<Blob> {
  const blob = await readImageBlob(url)
  // 如果已经是 PNG，直接返回
  if (blob.type === 'image/png') return blob
  // 否则通过 canvas 转成 PNG
  return imageBlobToPngBlob(blob)
}

/**
 * 把参考图读成 Blob。三条链路分开走：
 *
 * 1. `data:` —— 本地解码，不经过网络；
 * 2. `app-image://` —— 应用私有协议（主进程已给它补了 CORS 头），自己 fetch；
 * 3. `http(s)` —— **优先交给主进程下载**。渲染进程直接 fetch 远端图片，图床没回
 *    `Access-Control-Allow-Origin` 就抛 "Failed to fetch"，表现成「图能看见、
 *    一生成就报参考图转换失败」（2026-10-30 实报）。主进程没有同源策略，
 *    取不到再回落渲染层 fetch（无 Electron 环境，如单测 / 浏览器预览）。
 */
async function readImageBlob(url: string): Promise<Blob> {
  if (url.startsWith('data:')) {
    return base64ToBlob(decodeDataUrl(url), extractDataUrlMime(url))
  }

  if (url.startsWith('app-image://')) {
    const response = await fetch(url)
    if (!response.ok) throw new Error(`读取本地图片失败（HTTP ${response.status}）`)
    return response.blob()
  }

  const proxied = await fetchViaMainProcess(url)
  if (proxied && 'blob' in proxied) return proxied.blob

  // 主进程明确报错时不再回落渲染层：渲染层只剩 CORS 的 "Failed to fetch"，
  // 会把「HTTPS 超时 / HTTP 403」这类真实原因盖掉。IPC 不可用时才回落。
  if (proxied && 'error' in proxied) {
    throw new Error(`主进程下载失败（${describeHost(url)}）：${proxied.error}`)
  }

  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`获取图片失败（${describeHost(url)}）: ${response.status} ${response.statusText}`)
  }
  return response.blob()
}

/** 报错里带 host，便于定位是哪个图床 */
function describeHost(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url.slice(0, 80)
  }
}

/** 主进程取图；IPC 不可用（浏览器预览 / 单测）时返回 null 交给调用方回落 */
async function fetchViaMainProcess(url: string): Promise<{ blob: Blob } | { error: string } | null> {
  try {
    const result = await comicImage.fetchBase64(url)
    if (!result) return null
    if (!result.success || !result.base64) {
      return { error: result.error || '下载失败' }
    }
    return { blob: base64ToBlob(result.base64, result.mimetype || 'image/png') }
  } catch {
    // electronAPI 未注入（单测 / 浏览器预览）→ 回落到渲染层 fetch
    return null
  }
}

/** 取 dataURL 头部声明的 MIME，缺省 image/png */
function extractDataUrlMime(dataUrl: string): string {
  const header = dataUrl.slice(0, Math.max(dataUrl.indexOf(','), 0))
  return /^data:([^;,]+)/i.exec(header)?.[1] || 'image/png'
}

/** dataURL 的 base64 负载；格式不对时给出比 "Failed to fetch" 更有用的原因 */
function decodeDataUrl(dataUrl: string): string {
  const comma = dataUrl.indexOf(',')
  if (comma < 0) throw new Error('参考图 dataURL 缺少数据段')
  if (!/;base64/i.test(dataUrl.slice(0, comma))) throw new Error('参考图 dataURL 不是 base64 编码')
  return dataUrl.slice(comma + 1)
}

/** base64 → Blob（不经过 atob 的中间字符串拼接） */
function base64ToBlob(base64: string, mime: string): Blob {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes.buffer as ArrayBuffer], { type: mime })
}

/** 报错时点出这张参考图是什么形态：远端给 host，本地给体积 —— 排查全靠这行 */
function describeImageSource(source: string): string {
  if (!source) return '空地址'
  if (source.startsWith('data:')) {
    return `本地 base64，约 ${(source.length / 1024 / 1024).toFixed(1)}MB`
  }
  if (source.startsWith('app-image://')) return '本地图片'
  try {
    return new URL(source).host
  } catch {
    return source.slice(0, 40)
  }
}

/**
 * 兼容模式失败时，把「网关不认 image 字段」翻译成人话。
 *
 * 兼容模式走的是 `/v1/images/generations` —— 官方这个端点**没有参考图字段**，
 * 是中转站自己加的 `image`。所以严格实现的网关会直接 400（典型文案
 * `Unrecognized request argument supplied: image`）。这种错误如果原样抛出去，
 * 用户只会看到一句英文，不知道该关兼容模式。
 *
 * @param message - 网关返回的错误文本
 * @returns 命中时返回人话，否则 null（保持原文，别乱盖）
 */
function explainCompatibleModeError(message: string): string | null {
  if (!/\bimages?\b/i.test(message)) return null
  if (!/(unrecogni[sz]ed|unknown|unsupported|not supported|invalid|unexpected|extra|not allowed|不支持|未知|多余|非法)/i.test(message)) {
    return null
  }
  return '该网关不接受参考图链接（image 字段被拒绝）。请关掉「兼容模式」改用标准上传模式，或换一个支持 image 字段的模型'
}

/** 兼容模式下的成功提示：网关可能压根没看那几张参考图 */
function buildCompatibleModeWarning(count: number): string {
  return `已按兼容模式把 ${count} 张参考图以链接直发网关。部分网关不识别 image 字段会静默忽略，请核对成图是否真的用上了参考图；对不上就关掉兼容模式，或换支持该字段的模型`
}

/**
 * 将任意图片 Blob 转换为 PNG Blob（通过 Canvas）
 * @param blob - 原始图片 Blob
 * @returns PNG 格式的 Blob
 */
async function imageBlobToPngBlob(blob: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(blob)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('当前浏览器不支持 Canvas')
  ctx.drawImage(bitmap, 0, 0)
  bitmap.close()

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result) resolve(result)
        else reject(new Error('图片转换 PNG 失败'))
      },
      'image/png'
    )
  })
}

/**
 * 将 Blob 转换为 base64 字符串（不含 data URL 前缀）
 * @param blob - Blob 对象
 * @returns base64 编码字符串
 */
function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onloadend = () => {
      const result = reader.result as string
      // 去掉 data:image/png;base64, 前缀
      resolve(result.split(',')[1])
    }
    reader.onerror = reject
    reader.readAsDataURL(blob)
  })
}

/**
 * 将 base64 字符串转为 data URL
 * @param b64 - base64 编码的图片数据
 * @param mime - MIME 类型，默认 image/png
 * @returns data URL
 */
function base64ToDataUrl(b64: string, mime = 'image/png'): string {
  return `data:${mime};base64,${b64}`
}

/**
 * 清理中转站返回的脏数据。
 *
 * 实报（2026-11-17）：某中转站把图片地址包成 `` `https://...` ``（带 Markdown
 * 反引号），`isHttpUrl` 判定失败后被静默跳过，最终误报「接口未返回可识别的图片数据」。
 * 这里统一去掉反引号/引号/空白，并兼容 `![alt](url)`、`[text](url)` 形式。
 */
function normalizeImagePayloadValue(value?: string): string {
  if (!value) return ''
  let result = value.trim()

  // 可能有多层反引号或引号包裹
  for (let i = 0; i < 3; i++) {
    const trimmed = result.trim()
    const unquoted = trimmed
      .replace(/^`+/, '')
      .replace(/`+$/, '')
      .replace(/^"+|"+$/g, '')
      .replace(/^'+|'+$/g, '')
      .trim()
    if (unquoted === result) break
    result = unquoted
  }

  // Markdown 链接/图片语法：只取括号里的地址
  const markdown = result.match(/!?\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/)
  if (markdown) return markdown[1]

  return result
}

/**
 * 判断是否为 HTTP(S) URL
 */
function isHttpUrl(url: string): boolean {
  return url.startsWith('http://') || url.startsWith('https://')
}

/**
 * 将图片 URL 获取为 data URL（用于处理 API 返回的 HTTP 图片链接）
 *
 * 走 `readImageBlob` 同一条链路：API 返回的图往往落在中转站自己的 CDN 上，
 * 渲染进程 fetch 一样会撞 CORS（以前失败后是静默 `continue`，表现为「生成成功但没图」）。
 *
 * @param url - 图片 HTTP URL
 * @returns data URL
 */
async function fetchImageAsDataUrl(url: string): Promise<string> {
  const blob = await readImageBlob(url)
  const base64 = await blobToBase64(blob)
  return base64ToDataUrl(base64, blob.type || 'image/png')
}

/**
 * 构建请求头（仅 Authorization，targetUrl 已包含完整路径）
 * @param apiKey - API Key
 * @returns 请求头对象
 */
function createHeaders(apiKey: string): Record<string, string> {
  return {
    Authorization: `Bearer ${apiKey}`,
  }
}

/**
 * 拼接目标完整 URL
 * @param baseUrl - 基础 URL（站点根、版本段 https://host/v1、整段接口地址都接受）
 * @param path - API 路径（如 /v1/images/generations）
 * @returns 完整 URL
 *
 * 归一规则见 `apiUrl.ts`：用户按设置页提示填到版本段时，直接拼会变成 /v1/v1/…（实测 404）
 */
function buildTargetUrl(baseUrl: string | undefined, path: string): string {
  return buildApiUrl(baseUrl, path)
}

/**
 * 是否官方 OpenAI / Azure 地址。
 *
 * 官方 gpt-image 系列固定返回 Base64，且不认 `response_format` 参数
 * （传了可能直接 400），所以只对中转站或非 gpt-image 模型下发该字段。
 */
function isOfficialOpenAIHost(baseUrl?: string): boolean {
  if (!baseUrl?.trim()) return true
  try {
    const host = new URL(baseUrl).hostname.toLowerCase()
    return host === 'api.openai.com' || host.endsWith('.openai.com') || host.endsWith('.openai.azure.com')
  } catch {
    return false
  }
}

/**
 * 解析 OpenAI Images API 响应
 * 处理 b64_json 和 url 两种返回格式
 * @param payload - API 响应数据
 * @returns 解析后的结果
 */
async function parseApiResponse(payload: ImageApiResponse): Promise<OpenAITaskResult> {
  const data = payload.data
  if (!Array.isArray(data) || data.length === 0) {
    return {
      success: false,
      images: [],
      revisedPrompts: [],
      error: '接口未返回图片数据',
    }
  }

  const images: string[] = []
  const revisedPrompts: string[] = []
  const failures: string[] = []

  for (const item of data) {
    // 优先使用 b64_json（部分中转站也会给它裹反引号）
    const b64 = normalizeImagePayloadValue(item.b64_json)
    if (b64) {
      images.push(base64ToDataUrl(b64))
      revisedPrompts.push(item.revised_prompt || '')
      continue
    }
    // 其次使用 url（去掉反引号等脏字符后再判断）
    const imageUrl = normalizeImagePayloadValue(item.url)
    if (isHttpUrl(imageUrl)) {
      try {
        const dataUrl = await fetchImageAsDataUrl(imageUrl)
        images.push(dataUrl)
        revisedPrompts.push(item.revised_prompt || '')
      } catch (error) {
        // URL 获取失败，记录原因：最终报错时能区分「没返回图」和「有图但下载失败」
        failures.push(error instanceof Error ? error.message : String(error))
        console.warn('获取返回图片 URL 失败:', imageUrl)
      }
      continue
    }
    // data URL
    if (imageUrl.startsWith('data:')) {
      images.push(imageUrl)
      revisedPrompts.push(item.revised_prompt || '')
    }
  }

  if (images.length === 0) {
    return {
      success: false,
      images: [],
      revisedPrompts: [],
      error: failures.length > 0
        ? `接口已返回图片链接，但读取失败：${failures[0]}`
        : '接口未返回可识别的图片数据',
    }
  }

  return {
    success: true,
    images,
    revisedPrompts,
    actualParams: {
      size: data[0]?.size,
      quality: data[0]?.quality,
      output_format: data[0]?.output_format,
      revisedPrompt: data[0]?.revised_prompt || undefined,
    },
    // 原始响应里的 b64_json 会被脱敏成占位文字，避免把几 MB 的 base64 写进历史
    raw: sanitizeRawResponse(payload),
  }
}

export const openaiImageService = {
  /**
   * 使用标准 OpenAI Images API 生图（同步）
   * 无参考图时调用 /v1/images/generations
   * 有参考图时调用 /v1/images/edits（multipart 上传）
   *
   * @param apiKey - API Key
   * @param options - 生图参数
   * @returns 生图结果（包含图片 data URL 列表）
   */
  async generate(
    apiKey: string,
    options: OpenAIGenerateOptions
  ): Promise<OpenAITaskResult> {
    const {
      model,
      prompt,
      images = [],
      size,
      quality,
      extraParams,
      baseUrl,
      signal,
      log,
    } = options

    const outputFormat = extraParams?.outputFormat || 'png'
    const n = extraParams?.n || 1
    const moderation = extraParams?.moderation || 'auto'
    const outputCompression = extraParams?.outputCompression
    const compatibleMode = extraParams?.compatibleMode || false
    // 官方 Images API 的 response_format 是顶层字段，默认直接要 Base64；
    // 官方 gpt-image 系列本身固定返回 Base64，传了反而可能 400，这里跳过。
    const supportsResponseFormat = !(isOfficialOpenAIHost(baseUrl) && /^gpt-image/i.test(model))
    const responseFormat: 'url' | 'b64_json' | undefined = supportsResponseFormat
      ? extraParams?.responseFormat ?? 'b64_json'
      : undefined

    try {
      if (images.length === 0) {
        // 无参考图：使用 /v1/images/generations
        return await this.generateTextOnly({
          apiKey,
          model,
          prompt,
          size,
          quality,
          outputFormat,
          n,
          moderation,
          outputCompression,
          responseFormat,
          baseUrl,
          signal,
          log,
        })
      }

      if (compatibleMode) {
        // 兼容模式：JSON body 传 URL（适用于中转站）
        return await this.generateWithCompatibleMode({
          apiKey,
          model,
          prompt,
          images,
          size,
          quality,
          outputFormat,
          n,
          moderation,
          outputCompression,
          responseFormat,
          baseUrl,
          signal,
          log,
        })
      }

      // 标准模式：multipart 上传参考图到 /v1/images/edits
      return await this.generateWithEdit({
        apiKey,
        model,
        prompt,
        images,
        size,
        quality,
        outputFormat,
        n,
        moderation,
        outputCompression,
        responseFormat,
        baseUrl,
        signal,
        log,
      })
    } catch (error) {
      return {
        success: false,
        images: [],
        revisedPrompts: [],
        error: error instanceof Error ? error.message : '未知错误',
      }
    }
  },

  /**
   * 纯文字生图：POST /v1/images/generations
   * 通过 IPC 代理转发 JSON 请求
   * @private
   */
  async generateTextOnly(params: {
    apiKey: string
    model: string
    prompt: string
    size?: string
    quality?: string
    outputFormat: string
    n: number
    moderation: string
    outputCompression?: number
    responseFormat?: 'url' | 'b64_json'
    baseUrl?: string
    signal?: AbortSignal
    log?: ImageRequestLogSink
  }): Promise<OpenAITaskResult> {
    const {
      apiKey, model, prompt, size, quality,
      outputFormat, n, moderation, outputCompression, responseFormat, baseUrl, signal, log,
    } = params

    signal?.throwIfAborted()
    const targetUrl = buildTargetUrl(baseUrl, '/v1/images/generations')

    const body: Record<string, unknown> = {
      model,
      prompt,
      n,
      output_format: outputFormat,
      moderation,
    }
    if (responseFormat) body.response_format = responseFormat
    if (size) body.size = size
    if (quality) body.quality = quality
    if (outputFormat !== 'png' && outputCompression != null) {
      body.output_compression = outputCompression
    }

    const startedAt = Date.now()
    let response: Awaited<ReturnType<typeof comicProxy.proxy>>
    try {
      response = await comicProxy.proxy({
        method: 'POST',
        targetUrl,
        headers: createHeaders(apiKey),
        body: JSON.stringify(body),
      })
    } catch (error) {
      log?.recordExchange({
        method: 'POST',
        url: targetUrl,
        requestHeaders: createHeaders(apiKey),
        requestBody: body,
        startedAt,
        error: error instanceof Error ? error.message : '请求失败',
      })
      throw error
    }

    log?.recordExchange({
      method: 'POST',
      url: targetUrl,
      requestHeaders: createHeaders(apiKey),
      requestBody: body,
      status: response.status,
      responseBody: response.data,
      startedAt,
    })

    if (response.status < 200 || response.status >= 300) {
      const errorText = typeof response.data === 'string'
        ? response.data
        : JSON.stringify(response.data || '')
      throw new Error(
        `OpenAI API 错误 (${response.status}): ${this.extractErrorMessage(errorText)}`
      )
    }

    signal?.throwIfAborted()
    const payload: ImageApiResponse = response.data as ImageApiResponse
    return parseApiResponse(payload)
  },

  /**
   * 参考图编辑：POST /v1/images/edits（multipart/form-data）
   * 标准 OpenAI 模式，将参考图转为 PNG 后通过 IPC 代理上传
   * @private
   */
  async generateWithEdit(params: {
    apiKey: string
    model: string
    prompt: string
    images: string[]
    size?: string
    quality?: string
    outputFormat: string
    n: number
    moderation: string
    outputCompression?: number
    responseFormat?: 'url' | 'b64_json'
    baseUrl?: string
    signal?: AbortSignal
    log?: ImageRequestLogSink
  }): Promise<OpenAITaskResult> {
    const {
      apiKey, model, prompt, images, size, quality,
      outputFormat, n, moderation, outputCompression, responseFormat, baseUrl, signal, log,
    } = params

    signal?.throwIfAborted()
    const targetUrl = buildTargetUrl(baseUrl, '/v1/images/edits')

    // 构建文本字段
    const fields: Record<string, string> = {
      model,
      prompt,
      output_format: outputFormat,
      n: String(n),
      moderation,
    }
    // edits 是 multipart，response_format 作为同名表单字段传递
    if (responseFormat) fields.response_format = responseFormat
    if (size) fields.size = size
    if (quality) fields.quality = quality
    if (outputFormat !== 'png' && outputCompression != null) {
      fields.output_compression = String(outputCompression)
    }

    // 将参考图 URL 转为 PNG Blob 再转 base64
    const files: Array<{ field: string; filename: string; base64: string; mimetype: string }> = []
    for (let i = 0; i < images.length; i++) {
      try {
        const blob = await urlToPngBlob(images[i])
        const base64 = await blobToBase64(blob)
        files.push({
          field: 'image[]',
          filename: `reference_${i}.png`,
          base64,
          mimetype: 'image/png',
        })
      } catch (err) {
        const detail = err instanceof Error ? err.message : '未知错误'
        // 带上来源（host / 体积）：只报一句 "Failed to fetch" 等于没线索
        throw new Error(
          `参考图 ${i + 1} 转换失败，已停止生成：${detail}（来源：${describeImageSource(images[i])}）`
        )
      }
    }

    const startedAt = Date.now()
    const logBody = {
      multipart: true,
      fields,
      files: files.map(file => ({
        field: file.field,
        filename: file.filename,
        mimetype: file.mimetype,
        bytes: Math.round((file.base64.length * 3) / 4),
      })),
    }
    let response: Awaited<ReturnType<typeof comicProxy.proxy>>
    try {
      response = await comicProxy.proxy({
        method: 'POST',
        targetUrl,
        headers: createHeaders(apiKey),
        formData: { fields, files },
      })
    } catch (error) {
      log?.recordExchange({
        method: 'POST',
        url: targetUrl,
        requestHeaders: createHeaders(apiKey),
        requestBody: logBody,
        startedAt,
        error: error instanceof Error ? error.message : '请求失败',
      })
      throw error
    }

    log?.recordExchange({
      method: 'POST',
      url: targetUrl,
      requestHeaders: createHeaders(apiKey),
      requestBody: logBody,
      status: response.status,
      responseBody: response.data,
      startedAt,
    })

    if (response.status < 200 || response.status >= 300) {
      const errorText = typeof response.data === 'string'
        ? response.data
        : JSON.stringify(response.data || '')
      throw new Error(
        `OpenAI API 错误 (${response.status}): ${this.extractErrorMessage(errorText)}`
      )
    }

    signal?.throwIfAborted()
    const payload: ImageApiResponse = response.data as ImageApiResponse
    return parseApiResponse(payload)
  },

  /**
   * 兼容模式：POST /v1/images/generations（JSON body 传 URL）
   * 适用于支持 image 字段的中转站（如 New API、duomiapi 等）
   * @private
   */
  async generateWithCompatibleMode(params: {
    apiKey: string
    model: string
    prompt: string
    images: string[]
    size?: string
    quality?: string
    outputFormat: string
    n: number
    moderation: string
    outputCompression?: number
    responseFormat?: 'url' | 'b64_json'
    baseUrl?: string
    signal?: AbortSignal
    log?: ImageRequestLogSink
  }): Promise<OpenAITaskResult> {
    const {
      apiKey, model, prompt, images, size, quality,
      outputFormat, n, moderation, outputCompression, responseFormat, baseUrl, signal, log,
    } = params

    signal?.throwIfAborted()
    const targetUrl = buildTargetUrl(baseUrl, '/v1/images/generations')

    const body: Record<string, unknown> = {
      model,
      prompt,
      image: images, // 兼容中转站的 image 字段
      n,
      output_format: outputFormat,
      moderation,
    }
    if (responseFormat) body.response_format = responseFormat
    if (size) body.size = size
    if (quality) body.quality = quality
    if (outputFormat !== 'png' && outputCompression != null) {
      body.output_compression = outputCompression
    }

    const startedAt = Date.now()
    let response: Awaited<ReturnType<typeof comicProxy.proxy>>
    try {
      response = await comicProxy.proxy({
        method: 'POST',
        targetUrl,
        headers: createHeaders(apiKey),
        body: JSON.stringify(body),
      })
    } catch (error) {
      log?.recordExchange({
        method: 'POST',
        url: targetUrl,
        requestHeaders: createHeaders(apiKey),
        requestBody: body,
        startedAt,
        error: error instanceof Error ? error.message : '请求失败',
      })
      throw error
    }

    log?.recordExchange({
      method: 'POST',
      url: targetUrl,
      requestHeaders: createHeaders(apiKey),
      requestBody: body,
      status: response.status,
      responseBody: response.data,
      startedAt,
    })

    if (response.status < 200 || response.status >= 300) {
      const errorText = typeof response.data === 'string'
        ? response.data
        : JSON.stringify(response.data || '')
      const detail = this.extractErrorMessage(errorText)
      // 带了参考图却被拒：多半是网关不支持 image 字段，别让用户对着英文猜
      const hint = images.length > 0 ? explainCompatibleModeError(detail) : null
      throw new Error(
        hint
          ? `OpenAI API 错误 (${response.status})：${hint}（原始信息：${detail}）`
          : `OpenAI API 错误 (${response.status}): ${detail}`
      )
    }

    signal?.throwIfAborted()
    const payload: ImageApiResponse = response.data as ImageApiResponse
    const result = await parseApiResponse(payload)
    // 成功也要提醒：兼容模式没有任何回执能证明网关认了 image 字段
    if (result.success && images.length > 0) {
      result.warning = buildCompatibleModeWarning(images.length)
    }
    return result
  },

  /**
   * 从错误响应文本中提取错误信息
   * @param errorText - 错误响应文本（JSON 或纯文本）
   * @returns 错误信息字符串
   */
  extractErrorMessage(errorText: string): string {
    try {
      const errorJson = JSON.parse(errorText)
      return errorJson?.error?.message || errorText || '未知错误'
    } catch {
      return errorText || '未知错误'
    }
  },
}
