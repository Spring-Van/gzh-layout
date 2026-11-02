import { ref } from 'vue'
import { downloadDirect, downloadSingle } from '@comic/services/downloadService'
import { copyImageToClipboard } from '@comic/services/imageClipboard'
import { useToast } from '@comic/composables/useToast'

/** 菜单占位（用于视口边界收敛）：宽度按 `w-36` 算，高度按两项 + 分隔线估。 */
const MENU_WIDTH = 144
const MENU_HEIGHT = 88

/**
 * 图片右键菜单的共享行为：定位、复制到剪贴板、下载。
 *
 * 生成图缩略图与两个预览弹窗都用它，保证右键在哪儿点行为都一样；
 * 菜单本体见 `@comic/components/common/ImageContextMenu.vue`。
 */
export function useImageContextMenu() {
  const toast = useToast()
  const menuVisible = ref(false)
  const menuX = ref(0)
  const menuY = ref(0)

  /** 在鼠标位置打开菜单；贴边时向内收，避免菜单被裁到屏幕外。 */
  function openImageMenu(event: MouseEvent) {
    menuX.value = Math.min(event.clientX, window.innerWidth - MENU_WIDTH)
    menuY.value = Math.min(event.clientY, window.innerHeight - MENU_HEIGHT)
    menuVisible.value = true
  }

  /** 复制当前图片到系统剪贴板（非 png 会自动转码，见 imageClipboard）。 */
  async function copyImage(url?: string) {
    if (!url) return
    try {
      await copyImageToClipboard(url)
      toast.success('已复制图片到剪贴板')
    } catch {
      toast.error('复制失败，请稍后重试')
    }
  }

  /** 下载当前图片：主进程落盘并补真实扩展名，不弹出文件夹打断浏览。 */
  async function downloadImage(url?: string, filename?: string) {
    if (!url) return

    // 内联 dataURL / blobURL 是渲染进程专属地址，主进程读不到 —— 直接走浏览器下载。
    if (/^(data|blob):/i.test(url)) {
      await downloadDirect(url, `${filename || 'image'}.png`)
      toast.success('已开始下载')
      return
    }

    const result = await downloadSingle(url, filename, false)
    if (result.success) toast.success(`已下载 ${result.filename ?? filename ?? ''}`.trim())
    else toast.error(result.error || '下载失败')
  }

  return { menuVisible, menuX, menuY, openImageMenu, copyImage, downloadImage }
}
