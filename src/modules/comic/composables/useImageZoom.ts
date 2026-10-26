/**
 * 大图预览的缩放 / 平移交互：滚轮缩放、拖动平移、双击放大、按钮缩放、`+ / - / 0` 快捷键。
 *
 * 为什么抽成一个 composable：项目里有**两个**共用预览弹窗
 * （`ImagePreviewModal` 通用版、`AssetImagePreviewModal` 资产版），
 * 缩放的手感（锚点、步长、上下限、边界钳制）必须完全一致，这份逻辑只能有一份实现。
 *
 * 🔴 **缩放只作用在 `<img>` 的 `transform` 上，不改任何布局尺寸**：
 * 图片始终是「按 `max-w-full / max-h-[xxvh]` 适配后的尺寸」，放大是纯视觉变换，
 * 所以缩回 1x 永远是那张「刚好铺满可视区」的原图，不会累积误差、不会越放越小。
 *
 * 🔴 **滚轮与双击必须按光标位置锚定**：以视口中心缩放的话，想看的细节会被推出画面，
 * 用户得「放大 → 再拖回去」，多一步操作。锚点公式见 `zoomTo`。
 */
import { computed, onUnmounted, ref, watch } from 'vue'

/** 最小 1x（适配尺寸），最大 8x —— 再大就是马赛克，没有信息量。 */
export const IMAGE_ZOOM_MIN = 1
export const IMAGE_ZOOM_MAX = 8
/** 工具栏 +/- 按钮每一格的倍率（等比：放大 15% 与缩小 15% 手感对称）。滚轮另按 deltaY 算，见 handleWheel。 */
const ZOOM_STEP = 1.15
/** 双击直接放大到这一档；再双击回 1x。 */
const DOUBLE_CLICK_SCALE = 2.5

interface ImageZoomOptions {
  /** 弹窗是否可见（可见时才挂键盘监听；不可见时移除，避免多个弹窗抢按键）。 */
  visible: () => boolean
}

