/**
 * 单图调整：AI 重新调整的提示词与参考图拼装（纯函数）。
 *
 * 这一层刻意不碰 canvas、不碰 store —— 它只回答三个问题：
 * 1. 「上一版结果图」是哪一张；
 * 2. 调整要求怎么和原有画面描述拼成一次请求；
 * 3. 三路参考图（当前图 / 上一版 / 本次上传）按什么顺序、用什么说明文字发出去。
 *
 * 顺序即图号：一次调整**只发这几张**（当前结果图 / 上一结果图 / 本次上传），
 * 不携带项目里的资产图与共用属性图 —— 所以这批图本身就是 图1..图N，
 * 与 `composeFinalPrompt` 里「动态参考图」的行序必须一致，否则模型会认错图。
 */

/** 单次调整要发给父级的全部参数。 */
export interface PanelAdjustPayload {
  /** 用户填的调整要求（必填）。 */
  instruction: string
  /** 作为背景理解的画面基准描述；空串表示不带。 */
  baseDescription: string
  /**
   * 这次发哪张「当前结果图」（用户在弹窗里左右切到哪张就发哪张）；null = 不带。
   * 不写成 `includeCurrent: boolean`：两条参考图都可能有多张，光说"带不带"表达不了"带哪张"。
   */
  currentImage: string | null
  /** 这次发哪张「上一结果图」；null = 不带。 */
  previousImage: string | null
  /** 上一结果图来自上一个分镜（决定提示词里的说明文字）。 */
  previousIsOtherPanel: boolean
  /** 本次上传的附加参考图（只作用于这一次调整，不写回提示词条）。 */
  uploads: string[]
  /**
   * 【标注评论】整段（由 `panelAnnotation.buildCommentSection` 生成）：
   * **只包含评论标记（pin）的文字**，框 / 涂抹 / 箭头一概不进。
   *
   * 它不在 `instruction` 里（弹窗只在输入框里显示只读标记，不塞可编辑文本），
   * 所以父级要用它拼第三段；空串 = 这次没有任何评论，请求与加功能前完全一致。
   * 想知道这张图有没有合成过标注，看 `annotated`，不要看这里。
   */
  annotationNote?: string
  /**
   * `currentImage` 是不是已经合成过标注的副本。
   *
   * 合成图上的框线真实存在，参考图的说明文字必须继续提醒模型「框线不要画进成图」——
   * 哪怕一条评论都没写，这条约束也不能丢。
   */
  annotated?: boolean
}

/**
 * 「上一结果图」的候选池 —— 两条参考图都能有多张，弹窗里左右切到哪张就发哪张。
 *
 * 优先本镜当前图**之前**的那些版本（一张都没生成过第二版时池子只有一张）；
 * 本镜只有一张时退回**上一个分镜的全部成图**，`fromOtherPanel` 供提示词换说明文字。
 * 顺序按生成先后，池子的**最后一张 = 最近的**，也就是默认选中的那张。
 */
export function previousCandidates(options: {
  images: string[]
  current: string | null
  previousPanelImages?: string[]
}): { images: string[]; fromOtherPanel: boolean } {
  const { images, current } = options
  const index = current ? images.indexOf(current) : -1
  const earlier = index > 0 ? images.slice(0, index) : []
  if (earlier.length) return { images: earlier, fromOtherPanel: false }
  const other = options.previousPanelImages ?? []
  if (other.length) return { images: [...other], fromOtherPanel: true }
  return { images: [], fromOtherPanel: false }
}

/**
 * 「上一版结果图」= 当前选中图**之前**最近的一张。
 *
 * 不用「列表最后一张」：用户可能已经切到中间某张再进入调整，
 * 那时"上一版"指的是相对于这张的更早版本，否则会和"当前图"重复。
 */
export function previousImageOf(images: string[], selected?: string | null): string | null {
  if (images.length < 2) return null
  const index = selected ? images.indexOf(selected) : -1
  if (index <= 0) return null
  return images[index - 1] ?? null
}

/**
 * 调整请求的描述正文：基准描述 + 【本次调整要求】 + 【标注说明】。
 *
 * 调整要求必须带标题单独成段：直接拼在描述末尾会被模型当成"画面内容"，
 * 于是它会把整张图重画一遍，而不是在现有画面上改。
 *
 * 标注说明排在**最后**：大模型对末尾段落的约束更敏感，
 * 而「框外一律不动、框线不许画进成图」正是最需要它照做的那两条。
 *
 * 三段都为空时返回空串 —— 调用方据此判定这次请求没有内容可发。
 */
