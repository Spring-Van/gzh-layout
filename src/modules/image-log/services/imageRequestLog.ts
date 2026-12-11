/**
 * 绘图请求日志：脱敏、上下文记录与持久化仓储。
 *
 * 设计要点：
 * - provider 只负责交出真实 HTTP 往来，编号/状态/落盘都在这里统一处理；
 * - 参考图可能是 data URL（几 MB base64），一律只存占位描述；
 * - 写日志是 fire-and-forget，任何异常都吞掉，绝不影响生图主流程；
 * - Electron 下走主进程落盘，浏览器调试回退 localStorage（上限 200 条）。
 */
import { v4 as uuidv4 } from 'uuid'
import { sanitizeRawResponse } from '@/modules/comic/services/rawResponse'
import type {
  ImageReferenceDescriptor,
  ImageRequestExchange,
  ImageRequestFinishResult,
  ImageRequestLog,
  ImageRequestLogListResult,
  ImageRequestLogQuery,
  ImageRequestLogSink,
  ImageRequestLogSummary,
  ImageRequestMeta,
  ImageRequestModelSnapshot,
  ImageRequestSnapshot,
} from '../types'

/** 单条日志最多保留的 HTTP 往来（长任务轮询可能上百次） */
const MAX_EXCHANGES = 30

/** 提示词入库上限：保留排查所需的完整度，但不让单条日志无限膨胀 */
const MAX_PROMPT_LENGTH = 8_000

/** 单个请求/响应体入库上限（字符） */
const MAX_BODY_LENGTH = 8 * 1024

/** 浏览器回退存储的条数上限 */
const FALLBACK_MAX_RECORDS = 200

const FALLBACK_STORAGE_KEY = 'image-request-logs-fallback'

/** 记录入口层传入的初始化信息 */
export interface CreateImageRequestLogInit {
  meta?: ImageRequestMeta
  model: ImageRequestModelSnapshot
  request: {
    prompt: string
    aspectRatio?: string
    resolution?: string
    quality?: string
    size?: ImageRequestSnapshot['size']
    referenceImages?: string[]
    note?: string
  }
}

/** 一次请求的日志句柄：入口层用它结束记录，provider 用 recordExchange 写往来 */
export interface ImageRequestLogHandle extends ImageRequestLogSink {
  readonly id: string
  setTaskId(taskId: string): void
  finish(result: ImageRequestFinishResult): void
  fail(error: string, extra?: Partial<ImageRequestFinishResult>): void
  cancel(): void
}

// ===== 脱敏 =====

const SENSITIVE_HEADER_RE = /(authorization|api[-_]?key|cookie|token|secret)/i

function formatBytes(bytes: number): string {
  if (!bytes) return '大小未知'
  if (bytes < 1024) return `${bytes}B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`
}

/** data URL 的 base64 负载估算（base64 约为原文的 4/3） */
function estimateDataUrlBytes(value: string): number {
  const comma = value.indexOf(',')
  const payload = comma >= 0 ? value.slice(comma + 1) : value
  return Math.round((payload.length * 3) / 4)
}

/** 参考图 / 成图地址的展示形态：data URL 只保留体积占位 */
export function sanitizeImageUrl(url: string): string {
  if (!url) return ''
  if (!url.startsWith('data:')) return url
  return `<base64 图片，约 ${formatBytes(estimateDataUrlBytes(url))}>`
}

