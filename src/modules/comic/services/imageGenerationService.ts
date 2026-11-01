import type { ImageActualParams, ModelConfig, OpenAIImageParams } from '@comic/types'
import type { ResolvedSize } from '@/shared/image/sizeMath'
import { resolveModelInputImages } from '@/shared/image/imageUrl'
import { grsaiService } from './grsaiService'
import { duomiService } from './duomiService'
import { openaiImageService } from './openaiImageService'
import { agnesImageService } from './agnesImageService'
import { sanitizeRawResponse } from './rawResponse'

export interface GenerateResult {
  success: boolean
  imageUrl?: string
  imageUrls?: string[]
  error?: string
  taskId?: string
  /** 接口实际生效的参数（尺寸、质量、改写后的提示词等） */
  actualParams?: ImageActualParams
  /** 接口原始响应（已脱敏，可直接写入历史） */
  rawResponse?: unknown
  /** 本次请求总耗时（毫秒），由 generateWithModel 统一计时 */
  durationMs?: number
  /** 成功但结论可能不可靠时的软提示（不阻断），如兼容模式下的参考图是否被识别 */
  warning?: string
}

/** 从 grsai 任务结果中提取 GenerateResult */
const extractGrsaiResult = (result: Awaited<ReturnType<typeof grsaiService.waitForCompletion>>): GenerateResult => {
  const actualParams: ImageActualParams = {
    status: result.status,
    progress: result.progress,
    imageCount: result.results?.length,
    taskId: result.taskId
  }
  if (result.results && result.results.length > 0) {
    return {
      success: true,
      imageUrl: result.results[0].url,
      imageUrls: result.results.map(r => r.url),
      taskId: result.taskId,
      actualParams,
      rawResponse: sanitizeRawResponse(result.raw)
    }
  }
  return {
    success: false,
    error: result.error || '生成失败',
    taskId: result.taskId,
    actualParams,
    rawResponse: sanitizeRawResponse(result.raw)
  }
}

