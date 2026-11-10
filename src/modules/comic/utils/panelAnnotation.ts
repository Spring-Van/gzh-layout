/**
 * 单图调整的「标注」层：数据结构 + 提示词文案（纯函数）。
 *
 * 设计口径（对齐开源项目 gpt_image_playground，2026-11-10 用户逐轮确认）：
 * 1. **标注是独立矢量图层**，绝不修改原图像素；点「按此调整生成」时才临时合成一份
 *    带标注的副本发给模型，库里和弹窗里看到的始终是原图。
 * 2. 画布操作**不锁模式**：画笔、框、椭圆、箭头、文字、评论标记、选择移动随时可切。
 * 3. **只有「评论标记」（pin）进提示词** —— 和参考项目一致：图形（框/涂抹/箭头）靠
 *    合成图自己表达，语言只承载「这一处要改成什么」。所以框再也不用编号。
 * 4. 坐标一律**归一化到 0~1 的原图坐标系**，与显示缩放、容器尺寸无关；
 *    百分比只用于给模型的位置线索，不参与任何绘制。
 * 5. 评论在输入框里以**只读标记**呈现（用户看得见但改不了），提示词里就是一行
 *    `① 图宽 22%、图高 74%：这里加一盏路灯`，不再附加任何额外约束段。
 *
 * 这一层不碰 canvas、不碰 store：画布只负责把 fabric 对象翻译成 `AnnotationShape`，
 * 这里负责把 `AnnotationShape` 翻译成模型能读的文字。
 */

/**
 * 标注类型：矩形 / 椭圆 / 自由涂抹 / 箭头 / 评论标记 / 文字。
 *
 * 对齐开源项目 gpt_image_playground 的画板工具集（shape + pen + text + comment），
 * 去掉橡皮擦：fabric 6 不再提供 EraserBrush，而且「画错了」用撤销/选中删除更直观。
 */
export type AnnotationKind = 'rect' | 'ellipse' | 'brush' | 'arrow' | 'pin' | 'text'

/**
 * 当前激活的标注工具。`select` = 选择/移动/缩放已画的对象，**画布始终接收鼠标**：
 * 想纯粹看图就切到选择工具，不必先退出标注。
 */
export type AnnotateTool = 'select' | AnnotationKind

/** 一处标注。坐标全部是归一化值（0~1），基准是原图像素。 */
export interface AnnotationShape {
  id: string
  kind: AnnotationKind
  /** 外接框左上角 x（0~1）。 */
  x: number
  /** 外接框左上角 y（0~1）。 */
  y: number
  /** 外接框宽（0~1）。 */
  w: number
  /** 外接框高（0~1）。 */
  h: number
  /** 圈号，从 1 开始：提示词里的「①」就是它。只有评论标记（pin）会有编号。 */
  index: number
  /** 这条评论的内容；空串表示还没写。 */
  comment: string
  /** 文字标注的内容（只有 text 类型有），会原样写进提示词，方便模型读懂图上写了什么。 */
  label?: string
}

/** 有标注才算「这次是标注画过东西」—— 没有标注时整条链路必须与加功能之前完全一致。 */
export function hasAnnotation(shapes: AnnotationShape[] | undefined | null): boolean {
  return Boolean(shapes && shapes.length > 0)
}

/**
 * 有内容的评论（只有评论标记（pin）能挂评论，和参考项目的 comment 一一对应）。
 *
 * 按圈号排序：提示词里 ①②③ 的顺序必须和图上数字一致，否则模型会把第 2 条
 * 当成第 1 处的位置。
 */
export function annotationComments(shapes: AnnotationShape[] | undefined | null): AnnotationShape[] {
  return (shapes ?? [])
    .filter((shape) => shape && shape.kind === 'pin' && Boolean(shape.comment?.trim()))
    .sort((a, b) => a.index - b.index)
}

/** 有几条评论。 */
export function annotationCommentCount(shapes: AnnotationShape[] | undefined | null): number {
  return annotationComments(shapes).length
}

/**
 * 下一处评论的圈号。
 *
 * 取「现有最大圈号 + 1」而不是 `length + 1`：用户删掉中间一条后编号不能重排 ——
 * 提示词里已经出现过「②」，重排就会指错地方。
 *
 * 只看 pin：框/箭头不带编号，混进来会让圈号跳号（图上出现「评论③」却只有两个标记）。
 */