export function useImageZoom(options: ImageZoomOptions) {
  const scale = ref(IMAGE_ZOOM_MIN)
  const offsetX = ref(0)
  const offsetY = ref(0)
  const dragging = ref(false)
  /**
   * 视口元素（包住 `<img>`、负责 `overflow-hidden` 的那一层）。
   * 只用来裁剪放大后的溢出，**不参与任何尺寸计算**（见 `imageEl`）。
   */
  const viewport = ref<HTMLElement | null>(null)
  /**
   * 图片元素本身 —— 偏移钳制与锚点计算都以它为基准。
   *
   * 🔴 **不能用外层容器量尺寸**：容器是 `w-fit`，但 `fit-content` 遇到
   * 「`img` 的 `max-width:100%` 依赖容器宽度」这种循环时可能按图片的内在宽度定格，
   * 于是容器比实际显示的图宽一圈 —— 拿它算边界，放大后就能在图片之外的空白里空拖。
   * `offsetWidth` 是**布局盒**尺寸、不受 `transform` 影响，正好是「缩到 1x 时的大小」。
   */
  const imageEl = ref<HTMLElement | null>(null)

  const zoomed = computed(() => scale.value > IMAGE_ZOOM_MIN + 0.001)
  const percent = computed(() => Math.round(scale.value * 100))
  const cursor = computed(() => (dragging.value ? 'grabbing' : zoomed.value ? 'grab' : 'zoom-in'))
  const transform = computed(
    () => `translate3d(${offsetX.value}px, ${offsetY.value}px, 0) scale(${scale.value})`,
  )

  /** 回到「刚好铺满」的初始状态（打开弹窗、切到另一张图、按 0 时调用）。 */
  function reset() {
    scale.value = IMAGE_ZOOM_MIN
    offsetX.value = 0
    offsetY.value = 0
    dragging.value = false
  }

  /**
   * 把偏移量钳制在「图片边缘不进入视口内部」的范围内。
   * 不钳制的话拖到一定距离图就整块飞出去、只剩黑底，用户只能关掉重开。
   * 1x 时强制归零 —— 否则缩放过程中残留的偏移会让「看起来是原图」但位置偏了。
   */
  function clampOffset() {
    if (!zoomed.value || !imageEl.value) {
      offsetX.value = 0
      offsetY.value = 0
      return
    }
    const width = imageEl.value.offsetWidth
    const height = imageEl.value.offsetHeight
    const maxX = (width * (scale.value - 1)) / 2
    const maxY = (height * (scale.value - 1)) / 2
    offsetX.value = Math.min(maxX, Math.max(-maxX, offsetX.value))
    offsetY.value = Math.min(maxY, Math.max(-maxY, offsetY.value))
  }

  /**
   * 缩放到指定倍率。
   *
   * @param anchor 锚点，**相对视口中心**的像素坐标（光标 / 双击点）。
   *   给了锚点就保证「该点下的像素在缩放前后停在同一个屏幕位置」：
   *   设偏移 O、锚点 A、倍率比 r，则新偏移 O' = A - (A - O) · r。
   */
  function zoomTo(next: number, anchor?: { x: number; y: number }) {
    const target = Math.min(IMAGE_ZOOM_MAX, Math.max(IMAGE_ZOOM_MIN, Number.isFinite(next) ? next : scale.value))
    if (Math.abs(target - scale.value) < 0.0001) return
    const ratio = target / scale.value
    if (anchor) {
      offsetX.value = anchor.x - (anchor.x - offsetX.value) * ratio
      offsetY.value = anchor.y - (anchor.y - offsetY.value) * ratio
    }
    scale.value = target
    clampOffset()
  }

  /** 屏幕坐标 → 相对**图片布局中心**的锚点；量不到元素时返回 `undefined`（退化成居中缩放）。 */
  function anchorAt(clientX: number, clientY: number) {
    const el = imageEl.value
    if (!el) return undefined
    const rect = el.getBoundingClientRect()
    // transform 以元素中心为原点：视觉中心 = 布局中心 + 当前平移量，减回去才是稳定的锚点原点
    const originX = rect.left + rect.width / 2 - offsetX.value
    const originY = rect.top + rect.height / 2 - offsetY.value
    return { x: clientX - originX, y: clientY - originY }
  }

  /** 视口中心的锚点：工具栏按钮 / 键盘用（没有光标位置，取用户正在看的区域中心）。 */
  function anchorAtViewportCenter() {
    const rect = viewport.value?.getBoundingClientRect()
    if (!rect) return undefined
    return anchorAt(rect.left + rect.width / 2, rect.top + rect.height / 2)
  }

  function handleWheel(event: WheelEvent) {
    // 弹窗本身不该滚动：不拦的话滚轮会带动背后的页面
    event.preventDefault()
    /*
     * 指数映射而不是「每个事件固定 ×1.15」：触控板一次滑动会连续触发十几个 wheel 事件，
     * 固定步长会瞬间顶到 8x（用户实感是「一碰就放到底」）。按 deltaY 算倍率，
     * 鼠标滚轮一格（~100）≈ 放大 15%，触控板的小增量则是平滑连续的小幅缩放。
     * factor 夹在 0.7~1.4：个别浏览器/驱动会给出巨大的 deltaY，不夹会一步跳飞。
     */
    const factor = Math.min(1.4, Math.max(0.7, Math.exp(-event.deltaY * 0.0016)))
    zoomTo(scale.value * factor, anchorAt(event.clientX, event.clientY))
  }

  /** 工具栏按钮 / 键盘：以视口中心为锚缩放（不锚定的话放大后画面会往一边跑）。 */
  function zoomIn() {
    zoomTo(scale.value * ZOOM_STEP, anchorAtViewportCenter())
  }

  function zoomOut() {
    zoomTo(scale.value / ZOOM_STEP, anchorAtViewportCenter())
  }

  /** 双击：未放大 → 放大到 2.5x；已放大 → 复位（用户默认的「还原」手势）。 */
  function handleDoubleClick(event: MouseEvent) {
    if (zoomed.value) {
      reset()
      return
    }
    zoomTo(DOUBLE_CLICK_SCALE, anchorAt(event.clientX, event.clientY))
  }

  let pointerStart = { x: 0, y: 0, offsetX: 0, offsetY: 0 }

  function handlePointerDown(event: PointerEvent) {
    // 1x 时不能拖：图本来就完整可见，拖动只会让它错位
    if (!zoomed.value || event.button !== 0) return
    dragging.value = true
    pointerStart = { x: event.clientX, y: event.clientY, offsetX: offsetX.value, offsetY: offsetY.value }
    ;(event.currentTarget as HTMLElement | null)?.setPointerCapture?.(event.pointerId)
  }

  function handlePointerMove(event: PointerEvent) {
    if (!dragging.value) return
    // 始终以「按下时的偏移 + 累计位移」重算，钳制后往回拖能立刻响应（不会被修正值粘住）
    offsetX.value = pointerStart.offsetX + (event.clientX - pointerStart.x)
    offsetY.value = pointerStart.offsetY + (event.clientY - pointerStart.y)
    clampOffset()
  }

  function handlePointerUp(event: PointerEvent) {
    if (!dragging.value) return
    dragging.value = false
    ;(event.currentTarget as HTMLElement | null)?.releasePointerCapture?.(event.pointerId)
  }

  /**
   * 键盘快捷键。**故意不做 Esc 关闭**：预览可能叠在别的弹窗之上
   * （如图墙弹窗里再点图），Esc 会被两层同时收到，关掉预览的同时把底层弹窗也关了。
   */
  function handleKeydown(event: KeyboardEvent) {
    if (!options.visible()) return
    const target = event.target as HTMLElement | null
    const tag = target?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return
    switch (event.key) {
      case '+':
      case '=':
        event.preventDefault()
        zoomIn()
        break
      case '-':
      case '_':
        event.preventDefault()
        zoomOut()
        break
      case '0':
        event.preventDefault()
        reset()
        break
      default:
        break
    }
  }

  watch(
    options.visible,
    (visible) => {
      if (typeof window === 'undefined') return
      if (visible) {
        reset()
        window.addEventListener('keydown', handleKeydown)
      } else {
        window.removeEventListener('keydown', handleKeydown)
      }
    },
    { immediate: true },
  )

  onUnmounted(() => {
    if (typeof window !== 'undefined') window.removeEventListener('keydown', handleKeydown)
  })

  return {
    scale,
    percent,
    zoomed,
    dragging,
    cursor,
    transform,
    viewport,
    imageEl,
    reset,
    zoomIn,
    zoomOut,
    handleWheel,
    handleDoubleClick,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
  }
}
