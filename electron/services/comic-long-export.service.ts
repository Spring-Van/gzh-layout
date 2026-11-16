/**
 * 长篇「导出发布」的批量执行：读图 → 渲染 → 写盘（含时间戳/EXIF）→ 打包。
 *
 * 与短篇 `comic-download.service.ts` 的分工：
 * - 短篇那边是「下载 + 可选脱敏」，参数是一串 URL；
 * - 这边是「按分镜顺序成册」，参数带页码与整份导出设置，输出是一整个文件夹（或 zip）。
 *
 * 关键约定：
 * - 单张失败不中断整批（记到 `failed` 里，最后一起报）；
 * - 文件时间戳与 EXIF 时间**同源**（同一份 `times` 数组），相册里按时间排序 = 分镜顺序；
 * - 渲染并发固定 3：sharp 是 CPU 密集的，压太满反而更慢，而且内存会顶不住大图。
 */

import fs from 'fs'
import path from 'path'
import archiver from 'archiver'
import { shell } from 'electron'
import {
  buildExportFileNames,
  formatPageNumber,
  normalizeLongExportSettings,
  planSpoofTimes,
  type LongExportSettings,
} from '../../src/modules/comic/utils/longExport'
import { EXPORT_DEVICES, renderLongExportImage } from './comic-export-render'
import { downloadWithRetry, resolveComicDownloadDir } from './comic-download.service'

export interface LongExportRequestItem {
  url: string
  /** 页码（模板里的 {n}） */
  pageNumber: number
  /** 跳过水印/页码叠加（封面是已经做好的成图） */
  skipOverlays?: boolean
}

export interface LongExportRequest {
  items: LongExportRequestItem[]
  /** 输出文件夹名（一般用项目名） */
  folderName: string
  settings: unknown
  /** 随机种子：不传则按当前时间，重跑得到另一套时间/文件名 */
  seed?: number
}

export interface LongExportProgress {
  phase: 'rendering' | 'packing' | 'done'
  done: number
  total: number
  /** 当前处理的文件名（渲染阶段） */
  current?: string
  error?: string
}

export interface LongExportResult {
  success: boolean
  /** 输出目录（zip 模式下是压缩包路径的所在目录） */
  outputDir?: string
  /** 文件夹路径（folder 模式） */
  folderPath?: string
  /** 压缩包路径（zip 模式） */
  zipPath?: string
  count: number
  failed: Array<{ url: string; error: string }>
  error?: string
}

/** 并发 3：CPU 密集 + 大图内存占用，压太满反而拖慢 */
const RENDER_CONCURRENCY = 3

function sanitizeFolderName(name: string): string {
  const cleaned = (name || '').replace(/[\\/:*?"<>|]/g, '_').trim()
  return cleaned || `漫画导出_${Date.now()}`
}

/** 同名目录已存在时加后缀，不覆盖上一次的导出 */
function resolveUniqueDir(baseDir: string, name: string): string {
  let candidate = path.join(baseDir, name)
  let index = 2
  while (fs.existsSync(candidate)) {
    candidate = path.join(baseDir, `${name}_${index}`)
    index += 1
  }
  return candidate
}

async function runWithConcurrency<T>(
  tasks: Array<() => Promise<T>>,
  limit: number,
): Promise<T[]> {
  const results: T[] = new Array(tasks.length)
  let cursor = 0
  const workers = Array.from({ length: Math.min(limit, tasks.length) }, async () => {
    while (cursor < tasks.length) {
      const index = cursor
      cursor += 1
      results[index] = await tasks[index]()
    }
  })
  await Promise.all(workers)
  return results
}

function zipFolder(sourceDir: string, zipPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const output = fs.createWriteStream(zipPath)
    const archive = archiver('zip', { zlib: { level: 9 } })
    output.on('close', () => resolve())
    output.on('error', reject)
    archive.on('error', reject)
    archive.pipe(output)
    archive.directory(sourceDir, path.basename(sourceDir))
    void archive.finalize()
  })
}

/* ============================================================
 * 预览：只渲染、不落盘
 * ============================================================ */

export interface LongExportPreviewRequest {
  url: string
  settings: unknown
  /** 已格式化的页码文字 */
  pageText: string
  /**
   * `base` = 只压纹理（水印/页码由前端 DOM 层实时叠加，方便拖动）；
   * `final` = 全流程（真导出时用）。
   */
  stage?: 'base' | 'final'
  /** 长边像素上限（默认 1200） */
  maxSize?: number
}

export interface LongExportPreviewResult {
  success: boolean
  /** `data:image/jpeg;base64,...` */
  dataUrl?: string
  width?: number
  height?: number
  error?: string
}

