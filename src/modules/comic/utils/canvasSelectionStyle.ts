import type { FabricObject } from 'fabric'

/**
 * 画布选中框的统一视觉（fabric 6 默认样式）。
 *
 * 口径来源：单图调整弹窗「自由编辑」左侧画布的文字选中框 ——
 * 浅蓝 1px 边框 + 13px 方形空心手柄。AI 标注画布与导出预览的水印/页码
 * 选中框都向它对齐，避免三处各长一套。
 */
export const CANVAS_SELECTION_COLOR = 'rgb(178, 204, 255)'

/**
 * 给 fabric 对象挂统一选中样式。
 *
 * `controls` 是实例级的，直接改 `mtr` 的 `cursorStyle` 即可把旋转手柄的
 * hover 光标从 fabric 默认的 crosshair 换成手型（`rotationStyleHandler`
 * 只是原样返回 `control.cursorStyle`，不用替换 handler）。
 */
export function applyCanvasSelectionStyle(object: FabricObject): void {
  object.set({
    transparentCorners: true,
    cornerColor: CANVAS_SELECTION_COLOR,
    cornerStrokeColor: CANVAS_SELECTION_COLOR,
    cornerStyle: 'rect',
    cornerSize: 13,
    borderColor: CANVAS_SELECTION_COLOR,
    borderScaleFactor: 1,
    padding: 0,
  })
  const mtr = object.controls?.mtr
  if (mtr) mtr.cursorStyle = 'grab'
}

/** 轴对齐矩形（场景坐标，与 `getBoundingRect()` 同口径） */
export interface BoxRect {
  left: number
  top: number
  width: number
  height: number
}

export interface CanvasExtent {
  w: number
  h: number
}

/**
 * 单个方向上的回拉位移。
 *
 * 和导出预览的 `clampCenter` 同一套语义：框超出边就推回来；
 * 框本身比画布还大时居中（此时两边都露，但框体仍然对称、手柄够得到）。
 */
function axisShift(start: number, size: number, limit: number): number {
  if (!limit) return 0
  if (size >= limit) return limit / 2 - (start + size / 2)
  if (start < 0) return -start
  const overflow = start + size - limit
  return overflow > 0 ? -overflow : 0
}

/** 计算把框夹回画布所需的位移（纯函数，便于单测） */
export function clampBoxShift(box: BoxRect, canvas: CanvasExtent): { dx: number; dy: number } {
  return {
    dx: axisShift(box.left, box.width, canvas.w),
    dy: axisShift(box.top, box.height, canvas.h),
  }
}

/**
 * 把 fabric 对象整体夹回画布范围内（平移，不改尺寸）。
 *
 * 选中框画在对象包围盒外侧，对象贴边时框与手柄就会落到画布外被父级裁掉。
 * `getBoundingRect()` 是轴对齐场景坐标，平移量对任意 origin / 旋转都成立；
 * 改完 left/top 必须 `setCoords()`，否则命中区与框都还停在旧位置。
 */
export function clampObjectToCanvas(object: FabricObject, canvas: CanvasExtent): boolean {
  if (!canvas.w || !canvas.h) return false
  const rect = object.getBoundingRect()
  const { dx, dy } = clampBoxShift(
    { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
    canvas,
  )
  if (!dx && !dy) return false
  object.set({ left: (object.left ?? 0) + dx, top: (object.top ?? 0) + dy })
  object.setCoords()
  return true
}