export const imageGenerationService = {
  /**
   * 基于模型配置生图（页面生成模式）
   * 根据模型的 apiSource 字段选择生图服务
   */
  async generateWithModel(
    modelConfig: ModelConfig,
    prompt: string,
    imageUrls: string[],
    aspectRatio: string,
    resolution: string,
    quality: string,
    onProgress?: (progress: number, status: string) => void,
    onTaskCreated?: (taskId: string) => void,
    signal?: AbortSignal,
    size?: ResolvedSize
  ): Promise<GenerateResult> {
    if (!modelConfig.apiKey) return { success: false, error: '请先在系统设置中配置模型的 API Key' }
    if (signal?.aborted) return { success: false, error: '已取消' }

    const apiSource = modelConfig.apiSource || 'grsai'
    const startedAt = Date.now()

    try {
      // 参考图统一在入口归一化：图片外置后字段里存的是 app-image:// 私有协议，
      // 而 grsai / duomi / agnes / openai 四个服务都是把参考图**原样塞进请求体**，
      // 不在这里还原就会让第三方拿到取不到的本地协议 → 出图静默丢参考。
      // ⚠️ 这里**不做任何自动上传/压缩**：参考图用「本地」还是「云端」由用户在界面上选
      // （本地 = base64 直发，云端 = 先传图床拿链接），服务层不能替用户决定把图外传。
      const inputImages = await resolveModelInputImages(imageUrls)
      let result: GenerateResult
      if (apiSource === 'duomi') {
        result = await this.generateWithDuomiModel(modelConfig, prompt, inputImages, aspectRatio, quality, onProgress, onTaskCreated, signal, size)
      } else if (apiSource === 'agnes') {
        result = await this.generateWithAgnesModel(modelConfig, prompt, inputImages, aspectRatio, resolution, onProgress, signal, size)
      } else if (apiSource === 'openai') {
        result = await this.generateWithOpenAIModel(modelConfig, prompt, inputImages, aspectRatio, resolution, quality, onProgress, signal, size)
      } else {
        result = await this.generateWithGrsaiModel(modelConfig, prompt, inputImages, aspectRatio, resolution, quality, onProgress, onTaskCreated, signal, size)
      }
      return { ...result, durationMs: Date.now() - startedAt }
    } catch (error) {
      const message = signal?.aborted
        ? '已取消'
        : error instanceof Error ? error.message : '未知错误'
      return { success: false, error: message, durationMs: Date.now() - startedAt }
    }
  },

  /**
   * 查询任务状态并等待完成（页面恢复时使用）
   * @param taskId 任务ID
   * @param maxAttempts 最大轮询次数，默认 30
   * @param interval 轮询间隔（毫秒），默认 3000
   */
  async waitForTaskCompletion(
    modelConfig: ModelConfig,
    taskId: string,
    onProgress?: (progress: number, status: string) => void,
    maxAttempts = 120,
    interval = 5000,
    signal?: AbortSignal
  ): Promise<GenerateResult> {
    if (!modelConfig.apiKey) return { success: false, error: '请先在系统设置中配置模型的 API Key' }

    const apiSource = modelConfig.apiSource || 'grsai'

    try {
      if (apiSource === 'openai') {
        // OpenAI 是同步接口，不支持任务恢复
        return { success: false, error: 'OpenAI 类型为同步接口，不支持任务恢复，请重新生成', taskId }
      } else if (apiSource === 'agnes') {
        // Agnes generations 是同步接口，不会返回可轮询的 taskId。
        return { success: false, error: 'Agnes 类型为同步接口，不支持任务恢复，请重新生成', taskId }
      } else if (apiSource === 'duomi') {
        const result = await duomiService.waitForCompletion(
          modelConfig.apiKey,
          taskId,
          modelConfig.baseUrl,
          onProgress,
          maxAttempts,
          interval,
          signal
        )
        return result.imageUrl
          ? { success: true, imageUrl: result.imageUrl, taskId }
          : { success: false, error: result.error || '查询失败', taskId }
      } else {
        const result = await grsaiService.waitForCompletion(
          modelConfig.apiKey,
          taskId,
          modelConfig.baseUrl,
          onProgress,
          maxAttempts,
          interval,
          signal
        )
        return extractGrsaiResult(result)
      }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : '查询失败', taskId }
    }
  },

  /**
   * 使用 grsai 统一接口生图（基于 ModelConfig）
   * 新接口不再区分 nano-banana / gpt-image-2，统一走 /v1/api/generate
   */
  async generateWithGrsaiModel(
    modelConfig: ModelConfig,
    prompt: string,
    imageUrls: string[],
    aspectRatio: string,
    resolution: string,
    quality: string,
    onProgress?: (progress: number, status: string) => void,
    onTaskCreated?: (taskId: string) => void,
    signal?: AbortSignal,
    size?: ResolvedSize
  ): Promise<GenerateResult> {
    const model = modelConfig.model || 'nano-banana-2'
    // 自定义宽高时比例由宽高反推；auto 模式不传预设，让服务端按默认处理
    const requestRatio = size?.ratio || aspectRatio
    const requestPreset = size && size.mode !== 'auto' ? size.preset : undefined

    const createResult = await grsaiService.generate(modelConfig.apiKey, {
      model,
      prompt,
      images: imageUrls,
      aspectRatio: requestRatio || undefined,
      imageSize: requestPreset || (size?.mode === 'auto' ? undefined : resolution) || undefined,
      quality: quality || undefined,
      baseUrl: modelConfig.baseUrl,
      signal
    })

    if (!createResult.taskId) return { success: false, error: '创建任务失败，未获取到 taskId' }

    // 通知调用者 taskId 已创建
    onTaskCreated?.(createResult.taskId)

    onProgress?.(0, 'submitting')

    const result = await grsaiService.waitForCompletion(
      modelConfig.apiKey, createResult.taskId, modelConfig.baseUrl,
      (progress, status) => onProgress?.(progress, status),
      120,
      5000,
      signal
    )

    return extractGrsaiResult(result)
  },

  /**
   * 使用 duomi API 生图（基于 ModelConfig）
   * POST /v1/images/generations?async=true
   */
  async generateWithDuomiModel(
    modelConfig: ModelConfig,
    prompt: string,
    imageUrls: string[],
    aspectRatio: string,
    quality: string,
    onProgress?: (progress: number, status: string) => void,
    onTaskCreated?: (taskId: string) => void,
    signal?: AbortSignal,
    size?: ResolvedSize
  ): Promise<GenerateResult> {
    const model = modelConfig.model || 'gpt-image-2'
    // 自定义宽高直接发像素；按比例/自动仍发比例，避免中转站不认任意像素
    const requestSize = size?.mode === 'custom' && size.width && size.height
      ? `${size.width}x${size.height}`
      : size?.mode === 'auto'
        ? undefined
        : size?.ratio || aspectRatio

    const createResult = await duomiService.createTask(modelConfig.apiKey, {
      model,
      prompt,
      size: requestSize || undefined,
      image: imageUrls.length > 0 ? imageUrls : undefined,
      // 只做透传：quality 的合法枚举（low/medium/high）由 duomiService 归一，
      // 这里强转会把界面上填的 auto 原样发给服务端变成 400
      quality: quality || undefined,
      baseUrl: modelConfig.baseUrl,
      signal
    })

    if (!createResult.taskId) return { success: false, error: '创建任务失败，未获取到 taskId' }

    // 通知调用者 taskId 已创建
    onTaskCreated?.(createResult.taskId)

    onProgress?.(0, 'submitting')

    const result = await duomiService.waitForCompletion(
      modelConfig.apiKey, createResult.taskId, modelConfig.baseUrl,
      onProgress,
      120,
      5000,
      signal
    )

    const actualParams: ImageActualParams = {
      status: result.state,
      progress: result.progress,
      fileName: result.fileName,
      imageCount: result.imageUrl ? 1 : 0,
      taskId: createResult.taskId
    }

    return result.imageUrl
      // ⚠️ `imageUrls` 不能省：生图工作台（`useImageStudioStore.runTask`）判的是 imageUrls，
      // 只给 imageUrl 会被判成失败 —— 用户实报「后台生成成功了，界面提示生成失败」。
      ? {
        success: true,
        imageUrl: result.imageUrl,
        imageUrls: [result.imageUrl],
        taskId: createResult.taskId,
        actualParams,
        rawResponse: sanitizeRawResponse(result.raw)
      }
      // 任务已经是 succeeded 却没取到图片地址，说明解析层没读对结构，别笼统报「生成失败」
      : {
        success: false,
        error: result.error || '任务已完成，但未取到图片地址（返回结构可能与文档不符）',
        taskId: createResult.taskId,
        actualParams,
        rawResponse: sanitizeRawResponse(result.raw)
      }
  },

  /**
   * 使用 OpenAI Images API 生图（基于 ModelConfig）
   * 同步接口，直接返回图片，无需轮询
   */
  async generateWithOpenAIModel(
    modelConfig: ModelConfig,
    prompt: string,
    imageUrls: string[],
    aspectRatio: string,
    _resolution: string,
    quality: string,
    onProgress?: (progress: number, status: string) => void,
    signal?: AbortSignal,
    size?: ResolvedSize
  ): Promise<GenerateResult> {
    const model = modelConfig.model || 'gpt-image-2'

    // 解析 OpenAI 专属额外参数
    let extraParams: OpenAIImageParams | undefined
    if (modelConfig.openaiExtraParams) {
      try {
        extraParams = JSON.parse(modelConfig.openaiExtraParams)
      } catch {
        // 解析失败，使用默认值
      }
    }

    // OpenAI 官方只接受固定尺寸枚举，自定义宽高也先由比例映射到最近的合法尺寸
    const requestSize = mapAspectRatioToSize(size?.ratio || aspectRatio)

    onProgress?.(10, 'generating')

    const result = await openaiImageService.generate(modelConfig.apiKey, {
      model,
      prompt,
      images: imageUrls.length > 0 ? imageUrls : undefined,
      size: requestSize,
      quality: (quality as 'auto' | 'low' | 'medium' | 'high') || 'auto',
      extraParams,
      baseUrl: modelConfig.baseUrl,
      signal,
    })

    if (result.success && result.images.length > 0) {
      onProgress?.(100, 'completed')
      return {
        success: true,
        imageUrl: result.images[0],
        imageUrls: result.images,
        warning: result.warning,
        actualParams: {
          size: result.actualParams?.size ?? requestSize,
          quality: result.actualParams?.quality ?? quality,
          outputFormat: result.actualParams?.output_format,
          revisedPrompt: result.actualParams?.revisedPrompt,
          imageCount: result.images.length
        },
        rawResponse: result.raw
      }
    }

    return {
      success: false,
      error: result.error || '生成失败',
      actualParams: {
        size: requestSize,
        quality,
        imageCount: 0
      },
      rawResponse: result.raw
    }
  },

  /** 使用 Agnes Image generations API 生图（同步接口）。 */
  async generateWithAgnesModel(
    modelConfig: ModelConfig,
    prompt: string,
    imageUrls: string[],
    aspectRatio: string,
    resolution: string,
    onProgress?: (progress: number, status: string) => void,
    signal?: AbortSignal,
    size?: ResolvedSize
  ): Promise<GenerateResult> {
    onProgress?.(10, 'generating')
    // Agnes 只认 1K/2K/4K 预设 + 比例，自定义宽高折算成最接近的预设
    const requestPreset = size && size.mode !== 'auto' ? size.preset : undefined
    const requestRatio = size?.ratio || aspectRatio
    let responseFormat: 'url' | 'b64_json' = 'url'
    if (modelConfig.openaiExtraParams) {
      try {
        const params = JSON.parse(modelConfig.openaiExtraParams) as { responseFormat?: string }
        if (params.responseFormat === 'b64_json') responseFormat = 'b64_json'
      } catch {
        // 兼容历史配置，解析失败时使用 URL 默认值。
      }
    }
    const result = await agnesImageService.generate(modelConfig.apiKey, {
      model: modelConfig.model || 'agnes-image-2.5-flash',
      prompt,
      images: imageUrls.length ? imageUrls : undefined,
      size: requestPreset || (size?.mode === 'auto' ? undefined : resolution) || '1K',
      ratio: requestRatio || undefined,
      baseUrl: modelConfig.baseUrl,
      responseFormat,
      signal,
    })
    const actualParams: ImageActualParams = {
      revisedPrompt: result.actualParams?.revisedPrompt,
      imageCount: result.actualParams?.imageCount ?? result.images.length
    }
    if (result.success && result.images.length) {
      onProgress?.(100, 'completed')
      return {
        success: true,
        imageUrl: result.images[0],
        imageUrls: result.images,
        actualParams,
        rawResponse: result.raw
      }
    }
    return {
      success: false,
      error: result.error || '生成失败',
      actualParams,
      rawResponse: result.raw
    }
  }
}

/**
 * 将图片比例映射为 OpenAI Images API 的 size 参数
 * @param aspectRatio - 比例字符串，如 "1:1", "16:9", "3:4", "1728x2304"
 * @returns OpenAI size 参数
 */
function mapAspectRatioToSize(aspectRatio: string): string {
  // 如果已经是 WxH 格式（如 1728x2304），直接使用
  if (/^\d{2,4}x\d{2,4}$/.test(aspectRatio)) {
    return aspectRatio;
  }
  const ratioMap: Record<string, string> = {
    '1:1': '1024x1024',
    '16:9': '1536x1024',
    '9:16': '1024x1536',
    '4:3': '1536x1024',
    '3:4': '1024x1536',
    '3:2': '1536x1024',
    '2:3': '1024x1536',
    'auto': 'auto',
  }
  return ratioMap[aspectRatio] || 'auto'
}