/**
 * 渲染一张预览图。
 *
 * 刻意**不写任何文件**：预览是高频操作（拖一下水印就刷一次），
 * 落盘会留下一堆临时文件，且用户只是看看效果，不是要产出。
 */
export async function previewLongExportImage(
  request: LongExportPreviewRequest,
): Promise<LongExportPreviewResult> {
  try {
    if (!request?.url) return { success: false, error: '缺少图片地址' }
    const settings = normalizeLongExportSettings(request.settings as Partial<LongExportSettings>)
    const input = await downloadWithRetry(request.url)
    const rendered = await renderLongExportImage(input, {
      settings,
      pageText: request.pageText || '',
      seed: 20261110,
      previewMaxSize: Math.min(2000, Math.max(400, request.maxSize ?? 1200)),
      stage: request.stage === 'final' ? 'final' : 'base',
    })
    const mime = rendered.format === 'png' ? 'image/png' : 'image/jpeg'
    return {
      success: true,
      dataUrl: `data:${mime};base64,${rendered.data.toString('base64')}`,
      width: rendered.width,
      height: rendered.height,
    }
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : '预览渲染失败' }
  }
}

/**
 * 执行导出。
 *
 * @param onProgress 进度回调（主进程里转成 IPC 事件推给渲染层）
 */
export async function exportLongBatch(
  request: LongExportRequest,
  onProgress: (progress: LongExportProgress) => void,
): Promise<LongExportResult> {
  const items = Array.isArray(request.items) ? request.items.filter((item) => item?.url) : []
  if (!items.length) {
    return { success: false, count: 0, failed: [], error: '没有可导出的图片' }
  }

  const settings: LongExportSettings = normalizeLongExportSettings(request.settings as Partial<LongExportSettings>)
  const total = items.length
  const seed = request.seed ?? Date.now()
  const times = planSpoofTimes(total, {
    spanDays: settings.sanitize.enabled ? settings.sanitize.timeSpanDays : 1,
    seed,
  })
  const ext = settings.format === 'png' ? '.png' : '.jpg'
  const names = buildExportFileNames(total, {
    prefix: settings.namePrefix || request.folderName,
    ext,
    random: settings.sanitize.enabled && settings.sanitize.randomFileName,
    times,
    seed,
  })

  const baseDir = resolveComicDownloadDir()
  const folderPath = resolveUniqueDir(baseDir, sanitizeFolderName(request.folderName))
  fs.mkdirSync(folderPath, { recursive: true })

  let done = 0
  const failed: Array<{ url: string; error: string }> = []
  onProgress({ phase: 'rendering', done: 0, total })

  const tasks = items.map((item, index) => async () => {
    const fileName = names[index]
    try {
      const input = await downloadWithRetry(item.url)
      const spoofTime = settings.sanitize.enabled ? times[index] : undefined
      const rendered = await renderLongExportImage(input, {
        settings,
        pageText: formatPageNumber(settings.pageNumber.template, item.pageNumber, total),
        skipOverlays: item.skipOverlays,
        seed: seed + index * 7919,
        exifTime: spoofTime,
        exifDevice: settings.sanitize.enabled && settings.sanitize.spoofDevice
          ? EXPORT_DEVICES[index % EXPORT_DEVICES.length]
          : undefined,
      })
      const filePath = path.join(folderPath, fileName)
      fs.writeFileSync(filePath, rendered.data)
      // 文件时间戳与 EXIF 同源：资源管理器/相册看到的「修改时间」也是拍摄时间
      if (spoofTime) {
        const seconds = spoofTime / 1000
        fs.utimesSync(filePath, seconds, seconds)
      }
    } catch (error) {
      failed.push({ url: item.url, error: error instanceof Error ? error.message : String(error) })
    } finally {
      done += 1
      onProgress({ phase: 'rendering', done, total, current: fileName })
    }
  })

  await runWithConcurrency(tasks, RENDER_CONCURRENCY)

  let zipPath: string | undefined
  if (settings.output === 'zip' && done > failed.length) {
    onProgress({ phase: 'packing', done, total })
    zipPath = `${folderPath}.zip`
    await zipFolder(folderPath, zipPath)
    // 打完包就把中间目录删掉：留着两份，用户下次会分不清哪份是最新的
    fs.rmSync(folderPath, { recursive: true, force: true })
  }

  const target = zipPath ?? folderPath
  try {
    shell.showItemInFolder(target)
  } catch {
    // 打开文件夹失败不影响导出结果
  }

  onProgress({ phase: 'done', done, total })

  return {
    success: failed.length < total,
    outputDir: baseDir,
    folderPath: zipPath ? undefined : folderPath,
    zipPath,
    count: total - failed.length,
    failed,
    error: failed.length === total ? '全部图片处理失败' : undefined,
  }
}