export function nextAnnotationIndex(shapes: AnnotationShape[] | undefined | null): number {
  const pins = (shapes ?? []).filter((shape) => shape.kind === 'pin')
  return pins.reduce((max, shape) => Math.max(max, shape.index), 0) + 1
}

/** 归一化数值 → 百分比整数（提示词里只给整数，避免「51.7%」这种噪音）。 */
function percent(value: number): number {
  return Math.round(Math.min(1, Math.max(0, value)) * 100)
}

/**
 * 一处标记在图上的位置描述。
 *
 * 用百分比而不是像素：模型对「图宽 52%~78%」这类相对位置的理解，
 * 比绝对像素稳定得多（它并不知道我们发的图被缩放过几次）；也方便人核对。
 */
export function describeAnnotationPosition(shape: AnnotationShape): string {
  const left = percent(shape.x)
  const right = percent(shape.x + shape.w)
  const top = percent(shape.y)
  const bottom = percent(shape.y + shape.h)
  if (shape.kind === 'pin') {
    return `图宽 ${percent(shape.x + shape.w / 2)}%、图高 ${percent(shape.y + shape.h / 2)}%`
  }
  // 外接框退化成一个点时（单击没有拖动），退到「中心在」的说法，别输出 52%~52%
  if (right - left < 2 && bottom - top < 2) {
    return `中心在图宽 ${percent(shape.x + shape.w / 2)}%、图高 ${percent(shape.y + shape.h / 2)}%`
  }
  return `图宽 ${left}%~${right}%、图高 ${top}%~${bottom}%`
}

/** 圈号字符：评论① 评论② …；超过 20 条退回普通数字（模型也读得懂）。 */
const CIRCLED_NUMBERS = [
  '①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩',
  '⑪', '⑫', '⑬', '⑭', '⑮', '⑯', '⑰', '⑱', '⑲', '⑳',
]

export function commentMark(index: number): string {
  return CIRCLED_NUMBERS[index - 1] ?? String(index)
}

/** 单条评论行：`① 图宽 22%、图高 74%：这里加一盏路灯`。 */
export function describeCommentLine(shape: AnnotationShape): string {
  return `${commentMark(shape.index)} ${describeAnnotationPosition(shape)}：${shape.comment.trim()}`
}

/**
 * 【标注评论】整段。**没有评论时返回空串** —— 调用方据此判断要不要拼这一段，
 * 保证「只画框、没写评论」的请求与加功能之前完全一致。
 *
 * 刻意做得比上一版短：图形本身已经画在合成图上，语言只需要交代「哪一处要改成什么」，
 * 那些「框线不能画进成图」的约束放在参考图的 label 里（`buildAdjustExtras({ annotated })`），
 * 不在正文里重复。
 *
 * `imageLabel` 是合成图的图号（「图1」），由调用方按**实际发送的参考图列表**算出来
 * （`panelImageAdjust.annotationImageLabel`）。
 */
export function buildCommentSection(
  shapes: AnnotationShape[] | undefined | null,
  options: { imageLabel?: string } = {},
): string {
  const list = annotationComments(shapes)
  if (!list.length) return ''
  const imageLabel = options.imageLabel || '图1'
  return [
    '【标注评论】',
    `${imageLabel} 上共 ${list.length} 条评论，圈号对应图上的评论标记：`,
    ...list.map((shape) => describeCommentLine(shape)),
  ].join('\n')
}

/**
 * 两个点 → 绝对坐标的外接矩形（画布拖拽预览与定稿共用）。
 *
 * 刻意**不在这里归一化**：fabric 的 left/top/width/height 要的是原图像素，
 * 归一化只在 `currentShapes()` 把对象翻译成标注数据时做一次。
 */
export function rectBetween(
  from: { x: number; y: number },
  to: { x: number; y: number },
): { x: number; y: number; w: number; h: number } {
  return {
    x: Math.min(from.x, to.x),
    y: Math.min(from.y, to.y),
    w: Math.abs(to.x - from.x),
    h: Math.abs(to.y - from.y),
  }
}
