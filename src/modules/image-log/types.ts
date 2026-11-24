/**
 * 绘图请求日志类型。
 *
 * 一条记录 = 一次用户发起的生图（含异步任务的创建与全部轮询）。
 * 记录在渲染层完成脱敏后落盘，详情按需读取。
 */
import type { ImageActualParams } from '@comic/types'

/** 生图来源：用于在日志页按业务入口筛选 */
export type ImageRequestSource =
  | 'image-studio'
  | 'comic-asset'
  | 'comic-cover'
  | 'comic-storyboard'
  | 'comic-page'
  | 'comic-resume'
  | 'unknown'

/** 调用方写入的业务上下文 */
export interface ImageRequestMeta {
  source?: ImageRequestSource
  projectId?: string
  projectName?: string
}

/** 日志状态 */
export type ImageRequestStatus = 'running' | 'success' | 'failed' | 'cancelled'

/** 脱敏后的参考图描述（绝不保存 base64 原文） */
export interface ImageReferenceDescriptor {
  kind: 'data' | 'app-image' | 'http' | 'other'
  /** data URL 只保留「约 X MB」占位；链接保留原地址 */
  preview: string
  /** 原始字节数估算，0 表示未知 */
  bytes: number
}

/** 一次真实 HTTP 往来（创建任务 / 轮询结果） */
export interface ImageRequestExchange {
  seq: number
  method: string
  url: string
  /** Authorization 等敏感头已打码 */
  requestHeaders?: Record<string, string>
  /** base64 与超长串已替换为占位 */
  requestBody?: unknown
  status?: number
  responseBody?: unknown
  startedAt: number
  durationMs?: number
  error?: string
}

/** 请求意图快照（发送前由统一入口写入） */
export interface ImageRequestSnapshot {
  prompt: string
  aspectRatio?: string
  resolution?: string
  quality?: string
  /** 规整后的尺寸快照 */
  size?: {
    mode: string
    preset?: string
    ratio: string
    width?: number
    height?: number
    label: string
    normalized: boolean
    note?: string
  }
  referenceImages: ImageReferenceDescriptor[]
  /** 恢复任务等没有提示词的场景补充说明 */
  note?: string
}

/** 模型配置快照 */
export interface ImageRequestModelSnapshot {
  id?: string
  name: string
  model: string
  apiSource: string
  baseUrl?: string
}

/** 完整日志记录（详情页读取） */
export interface ImageRequestLog {
  id: string
  createdAt: number
  finishedAt?: number
  durationMs?: number
  source: ImageRequestSource
  projectId?: string
  projectName?: string
  model: ImageRequestModelSnapshot
  request: ImageRequestSnapshot
  exchanges: ImageRequestExchange[]
  /** 真实往来次数（exchanges 可能因上限被截断） */
  exchangeCount?: number
  status: ImageRequestStatus
  error?: string
  taskId?: string
  imageUrls?: string[]
  actualParams?: ImageActualParams
  warning?: string
}

/** 列表摘要（索引文件只存这一份，避免把响应体全读进内存） */
export interface ImageRequestLogSummary {
  id: string
  createdAt: number
  finishedAt?: number
  durationMs?: number
  source: ImageRequestSource
  projectId?: string
  projectName?: string
  modelName: string
  model: string
  apiSource: string
  status: ImageRequestStatus
  error?: string
  taskId?: string
  promptBrief: string
  sizeLabel?: string
  quality?: string
  exchangeCount: number
}

/** 列表查询条件 */
export interface ImageRequestLogQuery {
  keyword?: string
  status?: ImageRequestStatus | ''
  source?: ImageRequestSource | ''
  apiSource?: string
  /** 时间范围（毫秒时间戳，含边界） */
  from?: number
  to?: number
  limit?: number
  offset?: number
}

export interface ImageRequestLogListResult {
  items: ImageRequestLogSummary[]
  total: number
}

/**
 * 提供给各生图 provider 的记录接口。
 *
 * 只暴露最小能力：provider 不关心落盘、编号与状态流转，
 * 只负责在每次 HTTP 往来后把真实 URL / body / status 交出来。
 */
export interface ImageRequestLogSink {
  recordExchange(input: {
    method: string
    url: string
    requestHeaders?: Record<string, string> | HeadersInit
    requestBody?: unknown
    status?: number
    responseBody?: unknown
    startedAt: number
    durationMs?: number
    error?: string
  }): void
}

/** 入口层结束一次请求时提交的结果 */
export interface ImageRequestFinishResult {
  status: Exclude<ImageRequestStatus, 'running'>
  error?: string
  taskId?: string
  imageUrls?: string[]
  actualParams?: ImageActualParams
  warning?: string
  durationMs?: number
}