export function buildAdjustDescription(
  baseDescription: string,
  instruction: string,
  annotationSection = '',
): string {
  const parts: string[] = []
  const base = baseDescription.trim()
  if (base) parts.push(base)
  const demand = instruction.trim()
  if (demand) parts.push(`【本次调整要求】\n${demand}`)
  const annotation = annotationSection.trim()
  if (annotation) parts.push(annotation)
  return parts.join('\n\n')
}

/**
 * 附加参考图（**单图调整不发任何项目参考图**，所以这批图就是全部参考图，从「图1」开始编号）。
 *
 * `previousIsOtherPanel`：本镜没有更早版本时，「上一结果图」退回到上一个分镜的成图，
 * 说明文字必须跟着换 —— 否则模型会以为那是这一镜的旧稿而去「保留它的构图」。
 *
 * `annotated`：这张当前图已经**合成过本次标注**（原图未改动）。说明文字必须点明
 * 「图上的框线是提示、不是画面内容」，否则模型很容易把红框当成要画出来的元素。
 */
/** 一张参考图在本次请求里的角色：决定图号、也决定它能不能被标注。 */
export type AdjustExtraRole = 'current' | 'previous' | 'upload'

export function buildAdjustExtras(options: {
  current?: string | null
  previous?: string | null
  previousIsOtherPanel?: boolean
  uploads?: string[]
  annotated?: boolean
}): Array<{ image: string; label: string; role: AdjustExtraRole }> {
  const entries: Array<{ image: string; label: string; role: AdjustExtraRole }> = []
  if (options.current) {
    entries.push({
      image: options.current,
      role: 'current',
      label: options.annotated
        ? '本镜当前结果图（已叠加上本次的编辑标注），是这次调整的画面基准：构图、人物位置、画风与它保持一致；图上的红色框线、编号与箭头只是给我们指位置的提示，绝不能画进成图'
        : '本镜当前结果图，是这次调整的画面基准：构图、人物位置、画风与它保持一致',
    })
  }
  if (options.previous) {
    entries.push({
      image: options.previous,
      role: 'previous',
      label: options.previousIsOtherPanel
        ? '上一个分镜的成图，仅作同一场景的延续参考，不要照抄它的画面'
        : '本镜上一版结果图，仅作延续性参考，不要照抄它的画面',
    })
  }
  ;(options.uploads ?? []).forEach((image, index) => {
    entries.push({ image, role: 'upload', label: `本次调整附加参考图 ${index + 1}` })
  })
  return entries
}

/**
 * 标注图是这次请求里的「图几」。
 *
 * 标注只画在**当前结果图**上，而当前结果图排在 `buildAdjustExtras` 的第一位，
 * 所以现在恒为「图1」。之所以还要算一遍而不是写死字符串：
 * 图号会被写进提示词给模型看，一旦将来参考图顺序调整（比如把附加参考图放前面），
 * 写死的「图1」就会指错图，而这里会跟着变。
 *
 * 返回空串 = 当前图根本不在这次请求里（那种情况也不该有标注）。
 */
export function annotationImageLabel(options: {
  current?: string | null
  previous?: string | null
  uploads?: string[]
}): string {
  const index = buildAdjustExtras(options).findIndex((entry) => entry.role === 'current')
  return index < 0 ? '' : `图${index + 1}`
}

/**
 * 画面在容器里的显示尺寸（px）。**单图调整的 AI 预览与自由编辑画布共用这一个值**。
 *
 * 只对**一个方向**取整，另一个方向按原图比例回算 —— 两个方向各自 `floor` 会让画框
 * 的宽高比与原图差 1~2px：画布是把原图拉伸到画框，`<img>` 则是等比留白，
 * 于是切到自由编辑时图会「变高一点点」。这里保证比例误差 <0.5px。
 *
 * 不放大：小图保持原像素尺寸（与 `max-width/max-height` 的老行为一致）。
 */
export function fitDisplaySize(
  box: { w: number; h: number },
  natural: { w: number; h: number },
): { w: number; h: number } {
  const { w: boxW, h: boxH } = box
  const { w: imgW, h: imgH } = natural
  if (!boxW || !boxH || !imgW || !imgH) return { w: 0, h: 0 }
  const scale = Math.min(boxW / imgW, boxH / imgH, 1)
  let w = Math.max(1, Math.floor(imgW * scale))
  let h = Math.max(1, Math.round((w * imgH) / imgW))
  // 按宽度回算后可能超框 1px：改用高度定，宽度再按比例回算
  if (h > boxH) {
    h = Math.max(1, Math.floor(boxH))
    w = Math.max(1, Math.round((h * imgW) / imgH))
  }
  return { w, h }
}