/** 把参考图压成可读描述，绝不保存 base64 原文 */
export function describeReferenceImages(urls: string[] = []): ImageReferenceDescriptor[] {
  return urls.map((url) => {
    if (!url) return { kind: 'other', preview: '空地址', bytes: 0 }
    if (url.startsWith('data:')) {
      const bytes = estimateDataUrlBytes(url)
      return { kind: 'data', preview: `本地 base64，约 ${formatBytes(bytes)}`, bytes }
    }
    if (url.startsWith('app-image://')) return { kind: 'app-image', preview: url, bytes: 0 }
    if (/^https?:\/\//i.test(url)) return { kind: 'http', preview: url, bytes: 0 }
    return { kind: 'other', preview: url.slice(0, 200), bytes: 0 }
  })
}

/** HeadersInit → 普通对象，并对敏感头打码 */
export function sanitizeHeaders(headers?: HeadersInit): Record<string, string> | undefined {
  if (!headers) return undefined
  const record: Record<string, string> = {}
  if (typeof Headers !== 'undefined' && headers instanceof Headers) {
    headers.forEach((value, key) => {
      record[key] = SENSITIVE_HEADER_RE.test(key) ? '***' : value
    })
    return record
  }
  if (Array.isArray(headers)) {
    for (const [key, value] of headers) {
      record[key] = SENSITIVE_HEADER_RE.test(key) ? '***' : value
    }
    return record
  }
  for (const [key, value] of Object.entries(headers as Record<string, string>)) {
    record[key] = SENSITIVE_HEADER_RE.test(key) ? '***' : value
  }
  return record
}

/** 请求/响应体：字符串先尝试按 JSON 解析，再统一走脱敏与限长 */
export function sanitizeBody(body: unknown): unknown {
  if (body === undefined || body === null || body === '') return undefined
  if (typeof body === 'string') {
    const text = body.trim()
    if (text) {
      try {
        return sanitizeRawResponse(JSON.parse(text), MAX_BODY_LENGTH)
      } catch {
        // 非 JSON（HTML 错误页 / 纯文本）也走同一套脱敏与截断
        return sanitizeRawResponse(text, MAX_BODY_LENGTH)
      }
    }
    return undefined
  }
  return sanitizeRawResponse(body, MAX_BODY_LENGTH)
}

/**
 * 列表「尺寸 / 质量」列的尺寸文案。
 *
 * 只有生图工作台 / 封面会把规整后的尺寸快照（`size.label`）传进入口，
 * 分镜 / 资产 / 短篇页面 / 任务恢复只传比例 + 分辨率 —— 直接用 `size.label`
 * 会让这些来源在列表里显示成「—」，所以这里按「快照 → 比例 · 分辨率」兜底。
 */
export function formatSizeLabel(
  sizeLabel?: string,
  aspectRatio?: string,
  resolution?: string
): string | undefined {
  if (sizeLabel) return sizeLabel
  const parts = [aspectRatio?.trim(), resolution?.trim()].filter(Boolean)
  return parts.length > 0 ? parts.join(' · ') : undefined
}

/** 一条完整记录 → 列表摘要 */
export function toRequestLogSummary(record: ImageRequestLog): ImageRequestLogSummary {
  return {
    id: record.id,
    createdAt: record.createdAt,
    finishedAt: record.finishedAt,
    durationMs: record.durationMs,
    source: record.source,
    projectId: record.projectId,
    projectName: record.projectName,
    modelName: record.model.name,
    model: record.model.model,
    apiSource: record.model.apiSource,
    status: record.status,
    error: record.error,
    taskId: record.taskId,
    promptBrief: record.request.prompt.replace(/\s+/g, ' ').slice(0, 160),
    sizeLabel: formatSizeLabel(record.request.size?.label, record.request.aspectRatio, record.request.resolution),
    quality: record.request.quality,
    exchangeCount: record.exchangeCount ?? record.exchanges.length,
  }
}

/** 判断是否命中列表筛选条件（浏览器回退实现，与主进程保持一致） */
function matchesQuery(record: ImageRequestLog, query: ImageRequestLogQuery): boolean {
  if (query.status && record.status !== query.status) return false
  if (query.source && record.source !== query.source) return false
  if (query.apiSource && record.model.apiSource !== query.apiSource) return false
  if (query.from && record.createdAt < query.from) return false
  if (query.to && record.createdAt > query.to) return false
  const keyword = query.keyword?.trim().toLowerCase()
  if (!keyword) return true
  return [record.id, record.request.prompt, record.model.name, record.model.model, record.taskId, record.projectName]
    .filter(Boolean)
    .some(value => String(value).toLowerCase().includes(keyword))
}

// ===== 仓储 =====

function getBridge() {
  if (typeof window === 'undefined') return undefined
  return window.electronAPI?.imageRequestLog
}

function loadFallbackRecords(): ImageRequestLog[] {
  try {
    const raw = localStorage.getItem(FALLBACK_STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? (parsed as ImageRequestLog[]) : []
  } catch {
    return []
  }
}

function saveFallbackRecords(records: ImageRequestLog[]): void {
  try {
    localStorage.setItem(FALLBACK_STORAGE_KEY, JSON.stringify(records.slice(0, FALLBACK_MAX_RECORDS)))
  } catch {
    // 容量超限（base64 已脱敏，一般不会）时直接放弃这条日志
  }
}

/** 日志读写入口：优先 Electron 主进程，其次 localStorage */
export const imageRequestLogRepository = {
  async append(record: ImageRequestLog): Promise<void> {
    const bridge = getBridge()
    if (bridge) {
      await bridge.append(record)
      return
    }
    saveFallbackRecords([record, ...loadFallbackRecords().filter(item => item.id !== record.id)])
  },

  async update(record: ImageRequestLog): Promise<void> {
    const bridge = getBridge()
    if (bridge) {
      await bridge.update(record)
      return
    }
    saveFallbackRecords([record, ...loadFallbackRecords().filter(item => item.id !== record.id)])
  },

  async list(query: ImageRequestLogQuery = {}): Promise<ImageRequestLogListResult> {
    const bridge = getBridge()
    if (bridge) return bridge.list(query)
    const filtered = loadFallbackRecords()
      .filter(record => matchesQuery(record, query))
      .sort((a, b) => b.createdAt - a.createdAt)
    const offset = query.offset ?? 0
    const limit = query.limit ?? 50
    return {
      items: filtered.slice(offset, offset + limit).map(toRequestLogSummary),
      total: filtered.length,
    }
  },

  async get(id: string): Promise<ImageRequestLog | null> {
    const bridge = getBridge()
    if (bridge) return bridge.get(id)
    return loadFallbackRecords().find(record => record.id === id) ?? null
  },

  async remove(id: string): Promise<void> {
    const bridge = getBridge()
    if (bridge) {
      await bridge.remove(id)
      return
    }
    saveFallbackRecords(loadFallbackRecords().filter(record => record.id !== id))
  },

  async clear(): Promise<void> {
    const bridge = getBridge()
    if (bridge) {
      await bridge.clear()
      return
    }
    saveFallbackRecords([])
  },
}

// ===== 上下文 =====

/**
 * 创建一条绘图请求日志。
 *
 * 入口层调用后拿到句柄：provider 在每次 HTTP 往来后 `recordExchange`，
 * 入口层结束时 `finish` / `fail` / `cancel`。每次调用创建独立实例，天然并发安全。
 */
export function createImageRequestLog(init: CreateImageRequestLogInit): ImageRequestLogHandle {
  const { meta, model, request } = init
  const createdAt = Date.now()

  const record: ImageRequestLog = {
    id: uuidv4(),
    createdAt,
    source: meta?.source ?? 'unknown',
    projectId: meta?.projectId,
    projectName: meta?.projectName,
    model: { ...model },
    request: {
      prompt: request.prompt.slice(0, MAX_PROMPT_LENGTH),
      aspectRatio: request.aspectRatio,
      resolution: request.resolution,
      quality: request.quality,
      size: request.size,
      referenceImages: describeReferenceImages(request.referenceImages),
      note: request.note,
    },
    exchanges: [],
    exchangeCount: 0,
    status: 'running',
  }

  let settled = false
  let taskId = record.taskId

  /** 更新落盘：主进程/本地仓储都异步写，失败不影响主流程 */
  const persistUpdate = () => {
    const snapshot = JSON.parse(JSON.stringify(record)) as ImageRequestLog
    void imageRequestLogRepository.update(snapshot).catch(() => undefined)
  }

  // 先落一条 running 的概要：请求卡住时列表里也能看到
  void imageRequestLogRepository.append(JSON.parse(JSON.stringify(record)) as ImageRequestLog).catch(() => undefined)

  const settle = (result: ImageRequestFinishResult) => {
    if (settled) return
    settled = true
    record.status = result.status
    record.finishedAt = Date.now()
    record.durationMs = result.durationMs ?? record.finishedAt - createdAt
    record.error = result.error
    record.taskId = result.taskId ?? taskId
    record.imageUrls = result.imageUrls
    record.actualParams = result.actualParams
    record.warning = result.warning
    persistUpdate()
  }

  return {
    id: record.id,

    recordExchange(input) {
      record.exchangeCount = (record.exchangeCount ?? 0) + 1
      if (record.exchanges.length >= MAX_EXCHANGES) return
      const exchange: ImageRequestExchange = {
        seq: record.exchanges.length + 1,
        method: input.method.toUpperCase(),
        url: input.url,
        requestHeaders: sanitizeHeaders(input.requestHeaders),
        requestBody: sanitizeBody(input.requestBody),
        status: input.status,
        responseBody: sanitizeBody(input.responseBody),
        startedAt: input.startedAt,
        durationMs: input.durationMs ?? Date.now() - input.startedAt,
        error: input.error,
      }
      record.exchanges.push(exchange)
    },

    setTaskId(value) {
      taskId = value
      record.taskId = value
    },

    finish(result) {
      settle(result)
    },

    fail(error, extra) {
      settle({ ...extra, status: 'failed', error })
    },

    cancel() {
      settle({ status: 'cancelled', error: '已取消' })
    },
  }
}
