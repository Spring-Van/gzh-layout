/**
 * 图片 → 系统剪贴板（右键菜单「复制」的落地实现）。
 *
 * 三种来源都要覆盖：
 * - `data:`（项目内联 base64）、`blob:`、`app-image://`（外置到磁盘，已开放 CORS）：直接 `fetch`；
 * - `http(s)`：图床没回 ACAO 时渲染进程 `fetch` 会被拦，回落到主进程 `comic:fetchImageBase64`。
 *
 * 剪贴板的图片条目只稳定支持 `image/png`，遇到 jpeg/webp 先经 canvas 转码（无损）。
 */

import { comicImage } from '@/api/comic'

/** 把图片地址读成二进制并写入系统剪贴板；失败抛出可展示的错误。 */
export async function copyImageToClipboard(url: string): Promise<void> {
  if (!url) throw new Error('缺少图片地址')
  const blob = await loadImageBlob(url)
  const png = blob.type === 'image/png' ? blob : await toPngBlob(blob)
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
}

/** 优先渲染进程取图；跨域失败（Failed to fetch）再交给主进程读。 */
async function loadImageBlob(url: string): Promise<Blob> {
  try {
    const response = await fetch(url)
    if (response.ok) {
      const blob = await response.blob()
      if (blob.size > 0) return blob
    }
  } catch {
    // 远端图床未开放 CORS：expected，继续走主进程兜底
  }

  const result = await comicImage.fetchBase64(url)
  if (!result.success || !result.base64) {
    throw new Error(result.error || '读取图片失败')
  }
  return base64ToBlob(result.base64, result.mimetype)
}

/** base64（不含 dataURL 前缀）→ Blob。 */
function base64ToBlob(base64: string, mime = 'image/png'): Blob {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  // 传底层 buffer 而不是视图：TS 的 Uint8Array<ArrayBufferLike> 不直接满足 BlobPart
  return new Blob([bytes.buffer as ArrayBuffer], { type: mime })
}

/** 非 PNG 图片先画进 canvas 再导出 PNG（剪贴板不接受 jpeg/webp 等格式）。 */
async function toPngBlob(blob: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(blob)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('图片转码失败')
  ctx.drawImage(bitmap, 0, 0)
  bitmap.close()
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((png) => (png ? resolve(png) : reject(new Error('图片转码失败'))), 'image/png')
  })
}
