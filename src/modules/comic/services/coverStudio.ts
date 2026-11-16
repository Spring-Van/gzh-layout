/**
 * 封面制作的数据服务：收集本章结果图、把外部图片转成可安全绘制的 dataURL、按模板快速拼贴。
 *
 * 只跑在渲染层（依赖 DOM/canvas）。导出与落库仍走原来的主进程链路。
 */

import type { ComicProject, LongExportCoverRatio } from '../types'
import { comicImage } from '@/api/comic'
import {
  computeCoverSlots,
  coverCrop,
  fitImagesToSlots,
  resolveCoverSize,
  type CoverTemplateId,
  type CoverSlotRect,
} from '../utils/coverLayoutTemplates'

/** 一章里可供封面选用的一张成图 */
export interface CoverSourceImage {
  id: string
  url: string
  /** 展示用短标签，例如「第 3 格」 */
  label: string
}

/**
 * 收集本章结果图（与导出页同口径：最近一次已完成的分镜 run）。
 *
 * **一格只取一张**：优先 `selectedImageId`（用户采纳的成图），没有采纳记录时
 * 退回最后一张生成图。之前把整批候选都列出来，一眼看过去全是同一格的重复图，
 * 选封面反而更难挑。跨格同图也会按 URL 去重。
 */
export function collectChapterImages(project: ComicProject, chapterId: string): CoverSourceImage[] {
  const data = project.longProjectData
  if (!data) return []
  const run = (data.storyboardRuns ?? [])
    .filter((item) => item.chapterId === chapterId && item.status === 'completed')
    .sort((a, b) => b.updatedAt - a.updatedAt)[0]
  if (!run) return []
  const artworkMap = new Map((data.panelArtworks ?? []).map((artwork) => [artwork.panelId, artwork]))
  const panels = [...run.panels].sort((a, b) => a.order - b.order)
  const result: CoverSourceImage[] = []
  const seen = new Set<string>()
  panels.forEach((panel, index) => {
    const artwork = artworkMap.get(panel.id)
    const url = artwork?.selectedImageId
      || artwork?.generatedImageIds?.[artwork.generatedImageIds.length - 1]
      || ''
    if (!url || seen.has(url)) return
    seen.add(url)
    result.push({ id: `${panel.id}-${result.length}`, url, label: `第 ${index + 1} 格` })
  })
  return result
}

/** File → dataURL */
export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error ?? new Error('读取本地图片失败'))
    reader.readAsDataURL(file)
  })
}

/**
 * 任意图片来源 → dataURL。
 *
 * fabric 画布只接受「不污染画布」的图：远程 URL / `app-image://` 直接画进去后
 * `toDataURL` 会抛 SecurityError，所以进编辑器前统一转 base64。
 * 远端图床没开放 CORS 时回落主进程读（与 `toCanvasSafeImageUrl` 同一套兜底）。
 */
export async function toInlineImageUrl(url: string): Promise<string> {
  if (!url) throw new Error('图片地址为空')
  if (url.startsWith('data:')) return url
  try {
    const response = await fetch(url)
    if (response.ok) {
      const blob = await response.blob()
      if (blob.size > 0) return blobToDataUrl(blob)
    }
  } catch {
    // 跨域被拦：expected，继续走主进程兜底
  }
  const result = await comicImage.fetchBase64(url)
  if (!result.success || !result.base64) {
    throw new Error(result.error || '读取图片失败')
  }
  return `data:${result.mimetype || 'image/png'};base64,${result.base64}`
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error ?? new Error('图片转换失败'))
    reader.readAsDataURL(blob)
  })
}

/** 加载图片元素（只应传入 dataURL 或同源地址） */
export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('图片解码失败'))
    image.src = url
  })
}

export interface ImageSize {
  width: number
  height: number
}

/** 读取图片像素尺寸 */
export async function loadImageSize(url: string): Promise<ImageSize> {
  const image = await loadImage(url)
  return { width: image.naturalWidth || image.width, height: image.naturalHeight || image.height }
}

/**
 * 按模板把多张图快速拼成一张 PNG（跳过编辑器时的底图）。
 *
 * 图片先转 dataURL 再绘制，保证输出 canvas 不被污染；返回结果可直接进编辑器或导出。
 */
export async function renderTemplateCover(
  template: CoverTemplateId,
  ratio: LongExportCoverRatio,
  images: string[],
): Promise<string> {
  const size = resolveCoverSize(ratio)
  const slots = computeCoverSlots(template, size)
  const sources = fitImagesToSlots(slots.length, images)
  const canvas = document.createElement('canvas')
  canvas.width = size.width
  canvas.height = size.height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('当前环境不支持画布')
  // 空槽位露白，避免透明 PNG 在某些平台显示成黑底
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, size.width, size.height)

  const inline = await Promise.all(sources.map((url) => toInlineImageUrl(url)))
  const loaded = await Promise.all(inline.map((url) => loadImage(url)))
  loaded.forEach((image, index) => {
    const slot = slots[index]
    drawImageCover(ctx, image, slot)
  })
  return canvas.toDataURL('image/png')
}

/** 在 2D 上下文里按 cover 规则画一张图到槽位 */
export function drawImageCover(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource & { width: number; height: number },
  slot: CoverSlotRect,
): void {
  const crop = coverCrop(image.width, image.height, slot)
  ctx.save()
  ctx.beginPath()
  ctx.rect(slot.x, slot.y, slot.width, slot.height)
  ctx.clip()
  ctx.drawImage(
    image,
    slot.x + crop.offsetX,
    slot.y + crop.offsetY,
    image.width * crop.scale,
    image.height * crop.scale,
  )
  ctx.restore()
}
